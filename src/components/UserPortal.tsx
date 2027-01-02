import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  addDoc,
  collection,
  doc,
  limit,
  onSnapshot,
  query,
  updateDoc,
  where,
} from 'firebase/firestore';
import { sendPasswordResetEmail } from 'firebase/auth';
import {
  AlertTriangle,
  Battery,
  BatteryCharging,
  Bell,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  History,
  LayoutDashboard,
  LogOut,
  MapPin,
  MessageSquare,
  Mic,
  MicOff,
  Phone,
  PhoneCall,
  RefreshCw,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Timer,
  User as UserIcon,
  Users,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { auth, db, handleFirestoreError, OperationType } from '../lib/firebase';
import { alarmEngine } from '../lib/alarm';
import {
  endLiveTrackSession,
  notifyRealtimeEvent,
  registerLiveTrackUpdate,
  sendEmergencySms,
} from '../lib/api';
import {
  buildEmergencySmsText,
  buildGoogleMapsUrl,
  buildLiveTrackingUrl,
  buildNativeSmsUri,
  EMERGENCY_HELPLINES,
  formatDateTime,
  formatRelativeTime,
  generateTrackingToken,
  readBatteryStatus,
  triggerBrowserNotification,
  validatePhoneNumber,
} from '../lib/safety';
import type {
  AppNotification,
  BatteryInfo,
  EmergencyMessage,
  LiveCoordinates,
  LocationPoint,
  SmsGatewayConfig,
  SosAlert,
  SosTriggerMethod,
  TrustedContact,
  UserProfile,
  UserTab,
} from '../types';
import { ContactsPanel } from './ContactsPanel';
import { FakeCallModal } from './FakeCallModal';
import { LocationMap } from './LocationMap';

interface UserPortalProps {
  profile: UserProfile;
  isAdmin: boolean;
  gatewayConfig: SmsGatewayConfig;
  wsConnected: boolean;
  onSwitchToAdmin?: () => void;
  onSignOut: () => void;
}

interface SpeechRecognitionInstance {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: { results: ArrayLike<{ 0: { transcript: string } }> }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

const NAV_ITEMS: Array<{ id: UserTab; label: string; icon: typeof LayoutDashboard }> = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'contacts', label: 'Contacts', icon: Users },
  { id: 'location', label: 'Location', icon: MapPin },
  { id: 'safety', label: 'Safety Tools', icon: Shield },
  { id: 'history', label: 'History', icon: History },
  { id: 'profile', label: 'Profile', icon: UserIcon },
];

export function UserPortal({
  profile,
  isAdmin,
  gatewayConfig,
  wsConnected,
  onSwitchToAdmin,
  onSignOut,
}: UserPortalProps) {
  const [activeTab, setActiveTab] = useState<UserTab>('dashboard');
  const [contacts, setContacts] = useState<TrustedContact[]>([]);
  const [alerts, setAlerts] = useState<SosAlert[]>([]);
  const [messages, setMessages] = useState<EmergencyMessage[]>([]);
  const [locationPoints, setLocationPoints] = useState<LocationPoint[]>([]);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [showNotifications, setShowNotifications] = useState(false);

  // GPS & Device State
  const [coords, setCoords] = useState<LiveCoordinates | null>(null);
  const [gpsStatus, setGpsStatus] = useState<'idle' | 'locating' | 'ready' | 'denied' | 'error'>('idle');
  const [gpsError, setGpsError] = useState<string | null>(null);
  const [battery, setBattery] = useState<BatteryInfo>({ supported: false });

  // Emergency & Alarm State
  const [countdown, setCountdown] = useState<number | null>(null);
  const [pendingTrigger, setPendingTrigger] = useState<SosTriggerMethod>('button');
  const [alarmOn, setAlarmOn] = useState(false);
  const [activatingSos, setActivatingSos] = useState(false);
  const [sosFeedback, setSosFeedback] = useState<string | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);
  const [retryingMsgId, setRetryingMsgId] = useState<string | null>(null);

  // Safety Tools State
  const [shakeEnabled, setShakeEnabled] = useState(false);
  const [shakeStatus, setShakeStatus] = useState<string>('Inactive');
  const [voiceEnabled, setVoiceEnabled] = useState(false);
  const [voiceStatus, setVoiceStatus] = useState<string>('Inactive');
  const [fakeCallOpen, setFakeCallOpen] = useState(false);
  const [fakeCallerName, setFakeCallerName] = useState('Mom');
  const [fakeCallDelay, setFakeCallDelay] = useState(0);
  const [fakeCallCountdown, setFakeCallCountdown] = useState<number | null>(null);
  const [safetyTimerRemaining, setSafetyTimerRemaining] = useState<number | null>(null);
  const [safetyTimerMinutes, setSafetyTimerMinutes] = useState(15);
  const [safeArrivalNotice, setSafeArrivalNotice] = useState<string | null>(null);

  // Profile Edit State
  const [editName, setEditName] = useState(profile.fullName);
  const [editPhone, setEditPhone] = useState(profile.phone);
  const [profileSaving, setProfileSaving] = useState(false);
  const [profileNotice, setProfileNotice] = useState<string | null>(null);
  const [profileError, setProfileError] = useState<string | null>(null);

  const watchIdRef = useRef<number | null>(null);
  const lastTrackUploadRef = useRef<number>(0);
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const lastShakeRef = useRef<number>(0);
  const activeAlertRef = useRef<SosAlert | null>(null);
  const triggerSosRef = useRef<((method: SosTriggerMethod) => Promise<void>) | null>(null);

  useEffect(() => {
    setEditName(profile.fullName);
    setEditPhone(profile.phone);
  }, [profile.fullName, profile.phone]);

  // Active SOS alert (non-terminal)
  const activeAlert = useMemo(
    () =>
      alerts.find((a) => !['resolved', 'cancelled'].includes(a.status)) || null,
    [alerts],
  );
  activeAlertRef.current = activeAlert;

  const activeAlertMessages = useMemo(
    () =>
      activeAlert ? messages.filter((m) => m.alertId === activeAlert.id) : [],
    [activeAlert, messages],
  );

  const activeTrail = useMemo(
    () =>
      activeAlert
        ? locationPoints
            .filter((p) => p.alertId === activeAlert.id)
            .sort((a, b) => a.capturedAt.localeCompare(b.capturedAt))
        : [],
    [activeAlert, locationPoints],
  );

  const unreadCount = useMemo(
    () => notifications.filter((n) => !n.read).length,
    [notifications],
  );

  const primaryContact = useMemo(
    () => contacts.find((c) => c.isPrimary) || contacts[0] || null,
    [contacts],
  );

  // Real-time Firestore subscriptions for this user
  useEffect(() => {
    const uid = profile.uid;

    const unsubContacts = onSnapshot(
      query(collection(db, 'trusted_contacts'), where('userId', '==', uid), limit(50)),
      (snap) => {
        const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<TrustedContact, 'id'>) }));
        list.sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary) || a.name.localeCompare(b.name));
        setContacts(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'trusted_contacts'),
    );

    const unsubAlerts = onSnapshot(
      query(collection(db, 'sos_alerts'), where('userId', '==', uid), limit(50)),
      (snap) => {
        const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<SosAlert, 'id'>) }));
        list.sort((a, b) => b.activatedAt.localeCompare(a.activatedAt));
        setAlerts(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'sos_alerts'),
    );

    const unsubMessages = onSnapshot(
      query(collection(db, 'emergency_messages'), where('userId', '==', uid), limit(100)),
      (snap) => {
        const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<EmergencyMessage, 'id'>) }));
        list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
        setMessages(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'emergency_messages'),
    );

    const unsubPoints = onSnapshot(
      query(collection(db, 'location_history'), where('userId', '==', uid), limit(150)),
      (snap) => {
        const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<LocationPoint, 'id'>) }));
        setLocationPoints(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'location_history'),
    );

    const unsubNotifs = onSnapshot(
      query(collection(db, 'notifications'), where('targetUserId', '==', uid), limit(40)),
      (snap) => {
        const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<AppNotification, 'id'>) }));
        list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
        setNotifications(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'notifications'),
    );

    return () => {
      unsubContacts();
      unsubAlerts();
      unsubMessages();
      unsubPoints();
      unsubNotifs();
    };
  }, [profile.uid]);

  // Battery status reader
  useEffect(() => {
    let active = true;
    const loadBattery = async () => {
      const info = await readBatteryStatus();
      if (!active) return;
      setBattery(info);
    };
    void loadBattery();
    const timer = window.setInterval(() => void loadBattery(), 60000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, []);

  // Capture GPS location on demand
  const requestCurrentLocation = useCallback(async (): Promise<LiveCoordinates | null> => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGpsStatus('error');
      setGpsError('Geolocation is not supported by this browser or device.');
      return null;
    }

    setGpsStatus('locating');
    setGpsError(null);

    return new Promise((resolve) => {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const next: LiveCoordinates = {
            latitude: pos.coords.latitude,
            longitude: pos.coords.longitude,
            accuracy: pos.coords.accuracy,
            timestamp: pos.timestamp,
          };
          setCoords(next);
          setGpsStatus('ready');
          setGpsError(null);
          resolve(next);
        },
        (err) => {
          if (err.code === err.PERMISSION_DENIED) {
            setGpsStatus('denied');
            setGpsError('Location permission denied. Enable GPS access in browser settings so SOS can share your exact coordinates.');
          } else if (err.code === err.TIMEOUT) {
            setGpsStatus('error');
            setGpsError('GPS request timed out. Move to an open area or check internet connectivity.');
          } else {
            setGpsStatus('error');
            setGpsError('Unable to acquire GPS signal right now. Please try again.');
          }
          resolve(null);
        },
        { enableHighAccuracy: true, timeout: 12000, maximumAge: 10000 },
      );
    });
  }, []);

  // Initial location fetch if consent already granted
  useEffect(() => {
    if (profile.locationConsent) {
      void requestCurrentLocation();
    }
  }, [profile.locationConsent, requestCurrentLocation]);

  // Continuous live GPS tracking strictly during an active SOS session
  useEffect(() => {
    if (!activeAlert) {
      if (watchIdRef.current !== null && navigator.geolocation) {
        navigator.geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }
      return;
    }

    if (typeof navigator === 'undefined' || !navigator.geolocation) return;

    const watchId = navigator.geolocation.watchPosition(
      (pos) => {
        const next: LiveCoordinates = {
          latitude: pos.coords.latitude,
          longitude: pos.coords.longitude,
          accuracy: pos.coords.accuracy,
          timestamp: pos.timestamp,
        };
        setCoords(next);
        setGpsStatus('ready');
        setGpsError(null);

        const nowMs = Date.now();
        if (nowMs - lastTrackUploadRef.current < 8000) return;
        lastTrackUploadRef.current = nowMs;

        const nowIso = new Date().toISOString();
        const mapsUrl = buildGoogleMapsUrl(next.latitude, next.longitude);

        void updateDoc(doc(db, 'sos_alerts', activeAlert.id), {
          latitude: next.latitude,
          longitude: next.longitude,
          accuracy: next.accuracy ?? 0,
          googleMapsUrl: mapsUrl,
          updatedAt: nowIso,
          ...(battery.supported && typeof battery.level === 'number'
            ? { batteryLevel: battery.level, batteryCharging: Boolean(battery.charging) }
            : {}),
        }).catch(() => {});

        void addDoc(collection(db, 'location_history'), {
          alertId: activeAlert.id,
          userId: profile.uid,
          latitude: next.latitude,
          longitude: next.longitude,
          accuracy: next.accuracy ?? 0,
          ...(battery.supported && typeof battery.level === 'number'
            ? { batteryLevel: battery.level }
            : {}),
          capturedAt: nowIso,
        }).catch(() => {});

        if (activeAlert.trackingToken) {
          void registerLiveTrackUpdate({
            alertId: activeAlert.id,
            token: activeAlert.trackingToken,
            userName: profile.fullName,
            userCode: profile.userCode,
            status: activeAlert.status,
            latitude: next.latitude,
            longitude: next.longitude,
            accuracy: next.accuracy,
            googleMapsUrl: mapsUrl,
            batteryLevel: battery.level,
            batteryCharging: battery.charging,
            activatedAt: activeAlert.activatedAt,
          });
        }
      },
      (err) => {
        if (err.code === err.PERMISSION_DENIED) {
          setGpsStatus('denied');
          setGpsError('Location access was revoked during SOS. Re-enable browser location immediately.');
        }
      },
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 15000 },
    );

    watchIdRef.current = watchId;
    return () => {
      navigator.geolocation.clearWatch(watchId);
      watchIdRef.current = null;
    };
  }, [activeAlert, battery.charging, battery.level, battery.supported, profile.fullName, profile.uid, profile.userCode]);

  // Execute real SOS Emergency Activation
  const executeSosActivation = useCallback(
    async (method: SosTriggerMethod) => {
      if (activatingSos || activeAlertRef.current) return;
      setActivatingSos(true);
      setCountdown(null);
      setSosFeedback(null);

      // 1. Immediately start loud emergency siren
      const started = alarmEngine.startSiren();
      setAlarmOn(started);

      // 2. Capture fresh GPS & battery status
      const [freshCoords, freshBattery] = await Promise.all([
        requestCurrentLocation(),
        readBatteryStatus(),
      ]);
      setBattery(freshBattery);

      const effectiveCoords = freshCoords || coords;
      const lat = effectiveCoords?.latitude ?? 0;
      const lng = effectiveCoords?.longitude ?? 0;
      const hasRealGps = Boolean(effectiveCoords);
      const mapsUrl = hasRealGps
        ? buildGoogleMapsUrl(lat, lng)
        : 'https://www.google.com/maps';
      const trackingToken = generateTrackingToken();
      const nowIso = new Date().toISOString();
      const notifyContacts = contacts.filter((c) => c.notifyOnSos);

      try {
        // 3. Create SOS Alert document in Firestore
        const alertRef = await addDoc(collection(db, 'sos_alerts'), {
          userId: profile.uid,
          userCode: profile.userCode,
          userName: profile.fullName,
          userPhone: profile.phone || '',
          triggerMethod: method,
          status: 'active',
          latitude: lat,
          longitude: lng,
          accuracy: effectiveCoords?.accuracy ?? 0,
          googleMapsUrl: mapsUrl,
          trackingToken,
          smsStatus: notifyContacts.length > 0 ? 'pending' : 'failed',
          smsSentCount: 0,
          smsTotalCount: notifyContacts.length,
          ...(freshBattery.supported && typeof freshBattery.level === 'number'
            ? { batteryLevel: freshBattery.level, batteryCharging: Boolean(freshBattery.charging) }
            : {}),
          alarmActive: true,
          notes: hasRealGps
            ? 'SOS activated with live GPS coordinates.'
            : 'SOS activated before GPS lock; updating as soon as signal is available.',
          activatedAt: nowIso,
          updatedAt: nowIso,
        });

        // 4. Update user safetyStatus to 'sos'
        await updateDoc(doc(db, 'users', profile.uid), {
          safetyStatus: 'sos',
          locationConsent: true,
          updatedAt: nowIso,
          lastSeenAt: nowIso,
          ...(freshBattery.supported && typeof freshBattery.level === 'number'
            ? { batteryLevel: freshBattery.level, batteryCharging: Boolean(freshBattery.charging) }
            : {}),
        });

        // 5. Log initial GPS breadcrumb if available
        if (hasRealGps) {
          await addDoc(collection(db, 'location_history'), {
            alertId: alertRef.id,
            userId: profile.uid,
            latitude: lat,
            longitude: lng,
            accuracy: effectiveCoords?.accuracy ?? 0,
            ...(freshBattery.supported && typeof freshBattery.level === 'number'
              ? { batteryLevel: freshBattery.level }
              : {}),
            capturedAt: nowIso,
          });
        }

        // 6. Register live tracking stream & broadcast real-time WebSocket event to Admin
        const liveUrl = buildLiveTrackingUrl(alertRef.id, trackingToken);
        await registerLiveTrackUpdate({
          alertId: alertRef.id,
          token: trackingToken,
          userName: profile.fullName,
          userCode: profile.userCode,
          status: 'active',
          latitude: lat,
          longitude: lng,
          accuracy: effectiveCoords?.accuracy,
          googleMapsUrl: mapsUrl,
          batteryLevel: freshBattery.level,
          batteryCharging: freshBattery.charging,
          activatedAt: nowIso,
        });

        // 7. Persist Admin notification in Firestore
        await addDoc(collection(db, 'notifications'), {
          targetRole: 'admin',
          type: 'sos',
          title: `SOS Alert: ${profile.fullName}`,
          message: hasRealGps
            ? `${profile.userCode} activated emergency SOS (${method}). Live GPS location attached.`
            : `${profile.userCode} activated emergency SOS (${method}). Waiting for GPS fix.`,
          alertId: alertRef.id,
          read: false,
          createdAt: nowIso,
        });

        void notifyRealtimeEvent({
          type: 'notification:new',
          alertId: alertRef.id,
          title: `SOS Alert: ${profile.fullName}`,
          message: `${profile.userCode} triggered emergency SOS.`,
          status: 'active',
        });

        // 8. Dispatch automatic real SMS via backend SMS gateway
        if (notifyContacts.length > 0) {
          const smsBody = buildEmergencySmsText(mapsUrl, liveUrl, freshBattery);
          try {
            const smsRes = await sendEmergencySms(
              notifyContacts.map((c) => ({ contactId: c.id, name: c.name, phone: c.phone })),
              smsBody,
            );

            await Promise.all(
              smsRes.results.map((item) =>
                addDoc(collection(db, 'emergency_messages'), {
                  alertId: alertRef.id,
                  userId: profile.uid,
                  contactId: item.contactId || '',
                  contactName: item.name,
                  contactPhone: item.phone,
                  body: smsBody,
                  status: item.status,
                  provider: item.provider,
                  providerSid: item.providerSid || '',
                  errorMessage: item.errorMessage || '',
                  retryCount: 0,
                  createdAt: nowIso,
                  updatedAt: nowIso,
                }),
              ),
            );

            await updateDoc(doc(db, 'sos_alerts', alertRef.id), {
              smsStatus: smsRes.smsStatus,
              smsSentCount: smsRes.sentCount,
              smsTotalCount: smsRes.totalCount,
              updatedAt: new Date().toISOString(),
            });

            if (smsRes.smsStatus === 'unconfigured') {
              setSosFeedback(
                'SOS is live and the Admin Dashboard has been notified. Server SMS gateway is not configured yet—use the one-tap SMS button below or add Twilio/Fast2SMS keys in Settings -> Secrets.',
              );
            } else if (smsRes.smsStatus === 'sent') {
              setSosFeedback(
                `Emergency SMS sent to ${smsRes.sentCount}/${smsRes.totalCount} trusted contacts.`,
              );
            } else {
              setSosFeedback(
                `SMS status: ${smsRes.sentCount}/${smsRes.totalCount} delivered. You can retry failed messages below.`,
              );
            }
          } catch (smsErr) {
            await updateDoc(doc(db, 'sos_alerts', alertRef.id), {
              smsStatus: 'failed',
              updatedAt: new Date().toISOString(),
            });
            setSosFeedback(
              smsErr instanceof Error
                ? `SOS active, but SMS dispatch failed: ${smsErr.message}`
                : 'SOS active, but SMS gateway could not be reached.',
            );
          }
        } else {
          setSosFeedback(
            'SOS is active and Admin has been notified. Add trusted emergency contacts to send automatic SMS alerts.',
          );
        }

        void triggerBrowserNotification(
          'PinkShield SOS Activated',
          'Emergency siren is active and your alert has been recorded.',
        );
        setActiveTab('dashboard');
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, 'sos_alerts');
      } finally {
        setActivatingSos(false);
      }
    },
    [activatingSos, contacts, coords, profile, requestCurrentLocation],
  );

  triggerSosRef.current = executeSosActivation;

  // Countdown handler for accidental-tap protection
  useEffect(() => {
    if (countdown === null) return;
    if (countdown <= 0) {
      void executeSosActivation(pendingTrigger);
      return;
    }
    const timer = window.setTimeout(() => setCountdown((c) => (c === null ? null : c - 1)), 1000);
    return () => window.clearTimeout(timer);
  }, [countdown, executeSosActivation, pendingTrigger]);

  const startSosCountdown = (method: SosTriggerMethod = 'button') => {
    if (activeAlert || activatingSos) return;
    setPendingTrigger(method);
    setCountdown(5);
  };

  // Toggle emergency siren independently
  const handleToggleAlarm = async () => {
    if (alarmOn) {
      alarmEngine.stopSiren();
      setAlarmOn(false);
      if (activeAlert) {
        await updateDoc(doc(db, 'sos_alerts', activeAlert.id), {
          alarmActive: false,
          updatedAt: new Date().toISOString(),
        }).catch(() => {});
      }
    } else {
      const ok = alarmEngine.startSiren();
      setAlarmOn(ok);
      if (activeAlert) {
        await updateDoc(doc(db, 'sos_alerts', activeAlert.id), {
          alarmActive: true,
          updatedAt: new Date().toISOString(),
        }).catch(() => {});
      }
    }
  };

  // Resolve or cancel active SOS alert & stop live tracking
  const handleEndSos = async (outcome: 'resolved' | 'cancelled') => {
    if (!activeAlert) return;
    const nowIso = new Date().toISOString();
    alarmEngine.stopSiren();
    setAlarmOn(false);
    try {
      await updateDoc(doc(db, 'sos_alerts', activeAlert.id), {
        status: outcome,
        alarmActive: false,
        resolvedAt: nowIso,
        updatedAt: nowIso,
      });
      await updateDoc(doc(db, 'users', profile.uid), {
        safetyStatus: 'safe',
        updatedAt: nowIso,
        lastSeenAt: nowIso,
      });
      await addDoc(collection(db, 'emergency_reports'), {
        alertId: activeAlert.id,
        userId: profile.uid,
        userCode: profile.userCode,
        userName: profile.fullName,
        summary:
          outcome === 'resolved'
            ? 'User confirmed safety and ended the active SOS session.'
            : 'User cancelled the SOS session.',
        outcome,
        smsStatus: activeAlert.smsStatus,
        googleMapsUrl: activeAlert.googleMapsUrl,
        createdBy: profile.email,
        createdAt: nowIso,
      });
      await addDoc(collection(db, 'notifications'), {
        targetRole: 'admin',
        type: 'safe_arrival',
        title: `SOS ${outcome === 'resolved' ? 'Resolved' : 'Cancelled'}: ${profile.fullName}`,
        message: `${profile.userCode} ended emergency alert and stopped live location sharing.`,
        alertId: activeAlert.id,
        read: false,
        createdAt: nowIso,
      });
      await endLiveTrackSession(activeAlert.id, outcome);
      setSosFeedback(
        outcome === 'resolved'
          ? 'Emergency ended and live location sharing has stopped. Glad you are safe.'
          : 'SOS cancelled and live location sharing stopped.',
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `sos_alerts/${activeAlert.id}`);
    }
  };

  // Retry failed or unconfigured SMS message
  const handleRetryMessage = async (msg: EmergencyMessage) => {
    setRetryingMsgId(msg.id);
    try {
      const res = await sendEmergencySms(
        [{ contactId: msg.contactId, name: msg.contactName, phone: msg.contactPhone }],
        msg.body,
      );
      const outcome = res.results[0];
      const nowIso = new Date().toISOString();
      await updateDoc(doc(db, 'emergency_messages', msg.id), {
        status: outcome?.status || 'failed',
        provider: outcome?.provider || 'none',
        providerSid: outcome?.providerSid || '',
        errorMessage: outcome?.errorMessage || '',
        retryCount: (msg.retryCount || 0) + 1,
        updatedAt: nowIso,
      });
      if (activeAlert && outcome?.status === 'sent') {
        const sentCount =
          activeAlertMessages.filter((m) => m.status === 'sent' && m.id !== msg.id).length + 1;
        const total = activeAlertMessages.length;
        await updateDoc(doc(db, 'sos_alerts', activeAlert.id), {
          smsSentCount: sentCount,
          smsStatus: sentCount === total ? 'sent' : 'partial',
          updatedAt: nowIso,
        });
      }
    } catch (err) {
      setSosFeedback(err instanceof Error ? err.message : 'Retry failed.');
    } finally {
      setRetryingMsgId(null);
    }
  };

  // Shake-to-Activate SOS listener
  useEffect(() => {
    if (!shakeEnabled) {
      setShakeStatus('Inactive');
      return;
    }
    if (typeof window === 'undefined' || !('DeviceMotionEvent' in window)) {
      setShakeStatus('Not supported on this device/browser');
      setShakeEnabled(false);
      return;
    }

    setShakeStatus('Listening for strong shake');
    const onMotion = (e: DeviceMotionEvent) => {
      const acc = e.accelerationIncludingGravity;
      if (!acc) return;
      const total =
        Math.abs(acc.x || 0) + Math.abs(acc.y || 0) + Math.abs(acc.z || 0);
      if (total > 34) {
        const now = Date.now();
        if (now - lastShakeRef.current > 4000 && !activeAlertRef.current) {
          lastShakeRef.current = now;
          void triggerSosRef.current?.('shake');
        }
      }
    };
    window.addEventListener('devicemotion', onMotion);
    return () => window.removeEventListener('devicemotion', onMotion);
  }, [shakeEnabled]);

  const handleToggleShake = async () => {
    if (shakeEnabled) {
      setShakeEnabled(false);
      return;
    }
    const motionEvent = DeviceMotionEvent as unknown as {
      requestPermission?: () => Promise<'granted' | 'denied'>;
    };
    if (typeof motionEvent?.requestPermission === 'function') {
      try {
        const result = await motionEvent.requestPermission();
        if (result !== 'granted') {
          setShakeStatus('Motion sensor permission denied');
          return;
        }
      } catch {
        setShakeStatus('Unable to request motion permission');
        return;
      }
    }
    setShakeEnabled(true);
  };

  // Voice-Activated SOS listener
  const handleToggleVoice = () => {
    if (voiceEnabled) {
      recognitionRef.current?.stop();
      recognitionRef.current = null;
      setVoiceEnabled(false);
      setVoiceStatus('Inactive');
      return;
    }

    const win = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionInstance;
      webkitSpeechRecognition?: new () => SpeechRecognitionInstance;
    };
    const Recognition = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!Recognition) {
      setVoiceStatus('Speech recognition is not supported in this browser. Use the SOS button instead.');
      return;
    }

    try {
      const recognition = new Recognition();
      recognition.continuous = true;
      recognition.interimResults = true;
      recognition.lang = 'en-US';
      recognition.onresult = (event) => {
        for (let i = 0; i < event.results.length; i += 1) {
          const transcript = event.results[i][0]?.transcript?.toLowerCase() || '';
          if (
            transcript.includes('help') ||
            transcript.includes('emergency') ||
            transcript.includes('pinkshield') ||
            transcript.includes('save me')
          ) {
            if (!activeAlertRef.current) {
              recognition.stop();
              setVoiceEnabled(false);
              setVoiceStatus('Keyword detected — SOS triggered');
              void triggerSosRef.current?.('voice');
              break;
            }
          }
        }
      };
      recognition.onerror = (event) => {
        setVoiceStatus(`Stopped (${event.error})`);
        setVoiceEnabled(false);
      };
      recognition.onend = () => {
        setVoiceEnabled(false);
      };
      recognition.start();
      recognitionRef.current = recognition;
      setVoiceEnabled(true);
      setVoiceStatus('Listening for "help", "emergency", or "save me"');
    } catch {
      setVoiceStatus('Unable to start microphone listening.');
    }
  };

  // Fake Call delay timer
  useEffect(() => {
    if (fakeCallCountdown === null) return;
    if (fakeCallCountdown <= 0) {
      setFakeCallCountdown(null);
      setFakeCallOpen(true);
      return;
    }
    const timer = window.setTimeout(
      () => setFakeCallCountdown((c) => (c === null ? null : c - 1)),
      1000,
    );
    return () => window.clearTimeout(timer);
  }, [fakeCallCountdown]);

  // Safety Check-In Timer
  useEffect(() => {
    if (safetyTimerRemaining === null) return;
    if (safetyTimerRemaining <= 0) {
      setSafetyTimerRemaining(null);
      if (!activeAlertRef.current) {
        void executeSosActivation('timer');
      }
      return;
    }
    const timer = window.setTimeout(
      () => setSafetyTimerRemaining((s) => (s === null ? null : s - 1)),
      1000,
    );
    return () => window.clearTimeout(timer);
  }, [safetyTimerRemaining, executeSosActivation]);

  // Cleanup siren & recognition on unmount
  useEffect(() => {
    return () => {
      alarmEngine.stopSiren();
      recognitionRef.current?.stop();
    };
  }, []);

  const handleSafeArrival = async () => {
    const nowIso = new Date().toISOString();
    try {
      await updateDoc(doc(db, 'users', profile.uid), {
        safetyStatus: 'safe',
        updatedAt: nowIso,
        lastSeenAt: nowIso,
      });
      await addDoc(collection(db, 'notifications'), {
        targetRole: 'admin',
        type: 'safe_arrival',
        title: `Safe Arrival: ${profile.fullName}`,
        message: `${profile.userCode} confirmed safe arrival at ${new Date().toLocaleTimeString()}.`,
        read: false,
        createdAt: nowIso,
      });
      void notifyRealtimeEvent({
        type: 'notification:new',
        title: `Safe Arrival: ${profile.fullName}`,
        message: `${profile.userCode} confirmed safe arrival.`,
      });
      setSafetyTimerRemaining(null);
      setSafeArrivalNotice('Safe arrival confirmation recorded and shared.');
      window.setTimeout(() => setSafeArrivalNotice(null), 5000);
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'notifications');
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setProfileError(null);
    setProfileNotice(null);

    const cleanName = editName.trim();
    const cleanPhone = editPhone.trim();
    if (!cleanName) {
      setProfileError('Full name is required.');
      return;
    }
    if (cleanPhone && !validatePhoneNumber(cleanPhone)) {
      setProfileError('Enter a valid phone number (include country code like +91... or +1...).');
      return;
    }

    setProfileSaving(true);
    try {
      await updateDoc(doc(db, 'users', profile.uid), {
        fullName: cleanName,
        phone: cleanPhone,
        updatedAt: new Date().toISOString(),
      });
      setProfileNotice('Profile updated successfully.');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `users/${profile.uid}`);
    } finally {
      setProfileSaving(false);
    }
  };

  const handleToggleConsent = async () => {
    try {
      const next = !profile.locationConsent;
      await updateDoc(doc(db, 'users', profile.uid), {
        locationConsent: next,
        updatedAt: new Date().toISOString(),
      });
      if (next) {
        void requestCurrentLocation();
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `users/${profile.uid}`);
    }
  };

  const handleMarkNotificationsRead = async () => {
    const unread = notifications.filter((n) => !n.read);
    await Promise.all(
      unread.map((n) =>
        updateDoc(doc(db, 'notifications', n.id), { read: true }).catch(() => {}),
      ),
    );
  };

  const handleCopyTrackingLink = async () => {
    if (!activeAlert?.trackingToken) return;
    const url = buildLiveTrackingUrl(activeAlert.id, activeAlert.trackingToken);
    try {
      await navigator.clipboard.writeText(url);
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 2500);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleSendPasswordReset = async () => {
    try {
      await sendPasswordResetEmail(auth, profile.email);
      setProfileNotice('Password reset link sent to your email address.');
    } catch {
      setProfileError('Password reset emails are available for Email/Password accounts. Google Sign-In manages your password through Google.');
    }
  };

  const formatTimer = (totalSec: number) => {
    const mins = Math.floor(totalSec / 60);
    const secs = totalSec % 60;
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  };

  const liveTrackingUrl =
    activeAlert?.trackingToken
      ? buildLiveTrackingUrl(activeAlert.id, activeAlert.trackingToken)
      : '';

  const fallbackSmsBody = buildEmergencySmsText(
    activeAlert?.googleMapsUrl ||
      (coords ? buildGoogleMapsUrl(coords.latitude, coords.longitude) : 'https://www.google.com/maps'),
    liveTrackingUrl || undefined,
    battery,
  );
  const nativeSmsHref = buildNativeSmsUri(
    contacts.filter((c) => c.notifyOnSos).map((c) => c.phone),
    fallbackSmsBody,
  );

  return (
    <div
      className={`min-h-screen bg-[#FDF8FA] flex ${
        activeAlert ? 'emergency-border-flash' : ''
      }`}
    >
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:flex-col lg:w-64 lg:shrink-0 bg-white border-r border-[#F2DCE5] sticky top-0 h-screen">
        <div className="px-6 py-5 border-b border-[#F2DCE5] flex items-center gap-3">
          <img
            src="/src/assets/images/pinkshield_emblem_art_1798610376999.jpg"
            alt="PinkShield emblem"
            referrerPolicy="no-referrer"
            className="w-9 h-9 rounded-xl object-cover border border-[#F2DCE5]"
          />
          <span className="font-display text-xl font-bold text-[#BE185D] whitespace-nowrap">
            PinkShield
          </span>
        </div>

        <nav className="flex-1 p-4 space-y-1 overflow-y-auto">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-medium transition-colors whitespace-nowrap ${
                  isActive
                    ? 'bg-[#FCE7F3] text-[#9D174D] font-semibold'
                    : 'text-[#6B4C5B] hover:bg-[#FAF0F4] hover:text-[#1E1118]'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-[#F2DCE5] space-y-2">
          {isAdmin && onSwitchToAdmin && (
            <button
              type="button"
              onClick={onSwitchToAdmin}
              className="w-full flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-xl bg-[#1E1118] hover:bg-[#3B1024] text-white text-xs font-semibold transition-colors whitespace-nowrap"
            >
              <ShieldCheck className="w-4 h-4" />
              Admin Portal
            </button>
          )}
          <div className="px-3 py-2">
            <p className="text-xs font-semibold text-[#1E1118] truncate">{profile.fullName}</p>
            <p className="text-[11px] font-mono text-[#6B4C5B] tabular-nums">{profile.userCode}</p>
          </div>
          <button
            type="button"
            onClick={onSignOut}
            className="w-full flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold text-[#6B4C5B] hover:text-[#DC2626] hover:bg-[#FEF2F2] transition-colors"
          >
            <LogOut className="w-4 h-4" />
            Sign Out
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col pb-20 lg:pb-0">
        {/* Top Bar */}
        <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-md border-b border-[#F2DCE5] px-4 sm:px-6 lg:px-8 h-14 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <span className="lg:hidden font-display text-lg font-bold text-[#BE185D] whitespace-nowrap shrink-0">
              PinkShield
            </span>
            <div className="hidden lg:flex items-center gap-2 text-xs text-[#6B4C5B] min-w-0">
              <span className="font-semibold text-[#1E1118] truncate">
                Welcome, {profile.fullName}
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">{profile.userCode}</span>
              <span aria-hidden="true">·</span>
              <span className={activeAlert ? 'text-[#DC2626] font-semibold' : 'text-[#15803D] font-medium'}>
                {activeAlert ? 'Emergency Active' : 'Protected'}
              </span>
              {wsConnected && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>Live Sync</span>
                </>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleToggleAlarm}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                alarmOn
                  ? 'bg-[#DC2626] text-white'
                  : 'bg-[#FAF0F4] text-[#9D174D] hover:bg-[#FCE7F3]'
              }`}
              aria-label={alarmOn ? 'Stop emergency alarm' : 'Sound emergency alarm'}
            >
              {alarmOn ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
              <span className="hidden sm:inline">{alarmOn ? 'Stop Alarm' : 'Alarm'}</span>
            </button>

            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  const next = !showNotifications;
                  setShowNotifications(next);
                  if (next) void handleMarkNotificationsRead();
                }}
                className="relative p-2 rounded-lg text-[#6B4C5B] hover:bg-[#FAF0F4] hover:text-[#BE185D]"
                aria-label="Notifications"
              >
                <Bell className="w-4 h-4" />
                {unreadCount > 0 && (
                  <span className="absolute -top-0.5 -right-0.5 min-w-[16px] h-4 px-1 rounded-full bg-[#DC2626] text-white text-[10px] font-bold flex items-center justify-center tabular-nums">
                    {unreadCount}
                  </span>
                )}
              </button>

              {showNotifications && (
                <div className="absolute right-0 mt-2 w-80 max-w-[90vw] bg-white border border-[#F2DCE5] rounded-2xl shadow-lg overflow-hidden z-50">
                  <div className="px-4 py-3 border-b border-[#F2DCE5] flex items-center justify-between">
                    <span className="font-display font-semibold text-sm text-[#1E1118]">
                      Notifications
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowNotifications(false)}
                      className="text-[#6B4C5B] hover:text-[#1E1118]"
                      aria-label="Close notifications"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                  <div className="max-h-80 overflow-y-auto divide-y divide-[#F2DCE5]">
                    {notifications.length === 0 ? (
                      <p className="p-5 text-xs text-center text-[#6B4C5B]">
                        No notifications yet.
                      </p>
                    ) : (
                      notifications.map((n) => (
                        <div key={n.id} className="p-4 text-left">
                          <p className="text-xs font-semibold text-[#1E1118]">{n.title}</p>
                          <p className="text-xs text-[#6B4C5B] mt-1">{n.message}</p>
                          <p className="text-[11px] text-[#6B4C5B]/80 mt-1">
                            {formatRelativeTime(n.createdAt)}
                          </p>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>

            {isAdmin && onSwitchToAdmin && (
              <button
                type="button"
                onClick={onSwitchToAdmin}
                className="lg:hidden px-2.5 py-1.5 rounded-lg bg-[#1E1118] text-white text-xs font-semibold whitespace-nowrap shrink-0"
              >
                Admin
              </button>
            )}
          </div>
        </header>

        {/* Main Viewport */}
        <main className="flex-1 w-full max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8">
          {/* Active SOS Countdown Overlay */}
          {countdown !== null && (
            <div className="fixed inset-0 z-50 bg-[#1E1118]/75 backdrop-blur-sm flex items-center justify-center p-6">
              <div className="w-full max-w-md bg-white border border-[#FECACA] rounded-3xl p-8 text-center space-y-5">
                <div className="w-20 h-20 mx-auto rounded-full bg-[#FEF2F2] text-[#DC2626] flex items-center justify-center font-display text-4xl font-extrabold tabular-nums">
                  {countdown}
                </div>
                <div>
                  <h2 className="font-display text-2xl font-bold text-[#1E1118]">
                    Activating Emergency SOS
                  </h2>
                  <p className="text-sm text-[#6B4C5B] mt-2">
                    Your siren, live GPS location sharing, SMS alerts, and Admin notification will
                    start automatically when the countdown ends.
                  </p>
                </div>
                <div className="flex flex-col sm:flex-row gap-3 pt-2">
                  <button
                    type="button"
                    onClick={() => void executeSosActivation('immediate')}
                    className="flex-1 py-3 px-4 rounded-xl bg-[#DC2626] hover:bg-[#B91C1C] text-white text-sm font-semibold"
                  >
                    Activate Immediately
                  </button>
                  <button
                    type="button"
                    onClick={() => setCountdown(null)}
                    className="flex-1 py-3 px-4 rounded-xl border border-[#F2DCE5] text-[#6B4C5B] hover:bg-[#FAF0F4] text-sm font-semibold"
                  >
                    Cancel SOS
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Active Emergency Banner */}
          {activeAlert && (
            <div className="mb-6 bg-[#FEF2F2] border border-[#FECACA] rounded-2xl p-5 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <div className="flex items-center gap-2 text-xs font-semibold text-[#B91C1C]">
                    <ShieldAlert className="w-4 h-4" />
                    <span>
                      SOS Emergency {activeAlert.status.toUpperCase()} · Started{' '}
                      {formatRelativeTime(activeAlert.activatedAt)}
                    </span>
                  </div>
                  <h2 className="font-display text-xl font-bold text-[#1E1118] mt-1">
                    Live Emergency Protection Active
                  </h2>
                  <p className="text-xs text-[#6B4C5B] mt-1">
                    Your GPS coordinates are continuously shared with authorized responders and any
                    trusted contact holding your live tracking link.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleToggleAlarm}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#DC2626] hover:bg-[#B91C1C] text-white text-xs font-semibold"
                  >
                    {alarmOn ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
                    {alarmOn ? 'Silence Siren' : 'Sound Siren'}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleEndSos('resolved')}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#15803D] hover:bg-[#166534] text-white text-xs font-semibold"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    I Am Safe (End SOS)
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleEndSos('cancelled')}
                    className="px-3.5 py-2 rounded-xl bg-white border border-[#FECACA] text-[#B91C1C] hover:bg-[#FEE2E2] text-xs font-semibold"
                  >
                    Cancel Alert
                  </button>
                </div>
              </div>

              {sosFeedback && (
                <p className="text-xs text-[#1E1118] bg-white border border-[#FECACA] rounded-xl px-3.5 py-2.5">
                  {sosFeedback}
                </p>
              )}

              <div className="flex flex-wrap items-center gap-3 pt-1">
                {liveTrackingUrl && (
                  <button
                    type="button"
                    onClick={() => void handleCopyTrackingLink()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white border border-[#FECACA] text-[#1E1118] hover:bg-[#FAF0F4] text-xs font-semibold"
                  >
                    {copiedLink ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-[#15803D]" />
                        Link Copied
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5 text-[#BE185D]" />
                        Copy Live Tracking Link
                      </>
                    )}
                  </button>
                )}

                {contacts.filter((c) => c.notifyOnSos).length > 0 && (
                  <a
                    href={nativeSmsHref}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white border border-[#FECACA] text-[#BE185D] hover:bg-[#FCE7F3] text-xs font-semibold"
                  >
                    <MessageSquare className="w-3.5 h-3.5" />
                    Open Device SMS Fallback
                  </a>
                )}

                <a
                  href="tel:112"
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#1E1118] text-white hover:bg-[#3B1024] text-xs font-semibold"
                >
                  <PhoneCall className="w-3.5 h-3.5" />
                  Call 112 Now
                </a>
              </div>

              {activeAlertMessages.length > 0 && (
                <div className="bg-white border border-[#FECACA] rounded-xl overflow-hidden divide-y divide-[#F2DCE5]">
                  <div className="px-4 py-2 text-xs font-semibold text-[#6B4C5B] bg-[#FDF8FA]">
                    Emergency SMS Delivery Log ({activeAlert.smsSentCount}/{activeAlert.smsTotalCount} sent)
                  </div>
                  {activeAlertMessages.map((msg) => (
                    <div
                      key={msg.id}
                      className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0">
                        <span className="font-semibold text-[#1E1118]">{msg.contactName}</span>
                        <span className="text-[#6B4C5B] mx-2">·</span>
                        <span className="font-mono text-[#6B4C5B] tabular-nums">{msg.contactPhone}</span>
                        {msg.errorMessage && (
                          <p className="text-[11px] text-[#B91C1C] mt-0.5">{msg.errorMessage}</p>
                        )}
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span
                          className={`font-semibold ${
                            msg.status === 'sent'
                              ? 'text-[#15803D]'
                              : msg.status === 'pending'
                                ? 'text-[#B45309]'
                                : 'text-[#DC2626]'
                          }`}
                        >
                          {msg.status === 'unconfigured'
                            ? 'Gateway unset'
                            : msg.status.charAt(0).toUpperCase() + msg.status.slice(1)}
                        </span>
                        {(msg.status === 'failed' || msg.status === 'unconfigured') && (
                          <button
                            type="button"
                            disabled={retryingMsgId === msg.id}
                            onClick={() => void handleRetryMessage(msg)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[#F2DCE5] text-[#BE185D] hover:bg-[#FAF0F4] font-semibold disabled:opacity-50"
                          >
                            <RefreshCw className="w-3 h-3" />
                            Retry
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {safeArrivalNotice && (
            <div className="mb-6 bg-[#ECFDF5] border border-[#BBF7D0] text-[#15803D] rounded-xl px-4 py-3 text-sm font-medium flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              {safeArrivalNotice}
            </div>
          )}

          {/* Safety Timer Active Strip */}
          {safetyTimerRemaining !== null && (
            <div className="mb-6 bg-[#FFFBEB] border border-[#FDE68A] rounded-2xl px-5 py-4 flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <Timer className="w-5 h-5 text-[#B45309]" />
                <div>
                  <p className="text-sm font-semibold text-[#1E1118]">
                    Safety Check-In Timer Running
                  </p>
                  <p className="text-xs text-[#6B4C5B]">
                    SOS will activate automatically in{' '}
                    <span className="font-mono font-semibold tabular-nums text-[#B45309]">
                      {formatTimer(safetyTimerRemaining)}
                    </span>{' '}
                    unless you confirm you are safe.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => void handleSafeArrival()}
                className="px-4 py-2 rounded-xl bg-[#15803D] hover:bg-[#166534] text-white text-xs font-semibold"
              >
                I Am Safe (Cancel Timer)
              </button>
            </div>
          )}

          {/* ---------------- TAB: DASHBOARD ---------------- */}
          {activeTab === 'dashboard' && (
            <div className="space-y-6">
              {/* Primary Hero Grid: Central SOS Anchor + Live Status */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
                {/* Central SOS Card */}
                <div className="lg:col-span-7 bg-white border border-[#F2DCE5] rounded-3xl p-8 flex flex-col items-center justify-center text-center relative overflow-hidden">
                  <p className="text-xs font-medium text-[#6B4C5B]">
                    {activeAlert ? 'Emergency session in progress' : 'Press and tap SOS for instant protection'}
                  </p>
                  <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#1E1118] mt-1 text-balance">
                    {activeAlert ? 'SOS Protection Activated' : 'Are you in immediate danger?'}
                  </h1>

                  <div className="relative my-8 flex items-center justify-center">
                    <span
                      aria-hidden="true"
                      className={`absolute w-48 h-48 rounded-full ${
                        activeAlert ? 'bg-[#DC2626]/20 sos-pulse-ring' : 'bg-[#BE185D]/12'
                      }`}
                    />
                    <button
                      type="button"
                      disabled={activatingSos}
                      onClick={() =>
                        activeAlert
                          ? setActiveTab('location')
                          : startSosCountdown('button')
                      }
                      className={`relative z-10 w-40 h-40 sm:w-44 sm:h-44 rounded-full text-white flex flex-col items-center justify-center gap-1 transition-transform active:scale-95 shadow-xl ${
                        activeAlert
                          ? 'bg-gradient-to-br from-[#DC2626] to-[#991B1B] shadow-[#DC2626]/30'
                          : 'bg-gradient-to-br from-[#EC4899] via-[#BE185D] to-[#9D174D] hover:from-[#DB2777] hover:to-[#831843] shadow-[#BE185D]/30'
                      }`}
                    >
                      <ShieldAlert className="w-10 h-10 mb-0.5" />
                      <span className="font-display text-3xl font-extrabold tracking-tight">
                        {activatingSos ? '...' : activeAlert ? 'LIVE' : 'SOS'}
                      </span>
                      <span className="text-[11px] font-medium text-white/90">
                        {activeAlert ? 'View Tracking' : 'Tap to Alert'}
                      </span>
                    </button>
                  </div>

                  <p className="text-xs text-[#6B4C5B] max-w-sm leading-relaxed">
                    Triggers loud siren, shares live GPS location with your{' '}
                    <span className="font-semibold text-[#1E1118] tabular-nums">
                      {contacts.filter((c) => c.notifyOnSos).length}
                    </span>{' '}
                    trusted contacts, sends emergency SMS, and alerts the response dashboard.
                  </p>

                  {!activeAlert && (
                    <div className="flex flex-wrap items-center justify-center gap-3 mt-6">
                      <button
                        type="button"
                        onClick={() => void executeSosActivation('immediate')}
                        disabled={activatingSos}
                        className="px-4 py-2 rounded-xl bg-[#FEF2F2] hover:bg-[#FEE2E2] border border-[#FECACA] text-[#B91C1C] text-xs font-semibold transition-colors"
                      >
                        Instant SOS (No Countdown)
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleSafeArrival()}
                        className="px-4 py-2 rounded-xl bg-[#ECFDF5] hover:bg-[#D1FAE5] border border-[#BBF7D0] text-[#15803D] text-xs font-semibold transition-colors"
                      >
                        Confirm Safe Arrival
                      </button>
                    </div>
                  )}
                </div>

                {/* Right Quick Controls Column */}
                <div className="lg:col-span-5 flex flex-col justify-between gap-4">
                  <div className="bg-white border border-[#F2DCE5] rounded-2xl p-5 flex items-center justify-between gap-4">
                    <div className="min-w-0">
                      <p className="text-xs text-[#6B4C5B]">Current GPS Location</p>
                      <p className="font-mono text-sm font-semibold text-[#1E1118] tabular-nums mt-1 truncate">
                        {coords
                          ? `${coords.latitude.toFixed(5)}, ${coords.longitude.toFixed(5)}`
                          : gpsStatus === 'locating'
                            ? 'Acquiring signal...'
                            : 'Permission needed'}
                      </p>
                      {gpsError && (
                        <p className="text-[11px] text-[#B91C1C] mt-1">{gpsError}</p>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => void requestCurrentLocation()}
                      className="px-3.5 py-2 rounded-xl bg-[#FAF0F4] hover:bg-[#FCE7F3] text-[#9D174D] text-xs font-semibold whitespace-nowrap shrink-0"
                    >
                      {coords ? 'Refresh' : 'Enable GPS'}
                    </button>
                  </div>

                  <div className="grid grid-cols-2 gap-4">
                    <div className="bg-white border border-[#F2DCE5] rounded-2xl p-5">
                      <p className="text-xs text-[#6B4C5B]">Emergency Contacts</p>
                      <p className="font-display text-2xl font-bold text-[#1E1118] tabular-nums mt-1">
                        {contacts.length}
                      </p>
                      <button
                        type="button"
                        onClick={() => setActiveTab('contacts')}
                        className="text-xs font-semibold text-[#BE185D] hover:text-[#9D174D] mt-2"
                      >
                        Manage contacts →
                      </button>
                    </div>
                    <div className="bg-white border border-[#F2DCE5] rounded-2xl p-5">
                      <p className="text-xs text-[#6B4C5B]">Battery Status</p>
                      <p className="font-display text-2xl font-bold text-[#1E1118] tabular-nums mt-1 flex items-center gap-1.5">
                        {battery.supported && typeof battery.level === 'number' ? (
                          <>
                            {battery.charging ? (
                              <BatteryCharging className="w-5 h-5 text-[#15803D]" />
                            ) : (
                              <Battery className="w-5 h-5 text-[#BE185D]" />
                            )}
                            {battery.level}%
                          </>
                        ) : (
                          <span className="text-sm font-medium text-[#6B4C5B]">Unsupported</span>
                        )}
                      </p>
                      <p className="text-[11px] text-[#6B4C5B] mt-2">
                        {battery.supported ? 'Shared during SOS' : 'Browser restricted'}
                      </p>
                    </div>
                  </div>

                  <div className="bg-white border border-[#F2DCE5] rounded-2xl p-5 space-y-3">
                    <div className="flex items-center justify-between">
                      <p className="text-xs font-semibold text-[#1E1118]">Quick Emergency Call</p>
                      <span className="text-[11px] text-[#6B4C5B]">One-tap dial</span>
                    </div>
                    <div className="grid grid-cols-2 gap-2.5">
                      <a
                        href="tel:112"
                        className="flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl bg-[#FEF2F2] hover:bg-[#FEE2E2] text-[#B91C1C] text-xs font-semibold"
                      >
                        <PhoneCall className="w-3.5 h-3.5" />
                        Emergency 112
                      </a>
                      <a
                        href="tel:1091"
                        className="flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl bg-[#FAF0F4] hover:bg-[#FCE7F3] text-[#9D174D] text-xs font-semibold"
                      >
                        <Phone className="w-3.5 h-3.5" />
                        Women 1091
                      </a>
                      {primaryContact ? (
                        <a
                          href={`tel:${primaryContact.phone.replace(/[\s\-()]/g, '')}`}
                          className="col-span-2 flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl border border-[#F2DCE5] hover:bg-[#FAF0F4] text-[#1E1118] text-xs font-semibold truncate"
                        >
                          <Phone className="w-3.5 h-3.5 text-[#BE185D] shrink-0" />
                          Call {primaryContact.name} ({primaryContact.relationship})
                        </a>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setActiveTab('contacts')}
                          className="col-span-2 py-2.5 px-3 rounded-xl border border-dashed border-[#E5C1D0] text-[#BE185D] text-xs font-semibold hover:bg-[#FAF0F4]"
                        >
                          + Add Primary Emergency Contact
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </div>

              {/* SMS Gateway Transparency Notice if unconfigured */}
              {!gatewayConfig.smsConfigured && (
                <div className="bg-[#FAF0F4] border border-[#F2DCE5] rounded-2xl px-5 py-4 flex flex-wrap items-center justify-between gap-3 text-xs text-[#6B4C5B]">
                  <p>
                    <strong className="text-[#1E1118]">SMS Gateway Notice:</strong> Add Twilio or
                    Fast2SMS keys in Settings → Secrets for automatic server-side SMS dispatch.
                    Until then, PinkShield records alerts honestly as unconfigured and offers a
                    one-tap device SMS fallback.
                  </p>
                  <button
                    type="button"
                    onClick={() => setActiveTab('profile')}
                    className="font-semibold text-[#BE185D] hover:text-[#9D174D] whitespace-nowrap"
                  >
                    View setup guide →
                  </button>
                </div>
              )}

              {/* Embedded Live Map Preview */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="font-display text-lg font-bold text-[#1E1118]">
                    Live GPS Map
                  </h2>
                  <button
                    type="button"
                    onClick={() => setActiveTab('location')}
                    className="text-xs font-semibold text-[#BE185D] hover:text-[#9D174D]"
                  >
                    Full Tracking Controls →
                  </button>
                </div>
                <LocationMap
                  latitude={activeAlert?.latitude ?? coords?.latitude ?? null}
                  longitude={activeAlert?.longitude ?? coords?.longitude ?? null}
                  accuracy={activeAlert?.accuracy ?? coords?.accuracy}
                  label={activeAlert ? `${profile.fullName} (Active SOS)` : profile.fullName}
                  trail={activeTrail}
                  emergency={Boolean(activeAlert)}
                  heightClass="h-[340px]"
                />
              </div>
            </div>
          )}

          {/* ---------------- TAB: CONTACTS ---------------- */}
          {activeTab === 'contacts' && (
            <ContactsPanel userId={profile.uid} contacts={contacts} />
          )}

          {/* ---------------- TAB: LOCATION ---------------- */}
          {activeTab === 'location' && (
            <div className="space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h2 className="font-display text-2xl font-bold text-[#1E1118]">
                    Real-Time GPS & Live Location
                  </h2>
                  <p className="text-sm text-[#6B4C5B] mt-1">
                    Continuous location sharing runs strictly during active SOS sessions and stops
                    automatically when resolved.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void requestCurrentLocation()}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#BE185D] hover:bg-[#9D174D] text-white text-sm font-semibold"
                >
                  <RefreshCw className="w-4 h-4" />
                  Update GPS Fix
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 bg-white border border-[#F2DCE5] rounded-2xl p-5">
                <div>
                  <p className="text-xs text-[#6B4C5B]">GPS Status</p>
                  <p className="text-sm font-semibold text-[#1E1118] mt-1">
                    {gpsStatus === 'ready'
                      ? 'Signal Active'
                      : gpsStatus === 'locating'
                        ? 'Locating...'
                        : gpsStatus === 'denied'
                          ? 'Permission Denied'
                          : gpsStatus === 'error'
                            ? 'Signal Error'
                            : 'Idle'}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-[#6B4C5B]">Latitude / Longitude</p>
                  <p className="font-mono text-sm font-semibold text-[#1E1118] tabular-nums mt-1">
                    {coords
                      ? `${coords.latitude.toFixed(6)}, ${coords.longitude.toFixed(6)}`
                      : '—'}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-[#6B4C5B]">Accuracy</p>
                  <p className="font-mono text-sm font-semibold text-[#1E1118] tabular-nums mt-1">
                    {coords?.accuracy ? `±${Math.round(coords.accuracy)} m` : '—'}
                  </p>
                </div>
              </div>

              {gpsError && (
                <div className="bg-[#FEF2F2] border border-[#FECACA] text-[#B91C1C] rounded-xl px-4 py-3 text-xs flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{gpsError}</span>
                </div>
              )}

              <LocationMap
                latitude={activeAlert?.latitude ?? coords?.latitude ?? null}
                longitude={activeAlert?.longitude ?? coords?.longitude ?? null}
                accuracy={activeAlert?.accuracy ?? coords?.accuracy}
                label={profile.fullName}
                trail={activeTrail}
                emergency={Boolean(activeAlert)}
                heightClass="h-[460px]"
              />

              <div className="bg-white border border-[#F2DCE5] rounded-2xl p-5 flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h3 className="font-display font-bold text-[#1E1118] text-sm">
                    Location Sharing Consent
                  </h3>
                  <p className="text-xs text-[#6B4C5B] mt-1">
                    Allows PinkShield to read your GPS position when you open the dashboard or
                    activate SOS.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void handleToggleConsent()}
                  className={`px-4 py-2 rounded-xl text-xs font-semibold transition-colors ${
                    profile.locationConsent
                      ? 'bg-[#BE185D] text-white hover:bg-[#9D174D]'
                      : 'bg-[#FAF0F4] text-[#6B4C5B] border border-[#F2DCE5]'
                  }`}
                >
                  {profile.locationConsent ? 'Consent Enabled' : 'Enable Consent'}
                </button>
              </div>
            </div>
          )}

          {/* ---------------- TAB: SAFETY TOOLS ---------------- */}
          {activeTab === 'safety' && (
            <div className="space-y-6">
              <div>
                <h2 className="font-display text-2xl font-bold text-[#1E1118]">
                  Smart Safety Tools
                </h2>
                <p className="text-sm text-[#6B4C5B] mt-1">
                  Hands-free triggers, discreet exit tools, check-in timer, and emergency helplines.
                </p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                {/* Shake-to-Activate SOS */}
                <div className="bg-white border border-[#F2DCE5] rounded-2xl p-6 space-y-4">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <h3 className="font-display font-bold text-[#1E1118] flex items-center gap-2">
                        <Smartphone className="w-4 h-4 text-[#BE185D]" />
                        Shake-to-Activate SOS
                      </h3>
                      <p className="text-xs text-[#6B4C5B] mt-1">
                        Triggers SOS automatically when a firm device shake is detected (supported
                        on mobile browsers with motion sensors).
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center justify-between pt-2 border-t border-[#F2DCE5]">
                    <span className="text-xs text-[#6B4C5B]">{shakeStatus}</span>
                    <button
                      type="button"
                      onClick={() => void handleToggleShake()}
                      className={`px-4 py-2 rounded-xl text-xs font-semibold ${
                        shakeEnabled
                          ? 'bg-[#DC2626] text-white'
                          : 'bg-[#FAF0F4] text-[#9D174D] hover:bg-[#FCE7F3]'
                      }`}
                    >
                      {shakeEnabled ? 'Disable Shake' : 'Enable Shake'}
                    </button>
                  </div>
                </div>

                {/* Voice-Activated SOS */}
                <div className="bg-white border border-[#F2DCE5] rounded-2xl p-6 space-y-4">
                  <div>
                    <h3 className="font-display font-bold text-[#1E1118] flex items-center gap-2">
                      {voiceEnabled ? (
                        <Mic className="w-4 h-4 text-[#DC2626]" />
                      ) : (
                        <MicOff className="w-4 h-4 text-[#BE185D]" />
                      )}
                      Voice-Activated SOS
                    </h3>
                    <p className="text-xs text-[#6B4C5B] mt-1">
                      Listens while this tab is open for keywords like “help”, “emergency”, or
                      “save me” using browser Speech Recognition.
                    </p>
                  </div>
                  <div className="flex items-center justify-between gap-2 pt-2 border-t border-[#F2DCE5]">
                    <span className="text-xs text-[#6B4C5B] truncate">{voiceStatus}</span>
                    <button
                      type="button"
                      onClick={handleToggleVoice}
                      className={`px-4 py-2 rounded-xl text-xs font-semibold shrink-0 ${
                        voiceEnabled
                          ? 'bg-[#DC2626] text-white'
                          : 'bg-[#FAF0F4] text-[#9D174D] hover:bg-[#FCE7F3]'
                      }`}
                    >
                      {voiceEnabled ? 'Stop Listening' : 'Start Listening'}
                    </button>
                  </div>
                </div>

                {/* Fake Incoming Call */}
                <div className="bg-white border border-[#F2DCE5] rounded-2xl p-6 space-y-4">
                  <div>
                    <h3 className="font-display font-bold text-[#1E1118] flex items-center gap-2">
                      <PhoneCall className="w-4 h-4 text-[#BE185D]" />
                      Fake Incoming Call
                    </h3>
                    <p className="text-xs text-[#6B4C5B] mt-1">
                      Trigger a realistic incoming call screen with ringtone to leave uncomfortable
                      situations discreetly.
                    </p>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <input
                      type="text"
                      value={fakeCallerName}
                      onChange={(e) => setFakeCallerName(e.target.value)}
                      placeholder="Caller name"
                      aria-label="Fake caller name"
                      className="px-3 py-2 rounded-xl border border-[#F2DCE5] bg-[#FDF8FA] text-xs"
                    />
                    <select
                      value={fakeCallDelay}
                      onChange={(e) => setFakeCallDelay(Number(e.target.value))}
                      aria-label="Fake call delay"
                      className="px-3 py-2 rounded-xl border border-[#F2DCE5] bg-[#FDF8FA] text-xs"
                    >
                      <option value={0}>Ring Immediately</option>
                      <option value={5}>Delay 5 seconds</option>
                      <option value={15}>Delay 15 seconds</option>
                      <option value={30}>Delay 30 seconds</option>
                    </select>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-xs text-[#6B4C5B]">
                      {fakeCallCountdown !== null
                        ? `Ringing in ${fakeCallCountdown}s...`
                        : 'Ready'}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        if (fakeCallDelay === 0) {
                          setFakeCallOpen(true);
                        } else {
                          setFakeCallCountdown(fakeCallDelay);
                        }
                      }}
                      className="px-4 py-2 rounded-xl bg-[#BE185D] hover:bg-[#9D174D] text-white text-xs font-semibold"
                    >
                      Trigger Call
                    </button>
                  </div>
                </div>

                {/* Emergency Safety Timer */}
                <div className="bg-white border border-[#F2DCE5] rounded-2xl p-6 space-y-4">
                  <div>
                    <h3 className="font-display font-bold text-[#1E1118] flex items-center gap-2">
                      <Clock className="w-4 h-4 text-[#BE185D]" />
                      Emergency Safety Timer
                    </h3>
                    <p className="text-xs text-[#6B4C5B] mt-1">
                      Set a trip check-in countdown. If you do not confirm safe arrival before time
                      runs out, SOS activates automatically.
                    </p>
                  </div>
                  <div className="flex items-center gap-3">
                    <select
                      value={safetyTimerMinutes}
                      onChange={(e) => setSafetyTimerMinutes(Number(e.target.value))}
                      aria-label="Safety timer duration"
                      className="flex-1 px-3 py-2 rounded-xl border border-[#F2DCE5] bg-[#FDF8FA] text-xs"
                    >
                      <option value={1}>1 minute (Quick Test)</option>
                      <option value={5}>5 minutes</option>
                      <option value={15}>15 minutes</option>
                      <option value={30}>30 minutes</option>
                      <option value={60}>60 minutes</option>
                    </select>
                    {safetyTimerRemaining === null ? (
                      <button
                        type="button"
                        onClick={() => setSafetyTimerRemaining(safetyTimerMinutes * 60)}
                        className="px-4 py-2 rounded-xl bg-[#BE185D] hover:bg-[#9D174D] text-white text-xs font-semibold whitespace-nowrap"
                      >
                        Start Timer
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setSafetyTimerRemaining(null)}
                        className="px-4 py-2 rounded-xl bg-[#15803D] text-white text-xs font-semibold whitespace-nowrap"
                      >
                        I Am Safe ({formatTimer(safetyTimerRemaining)})
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {/* Emergency Helplines */}
              <div className="bg-white border border-[#F2DCE5] rounded-2xl overflow-hidden">
                <div className="px-6 py-4 border-b border-[#F2DCE5] flex items-center justify-between">
                  <h3 className="font-display font-bold text-[#1E1118]">
                    Quick Help & Emergency Helplines
                  </h3>
                  <button
                    type="button"
                    onClick={() => void handleSafeArrival()}
                    className="text-xs font-semibold text-[#15803D] hover:text-[#166534]"
                  >
                    Confirm Safe Arrival
                  </button>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 divide-y sm:divide-y-0 divide-[#F2DCE5]">
                  {EMERGENCY_HELPLINES.map((line) => (
                    <a
                      key={line.number}
                      href={`tel:${line.number}`}
                      className="p-5 hover:bg-[#FDF8FA] transition-colors flex items-center justify-between gap-3 border-b border-r border-[#F2DCE5]"
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-[#1E1118]">{line.name}</p>
                        <p className="text-xs text-[#6B4C5B] mt-0.5">{line.description}</p>
                      </div>
                      <span className="font-mono text-lg font-bold text-[#BE185D] tabular-nums shrink-0">
                        {line.number}
                      </span>
                    </a>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* ---------------- TAB: HISTORY ---------------- */}
          {activeTab === 'history' && (
            <div className="space-y-6">
              <div>
                <h2 className="font-display text-2xl font-bold text-[#1E1118]">
                  Emergency History
                </h2>
                <p className="text-sm text-[#6B4C5B] mt-1">
                  Review your past SOS alerts, GPS links, and SMS delivery records.
                </p>
              </div>

              {alerts.length === 0 ? (
                <div className="bg-white border border-[#F2DCE5] rounded-2xl p-12 text-center">
                  <ShieldCheck className="w-10 h-10 text-[#BE185D] mx-auto mb-3" />
                  <h3 className="font-display text-lg font-bold text-[#1E1118]">
                    No Emergency Alerts Recorded
                  </h3>
                  <p className="text-sm text-[#6B4C5B] mt-1">
                    When you activate an SOS alert, the complete timeline and location history will
                    appear here.
                  </p>
                </div>
              ) : (
                <div className="bg-white border border-[#F2DCE5] rounded-2xl overflow-hidden overflow-x-auto">
                  <table className="w-full text-left border-collapse min-w-[700px]">
                    <thead>
                      <tr className="bg-[#FAF0F4] border-b border-[#F2DCE5] text-xs font-semibold text-[#6B4C5B]">
                        <th className="px-5 py-3">Date & Time</th>
                        <th className="px-5 py-3">Trigger</th>
                        <th className="px-5 py-3">Status</th>
                        <th className="px-5 py-3">SMS Delivery</th>
                        <th className="px-5 py-3">Location</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#F2DCE5] text-sm">
                      {alerts.map((alert) => (
                        <tr key={alert.id} className="hover:bg-[#FDF8FA]">
                          <td className="px-5 py-3.5 text-[#1E1118] font-mono text-xs tabular-nums">
                            {formatDateTime(alert.activatedAt)}
                          </td>
                          <td className="px-5 py-3.5 text-[#6B4C5B] capitalize text-xs">
                            {alert.triggerMethod}
                          </td>
                          <td className="px-5 py-3.5 text-xs font-semibold capitalize">
                            <span
                              className={
                                alert.status === 'resolved' || alert.status === 'cancelled'
                                  ? 'text-[#15803D]'
                                  : 'text-[#DC2626]'
                              }
                            >
                              {alert.status}
                            </span>
                          </td>
                          <td className="px-5 py-3.5 text-xs text-[#6B4C5B] tabular-nums">
                            {alert.smsSentCount}/{alert.smsTotalCount} ({alert.smsStatus})
                          </td>
                          <td className="px-5 py-3.5 text-xs">
                            <a
                              href={alert.googleMapsUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 font-semibold text-[#BE185D] hover:text-[#9D174D]"
                            >
                              Open Map
                              <ExternalLink className="w-3.5 h-3.5" />
                            </a>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* ---------------- TAB: PROFILE ---------------- */}
          {activeTab === 'profile' && (
            <div className="space-y-6 max-w-3xl">
              <div>
                <h2 className="font-display text-2xl font-bold text-[#1E1118]">
                  Profile & Security Settings
                </h2>
                <p className="text-sm text-[#6B4C5B] mt-1">
                  Manage your PinkShield identity, phone number, privacy consent, and SMS setup.
                </p>
              </div>

              <form
                onSubmit={handleSaveProfile}
                className="bg-white border border-[#F2DCE5] rounded-2xl p-6 space-y-5"
              >
                <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-[#F2DCE5]">
                  <div>
                    <p className="text-xs text-[#6B4C5B]">Unique PinkShield ID</p>
                    <p className="font-mono text-xl font-bold text-[#BE185D] tabular-nums">
                      {profile.userCode}
                    </p>
                  </div>
                  <div className="text-right text-xs text-[#6B4C5B]">
                    <p>Registered {formatDateTime(profile.registeredAt)}</p>
                    <p className="mt-0.5 capitalize">Role: {profile.role} · Account: {profile.status}</p>
                  </div>
                </div>

                {profileError && (
                  <p className="text-xs text-[#B91C1C] bg-[#FEF2F2] border border-[#FECACA] rounded-xl px-3.5 py-2.5">
                    {profileError}
                  </p>
                )}
                {profileNotice && (
                  <p className="text-xs text-[#15803D] bg-[#ECFDF5] border border-[#BBF7D0] rounded-xl px-3.5 py-2.5">
                    {profileNotice}
                  </p>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-semibold text-[#1E1118] mb-1.5">
                      Full Name
                    </label>
                    <input
                      type="text"
                      required
                      value={editName}
                      onChange={(e) => setEditName(e.target.value)}
                      className="w-full px-3.5 py-2.5 rounded-xl border border-[#F2DCE5] bg-[#FDF8FA] text-sm focus:bg-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#1E1118] mb-1.5">
                      Phone Number
                    </label>
                    <input
                      type="tel"
                      value={editPhone}
                      onChange={(e) => setEditPhone(e.target.value)}
                      placeholder="+91 98765 43210"
                      className="w-full px-3.5 py-2.5 rounded-xl border border-[#F2DCE5] bg-[#FDF8FA] text-sm font-mono focus:bg-white"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[#1E1118] mb-1.5">
                    Email Address
                  </label>
                  <input
                    type="email"
                    disabled
                    value={profile.email}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#F2DCE5] bg-[#FAF0F4] text-sm text-[#6B4C5B]"
                  />
                </div>

                <div className="flex flex-wrap items-center gap-3 pt-2">
                  <button
                    type="submit"
                    disabled={profileSaving}
                    className="px-5 py-2.5 rounded-xl bg-[#BE185D] hover:bg-[#9D174D] text-white text-sm font-semibold disabled:opacity-60"
                  >
                    {profileSaving ? 'Saving...' : 'Save Changes'}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleSendPasswordReset()}
                    className="px-5 py-2.5 rounded-xl border border-[#F2DCE5] text-[#6B4C5B] hover:bg-[#FAF0F4] text-sm font-semibold"
                  >
                    Send Password Reset
                  </button>
                  <button
                    type="button"
                    onClick={onSignOut}
                    className="px-5 py-2.5 rounded-xl border border-[#FECACA] text-[#B91C1C] hover:bg-[#FEF2F2] text-sm font-semibold"
                  >
                    Sign Out
                  </button>
                </div>
              </form>

              {/* SMS Gateway Setup Reference */}
              <div className="bg-white border border-[#F2DCE5] rounded-2xl p-6 space-y-3">
                <h3 className="font-display font-bold text-[#1E1118] text-base">
                  SMS Gateway Configuration
                </h3>
                <p className="text-xs text-[#6B4C5B] leading-relaxed">
                  Current status:{' '}
                  <strong className={gatewayConfig.smsConfigured ? 'text-[#15803D]' : 'text-[#BE185D]'}>
                    {gatewayConfig.smsConfigured
                      ? `Connected (${gatewayConfig.smsProvider})`
                      : 'Not configured (using device SMS fallback)'}
                  </strong>
                </p>
                <p className="text-xs text-[#6B4C5B] leading-relaxed">
                  To enable real automatic SMS delivery from the PinkShield server, add either of
                  the following sets of environment variables in <strong>Settings → Secrets</strong>:
                </p>
                <div className="bg-[#FAF0F4] border border-[#F2DCE5] rounded-xl p-4 font-mono text-xs text-[#1E1118] space-y-1">
                  <p>TWILIO_ACCOUNT_SID=AC...</p>
                  <p>TWILIO_AUTH_TOKEN=...</p>
                  <p>TWILIO_FROM_NUMBER=+1...</p>
                  <p className="text-[#6B4C5B] pt-2">Or (India - Fast2SMS):</p>
                  <p>FAST2SMS_API_KEY=...</p>
                </div>
              </div>
            </div>
          )}
        </main>
      </div>

      {/* Mobile Bottom Tab Navigation (Compact, <=15% viewport height) */}
      <nav className="lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur-md border-t border-[#F2DCE5] grid grid-cols-6 h-15">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveTab(item.id)}
              className={`flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium transition-colors ${
                isActive ? 'text-[#BE185D] font-semibold' : 'text-[#6B4C5B]'
              }`}
            >
              <Icon className="w-4 h-4" />
              <span className="truncate max-w-full px-0.5">
                {item.id === 'safety' ? 'Tools' : item.label}
              </span>
            </button>
          );
        })}
      </nav>

      {/* Fake Call Full-Screen Overlay */}
      {fakeCallOpen && (
        <FakeCallModal
          callerName={fakeCallerName || 'Mom'}
          onClose={() => setFakeCallOpen(false)}
        />
      )}
    </div>
  );
}
