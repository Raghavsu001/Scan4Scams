/* eslint-disable react-refresh/only-export-components */
import React, { createContext, useCallback, useContext, useState } from 'react';
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';
import { ApiError } from '@/api/client';

export type ToastVariant = 'success' | 'error' | 'info' | 'warning';

interface ToastItem {
  id: string;
  variant: ToastVariant;
  title: string;
  description?: string;
  requestId?: string | null;
}

interface ToastContextValue {
  pushToast: (toast: Omit<ToastItem, 'id'>) => void;
  notifySuccess: (title: string, description?: string) => void;
  notifyError: (error: unknown, fallbackTitle?: string) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const removeToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const pushToast = useCallback(
    (toast: Omit<ToastItem, 'id'>) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      setToasts((prev) => [...prev.slice(-4), { ...toast, id }]);
      window.setTimeout(() => removeToast(id), toast.variant === 'error' ? 7000 : 4500);
    },
    [removeToast],
  );

  const notifySuccess = useCallback(
    (title: string, description?: string) => {
      pushToast({ variant: 'success', title, description });
    },
    [pushToast],
  );

  const notifyError = useCallback(
    (error: unknown, fallbackTitle = 'Action failed') => {
      if (error instanceof ApiError) {
        pushToast({
          variant: 'error',
          title: fallbackTitle,
          description: error.message,
          requestId: error.requestId,
        });
      } else if (error instanceof Error) {
        pushToast({ variant: 'error', title: fallbackTitle, description: error.message });
      } else {
        pushToast({ variant: 'error', title: fallbackTitle, description: 'An unexpected error occurred.' });
      }
    },
    [pushToast],
  );

  return (
    <ToastContext.Provider value={{ pushToast, notifySuccess, notifyError }}>
      {children}
      <div
        aria-live="polite"
        aria-atomic="false"
        className="fixed bottom-4 right-4 z-[60] flex w-full max-w-sm flex-col gap-2 px-4 sm:px-0"
      >
        {toasts.map((t) => {
          const styles =
            t.variant === 'success'
              ? 'border-emerald-200 bg-white text-ink'
              : t.variant === 'error'
                ? 'border-red-200 bg-white text-ink'
                : t.variant === 'warning'
                  ? 'border-amber-200 bg-white text-ink'
                  : 'border-blue-200 bg-white text-ink';
          const Icon =
            t.variant === 'success'
              ? CheckCircle2
              : t.variant === 'error'
                ? AlertCircle
                : Info;
          const iconColor =
            t.variant === 'success'
              ? 'text-[#1E9E63]'
              : t.variant === 'error'
                ? 'text-[#D92D20]'
                : t.variant === 'warning'
                  ? 'text-[#F5A524]'
                  : 'text-[#2563EB]';

          return (
            <div
              key={t.id}
              role="status"
              className={`flex items-start gap-3 rounded-card border p-3.5 shadow-lg ${styles}`}
            >
              <Icon className={`mt-0.5 h-5 w-5 shrink-0 ${iconColor}`} aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-ink">{t.title}</p>
                {t.description && <p className="mt-0.5 text-xs text-ink-muted">{t.description}</p>}
                {t.requestId && (
                  <p className="mt-1 font-mono text-[11px] text-ink-subtle">
                    Reference: {t.requestId}
                  </p>
                )}
              </div>
              <button
                type="button"
                aria-label="Dismiss notification"
                onClick={() => removeToast(t.id)}
                className="rounded p-1 text-ink-subtle hover:bg-slate-100 hover:text-ink"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          );
        })}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    throw new Error('useToast must be used within ToastProvider');
  }
  return ctx;
}
