import React, { useState } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { AlertCircle, Eye, EyeOff, Lock, ShieldCheck } from 'lucide-react';
import { ApiError } from '@/api/client';
import { useAuth } from '@/context/AuthContext';
import { Button, Input } from '@/components/ui';

export function LoginPage() {
  const { isAuthenticated, login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const fromPath = (location.state as { from?: string } | null)?.from || '/';

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [fieldError, setFieldError] = useState<{ username?: string; password?: string }>({});
  const [serverError, setServerError] = useState<{ message: string; requestId?: string | null; locked?: boolean } | null>(
    null,
  );
  const [submitting, setSubmitting] = useState(false);

  if (isAuthenticated) {
    return <Navigate to={fromPath} replace />;
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const errs: { username?: string; password?: string } = {};
    if (!username.trim()) errs.username = 'Username is required.';
    if (!password) errs.password = 'Password is required.';
    setFieldError(errs);
    if (Object.keys(errs).length > 0) return;

    setServerError(null);
    setSubmitting(true);
    try {
      await login(username.trim(), password);
      navigate(fromPath, { replace: true });
    } catch (err) {
      if (err instanceof ApiError) {
        setServerError({
          message: err.message,
          requestId: err.requestId,
          locked: err.status === 423,
        });
      } else {
        setServerError({ message: 'Unable to sign in right now. Please try again.' });
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="grid min-h-screen lg:grid-cols-2">
      {/* Brand Panel */}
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
            Deterministic fraud review &amp; real-time anomaly triage.
          </h1>
          <p className="mt-4 text-sm leading-relaxed text-white/90">
            Score every payment with explainable rules, group correlated alerts into SLA-tracked
            cases, simulate policy edits before deployment, and preserve a complete audit trail.
          </p>
          <div className="mt-8 grid grid-cols-3 gap-4 border-t border-white/20 pt-6">
            <div>
              <p className="text-xl font-bold">10</p>
              <p className="text-xs text-white/80">Explainable rules</p>
            </div>
            <div>
              <p className="text-xl font-bold">100%</p>
              <p className="text-xs text-white/80">Audited decisions</p>
            </div>
            <div>
              <p className="text-xl font-bold">RBAC</p>
              <p className="text-xs text-white/80">Role-enforced API</p>
            </div>
          </div>
        </div>

        <p className="text-xs text-white/75">
          SentinelPay Risk Console · Internal Risk Operations Portal
        </p>
      </div>

      {/* Sign-in Form */}
      <div className="flex items-center justify-center bg-white p-6 sm:p-12">
        <div className="w-full max-w-md">
          <div className="mb-8">
            <div className="inline-flex items-center gap-1.5 rounded-full bg-brand-soft px-3 py-1 text-xs font-semibold text-brand">
              <Lock className="h-3.5 w-3.5" aria-hidden="true" />
              Authorized Personnel Only
            </div>
            <h2 className="mt-4 text-2xl font-bold text-ink">Sign in to Risk Console</h2>
            <p className="mt-1 text-sm text-ink-muted">
              Enter your operator credentials to access live risk queues and audit records.
            </p>
          </div>

          {serverError && (
            <div
              role="alert"
              className={`mb-5 flex items-start gap-3 rounded-lg border p-3.5 text-sm ${
                serverError.locked
                  ? 'border-amber-300 bg-amber-50 text-amber-900'
                  : 'border-red-200 bg-red-50 text-[#B42318]'
              }`}
            >
              <AlertCircle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
              <div className="min-w-0">
                <p className="font-medium">{serverError.message}</p>
                {serverError.requestId && (
                  <p className="mt-1 font-mono text-[11px] opacity-80">
                    Reference: {serverError.requestId}
                  </p>
                )}
              </div>
            </div>
          )}

          <form onSubmit={handleSubmit} noValidate className="space-y-4">
            <Input
              label="Username"
              name="username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="e.g. analyst.priya"
              autoComplete="username"
              error={fieldError.username}
              autoFocus
            />

            <div>
              <div className="mb-1 flex items-center justify-between">
                <label
                  htmlFor="login-password"
                  className="block text-xs font-medium text-ink"
                >
                  Password
                </label>
                <Link
                  to="/forgot-password"
                  className="text-xs font-medium text-brand hover:underline"
                >
                  Forgot password?
                </Link>
              </div>
              <div className="relative">
                <input
                  id="login-password"
                  name="password"
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter your password"
                  autoComplete="current-password"
                  aria-invalid={Boolean(fieldError.password)}
                  className={`w-full rounded-lg border bg-white py-2 pl-3 pr-10 text-sm text-ink placeholder:text-ink-subtle ${
                    fieldError.password ? 'border-[#D92D20]' : 'border-line hover:border-slate-300'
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
              {fieldError.password && (
                <p className="mt-1 text-xs text-[#D92D20]">{fieldError.password}</p>
              )}
            </div>

            <Button type="submit" size="lg" loading={submitting} className="mt-2 w-full">
              Sign in
            </Button>
          </form>

          <p className="mt-5 text-center text-sm text-ink-muted">
            New to SentinelPay?{' '}
            <Link to="/signup" className="font-semibold text-brand hover:underline">
              Create an account
            </Link>
          </p>

          <div className="mt-8 rounded-lg border border-line bg-slate-50 p-4 text-xs text-ink-muted">
            <p className="font-semibold text-ink">Seeded demo accounts</p>
            <p className="mt-1">
              <span className="font-mono text-ink">admin</span> (Admin),{' '}
              <span className="font-mono text-ink">analyst.priya</span> /{' '}
              <span className="font-mono text-ink">analyst.rahul</span> (Analyst),{' '}
              <span className="font-mono text-ink">viewer.anita</span> (Viewer). Passwords are
              configured via <span className="font-mono">backend/.env</span>.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
