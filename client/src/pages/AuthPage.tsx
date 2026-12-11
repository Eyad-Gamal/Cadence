import React, { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { motion } from 'framer-motion';
import { AlertCircle, ArrowRight, Check, Eye, EyeOff, Lock, ShieldCheck } from 'lucide-react';
import { BrandMark } from '../components/layout/SiteHeader';
import { TactileButton } from '../components/ui/TactileButton';
import { useAuth } from '../context/AuthContext';
import { ApiError } from '../lib/api';
import { useSeo } from '../lib/seo';

interface AuthPageProps {
  mode: 'login' | 'register';
}

function sanitizeNextPath(raw: string | null): string {
  if (!raw) return '/dashboard';
  if (raw.startsWith('/') && !raw.startsWith('//') && !raw.startsWith('/\\')) {
    return raw;
  }
  return '/dashboard';
}

function evaluatePasswordStrength(password: string) {
  const checks = {
    length: password.length >= 8,
    mixed: /[a-z]/.test(password) && /[A-Z]/.test(password),
    number: /\d/.test(password),
    symbol: /[^A-Za-z0-9]/.test(password),
  };
  const score = Object.values(checks).filter(Boolean).length;
  const label =
    password.length === 0
      ? 'Enter at least 8 characters'
      : score <= 1
        ? 'Weak — add length & variety'
        : score === 2
          ? 'Fair — add numbers or uppercase'
          : score === 3
            ? 'Strong studio passphrase'
            : 'Excellent cryptographic strength';
  return { checks, score, label };
}

export const AuthPage: React.FC<AuthPageProps> = ({ mode }) => {
  const { isAuthenticated, login, register } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const nextPath = sanitizeNextPath(searchParams.get('next'));

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useSeo({
    title: mode === 'login' ? 'Sign In — Cadence Studio' : 'Create Studio Account — Cadence',
    description:
      mode === 'login'
        ? 'Sign in to Cadence to host or join encrypted WebRTC video rooms and collaborative whiteboards.'
        : 'Create your Cadence Studio account to launch password-protected WebRTC video rooms with AES-256-GCM encryption.',
    canonicalPath: mode === 'login' ? '/login' : '/register',
  });

  useEffect(() => {
    if (isAuthenticated) {
      navigate(nextPath, { replace: true });
    }
  }, [isAuthenticated, navigate, nextPath]);

  useEffect(() => {
    setError(null);
  }, [mode]);

  const strength = useMemo(() => evaluatePasswordStrength(password), [password]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const trimmedEmail = email.trim();
    if (mode === 'register' && name.trim().length < 2) {
      setError('Please enter your display name (at least 2 characters).');
      return;
    }
    if (!trimmedEmail || !trimmedEmail.includes('@')) {
      setError('Please enter a valid email address.');
      return;
    }
    if (password.length < 8) {
      setError('Password must be at least 8 characters long.');
      return;
    }

    setSubmitting(true);
    try {
      if (mode === 'register') {
        await register(name.trim(), trimmedEmail, password);
      } else {
        await login(trimmedEmail, password);
      }
      navigate(nextPath, { replace: true });
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else if (err instanceof Error) {
        setError(err.message);
      } else {
        setError('Unable to complete authentication. Please try again.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const switchQuery = nextPath !== '/dashboard' ? `?next=${encodeURIComponent(nextPath)}` : '';

  return (
    <div className="paper-grain min-h-screen bg-paper text-ink grid grid-cols-1 lg:grid-cols-12">
      {/* Left Editorial Studio Column */}
      <aside className="relative hidden lg:flex lg:col-span-5 flex-col justify-between border-r border-stone-line bg-stone-surface/80 p-10 xl:p-14 studio-grid-bg">
        <div>
          <Link to="/" className="inline-flex items-center gap-3">
            <BrandMark className="h-9 w-9" />
            <div>
              <span className="font-display text-xl font-semibold text-ink">Cadence</span>
              <span className="block font-mono text-[10px] uppercase tracking-[0.18em] text-ink-muted">
                Spatial Studio
              </span>
            </div>
          </Link>

          <div className="mt-16 space-y-5">
            <span className="inline-flex items-center gap-2 rounded-full border border-stone-strong bg-paper px-3 py-1 font-mono text-[11px] uppercase tracking-[0.16em] text-ink-muted">
              <span className="h-2 w-2 rounded-full bg-sage" />
              Encrypted Studio Access
            </span>
            <h2 className="font-display text-4xl font-semibold leading-tight tracking-tight text-ink">
              Step into rooms designed for real focus.
            </h2>
            <p className="text-sm leading-relaxed text-ink-muted max-w-md">
              Your account signs short-lived room access tokens so hosts can enforce waiting rooms,
              verify file uploads, and keep WebRTC signaling strictly isolated.
            </p>
          </div>
        </div>

        <div className="rounded-2xl border border-[#2C2723] bg-studio-bg p-6 text-studio-ivory shadow-xl space-y-4">
          <div className="flex items-center justify-between font-mono text-[11px] text-[#B6ACA0]">
            <span>SECURITY POSTURE</span>
            <span className="inline-flex items-center gap-1.5 text-sage-light">
              <ShieldCheck className="h-3.5 w-3.5" />
              ACTIVE
            </span>
          </div>
          <ul className="space-y-2.5 text-xs text-[#DFD8CC]">
            <li className="flex items-center gap-2.5">
              <span className="h-1.5 w-1.5 rounded-full bg-terracotta" />
              Passwords hashed with salted Node scrypt + timingSafeEqual
            </li>
            <li className="flex items-center gap-2.5">
              <span className="h-1.5 w-1.5 rounded-full bg-sage-light" />
              HttpOnly JWT cookies + scoped per-room access credentials
            </li>
            <li className="flex items-center gap-2.5">
              <span className="h-1.5 w-1.5 rounded-full bg-ochre" />
              AES-256-GCM authenticated encryption on every stored message
            </li>
          </ul>
        </div>
      </aside>

      {/* Right Authentication Studio Panel */}
      <main className="lg:col-span-7 flex flex-col justify-center px-5 py-10 sm:px-10 lg:px-16">
        <div className="mx-auto w-full max-w-md space-y-8">
          <div className="flex items-center justify-between lg:hidden">
            <Link to="/" className="inline-flex items-center gap-2.5">
              <BrandMark className="h-8 w-8" />
              <span className="font-display text-xl font-semibold text-ink">Cadence</span>
            </Link>
            <Link to="/" className="font-mono text-xs text-ink-muted hover:text-ink">
              ← Home
            </Link>
          </div>

          <motion.div
            key={mode}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.3 }}
            className="space-y-6"
          >
            {/* Segmented Mode Switcher */}
            <div className="grid grid-cols-2 rounded-xl border border-stone-strong bg-stone-surface p-1">
              <Link
                to={`/login${switchQuery}`}
                className={`rounded-lg py-2 text-center text-sm font-semibold transition-all ${
                  mode === 'login'
                    ? 'bg-paper text-ink shadow-sm border border-stone-line'
                    : 'text-ink-muted hover:text-ink'
                }`}
              >
                Sign In
              </Link>
              <Link
                to={`/register${switchQuery}`}
                className={`rounded-lg py-2 text-center text-sm font-semibold transition-all ${
                  mode === 'register'
                    ? 'bg-paper text-ink shadow-sm border border-stone-line'
                    : 'text-ink-muted hover:text-ink'
                }`}
              >
                Create Account
              </Link>
            </div>

            <div className="space-y-2">
              <h1 className="font-display text-3xl font-semibold tracking-tight text-ink">
                {mode === 'login' ? 'Welcome back to the studio.' : 'Create your studio pass.'}
              </h1>
              <p className="text-sm text-ink-muted">
                {nextPath.startsWith('/room/')
                  ? 'Authenticate to proceed directly to your waiting room.'
                  : mode === 'login'
                    ? 'Sign in to launch or join encrypted sessions.'
                    : 'Start hosting peer-to-peer WebRTC rooms in under a minute.'}
              </p>
            </div>

            {error && (
              <div
                role="alert"
                className="flex items-start gap-3 rounded-xl border border-terracotta/40 bg-terracotta-soft/80 px-4 py-3 text-sm text-[#8F2F14]"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-terracotta" />
                <span>{error}</span>
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4" noValidate>
              {mode === 'register' && (
                <div className="space-y-1.5">
                  <label htmlFor="auth-name" className="block text-xs font-semibold uppercase tracking-wider text-ink-muted">
                    Full Name
                  </label>
                  <input
                    id="auth-name"
                    name="name"
                    type="text"
                    required
                    autoComplete="name"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Maya Lin"
                    className="w-full rounded-xl border border-stone-strong bg-paper px-4 py-3 text-sm text-ink placeholder:text-ink-subtle/70 focus:border-ink focus:outline-none focus:ring-2 focus:ring-terracotta/25"
                  />
                </div>
              )}

              <div className="space-y-1.5">
                <label htmlFor="auth-email" className="block text-xs font-semibold uppercase tracking-wider text-ink-muted">
                  Email Address
                </label>
                <input
                  id="auth-email"
                  name="email"
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="maya@studio.design"
                  className="w-full rounded-xl border border-stone-strong bg-paper px-4 py-3 text-sm text-ink placeholder:text-ink-subtle/70 focus:border-ink focus:outline-none focus:ring-2 focus:ring-terracotta/25"
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="auth-password" className="block text-xs font-semibold uppercase tracking-wider text-ink-muted">
                  Password
                </label>
                <div className="relative">
                  <input
                    id="auth-password"
                    name="password"
                    type={showPassword ? 'text' : 'password'}
                    required
                    minLength={8}
                    autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••••••"
                    className="w-full rounded-xl border border-stone-strong bg-paper pl-4 pr-11 py-3 text-sm text-ink placeholder:text-ink-subtle/70 focus:border-ink focus:outline-none focus:ring-2 focus:ring-terracotta/25"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-3 top-1/2 -translate-y-1/2 rounded-md p-1 text-ink-muted hover:text-ink"
                  >
                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>

                {/* Real-time Password Strength Indicator on Register */}
                {mode === 'register' && (
                  <div className="pt-2 space-y-2">
                    <div className="grid grid-cols-4 gap-1.5" aria-hidden="true">
                      {[1, 2, 3, 4].map((level) => {
                        const active = password.length > 0 && strength.score >= level;
                        const colorClass =
                          strength.score <= 1
                            ? 'bg-terracotta'
                            : strength.score === 2
                              ? 'bg-ochre'
                              : 'bg-sage';
                        return (
                          <span
                            key={level}
                            className={`h-1.5 rounded-full transition-colors ${
                              active ? colorClass : 'bg-stone-line'
                            }`}
                          />
                        );
                      })}
                    </div>
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="font-mono text-ink-muted">{strength.label}</span>
                    </div>
                    <div className="flex flex-wrap gap-2 pt-0.5 text-[11px] font-mono">
                      {[
                        { ok: strength.checks.length, text: '8+ chars' },
                        { ok: strength.checks.mixed, text: 'Upper & lower' },
                        { ok: strength.checks.number, text: 'Number' },
                        { ok: strength.checks.symbol, text: 'Symbol' },
                      ].map((item) => (
                        <span
                          key={item.text}
                          className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 border ${
                            item.ok
                              ? 'border-sage/30 bg-sage-soft text-sage'
                              : 'border-stone-line bg-stone-surface/60 text-ink-subtle'
                          }`}
                        >
                          {item.ok && <Check className="h-3 w-3" />}
                          {item.text}
                        </span>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              <div className="pt-2">
                <TactileButton
                  type="submit"
                  variant="primary"
                  size="lg"
                  disabled={submitting}
                  className="w-full"
                >
                  <Lock className="h-4 w-4" />
                  <span>
                    {submitting
                      ? mode === 'login'
                        ? 'Signing in…'
                        : 'Creating pass…'
                      : mode === 'login'
                        ? 'Enter Studio Console'
                        : 'Create Studio Account'}
                  </span>
                  {!submitting && <ArrowRight className="h-4 w-4" />}
                </TactileButton>
              </div>
            </form>
          </motion.div>
        </div>
      </main>
    </div>
  );
};
