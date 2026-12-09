import React from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { ShieldAlert } from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import type { Role } from '@/types/api';
import { Button, Card } from '@/components/ui';

export function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const { isAuthenticated, loading } = useAuth();
  const location = useLocation();

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-canvas">
        <div className="flex flex-col items-center gap-3">
          <div className="h-9 w-9 animate-spin rounded-full border-4 border-brand/20 border-t-brand" />
          <p className="text-xs font-medium text-ink-muted">Verifying secure session…</p>
        </div>
      </div>
    );
  }

  if (!isAuthenticated) {
    return <Navigate to="/login" state={{ from: location.pathname + location.search }} replace />;
  }

  return <>{children}</>;
}

export function RoleRoute({
  roles,
  children,
}: {
  roles: Role[];
  children: React.ReactNode;
}) {
  const { user } = useAuth();

  if (!user || !roles.includes(user.role)) {
    return (
      <div className="mx-auto max-w-lg py-16">
        <Card className="p-8 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-brand-soft text-brand">
            <ShieldAlert className="h-6 w-6" aria-hidden="true" />
          </div>
          <h1 className="mt-4 text-lg font-semibold text-ink">Access Restricted</h1>
          <p className="mt-1.5 text-sm text-ink-muted">
            Your role ({user?.role ?? 'UNKNOWN'}) does not have permission to view this section.
          </p>
          <Button
            variant="secondary"
            className="mt-5"
            onClick={() => window.history.back()}
          >
            Go back
          </Button>
        </Card>
      </div>
    );
  }

  return <>{children}</>;
}
