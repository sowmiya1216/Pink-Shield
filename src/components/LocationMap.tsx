import { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { ExternalLink, MapPin, Navigation, Route } from 'lucide-react';
import { buildGoogleMapsEmbedUrl, buildGoogleMapsUrl } from '../lib/safety';

interface TrailPoint {
  latitude: number;
  longitude: number;
  accuracy?: number;
  capturedAt?: string;
}

interface LocationMapProps {
  latitude: number | null;
  longitude: number | null;
  accuracy?: number;
  label?: string;
  trail?: TrailPoint[];
  heightClass?: string;
  emergency?: boolean;
  defaultMode?: 'google' | 'trail';
}

export function LocationMap({
  latitude,
  longitude,
  accuracy,
  label = 'Current Location',
  trail = [],
  heightClass = 'h-[360px]',
  emergency = false,
  defaultMode = 'google',
}: LocationMapProps) {
  const [mode, setMode] = useState<'google' | 'trail'>(defaultMode);
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapInstanceRef = useRef<L.Map | null>(null);
  const layerGroupRef = useRef<L.LayerGroup | null>(null);

  const hasCoords =
    typeof latitude === 'number' &&
    typeof longitude === 'number' &&
    Number.isFinite(latitude) &&
    Number.isFinite(longitude);

  // Initialize and update Leaflet live trail map when 'trail' tab is active
  useEffect(() => {
    if (mode !== 'trail' || !hasCoords || !mapContainerRef.current) return;

    if (!mapInstanceRef.current) {
      const map = L.map(mapContainerRef.current, {
        center: [latitude, longitude],
        zoom: 16,
        zoomControl: true,
      });
      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '&copy; OpenStreetMap contributors',
        maxZoom: 19,
      }).addTo(map);
      layerGroupRef.current = L.layerGroup().addTo(map);
      mapInstanceRef.current = map;
    }

    const map = mapInstanceRef.current;
    const group = layerGroupRef.current;
    if (!group) return;

    group.clearLayers();
    const color = emergency ? '#DC2626' : '#BE185D';

    if (typeof accuracy === 'number' && accuracy > 0) {
      L.circle([latitude, longitude], {
        radius: Math.min(accuracy, 2000),
        color,
        fillColor: color,
        fillOpacity: 0.14,
        weight: 1.5,
      }).addTo(group);
    }

    const validTrail = trail.filter(
      (p) => Number.isFinite(p.latitude) && Number.isFinite(p.longitude),
    );
    if (validTrail.length >= 2) {
      L.polyline(
        validTrail.map((p) => [p.latitude, p.longitude] as [number, number]),
        { color, weight: 4, opacity: 0.85 },
      ).addTo(group);
    }

    const pinIcon = L.divIcon({
      className: 'pinkshield-map-pin',
      html: `<div style="width:20px;height:20px;border-radius:9999px;background:${color};border:3px solid #ffffff;box-shadow:0 4px 12px rgba(0,0,0,0.3);"></div>`,
      iconSize: [20, 20],
      iconAnchor: [10, 10],
    });

    L.marker([latitude, longitude], { icon: pinIcon })
      .bindPopup(
        `<strong>${label.replace(/</g, '&lt;')}</strong><br/>${latitude.toFixed(6)}, ${longitude.toFixed(6)}`,
      )
      .addTo(group);

    map.setView([latitude, longitude], map.getZoom(), { animate: true });

    return () => {};
  }, [mode, hasCoords, latitude, longitude, accuracy, label, trail, emergency]);

  // Dispose Leaflet instance on unmount or mode toggle away from trail
  useEffect(() => {
    if (mode !== 'trail' && mapInstanceRef.current) {
      mapInstanceRef.current.remove();
      mapInstanceRef.current = null;
      layerGroupRef.current = null;
    }
  }, [mode]);

  useEffect(() => {
    return () => {
      if (mapInstanceRef.current) {
        mapInstanceRef.current.remove();
        mapInstanceRef.current = null;
        layerGroupRef.current = null;
      }
    };
  }, []);

  if (!hasCoords) {
    return (
      <div
        className={`${heightClass} w-full rounded-2xl bg-[#FAF0F4] border border-[#F2DCE5] flex flex-col items-center justify-center p-6 text-center`}
      >
        <div className="w-12 h-12 rounded-2xl bg-white border border-[#F2DCE5] flex items-center justify-center text-[#BE185D] mb-3">
          <MapPin className="w-6 h-6" />
        </div>
        <p className="font-display font-semibold text-[#1E1118] text-sm">
          Waiting for GPS Location
        </p>
        <p className="text-xs text-[#6B4C5B] mt-1 max-w-xs">
          Grant location permission in your browser to view your live Google Map and coordinates.
        </p>
      </div>
    );
  }

  const mapsLink = buildGoogleMapsUrl(latitude, longitude);
  const embedLink = buildGoogleMapsEmbedUrl(latitude, longitude, 16);

  return (
    <div className="w-full rounded-2xl overflow-hidden border border-[#F2DCE5] bg-white">
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 bg-[#FAF0F4] border-b border-[#F2DCE5]">
        <div className="inline-flex items-center gap-1 p-0.5 rounded-lg bg-white border border-[#F2DCE5]">
          <button
            type="button"
            onClick={() => setMode('google')}
            className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
              mode === 'google'
                ? 'bg-[#BE185D] text-white'
                : 'text-[#6B4C5B] hover:text-[#1E1118]'
            }`}
          >
            <Navigation className="w-3.5 h-3.5" />
            Google Maps
          </button>
          <button
            type="button"
            onClick={() => setMode('trail')}
            className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
              mode === 'trail'
                ? 'bg-[#BE185D] text-white'
                : 'text-[#6B4C5B] hover:text-[#1E1118]'
            }`}
          >
            <Route className="w-3.5 h-3.5" />
            Live Trail {trail.length > 0 ? `(${trail.length})` : ''}
          </button>
        </div>

        <div className="flex items-center gap-3 text-xs text-[#6B4C5B]">
          <span className="font-mono tabular-nums">
            {latitude.toFixed(5)}, {longitude.toFixed(5)}
          </span>
          <a
            href={mapsLink}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 font-semibold text-[#BE185D] hover:text-[#9D174D] whitespace-nowrap shrink-0"
          >
            Open in Google Maps
            <ExternalLink className="w-3.5 h-3.5" />
          </a>
        </div>
      </div>

      {mode === 'google' ? (
        <div className={`${heightClass} w-full relative bg-[#FAF0F4]`}>
          <iframe
            title={`Google Map - ${label}`}
            src={embedLink}
            className="w-full h-full border-0"
            loading="lazy"
            referrerPolicy="no-referrer-when-downgrade"
            allowFullScreen
          />
        </div>
      ) : (
        <div ref={mapContainerRef} className={`${heightClass} w-full bg-[#FAF0F4]`} />
      )}
    </div>
  );
}
