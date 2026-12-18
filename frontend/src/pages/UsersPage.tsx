import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Check,
  Database,
  KeyRound,
  Plus,
  RotateCcw,
  ShieldAlert,
  UserPlus,
  X,
  Zap,
} from 'lucide-react';
import { ApiError } from '@/api/client';
import { adminApi, transactionsApi, usersApi } from '@/api/endpoints';
import { useToast } from '@/context/ToastContext';
import type { Role, User } from '@/types/api';
import {
  Badge,
  Button,
  Card,
  CardHeader,
  ConfirmModal,
  ErrorState,
  Input,
  Modal,
  RoleBadge,
  Select,
  TableSkeleton,
} from '@/components/ui';
import { checkPasswordPolicy, formatLocalDateTime } from '@/utils/format';

export function UsersPage() {
  const { notifySuccess, notifyError } = useToast();
  const queryClient = useQueryClient();

  const [createOpen, setCreateOpen] = useState(false);
  const [resetPwUser, setResetPwUser] = useState<User | null>(null);
  const [resetDataOpen, setResetDataOpen] = useState(false);

  // Create form state
  const [username, setUsername] = useState('');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<Role>('ANALYST');
  const [password, setPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');

  const { data: users, isLoading, error, refetch } = useQuery({
    queryKey: ['users'],
    queryFn: usersApi.list,
  });

  const createMutation = useMutation({
    mutationFn: usersApi.create,
    onSuccess: async (u) => {
      notifySuccess(`User @${u.username} created`, `Assigned role: ${u.role}`);
      setCreateOpen(false);
      setUsername('');
      setFullName('');
      setEmail('');
      setPassword('');
      await queryClient.invalidateQueries({ queryKey: ['users'] });
    },
    onError: (err) => notifyError(err, 'Unable to create user'),
  });

  const updateMutation = useMutation({
    mutationFn: ({
      id,
      payload,
    }: {
      id: number;
      payload: { role?: Role; is_active?: boolean; reset_password?: string };
    }) => usersApi.update(id, payload),
    onSuccess: async (u) => {
      notifySuccess(`Updated @${u.username}`);
      setResetPwUser(null);
      setNewPassword('');
      await queryClient.invalidateQueries({ queryKey: ['users'] });
    },
    onError: (err) => notifyError(err, 'Unable to update user'),
  });

  const seedMutation = useMutation({
    mutationFn: adminApi.seed,
    onSuccess: async (res) => {
      notifySuccess('Demo data seeded', res.message);
      await queryClient.invalidateQueries();
    },
    onError: (err) => notifyError(err, 'Seed failed'),
  });

  const resetMutation = useMutation({
    mutationFn: adminApi.reset,
    onSuccess: async (res) => {
      notifySuccess('Demo data reset & reseeded', res.message);
      setResetDataOpen(false);
      await queryClient.invalidateQueries();
    },
    onError: (err) => notifyError(err, 'Reset failed'),
  });

  const simulateLiveMutation = useMutation({
    mutationFn: async () => {
      const customers = await transactionsApi.listCustomers();
      if (customers.length === 0) {
        throw new Error('No customers found. Seed demo data first.');
      }
      const nowIso = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
      const offHourIso = new Date(Date.now() - 1000 * 60 * 5)
        .toISOString()
        .replace(/T\d{2}:/, 'T02:')
        .replace(/\.\d{3}Z$/, 'Z');
      const batch = Array.from({ length: 10 }).map((_, idx) => {
        const c = customers[idx % customers.length];
        const suspicious = idx >= 7;
        return {
          customer_code: c.customer_code,
          amount_paise: suspicious ? Math.max(6_500_000, c.avg_txn_paise * 8) : Math.round(c.avg_txn_paise * 0.9),
          merchant_name: suspicious ? 'CoinVault Exchange' : 'BigBasket Express',
          merchant_category: suspicious ? 'crypto' : 'groceries',
          channel: suspicious ? 'NETBANKING' : 'UPI',
          device_id: suspicious ? `DEV-LIVE-UNK-${idx}` : c.known_devices[0] || 'DEV-001-A',
          ip_address: suspicious ? `185.220.44.${20 + idx}` : `103.24.10.${10 + idx}`,
          city: suspicious ? 'Dubai' : c.home_city,
          country: suspicious ? 'UAE' : 'India',
          txn_time: suspicious ? offHourIso : nowIso,
        };
      });
      return transactionsApi.createBatch(batch);
    },
    onSuccess: async (res) => {
      const highCount = res.results.filter(
        (r) => r.risk_tier === 'HIGH' || r.risk_tier === 'CRITICAL',
      ).length;
      notifySuccess(
        `Posted ${res.created_count} live transactions`,
        `${highCount} scored HIGH/CRITICAL and routed to cases.`,
      );
      await queryClient.invalidateQueries({ queryKey: ['transactions'] });
      await queryClient.invalidateQueries({ queryKey: ['metrics'] });
      await queryClient.invalidateQueries({ queryKey: ['cases'] });
    },
    onError: (err) => notifyError(err, 'Live simulation failed'),
  });

  const pwPolicy = checkPasswordPolicy(password);
  const resetPwPolicy = checkPasswordPolicy(newPassword);
  const apiErr = error instanceof ApiError ? error : null;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-ink">Users &amp; Admin Tools</h1>
          <p className="mt-0.5 text-sm text-ink-muted">
            Manage role-based operator access and local sandbox data controls.
          </p>
        </div>
        <Button onClick={() => setCreateOpen(true)}>
          <UserPlus className="h-4 w-4" />
          Create User
        </Button>
      </div>

      {/* Admin Sandbox Tools */}
      <Card>
        <CardHeader
          title="Demo & Sandbox Operations"
          subtitle="Seed baseline datasets, post live synthetic traffic, or reset business tables safely."
        />
        <div className="flex flex-wrap items-center gap-3 p-5">
          <Button
            variant="secondary"
            loading={simulateLiveMutation.isPending}
            onClick={() => simulateLiveMutation.mutate()}
          >
            <Zap className="h-4 w-4 text-brand" />
            Simulate 10 Live Transactions
          </Button>
          <Button
            variant="secondary"
            loading={seedMutation.isPending}
            onClick={() => seedMutation.mutate()}
          >
            <Database className="h-4 w-4 text-[#2563EB]" />
            Seed Demo Data
          </Button>
          <Button
            variant="danger"
            onClick={() => setResetDataOpen(true)}
          >
            <RotateCcw className="h-4 w-4" />
            Reset Demo Data
          </Button>
        </div>
      </Card>

      {/* Users Table */}
      <Card className="overflow-hidden">
        <CardHeader title="Operator Accounts" subtitle="Last-admin protection prevents removing all active administrators." />
        {error ? (
          <ErrorState
            message={apiErr?.message ?? 'Failed to load users.'}
            requestId={apiErr?.requestId}
            onRetry={() => void refetch()}
          />
        ) : isLoading ? (
          <TableSkeleton rows={5} cols={6} />
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-line text-left text-sm">
              <thead className="bg-slate-50 text-xs font-semibold uppercase tracking-wider text-ink-muted">
                <tr>
                  <th className="px-4 py-3">User</th>
                  <th className="px-4 py-3">Role</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Last Login</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {(users ?? []).map((u) => (
                  <tr key={u.id} className="hover:bg-slate-50">
                    <td className="max-w-[260px] px-4 py-3">
                      <p className="truncate font-semibold text-ink" title={u.full_name}>{u.full_name}</p>
                      <p className="truncate text-xs text-ink-muted" title={`@${u.username} · ${u.email}`}>
                        @{u.username} · {u.email}
                      </p>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2">
                        <RoleBadge role={u.role} />
                        <select
                          aria-label={`Change role for ${u.username}`}
                          value={u.role}
                          onChange={(e) =>
                            updateMutation.mutate({
                              id: u.id,
                              payload: { role: e.target.value as Role },
                            })
                          }
                          className="rounded border border-line bg-white px-2 py-1 text-xs"
                        >
                          <option value="ADMIN">ADMIN</option>
                          <option value="ANALYST">ANALYST</option>
                          <option value="VIEWER">VIEWER</option>
                        </select>
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-1.5">
                        <Badge
                          className={
                            u.is_active
                              ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                              : 'bg-slate-100 text-slate-600 border border-slate-200'
                          }
                        >
                          {u.is_active ? 'Active' : 'Inactive'}
                        </Badge>
                        {u.locked_until && (
                          <Badge className="bg-amber-50 text-amber-800 border border-amber-200">
                            <ShieldAlert className="mr-1 h-3 w-3" />
                            Locked
                          </Badge>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-xs text-ink-muted">
                      {formatLocalDateTime(u.last_login_at)}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex items-center gap-2">
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => {
                            setNewPassword('');
                            setResetPwUser(u);
                          }}
                        >
                          <KeyRound className="h-3.5 w-3.5" />
                          Reset PW
                        </Button>
                        <Button
                          size="sm"
                          variant={u.is_active ? 'ghost' : 'success'}
                          onClick={() =>
                            updateMutation.mutate({
                              id: u.id,
                              payload: { is_active: !u.is_active },
                            })
                          }
                        >
                          {u.is_active ? 'Deactivate' : 'Activate'}
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* Create User Modal */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Create Operator Account"
        description="Passwords are hashed immediately with bcrypt (cost 12) and never stored in plaintext."
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!pwPolicy.valid) return;
            createMutation.mutate({ username, full_name: fullName, email, role, password });
          }}
          className="space-y-3.5"
        >
          <Input
            label="Username"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder="analyst.meera"
            required
          />
          <Input
            label="Full Name"
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            placeholder="Meera Krishnan"
            required
          />
          <Input
            label="Email"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="meera@sentinelpay.local"
            required
          />
          <Select label="Role" value={role} onChange={(e) => setRole(e.target.value as Role)}>
            <option value="ANALYST">ANALYST</option>
            <option value="VIEWER">VIEWER</option>
            <option value="ADMIN">ADMIN</option>
          </Select>
          <Input
            label="Initial Password"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
          <PasswordPolicyMeter policy={pwPolicy} />
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={!username || !fullName || !email || !pwPolicy.valid}
              loading={createMutation.isPending}
            >
              <Plus className="h-4 w-4" />
              Create User
            </Button>
          </div>
        </form>
      </Modal>

      {/* Reset Password Modal */}
      <Modal
        open={resetPwUser !== null}
        onClose={() => setResetPwUser(null)}
        title={resetPwUser ? `Reset password for @${resetPwUser.username}` : 'Reset password'}
        footer={
          <>
            <Button variant="secondary" onClick={() => setResetPwUser(null)}>
              Cancel
            </Button>
            <Button
              disabled={!resetPwPolicy.valid}
              loading={updateMutation.isPending}
              onClick={() => {
                if (resetPwUser) {
                  updateMutation.mutate({
                    id: resetPwUser.id,
                    payload: { reset_password: newPassword },
                  });
                }
              }}
            >
              Set Password
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <Input
            label="New Password"
            type="password"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
          />
          <PasswordPolicyMeter policy={resetPwPolicy} />
        </div>
      </Modal>

      {/* Typed Confirmation Modal for RESET */}
      <ConfirmModal
        open={resetDataOpen}
        onClose={() => setResetDataOpen(false)}
        onConfirm={() => resetMutation.mutate()}
        title="Reset Demo Data"
        message="This wipes all transactions, cases, notes, tags, customers, and custom rule versions, then reseeds fresh demo data. User accounts and your active session are preserved."
        confirmLabel="Reset & Reseed"
        variant="danger"
        requireText="RESET"
        loading={resetMutation.isPending}
      />
    </div>
  );
}

function PasswordPolicyMeter({
  policy,
}: {
  policy: ReturnType<typeof checkPasswordPolicy>;
}) {
  const barWidth = `${(policy.score / 5) * 100}%`;
  const barColor =
    policy.valid ? 'bg-[#1E9E63]' : policy.score >= 3 ? 'bg-[#F5A524]' : 'bg-[#D92D20]';

  return (
    <div className="space-y-2 rounded-lg bg-slate-50 p-3">
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200">
        <div className={`h-full transition-all ${barColor}`} style={{ width: barWidth }} />
      </div>
      <div className="grid grid-cols-2 gap-1 text-[11px]">
        {[
          ['10+ chars', policy.minLength],
          ['<= 72 bytes', policy.maxBytes],
          ['Uppercase', policy.hasUpper],
          ['Lowercase', policy.hasLower],
          ['Digit', policy.hasDigit],
          ['Symbol', policy.hasSymbol],
        ].map(([label, ok]) => (
          <div key={String(label)} className="flex items-center gap-1">
            {ok ? (
              <Check className="h-3 w-3 text-[#1E9E63]" />
            ) : (
              <X className="h-3 w-3 text-ink-subtle" />
            )}
            <span className={ok ? 'text-ink' : 'text-ink-subtle'}>{String(label)}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
