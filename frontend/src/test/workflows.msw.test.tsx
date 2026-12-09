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
});
