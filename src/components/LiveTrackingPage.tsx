import { useEffect, useState } from 'react';
import { Battery, ExternalLink, MapPin, ShieldAlert, ShieldCheck } from 'lucide-react';
import { fetchTrackSession, getWebSocketUrl } from '../lib/api';
import { formatDateTime, formatRelativeTime } from '../lib/safety';
import type { TrackSessionSnapshot } from '../types';
import { LocationMap } from './LocationMap';

interface LiveTrackingPageProps {
  alertId: string;
  token: string;
  onExit: () => void;
}

export function LiveTrackingPage({ alertId, token, onExit }: LiveTrackingPageProps) {
  const [session, setSession] = useState<TrackSessionSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [ended, setEnded] = useState(false);

  useEffect(() => {
    let active = true;
    let ws: WebSocket | null = null;

    fetchTrackSession(alertId, token)
      .then((data) => {
        if (!active) return;
        setSession(data);
        setLoading(false);
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'This live tracking session has ended.');
        setLoading(false);
      });

    try {
      ws = new WebSocket(getWebSocketUrl());
      ws.onopen = () => {
        ws?.send(JSON.stringify({ type: 'track', alertId, trackToken: token }));
      };
      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data) as {
            type?: string;
            session?: TrackSessionSnapshot;
            latitude?: number;
            longitude?: number;
            accuracy?: number;
            googleMapsUrl?: string;
            batteryLevel?: number;
            batteryCharging?: boolean;
            status?: string;
            updatedAt?: string;
          };
          if (msg.type === 'track:init' && msg.session) {
            setSession(msg.session);
            setLoading(false);
          } else if (msg.type === 'sos:location' && typeof msg.latitude === 'number' && typeof msg.longitude === 'number') {
            setSession((prev) => {
              if (!prev) return prev;
              const nextPoint = {
                latitude: msg.latitude!,
                longitude: msg.longitude!,
                accuracy: msg.accuracy,
                capturedAt: msg.updatedAt || new Date().toISOString(),
              };
              return {
                ...prev,
                latitude: msg.latitude!,
                longitude: msg.longitude!,
                accuracy: msg.accuracy ?? prev.accuracy,
                googleMapsUrl: msg.googleMapsUrl || prev.googleMapsUrl,
                batteryLevel: msg.batteryLevel ?? prev.batteryLevel,
                batteryCharging: msg.batteryCharging ?? prev.batteryCharging,
                updatedAt: msg.updatedAt || new Date().toISOString(),
                points: [...prev.points.slice(-199), nextPoint],
              };
            });
          } else if (msg.type === 'sos:resolved' || msg.type === 'track:ended') {
            setEnded(true);
          }
        } catch {
          // Ignore malformed payloads
        }
      };
    } catch {
      // WebSocket optional fallback
    }

    return () => {
      active = false;
      ws?.close();
    };
  }, [alertId, token]);

  return (
    <div className="min-h-screen bg-[#FDF8FA]">
      <header className="bg-white border-b border-[#F2DCE5] px-6 py-4 flex items-center justify-between gap-4">
        <button
          type="button"
          onClick={onExit}
          className="font-display text-xl font-bold text-[#BE185D] whitespace-nowrap shrink-0"
        >
          PinkShield
        </button>
        <span className="text-xs text-[#6B4C5B]">Emergency Live Location Viewer</span>
      </header>

      <main className="max-w-5xl mx-auto px-4 sm:px-6 py-8">
        {loading ? (
          <div className="bg-white border border-[#F2DCE5] rounded-2xl p-10 text-center text-sm text-[#6B4C5B]">
            Connecting to live emergency location stream...
          </div>
        ) : ended ? (
          <div className="bg-white border border-[#F2DCE5] rounded-2xl p-10 text-center max-w-lg mx-auto">
            <div className="w-14 h-14 mx-auto rounded-2xl bg-[#ECFDF5] text-[#15803D] flex items-center justify-center mb-4">
              <ShieldCheck className="w-7 h-7" />
            </div>
            <h1 className="font-display text-2xl font-bold text-[#1E1118] mb-2">
              Live Tracking Ended
            </h1>
            <p className="text-sm text-[#6B4C5B] mb-6">
              This emergency session has been resolved or cancelled. Live location sharing has been
              stopped to protect user privacy.
            </p>
            <button
              type="button"
              onClick={onExit}
              className="px-5 py-2.5 rounded-xl bg-[#BE185D] hover:bg-[#9D174D] text-white text-sm font-semibold"
            >
              Return to PinkShield
            </button>
          </div>
        ) : error || !session ? (
          <div className="bg-white border border-[#F2DCE5] rounded-2xl p-10 text-center max-w-lg mx-auto">
            <div className="w-14 h-14 mx-auto rounded-2xl bg-[#FEF2F2] text-[#DC2626] flex items-center justify-center mb-4">
              <ShieldAlert className="w-7 h-7" />
            </div>
            <h1 className="font-display text-2xl font-bold text-[#1E1118] mb-2">
              Tracking Link Unavailable
            </h1>
            <p className="text-sm text-[#6B4C5B] mb-6">
              {error || 'This session is no longer active or the link token is invalid.'}
            </p>
            <button
              type="button"
              onClick={onExit}
              className="px-5 py-2.5 rounded-xl bg-[#BE185D] hover:bg-[#9D174D] text-white text-sm font-semibold"
            >
              Open PinkShield
            </button>
          </div>
        ) : (
          <div className="space-y-6">
            <div className="bg-[#FEF2F2] border border-[#FECACA] rounded-2xl p-5 flex flex-wrap items-center justify-between gap-4">
              <div>
                <p className="text-xs font-semibold text-[#B91C1C]">
                  Active SOS Emergency · {session.userCode}
                </p>
                <h1 className="font-display text-2xl font-bold text-[#1E1118] mt-1">
                  Tracking {session.userName}
                </h1>
                <p className="text-xs text-[#6B4C5B] mt-1">
                  Started {formatDateTime(session.activatedAt)} · Updated {formatRelativeTime(session.updatedAt)}
                </p>
              </div>
              <a
                href={session.googleMapsUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#DC2626] hover:bg-[#B91C1C] text-white text-sm font-semibold"
              >
                <MapPin className="w-4 h-4" />
                Navigate in Google Maps
                <ExternalLink className="w-4 h-4" />
              </a>
            </div>

            <LocationMap
              latitude={session.latitude}
              longitude={session.longitude}
              accuracy={session.accuracy}
              label={`${session.userName} (SOS)`}
              trail={session.points}
              heightClass="h-[460px]"
              emergency
            />

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 bg-white border border-[#F2DCE5] rounded-2xl p-5">
              <div>
                <p className="text-xs text-[#6B4C5B]">Coordinates</p>
                <p className="font-mono text-sm font-semibold text-[#1E1118] tabular-nums mt-1">
                  {session.latitude.toFixed(6)}, {session.longitude.toFixed(6)}
                </p>
              </div>
              <div>
                <p className="text-xs text-[#6B4C5B]">GPS Accuracy</p>
                <p className="font-mono text-sm font-semibold text-[#1E1118] tabular-nums mt-1">
                  {typeof session.accuracy === 'number' ? `±${Math.round(session.accuracy)} m` : 'Standard'}
                </p>
              </div>
              <div>
                <p className="text-xs text-[#6B4C5B]">Battery Level</p>
                <p className="font-mono text-sm font-semibold text-[#1E1118] tabular-nums mt-1 inline-flex items-center gap-1.5">
                  <Battery className="w-4 h-4 text-[#BE185D]" />
                  {typeof session.batteryLevel === 'number'
                    ? `${Math.round(session.batteryLevel)}%${session.batteryCharging ? ' (Charging)' : ''}`
                    : 'Not reported'}
                </p>
              </div>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
