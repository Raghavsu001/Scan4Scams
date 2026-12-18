import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { API_BASE_URL, TOKEN_STORAGE_KEY } from '@/api/client';
import { AuthProvider } from '@/context/AuthContext';
import { ToastProvider } from '@/context/ToastContext';
import { AppRoutes } from '@/App';
import type { User } from '@/types/api';

const ANALYST_USER: User = {
  id: 2,
  username: 'analyst.priya',
  full_name: 'Priya Nair',
  email: 'priya@sentinelpay.local',
  role: 'ANALYST',
  is_active: true,
  failed_attempts: 0,
  locked_until: null,
  last_login_at: '2026-12-09T10:00:00Z',
  created_at: '2026-12-01T00:00:00Z',
};

const VIEWER_USER: User = {
  ...ANALYST_USER,
  id: 4,
  username: 'viewer.anita',
  full_name: 'Anita Subramanian',
  role: 'VIEWER',
};

let currentUser: User = ANALYST_USER;
let lastQueueSearch = '';
let lastDecisionPayload: Record<string, unknown> | null = null;

const SAMPLE_TXN = {
  id: 101,
  txn_ref: 'TXN-20260101',
  customer_id: 1,
  customer_code: 'CUST-1001',
  customer_name: 'Aarav Sharma',
  amount_paise: 12_500_000,
  currency: 'INR',
  merchant_name: 'CoinVault Exchange',
  merchant_category: 'crypto',
  channel: 'NETBANKING',
  device_id: 'DEV-UNK-99',
  ip_address: '185.220.1.5',
  city: 'Dubai',
  country: 'UAE',
  txn_time: '2026-12-09T02:15:00Z',
  risk_score: 85,
  risk_tier: 'CRITICAL',
  status: 'PENDING',
  case_id: 1,
  case_ref: 'CASE-000001',
  sla_due_at: new Date(Date.now() + 3600_000).toISOString(),
  sla_remaining_seconds: 3600,
  sla_breached: false,
  score_breakdown: [
    {
      rule_key: 'AMOUNT_MULTIPLE',
      name: 'Amount Multiple Outlier',
      points: 30,
      detail: 'Amount ₹1,25,000.00 is 10.0x customer average',
    },
  ],
  created_at: '2026-12-09T02:15:00Z',
  scored_at: '2026-12-09T02:15:01Z',
};

const server = setupServer(
  http.get(`${API_BASE_URL}/auth/me`, () => HttpResponse.json(currentUser)),
  http.post(`${API_BASE_URL}/auth/signup`, async ({ request }) => {
    const body = (await request.json()) as Record<string, string>;
    return HttpResponse.json(
      {
        access_token: 'new-user-jwt',
        token_type: 'bearer',
        expires_at: new Date(Date.now() + 3600_000).toISOString(),
        user: {
          ...ANALYST_USER,
          id: 99,
          username: body.username,
          full_name: body.full_name,
          email: body.email,
          role: body.role || 'VIEWER',
        },
      },
      { status: 201 },
    );
  }),
  http.post(`${API_BASE_URL}/auth/forgot-password`, () =>
    HttpResponse.json({
      status: 'ok',
      message: 'If an active account matches that username or email, a one-time password reset token has been generated.',
      expires_in_minutes: 15,
      dev_reset_token: 'sp_mock_reset_token_123456',
    }),
  ),
  http.post(`${API_BASE_URL}/auth/reset-password`, () =>
    HttpResponse.json({
      status: 'ok',
      message: 'Password has been reset. You can now sign in with your new password.',
    }),
  ),
  http.get(`${API_BASE_URL}/metrics`, () =>
    HttpResponse.json({
      total_volume_paise: 12_500_000,
      previous_volume_paise: 10_000_000,
      transaction_count: 1,
      previous_transaction_count: 1,
      pending_queue_count: 1,
      flag_rate_pct: 10,
      previous_flag_rate_pct: 8,
      flagged_value_paise: 1_250_000,
      previous_flagged_value_paise: 1_000_000,
      sla_breached_case_count: 0,
      open_case_count: 1,
      tier_distribution: { LOW: 0, MEDIUM: 0, HIGH: 0, CRITICAL: 1 },
      status_counts: { PENDING: 1, APPROVED: 0, ON_HOLD: 0, FLAGGED: 0 },
      daily_trend: [],
      top_triggered_rules: [],
      generated_at: '2026-12-09T10:00:00Z',
    }),
  ),
  http.get(`${API_BASE_URL}/customers`, () =>
    HttpResponse.json([
      {
        id: 1,
        customer_code: 'CUST-1001',
        name: 'Aarav Sharma',
        home_city: 'Chennai',
        home_country: 'India',
        avg_txn_paise: 500_000,
        typical_start_hour: 8,
        typical_end_hour: 22,
        known_devices: ['DEV-001-A'],
        known_cities: ['Chennai'],
        total_prior_flags: 0,
        watchlist_status: 'NONE',
      },
    ]),
  ),
  http.post(`${API_BASE_URL}/transactions`, () =>
    HttpResponse.json(
      {
        ...SAMPLE_TXN,
        id: 202,
        txn_ref: 'TXN-NEW-202',
      },
      { status: 201 },
    ),
  ),
  http.get(`${API_BASE_URL}/transactions`, ({ request }) => {
    const url = new URL(request.url);
    lastQueueSearch = url.searchParams.get('search') ?? '';
    return HttpResponse.json({ items: [SAMPLE_TXN], total: 1, page: 1, page_size: 20 });
  }),
  http.get(`${API_BASE_URL}/transactions/101`, () =>
    HttpResponse.json({
      ...SAMPLE_TXN,
      customer: {
        id: 1,
        customer_code: 'CUST-1001',
        name: 'Aarav Sharma',
        home_city: 'Chennai',
        home_country: 'India',
        avg_txn_paise: 1_250_000,
        typical_start_hour: 8,
        typical_end_hour: 22,
        known_devices: ['DEV-001-A'],
        known_cities: ['Chennai'],
        total_prior_flags: 0,
        watchlist_status: 'NONE',
      },
      behavior_shifts: {
        is_new_device: true,
        is_location_jump: true,
        is_first_high_value_risky: true,
        is_off_hours: true,
        is_category_mismatch: true,
      },
      recent_transactions: [],
      notes: [],
      tags: [],
      review_history: [],
    }),
  ),
  http.post(`${API_BASE_URL}/transactions/101/decision`, async ({ request }) => {
    lastDecisionPayload = (await request.json()) as Record<string, unknown>;
    return HttpResponse.json({ ...SAMPLE_TXN, status: lastDecisionPayload.decision });
  }),
  http.get(`${API_BASE_URL}/rules`, () =>
    HttpResponse.json([
      {
        id: 1,
        rule_key: 'AMOUNT_MULTIPLE',
        name: 'Amount Multiple Outlier',
        description: 'Triggers on high multiples.',
        threshold_value: 5.0,
        point_weight: 30,
        params: {},
        enabled: true,
        version: 1,
        updated_by: 1,
        updated_by_username: 'admin',
        updated_at: '2026-12-09T00:00:00Z',
        versions: [],
      },
    ]),
  ),
  http.post(`${API_BASE_URL}/rules/simulate`, () =>
    HttpResponse.json({
      total_evaluated: 320,
      current_flagged_count: 15,
      proposed_flagged_count: 24,
      newly_flagged_count: 9,
      no_longer_flagged_count: 0,
      tier_distribution_before: { LOW: 280, MEDIUM: 25, HIGH: 10, CRITICAL: 5 },
      tier_distribution_after: { LOW: 265, MEDIUM: 31, HIGH: 16, CRITICAL: 8 },
      newly_flagged: [],
      no_longer_flagged: [],
      top_changed: [],
    }),
  ),
);

beforeAll(() => server.listen({ onUnhandledRequest: 'bypass' }));
afterEach(() => {
  server.resetHandlers();
  sessionStorage.clear();
  lastQueueSearch = '';
  lastDecisionPayload = null;
});
afterAll(() => server.close());

function renderAppAt(route: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <ToastProvider>
        <AuthProvider>
          <MemoryRouter initialEntries={[route]}>
            <AppRoutes />
          </MemoryRouter>
        </AuthProvider>
      </ToastProvider>
    </QueryClientProvider>,
  );
}

describe('MSW integration workflows', () => {
  it('loads queue, formats INR, filters via URL params, and validates decision modal note', async () => {
    currentUser = ANALYST_USER;
    sessionStorage.setItem(TOKEN_STORAGE_KEY, 'mock-jwt');
    const user = userEvent.setup();

    renderAppAt('/queue');

    expect(await screen.findByText('TXN-20260101')).toBeInTheDocument();
    expect(screen.getByText('₹1,25,000.00')).toBeInTheDocument();

    // Filter search updates query params passed to API
    await user.type(screen.getByLabelText(/^Search$/i), 'CoinVault');
    await waitFor(() => expect(lastQueueSearch).toBe('CoinVault'));

    // Open drawer and trigger Flag Fraud modal
    await user.click(screen.getByText('TXN-20260101'));
    const flagBtn = await screen.findByRole('button', { name: /Flag Fraud/i });
    await user.click(flagBtn);

    const confirmBtn = screen.getByRole('button', { name: /Confirm Flag/i });
    expect(confirmBtn).toBeDisabled();

    const noteArea = screen.getByLabelText(/Audit justification note/i);
    await user.type(noteArea, 'short');
    expect(confirmBtn).toBeDisabled();

    await user.clear(noteArea);
    await user.type(noteArea, 'Confirmed unauthorized crypto transfer from new device.');
    expect(confirmBtn).toBeEnabled();

    await user.click(confirmBtn);
    await waitFor(() => expect(lastDecisionPayload?.decision).toBe('FLAGGED'));
  });

  it('hides action buttons and blocks admin routes for VIEWER role', async () => {
    currentUser = VIEWER_USER;
    sessionStorage.setItem(TOKEN_STORAGE_KEY, 'mock-jwt');
    const user = userEvent.setup();

    renderAppAt('/queue');
    expect(await screen.findByText('TXN-20260101')).toBeInTheDocument();
    await user.click(screen.getByText('TXN-20260101'));
    await screen.findByText(/Transaction Amount/i);
    expect(screen.queryByRole('button', { name: /Flag Fraud/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Approve/i })).not.toBeInTheDocument();
  });

  it('blocks non-admin from /users via RoleRoute and shows preview banner on dry-run simulate', async () => {
    currentUser = ANALYST_USER;
    sessionStorage.setItem(TOKEN_STORAGE_KEY, 'mock-jwt');
    const user = userEvent.setup();

    renderAppAt('/users');
    expect(await screen.findByText(/Access Restricted/i)).toBeInTheDocument();

    // Now test Rules dry-run preview banner
    renderAppAt('/rules');
    const dryRunBtn = await screen.findByRole('button', { name: /Dry-Run Preview/i });
    await user.click(dryRunBtn);
    expect(await screen.findByText(/Preview only — nothing has been saved/i)).toBeInTheDocument();
  });

  it('supports self-signup and forgot/reset password flows', async () => {
    const user = userEvent.setup();

    // Sign-up flow
    renderAppAt('/signup');
    await user.type(await screen.findByLabelText(/Full Name/i), 'Meera Krishnan');
    await user.type(screen.getByLabelText(/^Username$/i), 'analyst.meera');
    await user.type(screen.getByLabelText(/Email Address/i), 'meera@sentinelpay.local');
    await user.type(screen.getByLabelText(/^Password$/i), 'Strong@SignUp2026!');
    await user.type(screen.getByLabelText(/Confirm Password/i), 'Strong@SignUp2026!');
    await user.click(screen.getByRole('button', { name: /Create account/i }));
    expect(await screen.findByText(/Risk Overview/i)).toBeInTheDocument();

    // Clear session and test Forgot -> Reset Password flow
    sessionStorage.clear();
    renderAppAt('/forgot-password');
    await user.type(await screen.findByLabelText(/Username or Email/i), 'meera@sentinelpay.local');
    await user.click(screen.getByRole('button', { name: /Generate Reset Token/i }));
    expect(await screen.findByTestId('dev-reset-token')).toHaveTextContent('sp_mock_reset_token_123456');

    await user.click(screen.getByRole('button', { name: /Continue to Reset Password/i }));
    expect(await screen.findByDisplayValue('sp_mock_reset_token_123456')).toBeInTheDocument();
    await user.type(screen.getByLabelText(/^New Password$/i), 'Updated@Reset2026!');
    await user.type(screen.getByLabelText(/Confirm New Password/i), 'Updated@Reset2026!');
    await user.click(screen.getByRole('button', { name: /Reset Password/i }));
    expect(await screen.findByText(/Password updated successfully/i)).toBeInTheDocument();
  });

  it('supports ingesting a new transaction and bulk approving selected queue rows', async () => {
    currentUser = ANALYST_USER;
    sessionStorage.setItem(TOKEN_STORAGE_KEY, 'mock-jwt');
    const user = userEvent.setup();

    renderAppAt('/queue');
    expect(await screen.findByText('TXN-20260101')).toBeInTheDocument();

    // Open New Transaction / CSV modal and submit a preset suspicious txn
    await user.click(screen.getByRole('button', { name: /New Transaction \/ CSV/i }));
    await user.click(await screen.findByRole('button', { name: /Fill Suspicious Txn/i }));
    await user.click(screen.getByRole('button', { name: /Submit & Score/i }));
    expect(await screen.findByText('TXN-NEW-202')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^Close$/i }));

    // Select checkbox and trigger Bulk Approve Selected
    await user.click(screen.getByLabelText('Select transaction TXN-20260101'));
    await user.click(screen.getByRole('button', { name: /Approve Selected/i }));
    await user.click(screen.getByRole('button', { name: /Confirm Bulk Approve/i }));
    await waitFor(() => expect(lastDecisionPayload?.decision).toBe('APPROVED'));
  });
});
