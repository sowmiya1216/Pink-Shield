import type { BatteryInfo, EmergencyReport, SosAlert } from '../types';

export const PHONE_REGEX = /^\+?[0-9\-\s()]{7,20}$/;

export function generateUserCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let result = 'PS-';
  const bytes = new Uint8Array(6);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
    for (let i = 0; i < bytes.length; i += 1) {
      result += chars[bytes[i] % chars.length];
    }
  } else {
    for (let i = 0; i < 6; i += 1) {
      result += chars[Math.floor(Math.random() * chars.length)];
    }
  }
  return result;
}

export function generateTrackingToken(): string {
  const bytes = new Uint8Array(18);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  }
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
}

export function validatePhoneNumber(phone: string): boolean {
  const cleaned = phone.trim();
  const digits = cleaned.replace(/\D/g, '');
  return PHONE_REGEX.test(cleaned) && digits.length >= 7 && digits.length <= 15;
}

export function buildGoogleMapsUrl(lat: number, lng: number): string {
  return `https://www.google.com/maps?q=${lat.toFixed(6)},${lng.toFixed(6)}`;
}

export function buildGoogleMapsEmbedUrl(lat: number, lng: number, zoom = 16): string {
  return `https://maps.google.com/maps?q=${lat.toFixed(6)},${lng.toFixed(6)}&z=${zoom}&output=embed`;
}

export function buildEmergencySmsText(
  googleMapsUrl: string,
  trackingUrl?: string,
  battery?: BatteryInfo | null,
): string {
  let msg = `EMERGENCY ALERT! I NEED IMMEDIATE HELP. I MAY BE IN DANGER. PLEASE CONTACT ME IMMEDIATELY. MY CURRENT LOCATION: ${googleMapsUrl}.`;
  if (trackingUrl) {
    msg += ` LIVE TRACK: ${trackingUrl}`;
  }
  if (battery?.supported && typeof battery.level === 'number') {
    msg += ` BATTERY: ${Math.round(battery.level)}%${battery.charging ? ' (Charging)' : ''}.`;
  }
  return msg.slice(0, 580);
}

export function buildNativeSmsUri(phones: string[], body: string): string {
  const sanitized = phones.map((p) => p.replace(/[\s\-()]/g, '')).join(',');
  return `sms:${sanitized}?body=${encodeURIComponent(body)}`;
}

export function buildLiveTrackingUrl(alertId: string, token: string): string {
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  return `${origin}/?track=${encodeURIComponent(alertId)}&token=${encodeURIComponent(token)}`;
}

export async function readBatteryStatus(): Promise<BatteryInfo> {
  if (typeof navigator === 'undefined') {
    return { supported: false };
  }
  const navWithBattery = navigator as Navigator & {
    getBattery?: () => Promise<{ level: number; charging: boolean }>;
  };
  if (typeof navWithBattery.getBattery !== 'function') {
    return { supported: false };
  }
  try {
    const battery = await navWithBattery.getBattery();
    return {
      supported: true,
      level: Math.round(battery.level * 100),
      charging: Boolean(battery.charging),
    };
  } catch {
    return { supported: false };
  }
}

export async function triggerBrowserNotification(title: string, body: string): Promise<void> {
  if (typeof window === 'undefined' || !('Notification' in window)) return;
  try {
    if (Notification.permission === 'granted') {
      new Notification(title, { body });
    }
  } catch {
    // Ignore unsupported notification environments
  }
}

export function formatDateTime(iso?: string): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatRelativeTime(iso?: string): string {
  if (!iso) return 'Never';
  const ts = new Date(iso).getTime();
  if (Number.isNaN(ts)) return '—';
  const diffSec = Math.floor((Date.now() - ts) / 1000);
  if (diffSec < 15) return 'Just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return formatDateTime(iso);
}

export function exportAlertsToCsv(alerts: SosAlert[], filename = 'pinkshield-emergency-reports.csv'): void {
  const headers = [
    'Alert ID',
    'User ID',
    'User Name',
    'Phone',
    'Trigger',
    'Status',
    'SMS Status',
    'SMS Sent',
    'Latitude',
    'Longitude',
    'Google Maps Link',
    'Battery %',
    'Activated At',
    'Resolved At',
    'Admin Note',
  ];
  const escape = (val: unknown) => {
    const str = String(val ?? '');
    if (str.includes(',') || str.includes('"') || str.includes('\n')) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };
  const rows = alerts.map((a) =>
    [
      a.id,
      a.userCode,
      a.userName,
      a.userPhone,
      a.triggerMethod,
      a.status,
      a.smsStatus,
      `${a.smsSentCount}/${a.smsTotalCount}`,
      a.latitude.toFixed(6),
      a.longitude.toFixed(6),
      a.googleMapsUrl,
      typeof a.batteryLevel === 'number' ? a.batteryLevel : '',
      a.activatedAt,
      a.resolvedAt || '',
      a.adminNote || '',
    ]
      .map(escape)
      .join(','),
  );
  const csv = [headers.join(','), ...rows].join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

export function exportReportsToCsv(reports: EmergencyReport[]): void {
  const headers = ['Report ID', 'Alert ID', 'User Code', 'User Name', 'Outcome', 'SMS Status', 'Summary', 'Created By', 'Created At'];
  const escape = (val: unknown) => {
    const str = String(val ?? '');
    return str.includes(',') || str.includes('"') || str.includes('\n')
      ? `"${str.replace(/"/g, '""')}"`
      : str;
  };
  const rows = reports.map((r) =>
    [r.id, r.alertId, r.userCode || '', r.userName, r.outcome, r.smsStatus || '', r.summary, r.createdBy, r.createdAt]
      .map(escape)
      .join(','),
  );
  const csv = [headers.join(','), ...rows].join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'pinkshield-incident-summaries.csv';
  link.click();
  URL.revokeObjectURL(url);
}

export const EMERGENCY_HELPLINES = [
  { name: 'National Emergency', number: '112', description: 'Police, Fire & Medical (24/7)' },
  { name: 'Women Helpline', number: '1091', description: 'Dedicated women safety distress line' },
  { name: 'Police Control Room', number: '100', description: 'Immediate police dispatch' },
  { name: 'Medical Ambulance', number: '108', description: 'Emergency trauma & medical response' },
  { name: 'Domestic Abuse Support', number: '181', description: 'Confidential counseling & shelter help' },
  { name: 'Cyber Crime Helpline', number: '1930', description: 'Online harassment & fraud reporting' },
];
