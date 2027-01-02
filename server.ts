import express from 'express';
import http from 'http';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import { WebSocketServer, WebSocket } from 'ws';
import { initializeApp, getApps } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import firebaseConfig from './firebase-applet-config.json' with { type: 'json' };

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const BOOTSTRAP_ADMIN_EMAIL = 'ravisowmiya92@gmail.com';
const PHONE_REGEX = /^\+?[0-9\-\s()]{7,20}$/;

// Initialize Firebase Admin ONLY for ID token verification (zero IAM required)
const adminApp = getApps().length
  ? getApps()[0]
  : initializeApp({ projectId: firebaseConfig.projectId });
const adminAuth = getAuth(adminApp);

interface ConnectedClient {
  ws: WebSocket;
  uid: string;
  email: string;
  name: string;
  role: 'user' | 'admin';
  connectedAt: string;
  lastHeartbeat: number;
  trackingAlertId?: string;
}

interface ActiveTrackSession {
  alertId: string;
  token: string;
  userId: string;
  userName: string;
  userCode: string;
  status: string;
  latitude: number;
  longitude: number;
  accuracy?: number;
  googleMapsUrl: string;
  batteryLevel?: number;
  batteryCharging?: boolean;
  activatedAt: string;
  updatedAt: string;
  points: Array<{ latitude: number; longitude: number; accuracy?: number; capturedAt: string }>;
}

const clients = new Map<WebSocket, ConnectedClient>();
const activeTrackSessions = new Map<string, ActiveTrackSession>();

function getSmsProvider(): 'twilio' | 'fast2sms' | 'none' {
  if (
    process.env.TWILIO_ACCOUNT_SID &&
    process.env.TWILIO_AUTH_TOKEN &&
    process.env.TWILIO_FROM_NUMBER
  ) {
    return 'twilio';
  }
  if (process.env.FAST2SMS_API_KEY) {
    return 'fast2sms';
  }
  return 'none';
}

function sendJson(ws: WebSocket, payload: Record<string, unknown>) {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function broadcastToAdmins(payload: Record<string, unknown>) {
  for (const client of clients.values()) {
    if (client.role === 'admin') {
      sendJson(client.ws, payload);
    }
  }
}

function broadcastToUser(uid: string, payload: Record<string, unknown>) {
  for (const client of clients.values()) {
    if (client.uid === uid) {
      sendJson(client.ws, payload);
    }
  }
}

function broadcastToTrackers(alertId: string, payload: Record<string, unknown>) {
  for (const client of clients.values()) {
    if (client.trackingAlertId === alertId) {
      sendJson(client.ws, payload);
    }
  }
}

function getOnlineUserSnapshot() {
  const users = new Map<string, { uid: string; email: string; name: string; role: string; connectedAt: string }>();
  for (const client of clients.values()) {
    if (client.uid && client.uid !== 'tracker') {
      users.set(client.uid, {
        uid: client.uid,
        email: client.email,
        name: client.name,
        role: client.role,
        connectedAt: client.connectedAt,
      });
    }
  }
  return Array.from(users.values());
}

async function verifyBearerToken(req: express.Request): Promise<{ uid: string; email: string; name: string; emailVerified: boolean } | null> {
  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice(7).trim();
  if (!token) return null;
  try {
    const decoded = await adminAuth.verifyIdToken(token);
    return {
      uid: decoded.uid,
      email: decoded.email || '',
      name: (decoded.name as string) || decoded.email || 'PinkShield User',
      emailVerified: Boolean(decoded.email_verified),
    };
  } catch {
    return null;
  }
}

function normalizePhone(raw: string): string {
  return raw.replace(/[\s\-()]/g, '');
}

async function sendViaTwilio(to: string, body: string): Promise<{ status: 'sent' | 'failed'; sid?: string; error?: string }> {
  const accountSid = process.env.TWILIO_ACCOUNT_SID!;
  const authToken = process.env.TWILIO_AUTH_TOKEN!;
  const from = process.env.TWILIO_FROM_NUMBER!;

  const url = `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(accountSid)}/Messages.json`;
  const params = new URLSearchParams({ To: to, From: from, Body: body });
  const basicAuth = Buffer.from(`${accountSid}:${authToken}`).toString('base64');

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${basicAuth}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: params.toString(),
  });

  const data = (await response.json()) as { sid?: string; message?: string; code?: number };
  if (!response.ok) {
    return {
      status: 'failed',
      error: data.message || `Twilio error (${response.status})`,
    };
  }
  return { status: 'sent', sid: data.sid };
}

async function sendViaFast2Sms(to: string, body: string): Promise<{ status: 'sent' | 'failed'; sid?: string; error?: string }> {
  const apiKey = process.env.FAST2SMS_API_KEY!;
  const digits = to.replace(/\D/g, '').slice(-10);
  const response = await fetch('https://www.fast2sms.com/dev/bulkV2', {
    method: 'POST',
    headers: {
      authorization: apiKey,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      route: 'q',
      message: body,
      language: 'english',
      numbers: digits,
    }),
  });

  const data = (await response.json()) as { return?: boolean; request_id?: string; message?: string | string[] };
  if (!response.ok || data.return === false) {
    const msg = Array.isArray(data.message) ? data.message.join(', ') : data.message;
    return {
      status: 'failed',
      error: msg || `Fast2SMS error (${response.status})`,
    };
  }
  return { status: 'sent', sid: data.request_id };
}

async function createServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '512kb' }));

  // Gateway capability check (no secret values exposed)
  app.get('/api/health/config', (_req, res) => {
    const provider = getSmsProvider();
    res.json({
      smsConfigured: provider !== 'none',
      smsProvider: provider,
      onlineCount: getOnlineUserSnapshot().length,
    });
  });

  // Real SMS Gateway delivery endpoint (requires Firebase Auth Bearer token)
  app.post('/api/sms/send', async (req, res) => {
    const caller = await verifyBearerToken(req);
    if (!caller) {
      return res.status(401).json({ error: 'Authentication required to send emergency SMS.' });
    }

    const { recipients, message } = req.body as {
      recipients?: Array<{ contactId?: string; name: string; phone: string }>;
      message?: string;
    };

    if (!Array.isArray(recipients) || recipients.length === 0 || recipients.length > 20) {
      return res.status(400).json({ error: 'Provide between 1 and 20 valid recipients.' });
    }
    if (typeof message !== 'string' || message.trim().length < 5 || message.length > 600) {
      return res.status(400).json({ error: 'Message body must be between 5 and 600 characters.' });
    }

    const cleanMessage = message.trim();
    const provider = getSmsProvider();

    if (provider === 'none') {
      const results = recipients.map((r) => ({
        contactId: typeof r.contactId === 'string' ? r.contactId : '',
        name: String(r.name || 'Contact').slice(0, 100),
        phone: String(r.phone || '').slice(0, 24),
        status: 'unconfigured' as const,
        provider: 'none',
        errorMessage: 'SMS gateway not configured. Add TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, and TWILIO_FROM_NUMBER (or FAST2SMS_API_KEY) in Settings -> Secrets.',
      }));
      return res.status(200).json({
        smsStatus: 'unconfigured',
        provider: 'none',
        sentCount: 0,
        totalCount: results.length,
        results,
      });
    }

    const results = [];
    let sentCount = 0;

    for (const recipient of recipients) {
      const name = String(recipient.name || 'Contact').slice(0, 100);
      const rawPhone = String(recipient.phone || '').trim();
      const contactId = typeof recipient.contactId === 'string' ? recipient.contactId : '';

      if (!PHONE_REGEX.test(rawPhone)) {
        results.push({
          contactId,
          name,
          phone: rawPhone.slice(0, 24),
          status: 'failed' as const,
          provider,
          errorMessage: 'Invalid phone number format.',
        });
        continue;
      }

      const normalized = normalizePhone(rawPhone);
      try {
        const outcome =
          provider === 'twilio'
            ? await sendViaTwilio(normalized, cleanMessage)
            : await sendViaFast2Sms(normalized, cleanMessage);

        if (outcome.status === 'sent') {
          sentCount += 1;
        }

        results.push({
          contactId,
          name,
          phone: rawPhone,
          status: outcome.status,
          provider,
          providerSid: outcome.sid || '',
          errorMessage: outcome.error || '',
        });
      } catch (err) {
        results.push({
          contactId,
          name,
          phone: rawPhone,
          status: 'failed' as const,
          provider,
          errorMessage: err instanceof Error ? err.message.slice(0, 200) : 'Network failure while sending SMS.',
        });
      }
    }

    const smsStatus =
      sentCount === results.length ? 'sent' : sentCount > 0 ? 'partial' : 'failed';

    return res.status(200).json({
      smsStatus,
      provider,
      sentCount,
      totalCount: results.length,
      results,
    });
  });

  // Register or refresh an active live-tracking session (strictly while SOS is active)
  app.post('/api/sos/track/register', async (req, res) => {
    const caller = await verifyBearerToken(req);
    if (!caller) {
      return res.status(401).json({ error: 'Authentication required.' });
    }

    const {
      alertId,
      token,
      userName,
      userCode,
      status,
      latitude,
      longitude,
      accuracy,
      googleMapsUrl,
      batteryLevel,
      batteryCharging,
      activatedAt,
    } = req.body as Partial<ActiveTrackSession>;

    if (!alertId || !token || typeof latitude !== 'number' || typeof longitude !== 'number') {
      return res.status(400).json({ error: 'Invalid tracking session payload.' });
    }

    const now = new Date().toISOString();
    const existingSession = activeTrackSessions.get(alertId);

    if (existingSession && existingSession.userId !== caller.uid) {
      return res.status(403).json({ error: 'Forbidden.' });
    }

    const point = { latitude, longitude, accuracy, capturedAt: now };
    const session: ActiveTrackSession = existingSession
      ? {
          ...existingSession,
          status: status || existingSession.status,
          latitude,
          longitude,
          accuracy,
          googleMapsUrl: googleMapsUrl || existingSession.googleMapsUrl,
          batteryLevel,
          batteryCharging,
          updatedAt: now,
          points: [...existingSession.points.slice(-199), point],
        }
      : {
          alertId,
          token,
          userId: caller.uid,
          userName: String(userName || caller.name).slice(0, 120),
          userCode: String(userCode || 'PS-USER').slice(0, 24),
          status: status || 'active',
          latitude,
          longitude,
          accuracy,
          googleMapsUrl: String(googleMapsUrl || `https://www.google.com/maps?q=${latitude},${longitude}`).slice(0, 300),
          batteryLevel,
          batteryCharging,
          activatedAt: activatedAt || now,
          updatedAt: now,
          points: [point],
        };

    activeTrackSessions.set(alertId, session);

    const payload = {
      type: existingSession ? 'sos:location' : 'sos:activated',
      alertId,
      userId: caller.uid,
      userName: session.userName,
      userCode: session.userCode,
      status: session.status,
      latitude: session.latitude,
      longitude: session.longitude,
      accuracy: session.accuracy,
      googleMapsUrl: session.googleMapsUrl,
      batteryLevel: session.batteryLevel,
      batteryCharging: session.batteryCharging,
      activatedAt: session.activatedAt,
      updatedAt: session.updatedAt,
    };

    broadcastToAdmins(payload);
    broadcastToTrackers(alertId, payload);

    return res.json({ ok: true });
  });

  // End an active live-tracking session (stops public tracking immediately)
  app.post('/api/sos/track/end', async (req, res) => {
    const caller = await verifyBearerToken(req);
    if (!caller) {
      return res.status(401).json({ error: 'Authentication required.' });
    }
    const { alertId, status } = req.body as { alertId?: string; status?: string };
    if (!alertId) {
      return res.status(400).json({ error: 'Missing alertId.' });
    }
    const session = activeTrackSessions.get(alertId);
    if (session && session.userId !== caller.uid && caller.email !== BOOTSTRAP_ADMIN_EMAIL) {
      return res.status(403).json({ error: 'Forbidden.' });
    }
    if (session) {
      const payload = {
        type: 'sos:resolved',
        alertId,
        status: status || 'resolved',
        updatedAt: new Date().toISOString(),
      };
      broadcastToAdmins(payload);
      broadcastToTrackers(alertId, payload);
      broadcastToUser(session.userId, payload);
      activeTrackSessions.delete(alertId);
    }
    return res.json({ ok: true });
  });

  // Public tokenized live-tracking endpoint (ONLY works while emergency session is active)
  app.get('/api/track/:alertId', (req, res) => {
    const alertId = req.params.alertId;
    const token = String(req.query.token || '');
    const session = activeTrackSessions.get(alertId);

    if (!session || !token || session.token !== token) {
      return res.status(404).json({ error: 'This live tracking session has ended or the link is invalid.' });
    }

    return res.json({
      alertId: session.alertId,
      userName: session.userName,
      userCode: session.userCode,
      status: session.status,
      latitude: session.latitude,
      longitude: session.longitude,
      accuracy: session.accuracy,
      googleMapsUrl: session.googleMapsUrl,
      batteryLevel: session.batteryLevel,
      batteryCharging: session.batteryCharging,
      activatedAt: session.activatedAt,
      updatedAt: session.updatedAt,
      points: session.points,
    });
  });

  // Real-time event relay endpoint (verified auth)
  app.post('/api/events/notify', async (req, res) => {
    const caller = await verifyBearerToken(req);
    if (!caller) {
      return res.status(401).json({ error: 'Authentication required.' });
    }
    const { type, targetUserId, alertId, title, message, status } = req.body as {
      type?: string;
      targetUserId?: string;
      alertId?: string;
      title?: string;
      message?: string;
      status?: string;
    };
    const safeType = String(type || 'notification:new');
    const eventPayload = {
      type: safeType,
      alertId: alertId ? String(alertId).slice(0, 128) : undefined,
      title: title ? String(title).slice(0, 120) : undefined,
      message: message ? String(message).slice(0, 400) : undefined,
      status: status ? String(status).slice(0, 32) : undefined,
      fromUid: caller.uid,
      fromName: caller.name,
      timestamp: new Date().toISOString(),
    };

    if (safeType === 'sos:status' && targetUserId) {
      const isAuthorized =
        caller.uid === targetUserId ||
        (caller.email === BOOTSTRAP_ADMIN_EMAIL && caller.emailVerified);
      if (!isAuthorized) {
        return res.status(403).json({ error: 'Not authorized to broadcast status updates for this user.' });
      }
      broadcastToUser(targetUserId, eventPayload);
      broadcastToAdmins(eventPayload);
      if (alertId) broadcastToTrackers(alertId, eventPayload);
    } else {
      broadcastToAdmins(eventPayload);
    }

    return res.json({ ok: true });
  });

  // Mount Vite middleware in dev, static dist/ in production
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.get('*', (req, res) => {
        if (req.path.startsWith('/api/')) {
          return res.status(404).json({ error: 'API route not found.' });
        }
        return res.sendFile(path.join(distPath, 'index.html'));
      });
    }
  }

  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws' });

  wss.on('connection', (ws) => {
    const tempTimeout = setTimeout(() => {
      if (!clients.has(ws)) {
        ws.close(4001, 'Authentication timeout');
      }
    }, 15000);

    ws.on('message', async (raw) => {
      try {
        const msg = JSON.parse(raw.toString()) as {
          type?: string;
          token?: string;
          isAdminClaim?: boolean;
          alertId?: string;
          trackToken?: string;
        };

        if (msg.type === 'track' && msg.alertId && msg.trackToken) {
          const session = activeTrackSessions.get(msg.alertId);
          if (!session || session.token !== msg.trackToken) {
            sendJson(ws, { type: 'track:ended', alertId: msg.alertId });
            return;
          }
          clearTimeout(tempTimeout);
          clients.set(ws, {
            ws,
            uid: 'tracker',
            email: '',
            name: 'Trusted Contact',
            role: 'user',
            connectedAt: new Date().toISOString(),
            lastHeartbeat: Date.now(),
            trackingAlertId: msg.alertId,
          });
          sendJson(ws, {
            type: 'track:init',
            session: {
              alertId: session.alertId,
              userName: session.userName,
              userCode: session.userCode,
              status: session.status,
              latitude: session.latitude,
              longitude: session.longitude,
              accuracy: session.accuracy,
              googleMapsUrl: session.googleMapsUrl,
              batteryLevel: session.batteryLevel,
              batteryCharging: session.batteryCharging,
              activatedAt: session.activatedAt,
              updatedAt: session.updatedAt,
              points: session.points,
            },
          });
          return;
        }

        if (msg.type === 'auth' && msg.token) {
          const decoded = await adminAuth.verifyIdToken(msg.token);
          clearTimeout(tempTimeout);
          const isAdminRole =
            decoded.email === BOOTSTRAP_ADMIN_EMAIL && Boolean(decoded.email_verified);

          const clientInfo: ConnectedClient = {
            ws,
            uid: decoded.uid,
            email: decoded.email || '',
            name: (decoded.name as string) || decoded.email || 'User',
            role: isAdminRole ? 'admin' : 'user',
            connectedAt: new Date().toISOString(),
            lastHeartbeat: Date.now(),
          };
          clients.set(ws, clientInfo);

          sendJson(ws, {
            type: 'auth:ok',
            uid: clientInfo.uid,
            role: clientInfo.role,
            onlineUsers: clientInfo.role === 'admin' ? getOnlineUserSnapshot() : undefined,
          });

          broadcastToAdmins({
            type: 'presence:update',
            onlineUsers: getOnlineUserSnapshot(),
          });
          return;
        }

        if (msg.type === 'ping') {
          const existing = clients.get(ws);
          if (existing) {
            existing.lastHeartbeat = Date.now();
            sendJson(ws, { type: 'pong', ts: Date.now() });
          }
          return;
        }
      } catch {
        sendJson(ws, { type: 'error', message: 'Invalid socket message or expired token.' });
      }
    });

    ws.on('close', () => {
      clearTimeout(tempTimeout);
      const removed = clients.get(ws);
      clients.delete(ws);
      if (removed && removed.uid !== 'tracker') {
        broadcastToAdmins({
          type: 'presence:update',
          onlineUsers: getOnlineUserSnapshot(),
        });
      }
    });
  });

  // Periodic stale heartbeat cleanup
  setInterval(() => {
    const now = Date.now();
    let changed = false;
    for (const [ws, client] of clients.entries()) {
      if (now - client.lastHeartbeat > 90000) {
        ws.terminate();
        clients.delete(ws);
        if (client.uid !== 'tracker') changed = true;
      }
    }
    if (changed) {
      broadcastToAdmins({
        type: 'presence:update',
        onlineUsers: getOnlineUserSnapshot(),
      });
    }
  }, 30000);

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`PinkShield server listening on http://localhost:${PORT}`);
  });
}

createServer().catch((err) => {
  console.error('Failed to start PinkShield server:', err);
  process.exit(1);
});
