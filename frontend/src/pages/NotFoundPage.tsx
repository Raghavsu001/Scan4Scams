import { Link } from 'react-router-dom';
import { ArrowLeft, Compass } from 'lucide-react';
import { Card } from '@/components/ui';

export function NotFoundPage() {
  return (
    <div className="flex min-h-[70vh] items-center justify-center p-6">
      <Card className="max-w-md p-8 text-center">
        <Compass className="mx-auto h-10 w-10 text-brand" aria-hidden="true" />
        <h1 className="mt-4 text-xl font-bold text-ink">Page not found</h1>
        <p className="mt-2 text-sm text-ink-muted">
          The requested risk console screen does not exist or has moved.
        </p>
        <Link
          to="/"
          className="mt-6 inline-flex items-center gap-2 rounded-lg bg-brand px-4 py-2 text-sm font-medium text-white hover:bg-brand-hover"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to Overview
        </Link>
      </Card>
    </div>
  );
}
