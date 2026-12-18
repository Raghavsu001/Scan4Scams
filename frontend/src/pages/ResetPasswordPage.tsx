import React, { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { AlertCircle, ArrowLeft, Check, CheckCircle2, Eye, EyeOff, KeyRound, ShieldCheck, X } from 'lucide-react';
import { ApiError } from '@/api/client';
import { authApi } from '@/api/endpoints';
import { useToast } from '@/context/ToastContext';
import { Button, Input } from '@/components/ui';
import { checkPasswordPolicy } from '@/utils/format';

export function ResetPasswordPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const { notifySuccess } = useToast();
  const initialToken = (location.state as { token?: string } | null)?.token ?? '';

  const [token, setToken] = useState(initialToken);
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [serverError, setServerError] = useState<{ message: string; requestId?: string | null } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState(false);

  const policy = checkPasswordPolicy(newPassword);
  const matches = newPassword.length > 0 && newPassword === confirmPassword;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const errs: Record<string, string> = {};
    if (token.trim().length < 10) errs.token = 'Enter a valid password reset token.';
    if (!policy.valid) errs.newPassword = 'New password does not meet the password policy.';
    if (!matches) errs.confirmPassword = 'Passwords do not match.';
    setFieldErrors(errs);
    if (Object.keys(errs).length > 0) return;

    setServerError(null);
    setSubmitting(true);
    try {
      await authApi.resetPassword(token.trim(), newPassword);
      setDone(true);
      notifySuccess('Password reset complete', 'Sign in with your new password.');
    } catch (err) {
      if (err instanceof ApiError) {
        setServerError({ message: err.message, requestId: err.requestId });
      } else {
        setServerError({ message: 'Unable to reset password right now.' });
      }
    } finally {
      setSubmitting(false);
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
            Set a strong new password.
          </h1>
          <p className="mt-4 text-sm leading-relaxed text-white/90">
            Completing a reset immediately updates your bcrypt hash in SQLite, unlocks any
            failed-attempt lockout, and invalidates previous active sessions.
          </p>
        </div>

        <p className="text-xs text-white/75">
          SentinelPay Risk Console · Credential Rotation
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
              Reset Password
            </div>
            <h2 className="mt-3 text-2xl font-bold text-ink">Choose a new password</h2>
            <p className="mt-1 text-sm text-ink-muted">
              Paste your one-time reset token and set a new policy-compliant password.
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

          {done ? (
            <div className="space-y-4">
              <div className="flex items-start gap-3 rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900">
                <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-[#1E9E63]" />
                <div>
                  <p className="font-semibold">Password updated successfully</p>
                  <p className="mt-1 text-xs text-emerald-800">
                    Your account has been updated and all prior sessions were revoked.
                  </p>
                </div>
              </div>
              <Button size="lg" className="w-full" onClick={() => navigate('/login', { replace: true })}>
                Go to Sign in
              </Button>
            </div>
          ) : (
            <form onSubmit={handleSubmit} noValidate className="space-y-4">
              <Input
                label="One-Time Reset Token"
                name="token"
                value={token}
                onChange={(e) => setToken(e.target.value)}
                placeholder="sp_..."
                className="font-mono text-xs"
                error={fieldErrors.token}
              />

              <div>
                <label htmlFor="reset-new-password" className="mb-1 block text-xs font-medium text-ink">
                  New Password
                </label>
                <div className="relative">
                  <input
                    id="reset-new-password"
                    name="new_password"
                    type={showPassword ? 'text' : 'password'}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Min 10 chars, upper, lower, digit, symbol"
                    autoComplete="new-password"
                    aria-invalid={Boolean(fieldErrors.newPassword)}
                    className={`w-full rounded-lg border bg-white py-2 pl-3 pr-10 text-sm text-ink placeholder:text-ink-subtle ${
                      fieldErrors.newPassword ? 'border-[#D92D20]' : 'border-line hover:border-slate-300'
                    }`}
                  />
                  <button
                    type="button"
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    onClick={() => setShowPassword((prev) => !prev)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-1 text-ink-subtle hover:text-ink"
                  >
                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
                {fieldErrors.newPassword && (
                  <p className="mt-1 text-xs text-[#D92D20]">{fieldErrors.newPassword}</p>
                )}
              </div>

              <div className="grid grid-cols-2 gap-1.5 rounded-lg bg-slate-50 p-3 text-xs">
                {[
                  ['10+ characters', policy.minLength],
                  ['<= 72 bytes', policy.maxBytes],
                  ['Uppercase letter', policy.hasUpper],
                  ['Lowercase letter', policy.hasLower],
                  ['Digit (0–9)', policy.hasDigit],
                  ['Symbol (!@#…)', policy.hasSymbol],
                ].map(([label, ok]) => (
                  <div key={String(label)} className="flex items-center gap-1.5">
                    {ok ? (
                      <Check className="h-3.5 w-3.5 text-[#1E9E63]" />
                    ) : (
                      <X className="h-3.5 w-3.5 text-ink-subtle" />
                    )}
                    <span className={ok ? 'text-ink' : 'text-ink-subtle'}>{String(label)}</span>
                  </div>
                ))}
              </div>

              <Input
                label="Confirm New Password"
                name="confirm_password"
                type={showPassword ? 'text' : 'password'}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Re-enter your new password"
                autoComplete="new-password"
                error={
                  fieldErrors.confirmPassword ||
                  (confirmPassword && !matches ? 'Passwords do not match.' : undefined)
                }
              />

              <Button type="submit" size="lg" loading={submitting} className="w-full">
                Reset Password
              </Button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
