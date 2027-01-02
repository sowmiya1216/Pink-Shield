import { useEffect, useState } from 'react';
import { Phone, PhoneOff, Mic, Volume2, Grid, User } from 'lucide-react';
import { alarmEngine } from '../lib/alarm';

interface FakeCallModalProps {
  callerName: string;
  callerLabel?: string;
  onClose: () => void;
}

export function FakeCallModal({
  callerName,
  callerLabel = 'Mobile',
  onClose,
}: FakeCallModalProps) {
  const [answered, setAnswered] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [muted, setMuted] = useState(false);
  const [speaker, setSpeaker] = useState(false);

  useEffect(() => {
    if (!answered) {
      alarmEngine.startRingtone();
    } else {
      alarmEngine.stopRingtone();
    }
    return () => {
      alarmEngine.stopRingtone();
    };
  }, [answered]);

  useEffect(() => {
    if (!answered) return;
    const timer = window.setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => window.clearInterval(timer);
  }, [answered]);

  const formattedTime = `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(
    seconds % 60,
  ).padStart(2, '0')}`;

  return (
    <div className="fixed inset-0 z-[100] bg-gradient-to-b from-[#2A101D] via-[#1B0C14] to-[#12070D] text-white flex flex-col justify-between px-8 py-14">
      <div className="flex flex-col items-center text-center mt-8">
        <div className="w-24 h-24 rounded-full bg-white/10 border border-white/20 flex items-center justify-center mb-6">
          <User className="w-11 h-11 text-[#FBCFE8]" />
        </div>
        <h2 className="font-display text-3xl font-bold tracking-tight">{callerName}</h2>
        <p className="text-sm text-white/70 mt-2 font-mono tabular-nums">
          {answered ? formattedTime : `Incoming call · ${callerLabel}`}
        </p>
      </div>

      {answered ? (
        <div className="max-w-xs mx-auto w-full space-y-10">
          <div className="grid grid-cols-3 gap-6 text-center">
            <button
              type="button"
              onClick={() => setMuted((m) => !m)}
              className="flex flex-col items-center gap-2"
            >
              <span
                className={`w-14 h-14 rounded-full flex items-center justify-center transition-colors ${
                  muted ? 'bg-white text-[#1E1118]' : 'bg-white/15 text-white'
                }`}
              >
                <Mic className="w-6 h-6" />
              </span>
              <span className="text-xs text-white/80">Mute</span>
            </button>
            <button
              type="button"
              onClick={() => {}}
              className="flex flex-col items-center gap-2"
            >
              <span className="w-14 h-14 rounded-full bg-white/15 flex items-center justify-center">
                <Grid className="w-6 h-6" />
              </span>
              <span className="text-xs text-white/80">Keypad</span>
            </button>
            <button
              type="button"
              onClick={() => setSpeaker((s) => !s)}
              className="flex flex-col items-center gap-2"
            >
              <span
                className={`w-14 h-14 rounded-full flex items-center justify-center transition-colors ${
                  speaker ? 'bg-white text-[#1E1118]' : 'bg-white/15 text-white'
                }`}
              >
                <Volume2 className="w-6 h-6" />
              </span>
              <span className="text-xs text-white/80">Speaker</span>
            </button>
          </div>

          <div className="flex justify-center">
            <button
              type="button"
              onClick={() => {
                alarmEngine.stopRingtone();
                onClose();
              }}
              className="w-16 h-16 rounded-full bg-[#DC2626] hover:bg-[#B91C1C] flex items-center justify-center transition-colors"
              aria-label="End call"
            >
              <PhoneOff className="w-7 h-7" />
            </button>
          </div>
        </div>
      ) : (
        <div className="max-w-xs mx-auto w-full flex items-center justify-between px-4 mb-6">
          <div className="flex flex-col items-center gap-2">
            <button
              type="button"
              onClick={() => {
                alarmEngine.stopRingtone();
                onClose();
              }}
              className="w-16 h-16 rounded-full bg-[#DC2626] hover:bg-[#B91C1C] flex items-center justify-center transition-colors"
              aria-label="Decline call"
            >
              <PhoneOff className="w-7 h-7" />
            </button>
            <span className="text-xs text-white/80">Decline</span>
          </div>
          <div className="flex flex-col items-center gap-2">
            <button
              type="button"
              onClick={() => setAnswered(true)}
              className="w-16 h-16 rounded-full bg-[#16A34A] hover:bg-[#15803D] flex items-center justify-center transition-colors"
              aria-label="Accept call"
            >
              <Phone className="w-7 h-7" />
            </button>
            <span className="text-xs text-white/80">Accept</span>
          </div>
        </div>
      )}
    </div>
  );
}
