export type UserRole = 'user' | 'admin';
export type AccountStatus = 'active' | 'blocked';
export type SafetyStatus = 'safe' | 'monitoring' | 'sos';
export type SosTriggerMethod = 'button' | 'shake' | 'voice' | 'timer' | 'immediate';
export type SosStatus = 'active' | 'acknowledged' | 'responding' | 'resolved' | 'cancelled';
export type SmsStatus = 'pending' | 'sent' | 'partial' | 'failed' | 'unconfigured';
export type MessageDeliveryStatus = 'pending' | 'sent' | 'failed' | 'unconfigured';

export interface UserProfile {
  uid: string;
  userCode: string;
  fullName: string;
  email: string;
  phone: string;
  role: UserRole;
  status: AccountStatus;
  isOnline: boolean;
  locationConsent: boolean;
  safetyStatus: SafetyStatus;
  batteryLevel?: number;
  batteryCharging?: boolean;
  registeredAt: string;
  lastLoginAt: string;
  lastSeenAt: string;
  updatedAt: string;
}

export interface AdminRecord {
  uid: string;
  email: string;
  fullName: string;
  createdAt: string;
}

export interface TrustedContact {
  id: string;
  userId: string;
  name: string;
  phone: string;
  relationship: string;
  isPrimary: boolean;
  notifyOnSos: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface SosAlert {
  id: string;
  userId: string;
  userCode: string;
  userName: string;
  userPhone: string;
  triggerMethod: SosTriggerMethod;
  status: SosStatus;
  latitude: number;
  longitude: number;
  accuracy?: number;
  googleMapsUrl: string;
  trackingToken?: string;
  smsStatus: SmsStatus;
  smsSentCount: number;
  smsTotalCount: number;
  batteryLevel?: number;
  batteryCharging?: boolean;
  alarmActive: boolean;
  notes?: string;
  adminNote?: string;
  acknowledgedBy?: string;
  activatedAt: string;
  updatedAt: string;
  resolvedAt?: string;
}

export interface EmergencyMessage {
  id: string;
  alertId: string;
  userId: string;
  contactId?: string;
  contactName: string;
  contactPhone: string;
  body: string;
  status: MessageDeliveryStatus;
  provider?: string;
  providerSid?: string;
  errorMessage?: string;
  retryCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface LocationPoint {
  id: string;
  alertId: string;
  userId: string;
  latitude: number;
  longitude: number;
  accuracy?: number;
  batteryLevel?: number;
  capturedAt: string;
}

export interface LoginActivity {
  id: string;
  userId: string;
  userCode?: string;
  userEmail: string;
  userName?: string;
  eventType: 'login' | 'logout' | 'register' | 'password_reset';
  provider?: string;
  userAgent?: string;
  timestamp: string;
}

export interface EmergencyReport {
  id: string;
  alertId: string;
  userId: string;
  userCode?: string;
  userName: string;
  summary: string;
  outcome: 'resolved' | 'false_alarm' | 'escalated' | 'cancelled';
  smsStatus?: string;
  googleMapsUrl?: string;
  createdBy: string;
  createdAt: string;
}

export interface AppNotification {
  id: string;
  targetUserId?: string;
  targetRole: 'user' | 'admin';
  type: 'sos' | 'status_update' | 'safe_arrival' | 'system' | 'security';
  title: string;
  message: string;
  alertId?: string;
  read: boolean;
  createdAt: string;
}

export interface LiveCoordinates {
  latitude: number;
  longitude: number;
  accuracy?: number;
  timestamp: number;
}

export interface BatteryInfo {
  supported: boolean;
  level?: number;
  charging?: boolean;
}

export interface SmsGatewayConfig {
  smsConfigured: boolean;
  smsProvider: 'twilio' | 'fast2sms' | 'none';
}

export interface TrackSessionSnapshot {
  alertId: string;
  userName: string;
  userCode: string;
  status: SosStatus;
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

export type UserTab = 'dashboard' | 'contacts' | 'location' | 'safety' | 'history' | 'profile';
export type AdminTab = 'overview' | 'live-sos' | 'users' | 'activity' | 'reports';
