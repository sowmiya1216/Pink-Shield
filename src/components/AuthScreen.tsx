import { useState } from 'react';
import {
  createUserWithEmailAndPassword,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  updateProfile,
} from 'firebase/auth';
import { AlertCircle, ArrowRight, CheckCircle2, Lock, Mail, ShieldCheck, User } from 'lucide-react';
import { auth, googleProvider } from '../lib/firebase';

type PortalMode = 'user' | 'admin';
type AuthAction = 'signin' | 'register' | 'forgot';

interface AuthScreenProps {
  portalMode: PortalMode;
  onChangePortalMode: (mode: PortalMode) => void;
}

export function AuthScreen({ portalMode, onChangePortalMode }: AuthScreenProps) {
  const [action, setAction] = useState<AuthAction>('signin');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const mapAuthError = (err: unknown): string => {
    const code =
      typeof err === 'object' && err !== null && 'code' in err
        ? String((err as { code?: unknown }).code)
        : '';
    if (code === 'auth/operation-not-allowed') {
      return 'Email/Password sign-in is not yet enabled in your Firebase Console (Authentication → Sign-in method). Please use Continue with Google above, or enable Email/Password in Firebase Console.';
    }
    if (code === 'auth/popup-closed-by-user') {
      return 'Sign-in window was closed before completing authentication.';
    }
    if (code === 'auth/popup-blocked') {
      return 'Your browser blocked the sign-in popup. Please allow popups for this site and try again.';
    }
    if (code === 'auth/invalid-credential' || code === 'auth/wrong-password' || code === 'auth/user-not-found') {
      return 'Invalid email address or password. Please verify and try again.';
    }
    if (code === 'auth/email-already-in-use') {
      return 'An account with this email already exists. Try signing in instead.';
    }
    if (code === 'auth/weak-password') {
      return 'Password must be at least 6 characters long.';
    }
    if (code === 'auth/invalid-email') {
      return 'Please enter a valid email address.';
    }
    return err instanceof Error ? err.message : 'Authentication failed. Please try again.';
  };

  const handleGoogleSignIn = async () => {
    setError(null);
    setNotice(null);
    setLoading(true);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      setError(mapAuthError(err));
    } finally {
      setLoading(false);
    }
  };

  const handleEmailSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setLoading(true);
    try {
      if (action === 'forgot') {
        await sendPasswordResetEmail(auth, email.trim());
        setNotice('Password reset instructions have been sent to your email address.');
        setAction('signin');
      } else if (action === 'register') {
        if (!fullName.trim()) {
          setError('Please enter your full name.');
          setLoading(false);
          return;
        }
        const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
        await updateProfile(cred.user, { displayName: fullName.trim() });
        await sendEmailVerification(cred.user).catch(() => {});
        setNotice('Account created. A verification email has been sent to your inbox.');
      } else {
        await signInWithEmailAndPassword(auth, email.trim(), password);
      }
    } catch (err) {
      setError(mapAuthError(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#FDF8FA] grid grid-cols-1 lg:grid-cols-12">
      {/* Left Brand Editorial Panel */}
      <div className="hidden lg:flex lg:col-span-6 relative overflow-hidden bg-[#1E1118] flex-col justify-between p-12 text-white">
        <img
          src="/src/assets/images/pinkshield_hero_auth_1798610378815.jpg"
          alt="Confident woman walking along a sunlit city boulevard at dusk"
          referrerPolicy="no-referrer"
          className="absolute inset-0 w-full h-full object-cover opacity-65"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-[#1E1118]/95 via-[#3B1024]/55 to-[#1E1118]/45" />

        <div className="relative z-10 flex items-center gap-3">
          <img
            src="/src/assets/images/pinkshield_emblem_art_1798610376999.jpg"
            alt="PinkShield emblem"
            referrerPolicy="no-referrer"
            className="w-10 h-10 rounded-xl object-cover border border-white/25"
          />
          <span className="font-display text-2xl font-bold tracking-tight">PinkShield</span>
        </div>

        <div className="relative z-10 max-w-md space-y-5">
          <p className="text-xs font-medium text-[#FBCFE8]">
            {portalMode === 'admin'
              ? 'Authorized Emergency Response Console'
              : 'Personal Safety & Real-Time Protection'}
          </p>
          <h1 className="font-display text-4xl font-bold leading-tight text-balance">
            Instant SOS alerts, live GPS tracking, and trusted contact protection.
          </h1>
          <p className="text-sm leading-relaxed text-white/80">
            Activate an emergency siren, share live Google Maps coordinates, notify trusted family
            and friends, and connect to real-time response monitoring in one tap.
          </p>
          <div className="pt-4 border-t border-white/15 flex items-center gap-4 text-xs text-white/75">
            <span>Google Maps Live View</span>
            <span aria-hidden="true">·</span>
            <span>Real-Time WebSocket Alerts</span>
            <span aria-hidden="true">·</span>
            <span>Encrypted Accounts</span>
          </div>
        </div>

        <p className="relative z-10 text-xs text-white/60">
          PinkShield Women Safety System · Protected by Firebase Authentication
        </p>
      </div>

      {/* Right Auth Form Panel */}
      <div className="lg:col-span-6 flex flex-col justify-center items-center px-6 py-10 sm:px-12 bg-[#FDF8FA]">
        <div className="w-full max-w-md space-y-7">
          {/* Mobile Brand Header */}
          <div className="flex lg:hidden items-center justify-center gap-3 mb-2">
            <img
              src="/src/assets/images/pinkshield_emblem_art_1798610376999.jpg"
              alt="PinkShield emblem"
              referrerPolicy="no-referrer"
              className="w-10 h-10 rounded-xl object-cover border border-[#F2DCE5]"
            />
            <span className="font-display text-2xl font-bold text-[#BE185D]">PinkShield</span>
          </div>

          {/* Portal Switcher */}
          <div className="flex items-center p-1 rounded-xl bg-[#FAF0F4] border border-[#F2DCE5]">
            <button
              type="button"
              onClick={() => {
                onChangePortalMode('user');
                setError(null);
                setNotice(null);
              }}
              className={`flex-1 py-2.5 px-4 rounded-lg text-sm font-semibold transition-colors whitespace-nowrap ${
                portalMode === 'user'
                  ? 'bg-white text-[#BE185D] border border-[#F2DCE5]'
                  : 'text-[#6B4C5B] hover:text-[#1E1118]'
              }`}
            >
              User Portal
            </button>
            <button
              type="button"
              onClick={() => {
                onChangePortalMode('admin');
                setAction('signin');
                setError(null);
                setNotice(null);
              }}
              className={`flex-1 py-2.5 px-4 rounded-lg text-sm font-semibold transition-colors whitespace-nowrap ${
                portalMode === 'admin'
                  ? 'bg-white text-[#BE185D] border border-[#F2DCE5]'
                  : 'text-[#6B4C5B] hover:text-[#1E1118]'
              }`}
            >
              Super Admin Portal
            </button>
          </div>

          <div className="bg-white border border-[#F2DCE5] rounded-2xl p-7 sm:p-8 space-y-6">
            <div>
              <h2 className="font-display text-2xl font-bold text-[#1E1118]">
                {portalMode === 'admin'
                  ? 'Super Admin Sign In'
                  : action === 'register'
                    ? 'Create your PinkShield account'
                    : action === 'forgot'
                      ? 'Reset your password'
                      : 'Welcome back'}
              </h2>
              <p className="text-sm text-[#6B4C5B] mt-1">
                {portalMode === 'admin'
                  ? 'Restricted to authorized emergency monitoring administrators.'
                  : action === 'register'
                    ? 'Get your unique PinkShield ID and set up trusted emergency contacts.'
                    : action === 'forgot'
                      ? 'Enter your email address to receive a password reset link.'
                      : 'Sign in to access your SOS dashboard and live safety tools.'}
              </p>
            </div>

            {error && (
              <div className="flex items-start gap-2.5 p-3.5 rounded-xl bg-[#FEF2F2] border border-[#FECACA] text-[#B91C1C] text-xs leading-relaxed">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            {notice && (
              <div className="flex items-start gap-2.5 p-3.5 rounded-xl bg-[#ECFDF5] border border-[#BBF7D0] text-[#15803D] text-xs leading-relaxed">
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{notice}</span>
              </div>
            )}

            {/* Primary Google Sign-In */}
            <button
              type="button"
              disabled={loading}
              onClick={handleGoogleSignIn}
              className="w-full py-3 px-4 rounded-xl bg-[#BE185D] hover:bg-[#9D174D] disabled:opacity-60 text-white text-sm font-semibold flex items-center justify-center gap-2.5 transition-colors"
            >
              <ShieldCheck className="w-4 h-4" />
              {loading ? 'Signing in...' : 'Continue with Google'}
              <ArrowRight className="w-4 h-4" />
            </button>

            <div className="relative flex items-center">
              <div className="flex-1 border-t border-[#F2DCE5]" />
              <span className="px-3 text-xs text-[#6B4C5B]">or use email</span>
              <div className="flex-1 border-t border-[#F2DCE5]" />
            </div>

            <form onSubmit={handleEmailSubmit} className="space-y-4">
              {action === 'register' && portalMode === 'user' && (
                <div>
                  <label className="block text-xs font-semibold text-[#1E1118] mb-1.5">
                    Full Name
                  </label>
                  <div className="relative">
                    <User className="w-4 h-4 text-[#6B4C5B] absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      required
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="Enter your full name"
                      className="w-full pl-10 pr-3.5 py-2.5 rounded-xl border border-[#F2DCE5] bg-[#FDF8FA] text-sm text-[#1E1118] focus:bg-white transition-colors"
                    />
                  </div>
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-[#1E1118] mb-1.5">
                  Email Address
                </label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-[#6B4C5B] absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@example.com"
                    className="w-full pl-10 pr-3.5 py-2.5 rounded-xl border border-[#F2DCE5] bg-[#FDF8FA] text-sm text-[#1E1118] focus:bg-white transition-colors"
                  />
                </div>
              </div>

              {action !== 'forgot' && (
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="text-xs font-semibold text-[#1E1118]">Password</label>
                    {action === 'signin' && (
                      <button
                        type="button"
                        onClick={() => {
                          setAction('forgot');
                          setError(null);
                          setNotice(null);
                        }}
                        className="text-xs font-medium text-[#BE185D] hover:text-[#9D174D]"
                      >
                        Forgot password?
                      </button>
                    )}
                  </div>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-[#6B4C5B] absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="password"
                      required
                      minLength={6}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="••••••••"
                      className="w-full pl-10 pr-3.5 py-2.5 rounded-xl border border-[#F2DCE5] bg-[#FDF8FA] text-sm text-[#1E1118] focus:bg-white transition-colors"
                    />
                  </div>
                </div>
              )}

              <button
                type="submit"
                disabled={loading}
                className="w-full py-2.5 px-4 rounded-xl bg-[#FAF0F4] hover:bg-[#FCE7F3] border border-[#F2DCE5] text-[#9D174D] text-sm font-semibold transition-colors disabled:opacity-60"
              >
                {loading
                  ? 'Please wait...'
                  : action === 'register'
                    ? 'Create Account'
                    : action === 'forgot'
                      ? 'Send Reset Email'
                      : 'Sign In with Email'}
              </button>
            </form>

            {portalMode === 'user' && (
              <div className="text-center text-xs text-[#6B4C5B]">
                {action === 'signin' ? (
                  <>
                    New to PinkShield?{' '}
                    <button
                      type="button"
                      onClick={() => {
                        setAction('register');
                        setError(null);
                        setNotice(null);
                      }}
                      className="font-semibold text-[#BE185D] hover:text-[#9D174D]"
                    >
                      Register here
                    </button>
                  </>
                ) : (
                  <>
                    Already have an account?{' '}
                    <button
                      type="button"
                      onClick={() => {
                        setAction('signin');
                        setError(null);
                        setNotice(null);
                      }}
                      className="font-semibold text-[#BE185D] hover:text-[#9D174D]"
                    >
                      Sign in
                    </button>
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
