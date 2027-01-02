import { useEffect, useMemo, useRef, useState } from 'react';
import {
  addDoc,
  collection,
  doc,
  limit,
  onSnapshot,
  query,
  updateDoc,
} from 'firebase/firestore';
import {
  Activity,
  Ban,
  Battery,
  Bell,
  CheckCircle2,
  Download,
  ExternalLink,
  FileText,
  LayoutDashboard,
  LogOut,
  MapPin,
  Search,
  ShieldAlert,
  ShieldCheck,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { alarmEngine } from '../lib/alarm';
import { endLiveTrackSession, notifyRealtimeEvent } from '../lib/api';
import {
  exportAlertsToCsv,
  exportReportsToCsv,
  formatDateTime,
  formatRelativeTime,
  triggerBrowserNotification,
} from '../lib/safety';
import type {
  AdminTab,
  AppNotification,
  EmergencyMessage,
  EmergencyReport,
  LocationPoint,
  LoginActivity,
  SmsGatewayConfig,
  SosAlert,
  SosStatus,
  UserProfile,
} from '../types';
import { LocationMap } from './LocationMap';

interface AdminPortalProps {
  adminProfile: UserProfile;
  onlineUids: string[];
  wsConnected: boolean;
  gatewayConfig: SmsGatewayConfig;
  lastWsEvent: { type: string; alertId?: string; title?: string; message?: string; ts: number } | null;
  onSwitchToUser: () => void;
  onSignOut: () => void;
}

const ADMIN_NAV: Array<{ id: AdminTab; label: string; icon: typeof LayoutDashboard }> = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'live-sos', label: 'Live SOS', icon: ShieldAlert },
  { id: 'users', label: 'Users', icon: Users },
  { id: 'activity', label: 'Login Activity', icon: Activity },
  { id: 'reports', label: 'Reports', icon: FileText },
];

export function AdminPortal({
  adminProfile,
  onlineUids,
  wsConnected,
  gatewayConfig,
  lastWsEvent,
  onSwitchToUser,
  onSignOut,
}: AdminPortalProps) {
  const [activeTab, setActiveTab] = useState<AdminTab>('overview');
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [alerts, setAlerts] = useState<SosAlert[]>([]);
  const [messages, setMessages] = useState<EmergencyMessage[]>([]);
  const [locationPoints, setLocationPoints] = useState<LocationPoint[]>([]);
  const [loginActivity, setLoginActivity] = useState<LoginActivity[]>([]);
  const [reports, setReports] = useState<EmergencyReport[]>([]);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);

  const [selectedAlertId, setSelectedAlertId] = useState<string | null>(null);
  const [adminNoteDraft, setAdminNoteDraft] = useState('');
  const [actionBusy, setActionBusy] = useState(false);

  const [userSearch, setUserSearch] = useState('');
  const [userFilter, setUserFilter] = useState<'all' | 'online' | 'active' | 'blocked'>('all');
  const [selectedUser, setSelectedUser] = useState<UserProfile | null>(null);

  const [activitySearch, setActivitySearch] = useState('');
  const [activityFilter, setActivityFilter] = useState<'all' | 'login' | 'logout' | 'register'>('all');

  const [reportSearch, setReportSearch] = useState('');
  const [reportFilter, setReportFilter] = useState<'all' | 'active' | 'resolved' | 'cancelled'>('all');

  const [showNotifs, setShowNotifs] = useState(false);
  const [incomingSosToast, setIncomingSosToast] = useState<string | null>(null);

  const knownActiveIdsRef = useRef<Set<string> | null>(null);

  // Real-time Firestore collections for Super Admin monitoring
  useEffect(() => {
    const unsubUsers = onSnapshot(
      query(collection(db, 'users'), limit(200)),
      (snap) => {
        const list = snap.docs.map((d) => d.data() as UserProfile);
        list.sort((a, b) => b.registeredAt.localeCompare(a.registeredAt));
        setUsers(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'users'),
    );

    const unsubAlerts = onSnapshot(
      query(collection(db, 'sos_alerts'), limit(200)),
      (snap) => {
        const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<SosAlert, 'id'>) }));
        list.sort((a, b) => b.activatedAt.localeCompare(a.activatedAt));

        const activeNow = list.filter((a) => !['resolved', 'cancelled'].includes(a.status));
        if (knownActiveIdsRef.current !== null) {
          for (const alert of activeNow) {
            if (!knownActiveIdsRef.current.has(alert.id)) {
              alarmEngine.playAdminAlertChime();
              setIncomingSosToast(`${alert.userName} (${alert.userCode}) activated emergency SOS.`);
              void triggerBrowserNotification(
                `SOS ALERT: ${alert.userName}`,
                `User ${alert.userCode} triggered emergency SOS.`,
              );
              setSelectedAlertId(alert.id);
              break;
            }
          }
        }
        knownActiveIdsRef.current = new Set(activeNow.map((a) => a.id));
        setAlerts(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'sos_alerts'),
    );

    const unsubMessages = onSnapshot(
      query(collection(db, 'emergency_messages'), limit(200)),
      (snap) => {
        const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<EmergencyMessage, 'id'>) }));
        list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
        setMessages(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'emergency_messages'),
    );

    const unsubPoints = onSnapshot(
      query(collection(db, 'location_history'), limit(250)),
      (snap) => {
        const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<LocationPoint, 'id'>) }));
        setLocationPoints(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'location_history'),
    );

    const unsubActivity = onSnapshot(
      query(collection(db, 'login_activity'), limit(200)),
      (snap) => {
        const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<LoginActivity, 'id'>) }));
        list.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
        setLoginActivity(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'login_activity'),
    );

    const unsubReports = onSnapshot(
      query(collection(db, 'emergency_reports'), limit(200)),
      (snap) => {
        const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<EmergencyReport, 'id'>) }));
        list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
        setReports(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'emergency_reports'),
    );

    const unsubNotifs = onSnapshot(
      query(collection(db, 'notifications'), limit(80)),
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<AppNotification, 'id'>) }))
          .filter((n) => n.targetRole === 'admin');
        list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
        setNotifications(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'notifications'),
    );

    return () => {
      unsubUsers();
      unsubAlerts();
      unsubMessages();
      unsubPoints();
      unsubActivity();
      unsubReports();
      unsubNotifs();
    };
  }, []);

  // React to WebSocket real-time alerts
  useEffect(() => {
    if (!lastWsEvent) return;
    if (lastWsEvent.type === 'sos:activated') {
      alarmEngine.playAdminAlertChime();
      setIncomingSosToast(
        lastWsEvent.message || 'New live SOS emergency alert received.',
      );
      if (lastWsEvent.alertId) {
        setSelectedAlertId(lastWsEvent.alertId);
      }
    }
  }, [lastWsEvent]);

  const onlineSet = useMemo(() => {
    const s = new Set(onlineUids);
    const now = Date.now();
    users.forEach((u) => {
      const seenMs = new Date(u.lastSeenAt).getTime();
      if (u.isOnline && Number.isFinite(seenMs) && now - seenMs < 120000) {
        s.add(u.uid);
      }
    });
    return s;
  }, [onlineUids, users]);

  const stats = useMemo(() => {
    const totalUsers = users.length;
    const onlineUsers = users.filter((u) => onlineSet.has(u.uid)).length;
    const offlineUsers = Math.max(0, totalUsers - onlineUsers);
    const totalAlerts = alerts.length;
    const activeAlerts = alerts.filter((a) => !['resolved', 'cancelled'].includes(a.status)).length;
    const resolvedAlerts = alerts.filter((a) => a.status === 'resolved').length;
    return { totalUsers, onlineUsers, offlineUsers, totalAlerts, activeAlerts, resolvedAlerts };
  }, [users, onlineSet, alerts]);

  const activeAlertsList = useMemo(
    () => alerts.filter((a) => !['resolved', 'cancelled'].includes(a.status)),
    [alerts],
  );

  const selectedAlert = useMemo(() => {
    if (selectedAlertId) {
      const found = alerts.find((a) => a.id === selectedAlertId);
      if (found) return found;
    }
    return activeAlertsList[0] || alerts[0] || null;
  }, [selectedAlertId, alerts, activeAlertsList]);

  useEffect(() => {
    setAdminNoteDraft(selectedAlert?.adminNote || '');
  }, [selectedAlert?.id, selectedAlert?.adminNote]);

  const selectedAlertMessages = useMemo(
    () => (selectedAlert ? messages.filter((m) => m.alertId === selectedAlert.id) : []),
    [selectedAlert, messages],
  );

  const selectedAlertTrail = useMemo(
    () =>
      selectedAlert
        ? locationPoints
            .filter((p) => p.alertId === selectedAlert.id)
            .sort((a, b) => a.capturedAt.localeCompare(b.capturedAt))
        : [],
    [selectedAlert, locationPoints],
  );

  const unreadNotifs = useMemo(
    () => notifications.filter((n) => !n.read).length,
    [notifications],
  );

  const filteredUsers = useMemo(() => {
    const q = userSearch.trim().toLowerCase();
    return users.filter((u) => {
      const isOnline = onlineSet.has(u.uid);
      if (userFilter === 'online' && !isOnline) return false;
      if (userFilter === 'active' && u.status !== 'active') return false;
      if (userFilter === 'blocked' && u.status !== 'blocked') return false;
      if (!q) return true;
      return (
        u.fullName.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        u.userCode.toLowerCase().includes(q) ||
        (u.phone || '').toLowerCase().includes(q)
      );
    });
  }, [users, onlineSet, userSearch, userFilter]);

  const filteredActivity = useMemo(() => {
    const q = activitySearch.trim().toLowerCase();
    return loginActivity.filter((ev) => {
      if (activityFilter !== 'all' && ev.eventType !== activityFilter) return false;
      if (!q) return true;
      return (
        ev.userEmail.toLowerCase().includes(q) ||
        (ev.userName || '').toLowerCase().includes(q) ||
        (ev.userCode || '').toLowerCase().includes(q)
      );
    });
  }, [loginActivity, activitySearch, activityFilter]);

  const filteredReports = useMemo(() => {
    const q = reportSearch.trim().toLowerCase();
    return alerts.filter((a) => {
      if (reportFilter === 'active' && ['resolved', 'cancelled'].includes(a.status)) return false;
      if (reportFilter === 'resolved' && a.status !== 'resolved') return false;
      if (reportFilter === 'cancelled' && a.status !== 'cancelled') return false;
      if (!q) return true;
      return (
        a.userName.toLowerCase().includes(q) ||
        a.userCode.toLowerCase().includes(q) ||
        a.id.toLowerCase().includes(q) ||
        a.smsStatus.toLowerCase().includes(q)
      );
    });
  }, [alerts, reportSearch, reportFilter]);

  const handleUpdateAlertStatus = async (alert: SosAlert, nextStatus: SosStatus) => {
    setActionBusy(true);
    const nowIso = new Date().toISOString();
    try {
      const updatePayload: Record<string, unknown> = {
        status: nextStatus,
        acknowledgedBy: adminProfile.email,
        adminNote: adminNoteDraft.trim().slice(0, 500),
        updatedAt: nowIso,
      };
      if (nextStatus === 'resolved' || nextStatus === 'cancelled') {
        updatePayload.resolvedAt = nowIso;
        updatePayload.alarmActive = false;
      }

      await updateDoc(doc(db, 'sos_alerts', alert.id), updatePayload);

      if (nextStatus === 'resolved' || nextStatus === 'cancelled') {
        await updateDoc(doc(db, 'users', alert.userId), {
          safetyStatus: 'safe',
          updatedAt: nowIso,
        });
        await addDoc(collection(db, 'emergency_reports'), {
          alertId: alert.id,
          userId: alert.userId,
          userCode: alert.userCode,
          userName: alert.userName,
          summary:
            adminNoteDraft.trim() ||
            `Emergency alert marked ${nextStatus} by administrator ${adminProfile.fullName}.`,
          outcome: nextStatus === 'resolved' ? 'resolved' : 'cancelled',
          smsStatus: alert.smsStatus,
          googleMapsUrl: alert.googleMapsUrl,
          createdBy: adminProfile.email,
          createdAt: nowIso,
        });
        await endLiveTrackSession(alert.id, nextStatus);
      }

      await addDoc(collection(db, 'notifications'), {
        targetUserId: alert.userId,
        targetRole: 'user',
        type: 'status_update',
        title: `SOS Update: ${nextStatus.toUpperCase()}`,
        message:
          adminNoteDraft.trim() ||
          `Admin ${adminProfile.fullName} updated your emergency status to ${nextStatus}.`,
        alertId: alert.id,
        read: false,
        createdAt: nowIso,
      });

      void notifyRealtimeEvent({
        type: 'sos:status',
        targetUserId: alert.userId,
        alertId: alert.id,
        title: `SOS ${nextStatus}`,
        message: adminNoteDraft.trim() || `Emergency status updated to ${nextStatus}.`,
        status: nextStatus,
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `sos_alerts/${alert.id}`);
    } finally {
      setActionBusy(false);
    }
  };

  const handleToggleBlockUser = async (user: UserProfile) => {
    const nextStatus = user.status === 'blocked' ? 'active' : 'blocked';
    const nowIso = new Date().toISOString();
    try {
      await updateDoc(doc(db, 'users', user.uid), {
        status: nextStatus,
        updatedAt: nowIso,
      });
      if (selectedUser?.uid === user.uid) {
        setSelectedUser({ ...user, status: nextStatus });
      }
      await addDoc(collection(db, 'notifications'), {
        targetUserId: user.uid,
        targetRole: 'user',
        type: 'security',
        title: nextStatus === 'blocked' ? 'Account Restricted' : 'Account Restored',
        message:
          nextStatus === 'blocked'
            ? 'Your PinkShield account has been suspended by an administrator.'
            : 'Your PinkShield account access has been restored.',
        read: false,
        createdAt: nowIso,
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `users/${user.uid}`);
    }
  };

  const handleMarkNotifsRead = async () => {
    const unread = notifications.filter((n) => !n.read);
    await Promise.all(
      unread.map((n) =>
        updateDoc(doc(db, 'notifications', n.id), { read: true }).catch(() => {}),
      ),
    );
  };

  return (
    <div className="min-h-screen bg-[#FDF8FA] flex">
      {/* Desktop Admin Sidebar */}
      <aside className="hidden lg:flex lg:flex-col lg:w-64 lg:shrink-0 bg-[#1E1118] text-white sticky top-0 h-screen">
        <div className="px-6 py-5 border-b border-white/10 flex items-center gap-3">
          <img
            src="/src/assets/images/pinkshield_emblem_art_1798610376999.jpg"
            alt="PinkShield emblem"
            referrerPolicy="no-referrer"
            className="w-9 h-9 rounded-xl object-cover border border-white/20"
          />
          <div className="min-w-0">
            <span className="font-display text-lg font-bold tracking-tight block leading-tight">
              PinkShield
            </span>
            <span className="text-[11px] text-[#FBCFE8]">Super Admin Console</span>
          </div>
        </div>

        <nav className="flex-1 p-4 space-y-1 overflow-y-auto">
          {ADMIN_NAV.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`w-full flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl text-sm font-medium transition-colors whitespace-nowrap ${
                  isActive
                    ? 'bg-[#BE185D] text-white font-semibold'
                    : 'text-white/75 hover:bg-white/10 hover:text-white'
                }`}
              >
                <span className="flex items-center gap-3">
                  <Icon className="w-4 h-4 shrink-0" />
                  {item.label}
                </span>
                {item.id === 'live-sos' && stats.activeAlerts > 0 && (
                  <span className="min-w-[20px] h-5 px-1.5 rounded-full bg-[#DC2626] text-white text-[11px] font-bold flex items-center justify-center tabular-nums">
                    {stats.activeAlerts}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-white/10 space-y-2">
          <button
            type="button"
            onClick={onSwitchToUser}
            className="w-full py-2.5 px-3.5 rounded-xl bg-white/10 hover:bg-white/15 text-white text-xs font-semibold transition-colors"
          >
            Switch to User Portal
          </button>
          <button
            type="button"
            onClick={onSignOut}
            className="w-full flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold text-white/70 hover:text-white hover:bg-white/10 transition-colors"
          >
            <LogOut className="w-4 h-4" />
            Sign Out
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 min-w-0 flex flex-col pb-20 lg:pb-0">
        {/* Top Bar */}
        <header className="sticky top-0 z-30 bg-white border-b border-[#F2DCE5] px-4 sm:px-6 lg:px-8 h-14 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <span className="lg:hidden font-display text-lg font-bold text-[#BE185D] whitespace-nowrap">
              PinkShield Admin
            </span>
            <div className="hidden lg:flex items-center gap-2 text-xs text-[#6B4C5B]">
              <span className="font-semibold text-[#1E1118]">Emergency Monitoring</span>
              <span aria-hidden="true">·</span>
              <span>{wsConnected ? 'WebSocket Live' : 'Realtime DB Active'}</span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">
                SMS Gateway: {gatewayConfig.smsConfigured ? gatewayConfig.smsProvider : 'Unconfigured'}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  const next = !showNotifs;
                  setShowNotifs(next);
                  if (next) void handleMarkNotifsRead();
                }}
                className="relative p-2 rounded-lg text-[#6B4C5B] hover:bg-[#FAF0F4] hover:text-[#BE185D]"
                aria-label="Admin notifications"
              >
                <Bell className="w-4 h-4" />
                {unreadNotifs > 0 && (
                  <span className="absolute -top-0.5 -right-0.5 min-w-[16px] h-4 px-1 rounded-full bg-[#DC2626] text-white text-[10px] font-bold flex items-center justify-center tabular-nums">
                    {unreadNotifs}
                  </span>
                )}
              </button>

              {showNotifs && (
                <div className="absolute right-0 mt-2 w-80 max-w-[90vw] bg-white border border-[#F2DCE5] rounded-2xl shadow-lg overflow-hidden z-50">
                  <div className="px-4 py-3 border-b border-[#F2DCE5] flex items-center justify-between">
                    <span className="font-display font-semibold text-sm text-[#1E1118]">
                      Admin Alerts
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowNotifs(false)}
                      className="text-[#6B4C5B]"
                      aria-label="Close alerts"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                  <div className="max-h-80 overflow-y-auto divide-y divide-[#F2DCE5]">
                    {notifications.length === 0 ? (
                      <p className="p-5 text-xs text-center text-[#6B4C5B]">No alerts yet.</p>
                    ) : (
                      notifications.map((n) => (
                        <button
                          key={n.id}
                          type="button"
                          onClick={() => {
                            if (n.alertId) {
                              setSelectedAlertId(n.alertId);
                              setActiveTab('live-sos');
                            }
                            setShowNotifs(false);
                          }}
                          className="w-full p-4 text-left hover:bg-[#FDF8FA]"
                        >
                          <p className="text-xs font-semibold text-[#1E1118]">{n.title}</p>
                          <p className="text-xs text-[#6B4C5B] mt-1">{n.message}</p>
                          <p className="text-[11px] text-[#6B4C5B]/80 mt-1">
                            {formatRelativeTime(n.createdAt)}
                          </p>
                        </button>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={onSwitchToUser}
              className="lg:hidden px-2.5 py-1.5 rounded-lg bg-[#FAF0F4] text-[#9D174D] text-xs font-semibold"
            >
              User View
            </button>
          </div>
        </header>

        <main className="flex-1 w-full max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8 space-y-6">
          {/* Incoming SOS Live Toast */}
          {incomingSosToast && (
            <div className="bg-[#DC2626] text-white rounded-2xl px-5 py-4 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3 text-sm font-semibold">
                <ShieldAlert className="w-5 h-5 shrink-0" />
                <span>{incomingSosToast}</span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab('live-sos');
                    setIncomingSosToast(null);
                  }}
                  className="px-3.5 py-1.5 rounded-lg bg-white text-[#DC2626] text-xs font-bold"
                >
                  Open Live SOS
                </button>
                <button
                  type="button"
                  onClick={() => setIncomingSosToast(null)}
                  className="p-1.5 rounded-lg hover:bg-white/15"
                  aria-label="Dismiss toast"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}

          {/* ---------------- TAB: OVERVIEW ---------------- */}
          {activeTab === 'overview' && (
            <div className="space-y-6">
              <div>
                <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#1E1118]">
                  Super Admin Dashboard
                </h1>
                <p className="text-sm text-[#6B4C5B] mt-1">
                  Live database metrics for registered users, online presence, and emergency SOS
                  monitoring.
                </p>
              </div>

              {/* Dynamic KPI Strip */}
              <div className="grid grid-cols-2 lg:grid-cols-6 gap-4">
                {[
                  { label: 'Total Users', value: stats.totalUsers, color: 'text-[#1E1118]' },
                  { label: 'Online Users', value: stats.onlineUsers, color: 'text-[#15803D]' },
                  { label: 'Offline Users', value: stats.offlineUsers, color: 'text-[#6B4C5B]' },
                  { label: 'Total Alerts', value: stats.totalAlerts, color: 'text-[#BE185D]' },
                  { label: 'Active SOS', value: stats.activeAlerts, color: 'text-[#DC2626]' },
                  { label: 'Resolved SOS', value: stats.resolvedAlerts, color: 'text-[#15803D]' },
                ].map((kpi) => (
                  <div
                    key={kpi.label}
                    className="bg-white border border-[#F2DCE5] rounded-2xl p-5"
                  >
                    <p className="text-xs text-[#6B4C5B]">{kpi.label}</p>
                    <p className={`font-display text-3xl font-extrabold tabular-nums mt-1 ${kpi.color}`}>
                      {kpi.value}
                    </p>
                  </div>
                ))}
              </div>

              {/* Active SOS Spotlight */}
              {activeAlertsList.length > 0 ? (
                <div className="bg-[#FEF2F2] border border-[#FECACA] rounded-2xl p-6 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <p className="text-xs font-semibold text-[#B91C1C]">
                        Immediate Attention Required · {activeAlertsList.length} Active Alert(s)
                      </p>
                      <h2 className="font-display text-xl font-bold text-[#1E1118] mt-1">
                        Active SOS Emergencies
                      </h2>
                    </div>
                    <button
                      type="button"
                      onClick={() => setActiveTab('live-sos')}
                      className="px-4 py-2 rounded-xl bg-[#DC2626] hover:bg-[#B91C1C] text-white text-xs font-semibold"
                    >
                      Open Monitoring Console
                    </button>
                  </div>
                  <div className="bg-white border border-[#FECACA] rounded-xl divide-y divide-[#F2DCE5]">
                    {activeAlertsList.map((alert) => (
                      <div
                        key={alert.id}
                        className="p-4 flex flex-wrap items-center justify-between gap-3"
                      >
                        <div>
                          <p className="text-sm font-bold text-[#1E1118]">
                            {alert.userName}{' '}
                            <span className="font-mono text-xs font-normal text-[#6B4C5B]">
                              · {alert.userCode}
                            </span>
                          </p>
                          <p className="text-xs text-[#6B4C5B] mt-0.5">
                            Status: <span className="capitalize font-semibold text-[#DC2626]">{alert.status}</span> ·
                            Activated {formatRelativeTime(alert.activatedAt)} · SMS: {alert.smsSentCount}/{alert.smsTotalCount} ({alert.smsStatus})
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedAlertId(alert.id);
                            setActiveTab('live-sos');
                          }}
                          className="px-3.5 py-2 rounded-xl bg-[#FAF0F4] hover:bg-[#FCE7F3] text-[#9D174D] text-xs font-semibold"
                        >
                          Monitor Location
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="bg-white border border-[#F2DCE5] rounded-2xl p-8 flex flex-wrap items-center justify-between gap-4">
                  <div className="flex items-center gap-4">
                    <div className="w-12 h-12 rounded-2xl bg-[#ECFDF5] text-[#15803D] flex items-center justify-center">
                      <ShieldCheck className="w-6 h-6" />
                    </div>
                    <div>
                      <h2 className="font-display text-lg font-bold text-[#1E1118]">
                        No Active SOS Emergencies
                      </h2>
                      <p className="text-sm text-[#6B4C5B]">
                        Real-time listeners are standing by. Incoming SOS alerts appear here
                        instantly with sound notification.
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveTab('users')}
                    className="px-4 py-2 rounded-xl border border-[#F2DCE5] text-xs font-semibold text-[#6B4C5B] hover:bg-[#FAF0F4]"
                  >
                    Manage Users
                  </button>
                </div>
              )}

              {/* Recent Emergency Records */}
              <div className="bg-white border border-[#F2DCE5] rounded-2xl overflow-hidden">
                <div className="px-6 py-4 border-b border-[#F2DCE5] flex items-center justify-between">
                  <h2 className="font-display text-base font-bold text-[#1E1118]">
                    Recent Emergency Alerts
                  </h2>
                  <button
                    type="button"
                    onClick={() => setActiveTab('reports')}
                    className="text-xs font-semibold text-[#BE185D] hover:text-[#9D174D]"
                  >
                    View all reports →
                  </button>
                </div>
                {alerts.length === 0 ? (
                  <p className="p-8 text-sm text-center text-[#6B4C5B]">
                    No emergency alerts have been recorded yet.
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse min-w-[680px]">
                      <thead>
                        <tr className="bg-[#FAF0F4] border-b border-[#F2DCE5] text-xs font-semibold text-[#6B4C5B]">
                          <th className="px-5 py-3">User</th>
                          <th className="px-5 py-3">Activated</th>
                          <th className="px-5 py-3">Status</th>
                          <th className="px-5 py-3">SMS Status</th>
                          <th className="px-5 py-3">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#F2DCE5] text-xs">
                        {alerts.slice(0, 8).map((alert) => (
                          <tr key={alert.id} className="hover:bg-[#FDF8FA]">
                            <td className="px-5 py-3.5">
                              <p className="font-semibold text-[#1E1118]">{alert.userName}</p>
                              <p className="font-mono text-[#6B4C5B] tabular-nums">{alert.userCode}</p>
                            </td>
                            <td className="px-5 py-3.5 font-mono text-[#6B4C5B] tabular-nums">
                              {formatDateTime(alert.activatedAt)}
                            </td>
                            <td className="px-5 py-3.5 font-semibold capitalize">
                              <span
                                className={
                                  ['resolved', 'cancelled'].includes(alert.status)
                                    ? 'text-[#15803D]'
                                    : 'text-[#DC2626]'
                                }
                              >
                                {alert.status}
                              </span>
                            </td>
                            <td className="px-5 py-3.5 text-[#6B4C5B] tabular-nums">
                              {alert.smsSentCount}/{alert.smsTotalCount} ({alert.smsStatus})
                            </td>
                            <td className="px-5 py-3.5">
                              <button
                                type="button"
                                onClick={() => {
                                  setSelectedAlertId(alert.id);
                                  setActiveTab('live-sos');
                                }}
                                className="font-semibold text-[#BE185D] hover:text-[#9D174D]"
                              >
                                Inspect →
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* ---------------- TAB: LIVE SOS MONITORING ---------------- */}
          {activeTab === 'live-sos' && (
            <div className="space-y-6">
              <div>
                <h1 className="font-display text-2xl font-bold text-[#1E1118]">
                  Real-Time SOS Monitoring
                </h1>
                <p className="text-sm text-[#6B4C5B] mt-1">
                  Monitor active emergency locations, review SMS delivery logs, acknowledge alerts,
                  and record resolution notes.
                </p>
              </div>

              {alerts.length === 0 ? (
                <div className="bg-white border border-[#F2DCE5] rounded-2xl p-12 text-center">
                  <MapPin className="w-10 h-10 text-[#BE185D] mx-auto mb-3" />
                  <h2 className="font-display text-lg font-bold text-[#1E1118]">
                    No Emergency Sessions to Monitor
                  </h2>
                  <p className="text-sm text-[#6B4C5B] mt-1">
                    When any registered user activates SOS, their real-time GPS pin and alert
                    controls will appear here automatically.
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                  {/* Alert Queue */}
                  <div className="lg:col-span-4 bg-white border border-[#F2DCE5] rounded-2xl overflow-hidden">
                    <div className="px-4 py-3 border-b border-[#F2DCE5] bg-[#FAF0F4] text-xs font-semibold text-[#6B4C5B]">
                      Emergency Queue ({alerts.length})
                    </div>
                    <div className="max-h-[600px] overflow-y-auto divide-y divide-[#F2DCE5]">
                      {alerts.map((alert) => {
                        const isSelected = selectedAlert?.id === alert.id;
                        const isLive = !['resolved', 'cancelled'].includes(alert.status);
                        return (
                          <button
                            key={alert.id}
                            type="button"
                            onClick={() => setSelectedAlertId(alert.id)}
                            className={`w-full p-4 text-left transition-colors ${
                              isSelected ? 'bg-[#FCE7F3]/60' : 'hover:bg-[#FDF8FA]'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-display font-bold text-sm text-[#1E1118] truncate">
                                {alert.userName}
                              </span>
                              <span
                                className={`text-[11px] font-semibold capitalize shrink-0 ${
                                  isLive ? 'text-[#DC2626]' : 'text-[#15803D]'
                                }`}
                              >
                                {alert.status}
                              </span>
                            </div>
                            <p className="text-xs text-[#6B4C5B] mt-1 font-mono tabular-nums">
                              {alert.userCode} · {formatRelativeTime(alert.activatedAt)}
                            </p>
                            <p className="text-[11px] text-[#6B4C5B] mt-0.5">
                              SMS: {alert.smsSentCount}/{alert.smsTotalCount} ({alert.smsStatus})
                            </p>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Selected Alert Detail */}
                  {selectedAlert && (
                    <div className="lg:col-span-8 space-y-5">
                      <div className="bg-white border border-[#F2DCE5] rounded-2xl p-6 space-y-4">
                        <div className="flex flex-wrap items-start justify-between gap-4">
                          <div>
                            <p className="text-xs font-semibold text-[#BE185D]">
                              {selectedAlert.userCode} · Trigger: {selectedAlert.triggerMethod}
                            </p>
                            <h2 className="font-display text-2xl font-bold text-[#1E1118] mt-1">
                              {selectedAlert.userName}
                            </h2>
                            <p className="text-xs text-[#6B4C5B] mt-1 flex flex-wrap items-center gap-2">
                              <span>Activated {formatDateTime(selectedAlert.activatedAt)}</span>
                              {selectedAlert.userPhone && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="font-mono">{selectedAlert.userPhone}</span>
                                </>
                              )}
                              {typeof selectedAlert.batteryLevel === 'number' && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                                    <Battery className="w-3.5 h-3.5 text-[#BE185D]" />
                                    {Math.round(selectedAlert.batteryLevel)}%
                                  </span>
                                </>
                              )}
                            </p>
                          </div>
                          <a
                            href={selectedAlert.googleMapsUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#FAF0F4] hover:bg-[#FCE7F3] text-[#9D174D] text-xs font-semibold"
                          >
                            Google Maps
                            <ExternalLink className="w-3.5 h-3.5" />
                          </a>
                        </div>

                        <div className="space-y-2">
                          <label className="block text-xs font-semibold text-[#1E1118]">
                            Admin Response Note
                          </label>
                          <textarea
                            rows={2}
                            maxLength={500}
                            value={adminNoteDraft}
                            onChange={(e) => setAdminNoteDraft(e.target.value)}
                            placeholder="Log actions taken, dispatch notes, or confirmation details..."
                            className="w-full px-3.5 py-2.5 rounded-xl border border-[#F2DCE5] bg-[#FDF8FA] text-sm focus:bg-white"
                          />
                        </div>

                        <div className="flex flex-wrap items-center gap-2.5">
                          <button
                            type="button"
                            disabled={actionBusy}
                            onClick={() => void handleUpdateAlertStatus(selectedAlert, 'acknowledged')}
                            className="px-4 py-2 rounded-xl bg-[#BE185D] hover:bg-[#9D174D] text-white text-xs font-semibold disabled:opacity-50"
                          >
                            Acknowledge Alert
                          </button>
                          <button
                            type="button"
                            disabled={actionBusy}
                            onClick={() => void handleUpdateAlertStatus(selectedAlert, 'responding')}
                            className="px-4 py-2 rounded-xl bg-[#B45309] hover:bg-[#92400E] text-white text-xs font-semibold disabled:opacity-50"
                          >
                            Mark Responding
                          </button>
                          <button
                            type="button"
                            disabled={actionBusy}
                            onClick={() => void handleUpdateAlertStatus(selectedAlert, 'resolved')}
                            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#15803D] hover:bg-[#166534] text-white text-xs font-semibold disabled:opacity-50"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            Resolve Emergency
                          </button>
                        </div>
                      </div>

                      {/* Restricted Map View: Show live map only during active emergency or display last recorded snapshot */}
                      <LocationMap
                        latitude={selectedAlert.latitude}
                        longitude={selectedAlert.longitude}
                        accuracy={selectedAlert.accuracy}
                        label={`${selectedAlert.userName} (${selectedAlert.status})`}
                        trail={selectedAlertTrail}
                        emergency={!['resolved', 'cancelled'].includes(selectedAlert.status)}
                        heightClass="h-[380px]"
                      />

                      {/* SMS Delivery Records */}
                      <div className="bg-white border border-[#F2DCE5] rounded-2xl overflow-hidden">
                        <div className="px-5 py-3 border-b border-[#F2DCE5] bg-[#FAF0F4] text-xs font-semibold text-[#6B4C5B]">
                          SMS Delivery Log ({selectedAlert.smsSentCount}/{selectedAlert.smsTotalCount} sent)
                        </div>
                        {selectedAlertMessages.length === 0 ? (
                          <p className="p-5 text-xs text-[#6B4C5B]">
                            No SMS message records logged for this alert.
                          </p>
                        ) : (
                          <div className="divide-y divide-[#F2DCE5]">
                            {selectedAlertMessages.map((msg) => (
                              <div key={msg.id} className="px-5 py-3 text-xs flex flex-wrap items-center justify-between gap-2">
                                <div>
                                  <span className="font-semibold text-[#1E1118]">{msg.contactName}</span>
                                  <span className="text-[#6B4C5B] mx-2">·</span>
                                  <span className="font-mono text-[#6B4C5B] tabular-nums">{msg.contactPhone}</span>
                                  {msg.errorMessage && (
                                    <p className="text-[11px] text-[#B91C1C] mt-0.5">{msg.errorMessage}</p>
                                  )}
                                </div>
                                <span
                                  className={`font-semibold capitalize ${
                                    msg.status === 'sent'
                                      ? 'text-[#15803D]'
                                      : msg.status === 'pending'
                                        ? 'text-[#B45309]'
                                        : 'text-[#DC2626]'
                                  }`}
                                >
                                  {msg.status}
                                </span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* ---------------- TAB: USER MANAGEMENT ---------------- */}
          {activeTab === 'users' && (
            <div className="space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h1 className="font-display text-2xl font-bold text-[#1E1118]">
                    User Management
                  </h1>
                  <p className="text-sm text-[#6B4C5B] mt-1">
                    Search, inspect, and manage registered PinkShield accounts.
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <div className="relative flex-1 min-w-[220px]">
                  <Search className="w-4 h-4 text-[#6B4C5B] absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={userSearch}
                    onChange={(e) => setUserSearch(e.target.value)}
                    placeholder="Search name, email, phone, or User ID..."
                    className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-[#F2DCE5] bg-white text-sm"
                  />
                </div>
                <div className="flex items-center gap-1 p-1 rounded-xl bg-white border border-[#F2DCE5]">
                  {(['all', 'online', 'active', 'blocked'] as const).map((f) => (
                    <button
                      key={f}
                      type="button"
                      onClick={() => setUserFilter(f)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold capitalize transition-colors ${
                        userFilter === f
                          ? 'bg-[#BE185D] text-white'
                          : 'text-[#6B4C5B] hover:text-[#1E1118]'
                      }`}
                    >
                      {f}
                    </button>
                  ))}
                </div>
              </div>

              <div className="bg-white border border-[#F2DCE5] rounded-2xl overflow-hidden overflow-x-auto">
                <table className="w-full text-left border-collapse min-w-[820px]">
                  <thead>
                    <tr className="bg-[#FAF0F4] border-b border-[#F2DCE5] text-xs font-semibold text-[#6B4C5B]">
                      <th className="px-5 py-3">User ID</th>
                      <th className="px-5 py-3">Full Name</th>
                      <th className="px-5 py-3">Email & Phone</th>
                      <th className="px-5 py-3">Registered</th>
                      <th className="px-5 py-3">Presence</th>
                      <th className="px-5 py-3">Last Login</th>
                      <th className="px-5 py-3">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F2DCE5] text-xs">
                    {filteredUsers.map((u) => {
                      const online = onlineSet.has(u.uid);
                      return (
                        <tr key={u.uid} className="hover:bg-[#FDF8FA]">
                          <td className="px-5 py-3.5 font-mono text-[#1E1118] tabular-nums">
                            {u.userCode}
                          </td>
                          <td className="px-5 py-3.5">
                            <p className="font-semibold text-[#1E1118]">{u.fullName}</p>
                            <p className="text-[#6B4C5B] capitalize">
                              {u.role} · {u.status}
                            </p>
                          </td>
                          <td className="px-5 py-3.5 text-[#6B4C5B]">
                            <p>{u.email}</p>
                            <p className="font-mono tabular-nums">{u.phone || '—'}</p>
                          </td>
                          <td className="px-5 py-3.5 font-mono text-[#6B4C5B] tabular-nums">
                            {formatDateTime(u.registeredAt)}
                          </td>
                          <td className="px-5 py-3.5 font-semibold">
                            <span className={online ? 'text-[#15803D]' : 'text-[#6B4C5B]'}>
                              {online ? 'Online' : 'Offline'}
                            </span>
                          </td>
                          <td className="px-5 py-3.5 text-[#6B4C5B]">
                            {formatRelativeTime(u.lastLoginAt)}
                          </td>
                          <td className="px-5 py-3.5">
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => setSelectedUser(u)}
                                className="font-semibold text-[#BE185D] hover:text-[#9D174D]"
                              >
                                View
                              </button>
                              {u.uid !== adminProfile.uid && (
                                <button
                                  type="button"
                                  onClick={() => void handleToggleBlockUser(u)}
                                  className={`inline-flex items-center gap-1 font-semibold ${
                                    u.status === 'blocked'
                                      ? 'text-[#15803D]'
                                      : 'text-[#DC2626]'
                                  }`}
                                >
                                  {u.status === 'blocked' ? (
                                    <>
                                      <UserCheck className="w-3.5 h-3.5" />
                                      Unblock
                                    </>
                                  ) : (
                                    <>
                                      <Ban className="w-3.5 h-3.5" />
                                      Block
                                    </>
                                  )}
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                    {filteredUsers.length === 0 && (
                      <tr>
                        <td colSpan={7} className="px-5 py-10 text-center text-[#6B4C5B]">
                          No users match your search or filter.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>

              {selectedUser && (
                <div className="fixed inset-0 z-50 bg-[#1E1118]/60 flex items-center justify-center p-4">
                  <div className="w-full max-w-lg bg-white border border-[#F2DCE5] rounded-2xl p-6 space-y-5">
                    <div className="flex items-center justify-between">
                      <div>
                        <p className="font-mono text-xs text-[#BE185D]">{selectedUser.userCode}</p>
                        <h3 className="font-display text-xl font-bold text-[#1E1118]">
                          {selectedUser.fullName}
                        </h3>
                      </div>
                      <button
                        type="button"
                        onClick={() => setSelectedUser(null)}
                        className="p-2 rounded-lg text-[#6B4C5B] hover:bg-[#FAF0F4]"
                        aria-label="Close user details"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                    <div className="grid grid-cols-2 gap-4 text-xs">
                      <div>
                        <p className="text-[#6B4C5B]">Email</p>
                        <p className="font-medium text-[#1E1118] mt-0.5 break-all">{selectedUser.email}</p>
                      </div>
                      <div>
                        <p className="text-[#6B4C5B]">Phone</p>
                        <p className="font-mono text-[#1E1118] mt-0.5">{selectedUser.phone || 'Not added'}</p>
                      </div>
                      <div>
                        <p className="text-[#6B4C5B]">Account Status</p>
                        <p className="font-semibold capitalize text-[#1E1118] mt-0.5">{selectedUser.status}</p>
                      </div>
                      <div>
                        <p className="text-[#6B4C5B]">Safety Status</p>
                        <p className="font-semibold capitalize text-[#1E1118] mt-0.5">{selectedUser.safetyStatus}</p>
                      </div>
                      <div>
                        <p className="text-[#6B4C5B]">Registered</p>
                        <p className="font-mono text-[#1E1118] mt-0.5">{formatDateTime(selectedUser.registeredAt)}</p>
                      </div>
                      <div>
                        <p className="text-[#6B4C5B]">Last Login</p>
                        <p className="font-mono text-[#1E1118] mt-0.5">{formatDateTime(selectedUser.lastLoginAt)}</p>
                      </div>
                    </div>
                    <div className="flex justify-end gap-3 pt-3 border-t border-[#F2DCE5]">
                      {selectedUser.uid !== adminProfile.uid && (
                        <button
                          type="button"
                          onClick={() => void handleToggleBlockUser(selectedUser)}
                          className={`px-4 py-2 rounded-xl text-xs font-semibold text-white ${
                            selectedUser.status === 'blocked'
                              ? 'bg-[#15803D] hover:bg-[#166534]'
                              : 'bg-[#DC2626] hover:bg-[#B91C1C]'
                          }`}
                        >
                          {selectedUser.status === 'blocked' ? 'Unblock Account' : 'Block Account'}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setSelectedUser(null)}
                        className="px-4 py-2 rounded-xl border border-[#F2DCE5] text-xs font-semibold text-[#6B4C5B]"
                      >
                        Close
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* ---------------- TAB: LOGIN ACTIVITY ---------------- */}
          {activeTab === 'activity' && (
            <div className="space-y-6">
              <div>
                <h1 className="font-display text-2xl font-bold text-[#1E1118]">
                  Login & Registration Activity
                </h1>
                <p className="text-sm text-[#6B4C5B] mt-1">
                  Audit log of authenticated sign-ins, registrations, and sign-outs.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <div className="relative flex-1 min-w-[220px]">
                  <Search className="w-4 h-4 text-[#6B4C5B] absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={activitySearch}
                    onChange={(e) => setActivitySearch(e.target.value)}
                    placeholder="Filter by email, name, or User ID..."
                    className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-[#F2DCE5] bg-white text-sm"
                  />
                </div>
                <div className="flex items-center gap-1 p-1 rounded-xl bg-white border border-[#F2DCE5]">
                  {(['all', 'login', 'register', 'logout'] as const).map((f) => (
                    <button
                      key={f}
                      type="button"
                      onClick={() => setActivityFilter(f)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold capitalize ${
                        activityFilter === f ? 'bg-[#BE185D] text-white' : 'text-[#6B4C5B]'
                      }`}
                    >
                      {f}
                    </button>
                  ))}
                </div>
              </div>

              <div className="bg-white border border-[#F2DCE5] rounded-2xl overflow-hidden overflow-x-auto">
                <table className="w-full text-left border-collapse min-w-[700px]">
                  <thead>
                    <tr className="bg-[#FAF0F4] border-b border-[#F2DCE5] text-xs font-semibold text-[#6B4C5B]">
                      <th className="px-5 py-3">Timestamp</th>
                      <th className="px-5 py-3">User</th>
                      <th className="px-5 py-3">Event</th>
                      <th className="px-5 py-3">Provider</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F2DCE5] text-xs">
                    {filteredActivity.map((ev) => (
                      <tr key={ev.id} className="hover:bg-[#FDF8FA]">
                        <td className="px-5 py-3.5 font-mono text-[#6B4C5B] tabular-nums">
                          {formatDateTime(ev.timestamp)}
                        </td>
                        <td className="px-5 py-3.5">
                          <p className="font-semibold text-[#1E1118]">{ev.userName || ev.userEmail}</p>
                          <p className="text-[#6B4C5B]">
                            {ev.userEmail} {ev.userCode ? `· ${ev.userCode}` : ''}
                          </p>
                        </td>
                        <td className="px-5 py-3.5 font-semibold capitalize text-[#BE185D]">
                          {ev.eventType.replace('_', ' ')}
                        </td>
                        <td className="px-5 py-3.5 text-[#6B4C5B]">{ev.provider || 'firebase'}</td>
                      </tr>
                    ))}
                    {filteredActivity.length === 0 && (
                      <tr>
                        <td colSpan={4} className="px-5 py-10 text-center text-[#6B4C5B]">
                          No login activity entries match your filters.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* ---------------- TAB: REPORTS ---------------- */}
          {activeTab === 'reports' && (
            <div className="space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h1 className="font-display text-2xl font-bold text-[#1E1118]">
                    Emergency Reports & Exports
                  </h1>
                  <p className="text-sm text-[#6B4C5B] mt-1">
                    Search, filter, and export SOS alert histories and resolution summaries to CSV.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => exportAlertsToCsv(filteredReports)}
                    disabled={filteredReports.length === 0}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#BE185D] hover:bg-[#9D174D] text-white text-xs font-semibold disabled:opacity-50"
                  >
                    <Download className="w-4 h-4" />
                    Export Alerts CSV
                  </button>
                  <button
                    type="button"
                    onClick={() => exportReportsToCsv(reports)}
                    disabled={reports.length === 0}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-[#F2DCE5] bg-white hover:bg-[#FAF0F4] text-[#1E1118] text-xs font-semibold disabled:opacity-50"
                  >
                    <Download className="w-4 h-4" />
                    Export Summaries CSV
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <div className="relative flex-1 min-w-[220px]">
                  <Search className="w-4 h-4 text-[#6B4C5B] absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={reportSearch}
                    onChange={(e) => setReportSearch(e.target.value)}
                    placeholder="Search user name, ID, or SMS status..."
                    className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-[#F2DCE5] bg-white text-sm"
                  />
                </div>
                <div className="flex items-center gap-1 p-1 rounded-xl bg-white border border-[#F2DCE5]">
                  {(['all', 'active', 'resolved', 'cancelled'] as const).map((f) => (
                    <button
                      key={f}
                      type="button"
                      onClick={() => setReportFilter(f)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold capitalize ${
                        reportFilter === f ? 'bg-[#BE185D] text-white' : 'text-[#6B4C5B]'
                      }`}
                    >
                      {f}
                    </button>
                  ))}
                </div>
              </div>

              <div className="bg-white border border-[#F2DCE5] rounded-2xl overflow-hidden overflow-x-auto">
                <table className="w-full text-left border-collapse min-w-[820px]">
                  <thead>
                    <tr className="bg-[#FAF0F4] border-b border-[#F2DCE5] text-xs font-semibold text-[#6B4C5B]">
                      <th className="px-5 py-3">User</th>
                      <th className="px-5 py-3">Activated</th>
                      <th className="px-5 py-3">Trigger</th>
                      <th className="px-5 py-3">Status</th>
                      <th className="px-5 py-3">SMS</th>
                      <th className="px-5 py-3">Map</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F2DCE5] text-xs">
                    {filteredReports.map((a) => (
                      <tr key={a.id} className="hover:bg-[#FDF8FA]">
                        <td className="px-5 py-3.5">
                          <p className="font-semibold text-[#1E1118]">{a.userName}</p>
                          <p className="font-mono text-[#6B4C5B] tabular-nums">{a.userCode}</p>
                        </td>
                        <td className="px-5 py-3.5 font-mono text-[#6B4C5B] tabular-nums">
                          {formatDateTime(a.activatedAt)}
                        </td>
                        <td className="px-5 py-3.5 capitalize text-[#6B4C5B]">{a.triggerMethod}</td>
                        <td className="px-5 py-3.5 font-semibold capitalize">
                          <span
                            className={
                              ['resolved', 'cancelled'].includes(a.status)
                                ? 'text-[#15803D]'
                                : 'text-[#DC2626]'
                            }
                          >
                            {a.status}
                          </span>
                        </td>
                        <td className="px-5 py-3.5 text-[#6B4C5B] tabular-nums">
                          {a.smsSentCount}/{a.smsTotalCount} ({a.smsStatus})
                        </td>
                        <td className="px-5 py-3.5">
                          <a
                            href={a.googleMapsUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 font-semibold text-[#BE185D] hover:text-[#9D174D]"
                          >
                            View
                            <ExternalLink className="w-3.5 h-3.5" />
                          </a>
                        </td>
                      </tr>
                    ))}
                    {filteredReports.length === 0 && (
                      <tr>
                        <td colSpan={6} className="px-5 py-10 text-center text-[#6B4C5B]">
                          No emergency alerts match your filters.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </main>
      </div>

      {/* Mobile Admin Bottom Nav */}
      <nav className="lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-[#1E1118] text-white border-t border-white/10 grid grid-cols-5 h-15">
        {ADMIN_NAV.map((item) => {
          const Icon = item.icon;
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveTab(item.id)}
              className={`flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium ${
                isActive ? 'text-[#FBCFE8] font-semibold' : 'text-white/70'
              }`}
            >
              <Icon className="w-4 h-4" />
              <span className="truncate max-w-full px-0.5">{item.label.split(' ')[0]}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}
