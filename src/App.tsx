import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, sendEmailVerification, signOut, type User } from 'firebase/auth';
import {
  addDoc,
  collection,
  doc,
  getDoc,
  onSnapshot,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { Ban, Loader2, MailCheck, RefreshCw, ShieldAlert } from 'lucide-react';
import {
  auth,
  BOOTSTRAP_ADMIN_EMAIL,
  db,
  handleFirestoreError,
  OperationType,
} from './lib/firebase';
import { fetchGatewayConfig, getWebSocketUrl } from './lib/api';
import { generateUserCode } from './lib/safety';
import type { SmsGatewayConfig, UserProfile } from './types';
import { AuthScreen } from './components/AuthScreen';
import { ErrorBoundary } from './components/ErrorBoundary';
import { LiveTrackingPage } from './components/LiveTrackingPage';
import { UserPortal } from './components/UserPortal';
import { AdminPortal } from './components/AdminPortal';

function PinkShieldApp() {
  // Check URL for public emergency live-tracking link (?track=<alertId>&token=<token>)
  const trackParams = useMemo(() => {
    if (typeof window === 'undefined') return null;
    const params = new URLSearchParams(window.location.search);
    const alertId = params.get('track');
    const token = params.get('token');
    if (alertId && token) return { alertId, token };
    return null;
  }, []);

  const [showTracking, setShowTracking] = useState(Boolean(trackParams));
  const [authReady, setAuthReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [portalMode, setPortalMode] = useState<'user' | 'admin'>('user');
  const [profileLoading, setProfileLoading] = useState(false);
  const [authInitError, setAuthInitError] = useState<string | null>(null);
  const [verificationNotice, setVerificationNotice] = useState<string | null>(null);

  const [gatewayConfig, setGatewayConfig] = useState<SmsGatewayConfig>({
    smsConfigured: false,
    smsProvider: 'none',
  });
  const [wsConnected, setWsConnected] = useState(false);
  const [onlineUids, setOnlineUids] = useState<string[]>([]);
  const [lastWsEvent, setLastWsEvent] = useState<{
    type: string;
    alertId?: string;
    title?: string;
    message?: string;
    ts: number;
  } | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const loggedSessionUidRef = useRef<string | null>(null);

  // Check SMS gateway capability on mount
  useEffect(() => {
    void fetchGatewayConfig().then(setGatewayConfig);
  }, []);

  // Auth listener
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (user) => {
      setFirebaseUser(user);
      setAuthReady(true);
      if (!user) {
        setProfile(null);
        setIsAdmin(false);
        setAuthInitError(null);
        loggedSessionUidRef.current = null;
      }
    });
    return unsub;
  }, []);

  // Provision / sync user profile and admin check in Firestore once verified
  useEffect(() => {
    if (!authReady || !firebaseUser) return;
    if (!firebaseUser.emailVerified) {
      setProfile(null);
      setProfileLoading(false);
      return;
    }

    let cancelled = false;
    setProfileLoading(true);
    setAuthInitError(null);

    const bootstrapUser = async () => {
      const uid = firebaseUser.uid;
      const email = (firebaseUser.email || '').toLowerCase();
      const isBootstrapAdmin = email === BOOTSTRAP_ADMIN_EMAIL;
      const nowIso = new Date().toISOString();

      try {
        // Ensure bootstrap admin roster document exists
        if (isBootstrapAdmin) {
          const adminRef = doc(db, 'admins', uid);
          const adminSnap = await getDoc(adminRef);
          if (!adminSnap.exists()) {
            await setDoc(adminRef, {
              uid,
              email: firebaseUser.email || BOOTSTRAP_ADMIN_EMAIL,
              fullName: firebaseUser.displayName || 'Super Admin',
              createdAt: nowIso,
            });
          }
        }

        // Check if current user is an authorized admin
        const adminCheckSnap = await getDoc(doc(db, 'admins', uid));
        const hasAdminRecord = adminCheckSnap.exists() || isBootstrapAdmin;
        if (!cancelled) {
          setIsAdmin(hasAdminRecord);
        }

        // Create or refresh user profile
        const userRef = doc(db, 'users', uid);
        const userSnap = await getDoc(userRef);

        let userCode = generateUserCode();
        let isNewUser = false;

        if (!userSnap.exists()) {
          isNewUser = true;
          const newProfile: UserProfile = {
            uid,
            userCode,
            fullName: (firebaseUser.displayName || email.split('@')[0] || 'PinkShield User').slice(0, 120),
            email: firebaseUser.email || '',
            phone: '',
            role: isBootstrapAdmin ? 'admin' : 'user',
            status: 'active',
            isOnline: true,
            locationConsent: false,
            safetyStatus: 'safe',
            registeredAt: nowIso,
            lastLoginAt: nowIso,
            lastSeenAt: nowIso,
            updatedAt: nowIso,
          };
          await setDoc(userRef, newProfile);
        } else {
          const existing = userSnap.data() as UserProfile;
          userCode = existing.userCode;
          await updateDoc(userRef, {
            isOnline: true,
            lastLoginAt: nowIso,
            lastSeenAt: nowIso,
            updatedAt: nowIso,
          });
        }

        // Log authentication event once per session
        if (loggedSessionUidRef.current !== uid) {
          loggedSessionUidRef.current = uid;
          await addDoc(collection(db, 'login_activity'), {
            userId: uid,
            userCode,
            userEmail: firebaseUser.email || '',
            userName: firebaseUser.displayName || email.split('@')[0] || 'User',
            eventType: isNewUser ? 'register' : 'login',
            provider: firebaseUser.providerData[0]?.providerId || 'firebase',
            userAgent: typeof navigator !== 'undefined' ? navigator.userAgent.slice(0, 220) : '',
            timestamp: nowIso,
          }).catch(() => {});
        }
      } catch (err) {
        if (!cancelled) {
          setAuthInitError(
            err instanceof Error ? err.message : 'Unable to initialize your profile.',
          );
        }
        handleFirestoreError(err, OperationType.WRITE, `users/${uid}`);
      } finally {
        if (!cancelled) setProfileLoading(false);
      }
    };

    void bootstrapUser();

    // Subscribe to live profile document updates (status/block/role changes reflect immediately)
    const unsubProfile = onSnapshot(
      doc(db, 'users', firebaseUser.uid),
      (snap) => {
        if (snap.exists()) {
          setProfile(snap.data() as UserProfile);
        }
      },
      (err) => {
        console.error('Profile listener error:', err);
      },
    );

    return () => {
      cancelled = true;
      unsubProfile();
    };
  }, [authReady, firebaseUser]);

  // Periodic authenticated heartbeat for online status
  useEffect(() => {
    if (!firebaseUser || !firebaseUser.emailVerified || !profile) return;

    const sendHeartbeat = () => {
      const nowIso = new Date().toISOString();
      void updateDoc(doc(db, 'users', firebaseUser.uid), {
        isOnline: true,
        lastSeenAt: nowIso,
        updatedAt: nowIso,
      }).catch(() => {});
    };

    const interval = window.setInterval(sendHeartbeat, 45000);
    return () => window.clearInterval(interval);
  }, [firebaseUser, profile]);

  // Real-time WebSocket connection for instant presence & emergency notifications
  useEffect(() => {
    if (!firebaseUser || !firebaseUser.emailVerified || !profile) return;

    let closed = false;
    let reconnectTimer: number | null = null;
    let pingTimer: number | null = null;

    const connect = async () => {
      try {
        const token = await firebaseUser.getIdToken();
        if (closed) return;

        const ws = new WebSocket(getWebSocketUrl());
        wsRef.current = ws;

        ws.onopen = () => {
          ws.send(
            JSON.stringify({
              type: 'auth',
              token,
              isAdminClaim: isAdmin,
            }),
          );
          pingTimer = window.setInterval(() => {
            if (ws.readyState === WebSocket.OPEN) {
              ws.send(JSON.stringify({ type: 'ping' }));
            }
          }, 25000);
        };

        ws.onmessage = (event) => {
          try {
            const msg = JSON.parse(event.data) as {
              type?: string;
              onlineUsers?: Array<{ uid: string }>;
              alertId?: string;
              title?: string;
              message?: string;
            };
            if (msg.type === 'auth:ok') {
              setWsConnected(true);
              if (Array.isArray(msg.onlineUsers)) {
                setOnlineUids(msg.onlineUsers.map((u) => u.uid));
              }
            } else if (msg.type === 'presence:update' && Array.isArray(msg.onlineUsers)) {
              setOnlineUids(msg.onlineUsers.map((u) => u.uid));
            } else if (msg.type && msg.type !== 'pong') {
              setLastWsEvent({
                type: msg.type,
                alertId: msg.alertId,
                title: msg.title,
                message: msg.message,
                ts: Date.now(),
              });
            }
          } catch {
            // ignore malformed socket frame
          }
        };

        ws.onclose = () => {
          setWsConnected(false);
          if (pingTimer !== null) {
            window.clearInterval(pingTimer);
            pingTimer = null;
          }
          if (!closed) {
            reconnectTimer = window.setTimeout(() => void connect(), 4000);
          }
        };
      } catch {
        setWsConnected(false);
      }
    };

    void connect();

    return () => {
      closed = true;
      if (pingTimer !== null) window.clearInterval(pingTimer);
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      wsRef.current?.close();
      wsRef.current = null;
      setWsConnected(false);
    };
  }, [firebaseUser, isAdmin, profile?.uid]);

  const handleSignOut = useCallback(async () => {
    if (firebaseUser) {
      const nowIso = new Date().toISOString();
      try {
        await updateDoc(doc(db, 'users', firebaseUser.uid), {
          isOnline: false,
          lastSeenAt: nowIso,
          updatedAt: nowIso,
        });
        await addDoc(collection(db, 'login_activity'), {
          userId: firebaseUser.uid,
          userCode: profile?.userCode || '',
          userEmail: firebaseUser.email || '',
          userName: profile?.fullName || firebaseUser.displayName || '',
          eventType: 'logout',
          provider: firebaseUser.providerData[0]?.providerId || 'firebase',
          timestamp: nowIso,
        });
      } catch {
        // Non-blocking logout audit
      }
    }
    wsRef.current?.close();
    await signOut(auth);
  }, [firebaseUser, profile]);

  const handleResendVerification = async () => {
    if (!firebaseUser) return;
    try {
      await sendEmailVerification(firebaseUser);
      setVerificationNotice('Verification email sent. Check your inbox and spam folder.');
    } catch {
      setVerificationNotice('Please wait a moment before requesting another verification email.');
    }
  };

  const handleRefreshVerification = async () => {
    if (!firebaseUser) return;
    await firebaseUser.reload();
    if (auth.currentUser?.emailVerified) {
      setFirebaseUser(auth.currentUser);
      // Force effect re-run
      window.location.reload();
    } else {
      setVerificationNotice('Your email is not verified yet. Please click the link sent to your inbox.');
    }
  };

  // Public Live Tracking Viewer route
  if (showTracking && trackParams) {
    return (
      <LiveTrackingPage
        alertId={trackParams.alertId}
        token={trackParams.token}
        onExit={() => {
          setShowTracking(false);
          window.history.replaceState({}, '', '/');
        }}
      />
    );
  }

  // Initial auth loading
  if (!authReady) {
    return (
      <div className="min-h-screen bg-[#FDF8FA] flex flex-col items-center justify-center p-6">
        <Loader2 className="w-8 h-8 text-[#BE185D] animate-spin mb-3" />
        <p className="text-sm font-medium text-[#6B4C5B]">Starting PinkShield...</p>
      </div>
    );
  }

  // Unauthenticated view
  if (!firebaseUser) {
    return <AuthScreen portalMode={portalMode} onChangePortalMode={setPortalMode} />;
  }

  // Email verification gate for Email/Password signups
  if (!firebaseUser.emailVerified) {
    return (
      <div className="min-h-screen bg-[#FDF8FA] flex items-center justify-center p-6">
        <div className="w-full max-w-md bg-white border border-[#F2DCE5] rounded-2xl p-8 text-center space-y-5">
          <div className="w-14 h-14 mx-auto rounded-2xl bg-[#FCE7F3] text-[#BE185D] flex items-center justify-center">
            <MailCheck className="w-7 h-7" />
          </div>
          <div>
            <h1 className="font-display text-2xl font-bold text-[#1E1118]">Verify Your Email</h1>
            <p className="text-sm text-[#6B4C5B] mt-2">
              To protect your safety data and contacts, please verify{' '}
              <strong className="text-[#1E1118]">{firebaseUser.email}</strong> before continuing.
            </p>
          </div>
          {verificationNotice && (
            <p className="text-xs text-[#9D174D] bg-[#FAF0F4] border border-[#F2DCE5] rounded-xl px-3.5 py-2.5">
              {verificationNotice}
            </p>
          )}
          <div className="flex flex-col gap-2.5">
            <button
              type="button"
              onClick={() => void handleRefreshVerification()}
              className="w-full py-2.5 px-4 rounded-xl bg-[#BE185D] hover:bg-[#9D174D] text-white text-sm font-semibold flex items-center justify-center gap-2"
            >
              <RefreshCw className="w-4 h-4" />
              I Have Verified — Continue
            </button>
            <button
              type="button"
              onClick={() => void handleResendVerification()}
              className="w-full py-2.5 px-4 rounded-xl border border-[#F2DCE5] text-[#6B4C5B] hover:bg-[#FAF0F4] text-sm font-semibold"
            >
              Resend Verification Email
            </button>
            <button
              type="button"
              onClick={() => void handleSignOut()}
              className="text-xs font-semibold text-[#6B4C5B] hover:text-[#DC2626] mt-1"
            >
              Sign out
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Loading profile
  if (profileLoading || (!profile && !authInitError)) {
    return (
      <div className="min-h-screen bg-[#FDF8FA] flex flex-col items-center justify-center p-6">
        <Loader2 className="w-8 h-8 text-[#BE185D] animate-spin mb-3" />
        <p className="text-sm font-medium text-[#6B4C5B]">Loading your safety workspace...</p>
      </div>
    );
  }

  if (!profile) {
    return (
      <div className="min-h-screen bg-[#FDF8FA] flex items-center justify-center p-6">
        <div className="w-full max-w-md bg-white border border-[#F2DCE5] rounded-2xl p-8 text-center space-y-4">
          <ShieldAlert className="w-10 h-10 text-[#DC2626] mx-auto" />
          <h1 className="font-display text-xl font-bold text-[#1E1118]">Unable to Load Profile</h1>
          <p className="text-xs text-[#6B4C5B] break-words">{authInitError}</p>
          <button
            type="button"
            onClick={() => void handleSignOut()}
            className="px-5 py-2.5 rounded-xl bg-[#BE185D] text-white text-sm font-semibold"
          >
            Sign Out & Try Again
          </button>
        </div>
      </div>
    );
  }

  // Blocked account gate
  if (profile.status === 'blocked') {
    return (
      <div className="min-h-screen bg-[#FDF8FA] flex items-center justify-center p-6">
        <div className="w-full max-w-md bg-white border border-[#FECACA] rounded-2xl p-8 text-center space-y-4">
          <div className="w-14 h-14 mx-auto rounded-2xl bg-[#FEF2F2] text-[#DC2626] flex items-center justify-center">
            <Ban className="w-7 h-7" />
          </div>
          <h1 className="font-display text-2xl font-bold text-[#1E1118]">Account Suspended</h1>
          <p className="text-sm text-[#6B4C5B]">
            Your PinkShield account ({profile.userCode}) has been blocked by a Super Administrator.
            Please contact support if you believe this is an error.
          </p>
          <button
            type="button"
            onClick={() => void handleSignOut()}
            className="px-5 py-2.5 rounded-xl bg-[#BE185D] hover:bg-[#9D174D] text-white text-sm font-semibold"
          >
            Sign Out
          </button>
        </div>
      </div>
    );
  }

  // Super Admin Portal access check (RBAC)
  if (portalMode === 'admin') {
    if (!isAdmin) {
      return (
        <div className="min-h-screen bg-[#FDF8FA] flex items-center justify-center p-6">
          <div className="w-full max-w-md bg-white border border-[#F2DCE5] rounded-2xl p-8 text-center space-y-5">
            <div className="w-14 h-14 mx-auto rounded-2xl bg-[#FCE7F3] text-[#BE185D] flex items-center justify-center">
              <ShieldAlert className="w-7 h-7" />
            </div>
            <div>
              <h1 className="font-display text-2xl font-bold text-[#1E1118]">
                Admin Access Restricted
              </h1>
              <p className="text-sm text-[#6B4C5B] mt-2">
                Your account ({profile.email}) does not have Super Administrator privileges.
                Continue to the User Safety Portal instead.
              </p>
            </div>
            <div className="flex flex-col gap-2.5">
              <button
                type="button"
                onClick={() => setPortalMode('user')}
                className="w-full py-2.5 px-4 rounded-xl bg-[#BE185D] hover:bg-[#9D174D] text-white text-sm font-semibold"
              >
                Open User Portal
              </button>
              <button
                type="button"
                onClick={() => void handleSignOut()}
                className="w-full py-2.5 px-4 rounded-xl border border-[#F2DCE5] text-[#6B4C5B] hover:bg-[#FAF0F4] text-sm font-semibold"
              >
                Sign Out
              </button>
            </div>
          </div>
        </div>
      );
    }

    return (
      <AdminPortal
        adminProfile={profile}
        onlineUids={onlineUids}
        wsConnected={wsConnected}
        gatewayConfig={gatewayConfig}
        lastWsEvent={lastWsEvent}
        onSwitchToUser={() => setPortalMode('user')}
        onSignOut={() => void handleSignOut()}
      />
    );
  }

  return (
    <UserPortal
      profile={profile}
      isAdmin={isAdmin}
      gatewayConfig={gatewayConfig}
      wsConnected={wsConnected}
      onSwitchToAdmin={isAdmin ? () => setPortalMode('admin') : undefined}
      onSignOut={() => void handleSignOut()}
    />
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <PinkShieldApp />
    </ErrorBoundary>
  );
}
