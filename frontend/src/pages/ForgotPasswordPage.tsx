import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AlertCircle, ArrowLeft, ArrowRight, CheckCircle2, Copy, KeyRound, ShieldCheck } from 'lucide-react';
import { ApiError } from '@/api/client';
import { authApi } from '@/api/endpoints';
import { useToast } from '@/context/ToastContext';
import { Button, Input } from '@/components/ui';

export function ForgotPasswordPage() {
  const navigate = useNavigate();
  const { notifySuccess } = useToast();
  const [identifier, setIdentifier] = useState('');
  const [fieldError, setFieldError] = useState<string | undefined>();
  const [serverError, setServerError] = useState<{ message: string; requestId?: string | null } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<{
    message: string;
    expires_in_minutes: number;
    dev_reset_token: string | null;
  } | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (identifier.trim().length < 3) {
      setFieldError('Enter your username or email address.');
      return;
    }
    setFieldError(undefined);
    setServerError(null);
    setSubmitting(true);
    try {
      const res = await authApi.forgotPassword(identifier.trim());
      setResult(res);
    } catch (err) {
      if (err instanceof ApiError) {
        setServerError({ message: err.message, requestId: err.requestId });
      } else {
        setServerError({ message: 'Unable to process reset request right now.' });
      }
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCopyToken(token: string) {
    try {
      await navigator.clipboard.writeText(token);
      notifySuccess('Reset token copied');
    } catch {
      // Clipboard may be unavailable in restricted contexts
    }
  }

  return (
    <div className="grid min-h-screen lg:grid-cols-2">
      <div className="flex flex-col justify-between bg-brand p-8 text-white sm:p-12 lg:p-16">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-white/15 backdrop-blur-sm">
            <ShieldCheck className="h-6 w-6 text-white" aria-hidden="true" />
          </div>
          <div>
            <p className="text-lg font-bold tracking-tight">SentinelPay</p>
            <p className="text-xs text-white/80">Enterprise Risk Console</p>
          </div>
        </div>

        <div className="my-12 max-w-md">
          <h1 className="text-3xl font-bold leading-tight tracking-tight sm:text-4xl">
            Recover account access securely.
          </h1>
          <p className="mt-4 text-sm leading-relaxed text-white/90">
            Password reset tokens are single-use, SHA-256 hashed in SQLite, expire in 15 minutes,
            and automatically revoke existing active sessions upon completion.
          </p>
        </div>

        <p className="text-xs text-white/75">
          SentinelPay Risk Console · Audited Account Recovery
        </p>
      </div>

      <div className="flex items-center justify-center bg-white p-6 sm:p-12">
        <div className="w-full max-w-md">
          <Link
            to="/login"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-ink-muted hover:text-ink"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to Sign in
          </Link>

          <div className="mb-6 mt-5">
            <div className="inline-flex items-center gap-1.5 rounded-full bg-brand-soft px-3 py-1 text-xs font-semibold text-brand">
              <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
              Forgot Password
            </div>
            <h2 className="mt-3 text-2xl font-bold text-ink">Reset your password</h2>
            <p className="mt-1 text-sm text-ink-muted">
              Enter your username or email address to generate a one-time reset token.
            </p>
          </div>

          {serverError && (
            <div
              role="alert"
              className="mb-5 flex items-start gap-3 rounded-lg border border-red-200 bg-red-50 p-3.5 text-sm text-[#B42318]"
            >
              <AlertCircle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
              <div>
                <p className="font-medium">{serverError.message}</p>
                {serverError.requestId && (
                  <p className="mt-1 font-mono text-[11px] opacity-80">
                    Reference: {serverError.requestId}
                  </p>
                )}
              </div>
            </div>
          )}

          {result ? (
            <div className="space-y-4">
              <div className="flex items-start gap-3 rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900">
                <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-[#1E9E63]" />
                <div>
                  <p className="font-semibold">Reset request recorded</p>
                  <p className="mt-1 text-xs text-emerald-800">{result.message}</p>
                  <p className="mt-1 text-xs text-emerald-800">
                    Valid for {result.expires_in_minutes} minutes.
                  </p>
                </div>
              </div>

              {result.dev_reset_token && (
                <div className="rounded-lg border border-amber-300 bg-amber-50 p-4">
                  <p className="text-xs font-semibold text-amber-900">
                    Local Sandbox Reset Token (Dev Mode Preview)
                  </p>
                  <p className="mt-1 text-[11px] text-amber-800">
                    No external email server is configured locally. Use this one-time token to reset
                    your password:
                  </p>
                  <div className="mt-2.5 flex items-center gap-2">
                    <code
                      data-testid="dev-reset-token"
                      className="flex-1 overflow-x-auto rounded border border-amber-200 bg-white px-2.5 py-1.5 font-mono text-xs text-ink"
                    >
                      {result.dev_reset_token}
                    </code>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() => void handleCopyToken(result.dev_reset_token!)}
                    >
                      <Copy className="h-3.5 w-3.5" />
                      Copy
                    </Button>
                  </div>
                </div>
              )}

              <Button
                type="button"
                size="lg"
                className="w-full"
                onClick={() =>
                  navigate('/reset-password', {
                    state: { token: result.dev_reset_token ?? '' },
                  })
                }
              >
                Continue to Reset Password
                <ArrowRight className="h-4 w-4" />
              </Button>
            </div>
          ) : (
            <form onSubmit={handleSubmit} noValidate className="space-y-4">
              <Input
                label="Username or Email"
                name="identifier"
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                placeholder="e.g. analyst.priya or priya.nair@sentinelpay.local"
                error={fieldError}
                autoFocus
              />
              <Button type="submit" size="lg" loading={submitting} className="w-full">
                Generate Reset Token
              </Button>
            </form>
          )}

          <p className="mt-6 text-center text-xs text-ink-muted">
            Already have a reset token?{' '}
            <Link to="/reset-password" className="font-semibold text-brand hover:underline">
              Enter token directly
            </Link>
          </p>
        </div>
      </div>
    </div>
  );
}
