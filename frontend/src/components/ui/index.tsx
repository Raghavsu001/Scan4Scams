import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ChevronLeft,
  ChevronRight,
  Clock,
  Inbox,
  Loader2,
  RefreshCw,
  X,
} from 'lucide-react';
import type { CaseStatus, RiskTier, Role, TxnStatus } from '@/types/api';
import {
  formatINR,
  formatLocalDateTime,
  formatRelativeTime,
  formatSlaDuration,
  getRiskTierBadgeStyle,
  getStatusBadgeStyle,
} from '@/utils/format';

/* ---------------- Button ---------------- */

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'danger' | 'success' | 'ghost' | 'warning';
  size?: 'sm' | 'md' | 'lg';
  loading?: boolean;
}

export function Button({
  variant = 'primary',
  size = 'md',
  loading = false,
  disabled,
  className = '',
  children,
  ...rest
}: ButtonProps) {
  const variantClasses: Record<NonNullable<ButtonProps['variant']>, string> = {
    primary: 'bg-brand text-white hover:bg-brand-hover border border-transparent shadow-sm',
    secondary: 'bg-white text-ink hover:bg-slate-50 border border-line shadow-sm',
    danger: 'bg-[#D92D20] text-white hover:bg-[#B42318] border border-transparent shadow-sm',
    success: 'bg-[#1E9E63] text-white hover:bg-[#167E4E] border border-transparent shadow-sm',
    warning: 'bg-[#F5A524] text-ink hover:bg-[#D98E14] border border-transparent shadow-sm',
    ghost: 'bg-transparent text-ink-muted hover:bg-slate-100 hover:text-ink border border-transparent',
  };
  const sizeClasses: Record<NonNullable<ButtonProps['size']>, string> = {
    sm: 'px-2.5 py-1.5 text-xs gap-1.5',
    md: 'px-3.5 py-2 text-sm gap-2',
    lg: 'px-4 py-2.5 text-sm gap-2',
  };

  return (
    <button
      disabled={disabled || loading}
      className={`inline-flex items-center justify-center rounded-lg font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${variantClasses[variant]} ${sizeClasses[size]} ${className}`}
      {...rest}
    >
      {loading && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
      {children}
    </button>
  );
}

/* ---------------- Card ---------------- */

export function Card({
  children,
  className = '',
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={`rounded-card border border-line bg-white shadow-card ${className}`}>
      {children}
    </div>
  );
}

export function CardHeader({
  title,
  subtitle,
  action,
  className = '',
}: {
  title: string;
  subtitle?: string;
  action?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={`flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-4 ${className}`}>
      <div className="min-w-0 flex-1">
        <h2 className="break-words text-base font-semibold leading-snug text-ink">{title}</h2>
        {subtitle && <p className="mt-0.5 break-words text-xs leading-relaxed text-ink-muted">{subtitle}</p>}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}

/* ---------------- Badges ---------------- */

export function RiskTierBadge({ tier }: { tier: RiskTier }) {
  const style = getRiskTierBadgeStyle(tier);
  return (
    <span
      className={`inline-flex shrink-0 items-center whitespace-nowrap rounded-full px-2.5 py-0.5 text-[11px] font-semibold tracking-wide ${style.className}`}
    >
      {style.label}
    </span>
  );
}

export function StatusBadge({ status }: { status: TxnStatus | CaseStatus }) {
  const style = getStatusBadgeStyle(status);
  return (
    <span
      className={`inline-flex shrink-0 items-center whitespace-nowrap rounded-full px-2.5 py-0.5 text-[11px] font-medium ${style.className}`}
    >
      {style.label}
    </span>
  );
}

export function RoleBadge({ role }: { role: Role }) {
  const cls =
    role === 'ADMIN'
      ? 'bg-brand-soft text-brand border border-red-200'
      : role === 'ANALYST'
        ? 'bg-blue-50 text-blue-700 border border-blue-200'
        : 'bg-slate-100 text-slate-700 border border-slate-200';
  return (
    <span className={`inline-flex shrink-0 items-center whitespace-nowrap rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${cls}`}>
      {role}
    </span>
  );
}

export function Badge({
  children,
  className = 'bg-slate-100 text-slate-700 border border-slate-200',
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <span className={`inline-flex shrink-0 items-center whitespace-nowrap rounded-full px-2.5 py-0.5 text-[11px] font-medium ${className}`}>
      {children}
    </span>
  );
}

/* ---------------- Inputs ---------------- */

export interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  error?: string;
  hint?: string;
}

export function Input({ label, error, hint, id, className = '', ...rest }: InputProps) {
  const inputId = id || (label ? `input-${label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}` : undefined);
  return (
    <div className="w-full">
      {label && (
        <label htmlFor={inputId} className="mb-1 block text-xs font-medium text-ink">
          {label}
        </label>
      )}
      <input
        id={inputId}
        className={`w-full rounded-lg border bg-white px-3 py-2 text-sm text-ink placeholder:text-ink-subtle transition-colors ${
          error ? 'border-[#D92D20]' : 'border-line hover:border-slate-300'
        } ${className}`}
        aria-invalid={Boolean(error)}
        {...rest}
      />
      {error && <p className="mt-1 text-xs text-[#D92D20]">{error}</p>}
      {!error && hint && <p className="mt-1 text-xs text-ink-subtle">{hint}</p>}
    </div>
  );
}

export interface SelectProps extends React.SelectHTMLAttributes<HTMLSelectElement> {
  label?: string;
  error?: string;
}

export function Select({ label, error, id, className = '', children, ...rest }: SelectProps) {
  const selectId = id || (label ? `select-${label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}` : undefined);
  return (
    <div className="w-full">
      {label && (
        <label htmlFor={selectId} className="mb-1 block text-xs font-medium text-ink">
          {label}
        </label>
      )}
      <select
        id={selectId}
        className={`w-full rounded-lg border bg-white px-3 py-2 text-sm text-ink transition-colors ${
          error ? 'border-[#D92D20]' : 'border-line hover:border-slate-300'
        } ${className}`}
        {...rest}
      >
        {children}
      </select>
      {error && <p className="mt-1 text-xs text-[#D92D20]">{error}</p>}
    </div>
  );
}

export interface TextareaProps extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {
  label?: string;
  error?: string;
}

export function Textarea({ label, error, id, className = '', ...rest }: TextareaProps) {
  const areaId = id || (label ? `area-${label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}` : undefined);
  return (
    <div className="w-full">
      {label && (
        <label htmlFor={areaId} className="mb-1 block text-xs font-medium text-ink">
          {label}
        </label>
      )}
      <textarea
        id={areaId}
        className={`w-full rounded-lg border bg-white px-3 py-2 text-sm text-ink placeholder:text-ink-subtle transition-colors ${
          error ? 'border-[#D92D20]' : 'border-line hover:border-slate-300'
        } ${className}`}
        aria-invalid={Boolean(error)}
        {...rest}
      />
      {error && <p className="mt-1 text-xs text-[#D92D20]">{error}</p>}
    </div>
  );
}

/* ---------------- MoneyText, TimeAgo, SlaTimer, Tooltip ---------------- */

export function MoneyText({
  paise,
  className = '',
}: {
  paise: number;
  className?: string;
}) {
  return <span className={`tabular-money whitespace-nowrap font-medium ${className}`}>{formatINR(paise)}</span>;
}

export function TimeAgo({ iso }: { iso: string | null | undefined }) {
  return (
    <span title={formatLocalDateTime(iso)} className="text-ink-muted">
      {formatRelativeTime(iso)}
    </span>
  );
}

export function Tooltip({ text, children }: { text: string; children: React.ReactNode }) {
  return (
    <span title={text} className="inline-flex items-center">
      {children}
    </span>
  );
}

export function SlaTimer({
  dueAt,
  initialRemainingSeconds,
  initialBreached,
  status,
}: {
  dueAt: string | null;
  initialRemainingSeconds?: number | null;
  initialBreached?: boolean | null;
  status?: string;
}) {
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  useEffect(() => {
    if (!dueAt || status === 'CLOSED') return;
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [dueAt, status]);

  if (!dueAt) {
    return <span className="text-xs text-ink-subtle">—</span>;
  }
  if (status === 'CLOSED') {
    return (
      <span className="inline-flex items-center gap-1 text-xs text-ink-muted">
        <Clock className="h-3.5 w-3.5" aria-hidden="true" />
        {initialBreached ? 'Closed (Breached)' : 'Met SLA'}
      </span>
    );
  }

  const parsedDue = new Date(dueAt).getTime();
  const remainingSec = Number.isNaN(parsedDue)
    ? (initialRemainingSeconds ?? 0)
    : Math.floor((parsedDue - nowMs) / 1000);
  const breached = remainingSec < 0;

  return (
    <span
      title={`SLA due: ${formatLocalDateTime(dueAt)}`}
      className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-semibold tabular-money ${
        breached
          ? 'bg-red-100 text-[#B42318] border border-red-300'
          : remainingSec <= 1800
            ? 'bg-amber-50 text-amber-800 border border-amber-200'
            : 'bg-emerald-50 text-emerald-800 border border-emerald-200'
      }`}
    >
      <Clock className="h-3.5 w-3.5" aria-hidden="true" />
      {breached ? `Breached ${formatSlaDuration(remainingSec)}` : formatSlaDuration(remainingSec)}
    </span>
  );
}

/* ---------------- Modal & ConfirmModal & Drawer ---------------- */

export function Modal({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  maxWidth = 'max-w-lg',
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
  maxWidth?: string;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    const prevFocused = document.activeElement as HTMLElement | null;
    dialogRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCloseRef.current();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      prevFocused?.focus();
    };
  }, [open]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-[1px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        className={`w-full ${maxWidth} rounded-card border border-line bg-white shadow-xl`}
      >
        <div className="flex items-start justify-between gap-4 border-b border-line px-5 py-4">
          <div className="min-w-0 flex-1">
            <h3 className="break-words text-base font-semibold leading-snug text-ink">{title}</h3>
            {description && <p className="mt-0.5 break-words text-xs leading-relaxed text-ink-muted">{description}</p>}
          </div>
          <button
            type="button"
            aria-label="Close modal"
            onClick={onClose}
            className="shrink-0 rounded-lg p-1 text-ink-subtle hover:bg-slate-100 hover:text-ink"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="max-h-[70vh] overflow-y-auto px-5 py-4">{children}</div>
        {footer && (
          <div className="flex items-center justify-end gap-2 border-t border-line bg-slate-50 px-5 py-3 rounded-b-card">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}

export function ConfirmModal({
  open,
  onClose,
  onConfirm,
  title,
  message,
  confirmLabel = 'Confirm',
  variant = 'danger',
  requireText,
  loading = false,
}: {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void;
  title: string;
  message: string;
  confirmLabel?: string;
  variant?: 'danger' | 'primary';
  requireText?: string;
  loading?: boolean;
}) {
  const [typed, setTyped] = useState('');

  useEffect(() => {
    if (!open) setTyped('');
  }, [open]);

  const canConfirm = !requireText || typed === requireText;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={loading}>
            Cancel
          </Button>
          <Button
            variant={variant}
            onClick={onConfirm}
            disabled={!canConfirm}
            loading={loading}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      <p className="text-sm text-ink-muted">{message}</p>
      {requireText && (
        <div className="mt-4">
          <Input
            label={`Type "${requireText}" to confirm`}
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            placeholder={requireText}
            autoComplete="off"
          />
        </div>
      )}
    </Modal>
  );
}

export function Drawer({
  open,
  onClose,
  title,
  subtitle,
  children,
  footer,
  widthClass = 'max-w-2xl',
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: React.ReactNode;
  children: React.ReactNode;
  footer?: React.ReactNode;
  widthClass?: string;
}) {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCloseRef.current();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-40 flex justify-end bg-slate-900/40"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={`flex h-full w-full ${widthClass} flex-col bg-white shadow-drawer`}
      >
        <div className="flex items-start justify-between gap-4 border-b border-line px-6 py-4">
          <div className="min-w-0 flex-1">
            <h2 className="break-words text-lg font-semibold leading-snug text-ink">{title}</h2>
            {subtitle && <div className="mt-1 text-xs text-ink-muted">{subtitle}</div>}
          </div>
          <button
            type="button"
            aria-label="Close drawer"
            onClick={onClose}
            className="shrink-0 rounded-lg p-1.5 text-ink-subtle hover:bg-slate-100 hover:text-ink"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto px-6 py-5">{children}</div>
        {footer && (
          <div className="border-t border-line bg-slate-50 px-6 py-3.5">{footer}</div>
        )}
      </div>
    </div>
  );
}

/* ---------------- Tabs ---------------- */

export function Tabs({
  tabs,
  activeKey,
  onChange,
}: {
  tabs: Array<{ key: string; label: string; badge?: number }>;
  activeKey: string;
  onChange: (key: string) => void;
}) {
  return (
    <div role="tablist" className="flex gap-1 overflow-x-auto border-b border-line">
      {tabs.map((tab) => {
        const active = tab.key === activeKey;
        return (
          <button
            key={tab.key}
            role="tab"
            type="button"
            aria-selected={active}
            onClick={() => onChange(tab.key)}
            className={`whitespace-nowrap border-b-2 px-3.5 py-2.5 text-xs font-semibold transition-colors ${
              active
                ? 'border-brand text-brand'
                : 'border-transparent text-ink-muted hover:text-ink'
            }`}
          >
            {tab.label}
            {typeof tab.badge === 'number' && tab.badge > 0 && (
              <span className="ml-1.5 rounded-full bg-slate-100 px-1.5 py-0.5 text-[10px] text-ink">
                {tab.badge}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

/* ---------------- Skeleton, EmptyState, ErrorState ---------------- */

export function Skeleton({ className = 'h-4 w-full' }: { className?: string }) {
  return <div className={`animate-pulse rounded bg-slate-200 ${className}`} />;
}

export function TableSkeleton({ rows = 6, cols = 6 }: { rows?: number; cols?: number }) {
  return (
    <div className="divide-y divide-line">
      {Array.from({ length: rows }).map((_, rIdx) => (
        <div key={rIdx} className="grid gap-4 px-5 py-3.5" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
          {Array.from({ length: cols }).map((__, cIdx) => (
            <Skeleton key={cIdx} className="h-4 w-4/5" />
          ))}
        </div>
      ))}
    </div>
  );
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
      <div className="flex h-12 w-12 items-center justify-center rounded-full bg-slate-100 text-ink-subtle">
        <Inbox className="h-6 w-6" aria-hidden="true" />
      </div>
      <h3 className="mt-3 text-sm font-semibold text-ink">{title}</h3>
      <p className="mt-1 max-w-sm text-xs text-ink-muted">{description}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function ErrorState({
  message,
  requestId,
  onRetry,
}: {
  message: string;
  requestId?: string | null;
  onRetry?: () => void;
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-card border border-red-200 bg-red-50/50 px-6 py-12 text-center">
      <AlertTriangle className="h-8 w-8 text-[#D92D20]" aria-hidden="true" />
      <h3 className="mt-3 text-sm font-semibold text-ink">Unable to load data</h3>
      <p className="mt-1 max-w-md text-xs text-ink-muted">{message}</p>
      {requestId && (
        <p className="mt-1 font-mono text-[11px] text-ink-subtle">Reference: {requestId}</p>
      )}
      {onRetry && (
        <Button variant="secondary" size="sm" onClick={onRetry} className="mt-4">
          <RefreshCw className="h-3.5 w-3.5" />
          Retry
        </Button>
      )}
    </div>
  );
}

/* ---------------- Pagination & DataTable ---------------- */

export function Pagination({
  page,
  pageSize,
  total,
  onPageChange,
}: {
  page: number;
  pageSize: number;
  total: number;
  onPageChange: (next: number) => void;
}) {
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const start = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const end = Math.min(total, page * pageSize);

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-5 py-3 text-xs text-ink-muted">
      <span>
        Showing <strong className="text-ink">{start}</strong>–<strong className="text-ink">{end}</strong> of{' '}
        <strong className="text-ink">{total}</strong>
      </span>
      <div className="flex items-center gap-1.5">
        <Button
          variant="secondary"
          size="sm"
          disabled={page <= 1}
          onClick={() => onPageChange(page - 1)}
          aria-label="Previous page"
        >
          <ChevronLeft className="h-3.5 w-3.5" />
          Prev
        </Button>
        <span className="px-2 font-medium text-ink">
          {page} / {totalPages}
        </span>
        <Button
          variant="secondary"
          size="sm"
          disabled={page >= totalPages}
          onClick={() => onPageChange(page + 1)}
          aria-label="Next page"
        >
          Next
          <ChevronRight className="h-3.5 w-3.5" />
        </Button>
      </div>
    </div>
  );
}

export interface DataColumn<T> {
  key: string;
  header: string;
  headerNode?: React.ReactNode;
  sortable?: boolean;
  align?: 'left' | 'right';
  render: (row: T) => React.ReactNode;
}

export function DataTable<T extends { id: number | string }>({
  columns,
  data,
  loading,
  error,
  onRetry,
  emptyTitle = 'No records found',
  emptyDescription = 'Try adjusting your filters or search criteria.',
  sortBy,
  sortDir,
  onSort,
  onRowClick,
  page,
  pageSize,
  total,
  onPageChange,
}: {
  columns: DataColumn<T>[];
  data: T[];
  loading?: boolean;
  error?: { message: string; requestId?: string | null } | null;
  onRetry?: () => void;
  emptyTitle?: string;
  emptyDescription?: string;
  sortBy?: string;
  sortDir?: 'asc' | 'desc';
  onSort?: (key: string) => void;
  onRowClick?: (row: T) => void;
  page?: number;
  pageSize?: number;
  total?: number;
  onPageChange?: (page: number) => void;
}) {
  if (error) {
    return <ErrorState message={error.message} requestId={error.requestId} onRetry={onRetry} />;
  }

  return (
    <div className="overflow-hidden">
      <div className="overflow-x-auto">
        <table className="min-w-full divide-y divide-line text-left text-sm">
          <thead className="bg-slate-50 text-xs font-semibold uppercase tracking-wider text-ink-muted">
            <tr>
              {columns.map((col) => (
                <th
                  key={col.key}
                  scope="col"
                  className={`whitespace-nowrap px-4 py-3 ${col.align === 'right' ? 'text-right' : 'text-left'}`}
                >
                  {col.headerNode ? (
                    col.headerNode
                  ) : col.sortable && onSort ? (
                    <button
                      type="button"
                      onClick={() => onSort(col.key)}
                      className={`inline-flex items-center gap-1 hover:text-ink ${
                        col.align === 'right' ? 'flex-row-reverse' : ''
                      }`}
                    >
                      <span>{col.header}</span>
                      {sortBy === col.key &&
                        (sortDir === 'asc' ? (
                          <ArrowUp className="h-3.5 w-3.5 text-brand" />
                        ) : (
                          <ArrowDown className="h-3.5 w-3.5 text-brand" />
                        ))}
                    </button>
                  ) : (
                    col.header
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-line bg-white">
            {loading ? (
              <tr>
                <td colSpan={columns.length} className="p-0">
                  <TableSkeleton rows={6} cols={Math.min(columns.length, 6)} />
                </td>
              </tr>
            ) : data.length === 0 ? (
              <tr>
                <td colSpan={columns.length} className="p-0">
                  <EmptyState title={emptyTitle} description={emptyDescription} />
                </td>
              </tr>
            ) : (
              data.map((row) => (
                <tr
                  key={row.id}
                  tabIndex={onRowClick ? 0 : undefined}
                  onClick={onRowClick ? () => onRowClick(row) : undefined}
                  onKeyDown={
                    onRowClick
                      ? (e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            onRowClick(row);
                          }
                        }
                      : undefined
                  }
                  className={
                    onRowClick
                      ? 'cursor-pointer transition-colors hover:bg-slate-50 focus:bg-brand-soft/40'
                      : 'hover:bg-slate-50/60'
                  }
                >
                  {columns.map((col) => (
                    <td
                      key={col.key}
                      className={`px-4 py-3.5 align-middle text-sm ${
                        col.align === 'right' ? 'text-right' : 'text-left'
                      }`}
                    >
                      {col.render(row)}
                    </td>
                  ))}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
      {typeof page === 'number' &&
        typeof pageSize === 'number' &&
        typeof total === 'number' &&
        onPageChange && (
          <Pagination page={page} pageSize={pageSize} total={total} onPageChange={onPageChange} />
        )}
    </div>
  );
}
