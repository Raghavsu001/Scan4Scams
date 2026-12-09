import React from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { Button, Card } from '@/components/ui';

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, message: error.message || 'Unexpected rendering error.' };
  }

  override render() {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-screen items-center justify-center bg-canvas p-6">
          <Card className="max-w-md p-8 text-center">
            <AlertTriangle className="mx-auto h-10 w-10 text-[#D92D20]" />
            <h1 className="mt-4 text-lg font-semibold text-ink">Something went wrong</h1>
            <p className="mt-2 text-xs text-ink-muted">{this.state.message}</p>
            <Button
              variant="primary"
              className="mt-5"
              onClick={() => {
                this.setState({ hasError: false, message: '' });
                window.location.href = '/';
              }}
            >
              <RefreshCw className="h-4 w-4" />
              Reload console
            </Button>
          </Card>
        </div>
      );
    }
    return this.props.children;
  }
}
