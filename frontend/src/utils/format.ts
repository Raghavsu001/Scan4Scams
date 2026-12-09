import type { CaseStatus, RiskTier, TxnStatus } from '@/types/api';

const inrIntegerFormatter = new Intl.NumberFormat('en-IN');

/**
 * Format integer paise as Indian Rupees (INR) with en-IN grouping (e.g. 12500000 -> ₹1,25,000.00).
 * Uses integer arithmetic only to avoid floating-point rounding drift.
 */
export function formatINR(paise: number): string {
  const safeInt = Math.trunc(Number.isFinite(paise) ? paise : 0);
  const negative = safeInt < 0;
  const absPaise = Math.abs(safeInt);
  const rupees = Math.trunc(absPaise / 100);
  const rem = absPaise % 100;
  const formattedRupees = inrIntegerFormatter.format(rupees);
  const paiseStr = String(rem).padStart(2, '0');
  return `${negative ? '-' : ''}₹${formattedRupees}.${paiseStr}`;
}

/** Compact INR display for chart axes (e.g. ₹1.2L, ₹45K). */
export function formatCompactINR(paise: number): string {
  const rupees = Math.trunc(paise / 100);
  if (Math.abs(rupees) >= 10_000_000) {
    return `₹${(rupees / 10_000_000).toFixed(1)}Cr`;
  }
  if (Math.abs(rupees) >= 100_000) {
    return `₹${(rupees / 100_000).toFixed(1)}L`;
  }
  if (Math.abs(rupees) >= 1_000) {
    return `₹${(rupees / 1_000).toFixed(1)}K`;
  }
  return `₹${rupees}`;
}

export function formatLocalDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  return new Intl.DateTimeFormat(undefined, {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(dt);
}

export function formatRelativeTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  const diffSec = Math.floor((Date.now() - dt.getTime()) / 1000);
  if (diffSec < 10) return 'just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  return `${diffDay}d ago`;
}

export function formatSlaDuration(seconds: number): string {
  const abs = Math.abs(Math.trunc(seconds));
  const hrs = Math.floor(abs / 3600);
  const mins = Math.floor((abs % 3600) / 60);
  const secs = abs % 60;
  if (hrs >= 24) {
    const days = Math.floor(hrs / 24);
    const remHrs = hrs % 24;
    return `${days}d ${remHrs}h`;
  }
  if (hrs > 0) {
    return `${hrs}h ${String(mins).padStart(2, '0')}m`;
  }
  return `${mins}m ${String(secs).padStart(2, '0')}s`;
}

export interface BadgeStyle {
  className: string;
  label: string;
}

export function getRiskTierBadgeStyle(tier: RiskTier): BadgeStyle {
  switch (tier) {
    case 'LOW':
      return {
        label: 'LOW',
        className: 'bg-emerald-50 text-emerald-800 border border-emerald-200',
      };
    case 'MEDIUM':
      return {
        label: 'MEDIUM',
        className: 'bg-amber-50 text-amber-800 border border-amber-200',
      };
    case 'HIGH':
      return {
        label: 'HIGH',
        className: 'bg-orange-100 text-orange-900 border border-orange-300',
      };
    case 'CRITICAL':
      return {
        label: 'CRITICAL',
        className: 'bg-[#B42318] text-white border border-[#912018]',
      };
  }
}

export function getStatusBadgeStyle(status: TxnStatus | CaseStatus): BadgeStyle {
  switch (status) {
    case 'APPROVED':
    case 'CLOSED':
      return {
        label: status.replace('_', ' '),
        className: 'bg-emerald-50 text-emerald-800 border border-emerald-200',
      };
    case 'ON_HOLD':
    case 'IN_REVIEW':
      return {
        label: status.replace('_', ' '),
        className: 'bg-blue-50 text-blue-800 border border-blue-200',
      };
    case 'FLAGGED':
      return {
        label: 'FLAGGED',
        className: 'bg-red-50 text-red-800 border border-red-200',
      };
    case 'PENDING':
    case 'OPEN':
    default:
      return {
        label: status.replace('_', ' '),
        className: 'bg-slate-100 text-slate-700 border border-slate-200',
      };
  }
}

export interface PasswordPolicyResult {
  valid: boolean;
  minLength: boolean;
  maxBytes: boolean;
  hasUpper: boolean;
  hasLower: boolean;
  hasDigit: boolean;
  hasSymbol: boolean;
  score: number;
}

export function checkPasswordPolicy(password: string): PasswordPolicyResult {
  const byteLen = new TextEncoder().encode(password).length;
  const minLength = password.length >= 10;
  const maxBytes = byteLen <= 72;
  const hasUpper = /[A-Z]/.test(password);
  const hasLower = /[a-z]/.test(password);
  const hasDigit = /\d/.test(password);
  const hasSymbol = /[^A-Za-z0-9]/.test(password);
  const passed = [minLength, hasUpper, hasLower, hasDigit, hasSymbol].filter(Boolean).length;
  return {
    valid: minLength && maxBytes && hasUpper && hasLower && hasDigit && hasSymbol,
    minLength,
    maxBytes,
    hasUpper,
    hasLower,
    hasDigit,
    hasSymbol,
    score: passed,
  };
}
