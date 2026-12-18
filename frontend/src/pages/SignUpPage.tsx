import React, { useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { AlertCircle, Check, Eye, EyeOff, ShieldCheck, UserPlus, X } from 'lucide-react';
import { ApiError } from '@/api/client';
import { useAuth } from '@/context/AuthContext';
import { useToast } from '@/context/ToastContext';
import { Button, Input, Select } from '@/components/ui';
import { checkPasswordPolicy } from '@/utils/format';

export function SignUpPage() {
  const { isAuthenticated, signup } = useAuth();
  const { notifySuccess } = useToast();
  const navigate = useNavigate();

  const [fullName, setFullName] = useState('');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<'VIEWER' | 'ANALYST'>('ANALYST');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [serverError, setServerError] = useState<{ message: string; requestId?: string | null } | null>(null);
  const [submitting, setSubmitting] = useState(false);

  if (isAuthenticated) {
    return <Navigate to="/" replace />;
  }

  const policy = checkPasswordPolicy(password);
  const passwordsMatch = password.length > 0 && password === confirmPassword;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const errs: Record<string, string> = {};
    if (fullName.trim().length < 2) errs.fullName = 'Full name must be at least 2 characters.';
    if (!/^[a-zA-Z0-9._-]{3,64}$/.test(username.trim())) {
      errs.username = 'Username must be 3–64 characters (letters, digits, ., _, -).';
    }
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim())) {
      errs.email = 'Enter a valid email address.';
    }
    if (!policy.valid) {
      errs.password = 'Password does not satisfy the security policy.';
    }
    if (!passwordsMatch) {
      errs.confirmPassword = 'Passwords do not match.';
    }
    setFieldErrors(errs);
    if (Object.keys(errs).length > 0) return;

    setServerError(null);
    setSubmitting(true);
    try {
      const user = await signup({
        full_name: fullName.trim(),
        username: username.trim(),
        email: email.trim().toLowerCase(),
        password,
        role,
      });
      notifySuccess('Account created', `Welcome, ${user.full_name} (@${user.username}).`);
      navigate('/', { replace: true });
    } catch (err) {
      if (err instanceof ApiError) {
        setServerError({ message: err.message, requestId: err.requestId });
      } else {
        setServerError({ message: 'Unable to create account right now. Please try again.' });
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
            Join the Risk Operations workspace.
          </h1>
          <p className="mt-4 text-sm leading-relaxed text-white/90">
            Create an operator account backed by bcrypt cost-12 hashing, revocable JWT sessions,
            and full audit logging. Administrators can upgrade roles anytime from the Users console.
          </p>
        </div>

        <p className="text-xs text-white/75">
          SentinelPay Risk Console · Self-Service Operator Registration
        </p>
      </div>

      {/* Registration Form */}
      <div className="flex items-center justify-center bg-white p-6 sm:p-12">
        <div className="w-full max-w-md">
          <div className="mb-6">
            <div className="inline-flex items-center gap-1.5 rounded-full bg-brand-soft px-3 py-1 text-xs font-semibold text-brand">
              <UserPlus className="h-3.5 w-3.5" aria-hidden="true" />
              New Account Registration
            </div>
            <h2 className="mt-3 text-2xl font-bold text-ink">Create your account</h2>
            <p className="mt-1 text-sm text-ink-muted">
              Register as an Analyst or Viewer to access the risk console immediately.
            </p>
          </div>

          {serverError && (
            <div
              role="alert"
              className="mb-5 flex items-start gap-3 rounded-lg border border-red-200 bg-red-50 p-3.5 text-sm text-[#B42318]"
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

          <form onSubmit={handleSubmit} noValidate className="space-y-3.5">
            <Input
              label="Full Name"
              name="full_name"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="e.g. Meera Krishnan"
              error={fieldErrors.fullName}
              autoFocus
            />

            <div className="grid gap-3 sm:grid-cols-2">
              <Input
                label="Username"
                name="username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="e.g. analyst.meera"
                autoComplete="username"
                error={fieldErrors.username}
              />
              <Select
                label="Account Role"
                name="role"
                value={role}
                onChange={(e) => setRole(e.target.value as 'VIEWER' | 'ANALYST')}
              >
                <option value="ANALYST">ANALYST (Review &amp; Triage)</option>
                <option value="VIEWER">VIEWER (Read-Only)</option>
              </Select>
            </div>

            <Input
              label="Email Address"
              name="email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="meera@sentinelpay.local"
              autoComplete="email"
              error={fieldErrors.email}
            />

            <div>
              <label htmlFor="signup-password" className="mb-1 block text-xs font-medium text-ink">
                Password
              </label>
              <div className="relative">
                <input
                  id="signup-password"
                  name="password"
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Min 10 chars, upper, lower, digit, symbol"
                  autoComplete="new-password"
                  aria-invalid={Boolean(fieldErrors.password)}
                  className={`w-full rounded-lg border bg-white py-2 pl-3 pr-10 text-sm text-ink placeholder:text-ink-subtle ${
                    fieldErrors.password ? 'border-[#D92D20]' : 'border-line hover:border-slate-300'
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
              {fieldErrors.password && (
                <p className="mt-1 text-xs text-[#D92D20]">{fieldErrors.password}</p>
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
              label="Confirm Password"
              name="confirm_password"
              type={showPassword ? 'text' : 'password'}
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder="Re-enter your password"
              autoComplete="new-password"
              error={
                fieldErrors.confirmPassword ||
                (confirmPassword && !passwordsMatch ? 'Passwords do not match.' : undefined)
              }
            />

            <Button type="submit" size="lg" loading={submitting} className="mt-2 w-full">
              Create account
            </Button>
          </form>

          <p className="mt-5 text-center text-sm text-ink-muted">
            Already have an account?{' '}
            <Link to="/login" className="font-semibold text-brand hover:underline">
              Sign in
            </Link>
          </p>
        </div>
      </div>
    </div>
  );
}
