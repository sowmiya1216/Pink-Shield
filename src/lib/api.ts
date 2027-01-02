import { auth } from './firebase';
import type { SmsGatewayConfig, TrackSessionSnapshot } from '../types';

async function getAuthHeaders(): Promise<Record<string, string>> {
  const user = auth.currentUser;
  if (!user) return { 'Content-Type': 'application/json' };
  const token = await user.getIdToken();
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
  };
}

export async function fetchGatewayConfig(): Promise<SmsGatewayConfig> {
  try {
    const res = await fetch('/api/health/config');
    if (!res.ok) return { smsConfigured: false, smsProvider: 'none' };
    return (await res.json()) as SmsGatewayConfig;
  } catch {
    return { smsConfigured: false, smsProvider: 'none' };
  }
}

export interface SmsDispatchResult {
  smsStatus: 'sent' | 'partial' | 'failed' | 'unconfigured';
  provider: string;
  sentCount: number;
  totalCount: number;
  results: Array<{
    contactId: string;
    name: string;
    phone: string;
    status: 'sent' | 'failed' | 'unconfigured';
    provider: string;
    providerSid?: string;
    errorMessage?: string;
  }>;
}

export async function sendEmergencySms(
  recipients: Array<{ contactId?: string; name: string; phone: string }>,
  message: string,
): Promise<SmsDispatchResult> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/sms/send', {
    method: 'POST',
    headers,
    body: JSON.stringify({ recipients, message }),
  });
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(data.error || 'Failed to contact SMS gateway.');
  }
  return (await res.json()) as SmsDispatchResult;
}

export async function registerLiveTrackUpdate(payload: {
  alertId: string;
  token: string;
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
}): Promise<void> {
  try {
    const headers = await getAuthHeaders();
    await fetch('/api/sos/track/register', {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    });
  } catch {
    // Non-fatal network error; Firestore listener still updates
  }
}

export async function endLiveTrackSession(alertId: string, status: string): Promise<void> {
  try {
    const headers = await getAuthHeaders();
    await fetch('/api/sos/track/end', {
      method: 'POST',
      headers,
      body: JSON.stringify({ alertId, status }),
    });
  } catch {
    // Non-fatal
  }
}

export async function notifyRealtimeEvent(payload: {
  type: 'sos:status' | 'notification:new';
  targetUserId?: string;
  alertId?: string;
  title?: string;
  message?: string;
  status?: string;
}): Promise<void> {
  try {
    const headers = await getAuthHeaders();
    await fetch('/api/events/notify', {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    });
  } catch {
    // Non-fatal
  }
}

export async function fetchTrackSession(
  alertId: string,
  token: string,
): Promise<TrackSessionSnapshot> {
  const res = await fetch(
    `/api/track/${encodeURIComponent(alertId)}?token=${encodeURIComponent(token)}`,
  );
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(data.error || 'Live tracking session unavailable.');
  }
  return (await res.json()) as TrackSessionSnapshot;
}

export function getWebSocketUrl(): string {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${window.location.host}/ws`;
}
