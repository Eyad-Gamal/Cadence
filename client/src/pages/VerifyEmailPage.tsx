import React, { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  MailCheck,
  RefreshCw,
} from 'lucide-react';
import { SiteHeader } from '../components/layout/SiteHeader';
import { SiteFooter } from '../components/layout/SiteFooter';
import { TactileButton } from '../components/ui/TactileButton';
import { useAuth } from '../context/AuthContext';
import { api, ApiError } from '../lib/api';
import { useSeo } from '../lib/seo';
import type { User } from '../types';

type VerifyStatus = 'idle' | 'verifying' | 'verified' | 'error';

const pendingVerificationRequests = new Map<string, Promise<{ ok: boolean; user?: User }>>();

export const VerifyEmailPage: React.FC = () => {
  const [searchParams] = useSearchParams();
  const token = (searchParams.get('token') || '').trim();
  const { isAuthenticated, user, refreshUser } = useAuth();

  const [status, setStatus] = useState<VerifyStatus>(() => (token ? 'verifying' : 'error'));
  const [errorMessage, setErrorMessage] = useState<string>(() =>
    token ? '' : 'This verification link is missing a token. Please use the link from your email.'
  );
  const [resending, setResending] = useState(false);
  const [resendMessage, setResendMessage] = useState<string | null>(null);
  const [resendError, setResendError] = useState<string | null>(null);

  useSeo({
    title: 'Verify Email — Cadence Studio',
    description: 'Confirm your email address to activate your Cadence Studio account.',
    canonicalPath: '/verify',
    noIndex: true,
  });

  useEffect(() => {
    if (!token) {
      setStatus('error');
      setErrorMessage(
        'This verification link is missing a token. Please open the complete verification link from your email.'
      );
      return;
    }

    let cancelled = false;
    setStatus('verifying');
    setErrorMessage('');

    let verificationPromise = pendingVerificationRequests.get(token);
    if (!verificationPromise) {
      verificationPromise = api.verifyEmail(token);
      pendingVerificationRequests.set(token, verificationPromise);
    }

    void verificationPromise
      .then(async () => {
        if (cancelled) return;
        setStatus('verified');
        await refreshUser().catch(() => null);
      })
      .catch((err) => {
        if (cancelled) return;
        setStatus('error');
        if (err instanceof ApiError) {
          if (err.code === 'VERIFICATION_TOKEN_EXPIRED') {
            setErrorMessage(
              'This verification link has expired. Request a new verification email to continue.'
            );
          } else if (err.code === 'INVALID_VERIFICATION_TOKEN') {
            setErrorMessage(
              'This verification link is invalid or has already been used.'
            );
          } else {
            setErrorMessage(err.message);
          }
        } else {
          setErrorMessage('We could not verify your email address. Please try again.');
        }
      });

    return () => {
      cancelled = true;
    };
  }, [token, refreshUser]);

  const handleResend = async () => {
    setResending(true);
    setResendMessage(null);
    setResendError(null);
    try {
      const res = await api.resendVerification();
      if (res.alreadyVerified) {
        setResendMessage('Your email address is already verified.');
        await refreshUser().catch(() => null);
      } else {
        setResendMessage(
          'A fresh verification link has been sent to your email address. Please check your inbox.'
        );
      }
    } catch (err) {
      setResendError(
        err instanceof ApiError
          ? err.message
          : 'Unable to send verification email right now. Please try again shortly.'
      );
    } finally {
      setResending(false);
    }
  };

  return (
    <div className="paper-grain min-h-screen flex flex-col bg-paper text-ink">
      <SiteHeader />

      <main className="flex-1 flex items-center justify-center px-4 py-12 sm:px-6">
        <div className="w-full max-w-lg rounded-3xl border border-stone-strong bg-stone-surface/90 p-7 sm:p-9 shadow-card space-y-6">
          {status === 'verifying' ? (
            <div className="text-center space-y-4 py-4">
              <div className="mx-auto h-12 w-12 rounded-2xl border border-stone-line bg-paper flex items-center justify-center">
                <div className="h-6 w-6 rounded-full border-2 border-stone-strong border-t-terracotta animate-spin" />
              </div>
              <div className="space-y-2">
                <span className="font-mono text-[11px] uppercase tracking-[0.16em] text-ink-muted">
                  Account Verification
                </span>
                <h1 className="font-display text-2xl sm:text-3xl font-semibold text-ink">
                  Confirming your email…
                </h1>
                <p className="text-sm text-ink-muted">
                  Validating your verification token with the studio.
                </p>
              </div>
            </div>
          ) : status === 'verified' ? (
            <div className="space-y-6">
              <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-sage/30 bg-sage-soft text-sage">
                <CheckCircle2 className="h-6 w-6" />
              </div>
              <div className="space-y-2">
                <span className="font-mono text-[11px] uppercase tracking-[0.16em] text-sage">
                  Verified Studio Pass
                </span>
                <h1 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight text-ink">
                  Your email address is verified.
                </h1>
                <p className="text-sm leading-relaxed text-ink-muted">
                  {user?.email
                    ? `${user.email} is now confirmed. You have full access to create and host encrypted Cadence studio rooms.`
                    : 'Your Cadence Studio email is confirmed. Sign in to create and host encrypted studio rooms.'}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-3 pt-1">
                <TactileButton
                  to={isAuthenticated ? '/dashboard' : '/login'}
                  variant="primary"
                  size="lg"
                >
                  <span>{isAuthenticated ? 'Open Studio Console' : 'Sign In to Studio'}</span>
                  <ArrowRight className="h-4 w-4" />
                </TactileButton>
              </div>
            </div>
          ) : (
            <div className="space-y-6">
              <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-terracotta/30 bg-terracotta-soft text-terracotta">
                <AlertCircle className="h-6 w-6" />
              </div>
              <div className="space-y-2">
                <span className="font-mono text-[11px] uppercase tracking-[0.16em] text-terracotta">
                  Verification Issue
                </span>
                <h1 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight text-ink">
                  We could not verify this link.
                </h1>
                <p className="text-sm leading-relaxed text-ink-muted">{errorMessage}</p>
              </div>

              {resendMessage && (
                <div
                  role="status"
                  className="flex items-start gap-2.5 rounded-xl border border-sage/30 bg-sage-soft px-4 py-3 text-xs font-medium text-sage"
                >
                  <MailCheck className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{resendMessage}</span>
                </div>
              )}

              {resendError && (
                <div
                  role="alert"
                  className="flex items-start gap-2.5 rounded-xl border border-terracotta/40 bg-terracotta-soft px-4 py-3 text-xs font-medium text-[#8F2F14]"
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-terracotta" />
                  <span>{resendError}</span>
                </div>
              )}

              <div className="flex flex-wrap items-center gap-3 pt-1">
                {isAuthenticated ? (
                  <>
                    <TactileButton
                      type="button"
                      variant="accent"
                      size="md"
                      disabled={resending}
                      onClick={() => void handleResend()}
                    >
                      <RefreshCw className={`h-4 w-4 ${resending ? 'animate-spin' : ''}`} />
                      <span>{resending ? 'Sending…' : 'Resend Verification Email'}</span>
                    </TactileButton>
                    <Link
                      to="/dashboard"
                      className="tactile-btn inline-flex items-center gap-2 rounded-xl border border-stone-strong bg-paper px-4 py-2.5 text-sm font-semibold text-ink hover:bg-stone-deep"
                    >
                      <span>Back to Console</span>
                    </Link>
                  </>
                ) : (
                  <TactileButton to="/login" variant="primary" size="md">
                    <span>Sign In to Request New Link</span>
                    <ArrowRight className="h-4 w-4" />
                  </TactileButton>
                )}
              </div>
            </div>
          )}
        </div>
      </main>

      <SiteFooter />
    </div>
  );
};

export default VerifyEmailPage;
