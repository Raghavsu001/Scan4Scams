import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { ConfirmModal, SlaTimer } from '@/components/ui';
import { ProtectedRoute } from '@/components/auth/ProtectedRoute';
import { AuthProvider } from '@/context/AuthContext';
import { ToastProvider } from '@/context/ToastContext';
import { LoginPage } from '@/pages/LoginPage';

describe('SlaTimer', () => {
  it('renders breached state in red when due date is in the past', () => {
    const pastIso = new Date(Date.now() - 3600_000).toISOString();
    render(<SlaTimer dueAt={pastIso} />);
    const el = screen.getByText(/Breached/i);
    expect(el).toBeInTheDocument();
    expect(el.className).toContain('red');
  });

  it('renders active countdown when due date is in the future', () => {
    const futureIso = new Date(Date.now() + 7200_000).toISOString();
    render(<SlaTimer dueAt={futureIso} />);
    expect(screen.getByText(/1h 59m|2h 00m/)).toBeInTheDocument();
  });

  it('renders closed state cleanly', () => {
    render(<SlaTimer dueAt="2026-12-09T10:00:00Z" status="CLOSED" initialBreached={false} />);
    expect(screen.getByText('Met SLA')).toBeInTheDocument();
  });
});

describe('ProtectedRoute & LoginPage validation', () => {
  it('redirects unauthenticated visitors to /login and validates empty submission', async () => {
    sessionStorage.clear();
    const user = userEvent.setup();

    render(
      <ToastProvider>
        <AuthProvider>
          <MemoryRouter initialEntries={['/queue']}>
            <Routes>
              <Route path="/login" element={<LoginPage />} />
              <Route
                path="/queue"
                element={
                  <ProtectedRoute>
                    <div>Secret Queue</div>
                  </ProtectedRoute>
                }
              />
            </Routes>
          </MemoryRouter>
        </AuthProvider>
      </ToastProvider>,
    );

    expect(await screen.findByText(/Sign in to Risk Console/i)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Sign in/i }));
    expect(screen.getByText('Username is required.')).toBeInTheDocument();
    expect(screen.getByText('Password is required.')).toBeInTheDocument();
  });
});

describe('ConfirmModal typed confirmation', () => {
  it('keeps confirm disabled until exact required text is typed', async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();

    render(
      <ConfirmModal
        open
        onClose={() => {}}
        onConfirm={onConfirm}
        title="Reset Demo Data"
        message="Confirm destructive reset."
        confirmLabel="Reset Now"
        requireText="RESET"
      />,
    );

    const btn = screen.getByRole('button', { name: 'Reset Now' });
    expect(btn).toBeDisabled();

    await user.type(screen.getByPlaceholderText('RESET'), 'RESE');
    expect(btn).toBeDisabled();

    await user.type(screen.getByPlaceholderText('RESET'), 'T');
    expect(btn).toBeEnabled();

    await user.click(btn);
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });
});
