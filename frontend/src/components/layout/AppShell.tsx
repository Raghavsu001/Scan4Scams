import React, { useEffect, useRef, useState } from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import {
  Activity,
  Bell,
  Briefcase,
  FileSearch,
  KeyRound,
  LayoutDashboard,
  ListChecks,
  LogOut,
  Menu,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import type { Role } from '@/types/api';
import { RoleBadge } from '@/components/ui';
import { ChangePasswordModal } from '@/components/layout/ChangePasswordModal';

interface NavItem {
  to: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  roles: Role[];
}

const NAV_ITEMS: NavItem[] = [
  { to: '/', label: 'Overview', icon: LayoutDashboard, roles: ['ADMIN', 'ANALYST', 'VIEWER'] },
  { to: '/queue', label: 'Review Queue', icon: ListChecks, roles: ['ADMIN', 'ANALYST', 'VIEWER'] },
  { to: '/cases', label: 'Cases', icon: Briefcase, roles: ['ADMIN', 'ANALYST', 'VIEWER'] },
  {
    to: '/rules',
    label: 'Rules & Simulator',
    icon: SlidersHorizontal,
    roles: ['ADMIN', 'ANALYST', 'VIEWER'],
  },
  { to: '/audit', label: 'Audit Log', icon: FileSearch, roles: ['ADMIN', 'ANALYST'] },
  { to: '/users', label: 'Users', icon: Users, roles: ['ADMIN'] },
  { to: '/api-logs', label: 'API Logs', icon: Activity, roles: ['ADMIN'] },
];

export function AppShell() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [pwModalOpen, setPwModalOpen] = useState(false);
  const [globalSearch, setGlobalSearch] = useState('');
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    window.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('keydown', handleEsc);
    };
  }, [menuOpen]);

  const visibleNav = NAV_ITEMS.filter((item) => user && item.roles.includes(user.role));

  function handleGlobalSearch(e: React.FormEvent) {
    e.preventDefault();
    const q = globalSearch.trim();
    navigate(q ? `/queue?search=${encodeURIComponent(q)}` : '/queue');
  }

  async function handleLogout() {
    setMenuOpen(false);
    await logout();
    navigate('/login', { replace: true });
  }

  const sidebarContent = (
    <div className="flex h-full flex-col bg-white">
      <div className="flex h-16 items-center gap-2.5 border-b border-line px-5">
        <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-brand text-white shadow-sm">
          <ShieldCheck className="h-5 w-5" aria-hidden="true" />
        </div>
        <div className="min-w-0">
          <p className="truncate text-sm font-bold tracking-tight text-ink">SentinelPay</p>
          <p className="truncate text-[11px] font-medium text-ink-muted">Risk Console</p>
        </div>
      </div>

      <nav aria-label="Primary navigation" className="flex-1 space-y-1 overflow-y-auto px-3 py-4">
        {visibleNav.map((item) => {
          const Icon = item.icon;
          return (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.to === '/'}
              onClick={() => setMobileOpen(false)}
              className={({ isActive }) =>
                `flex items-center gap-3 rounded-lg border-l-[3px] px-3 py-2.5 text-sm font-medium transition-colors ${
                  isActive
                    ? 'border-brand bg-brand-soft text-brand'
                    : 'border-transparent text-ink-muted hover:bg-slate-100 hover:text-ink'
                }`
              }
            >
              <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="truncate">{item.label}</span>
            </NavLink>
          );
        })}
      </nav>

      <div className="border-t border-line p-4">
        <div className="rounded-lg bg-slate-50 p-3">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-ink-subtle">
            Environment
          </p>
          <p className="mt-0.5 text-xs font-medium text-ink">Local Risk Sandbox · INR</p>
        </div>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen bg-canvas">
      {/* Desktop rail */}
      <aside className="hidden w-64 shrink-0 border-r border-line bg-white lg:block">
        <div className="sticky top-0 h-screen">{sidebarContent}</div>
      </aside>

      {/* Mobile slide-over rail */}
      {mobileOpen && (
        <div
          className="fixed inset-0 z-40 flex lg:hidden"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setMobileOpen(false);
          }}
        >
          <div className="fixed inset-0 bg-slate-900/50" onClick={() => setMobileOpen(false)} />
          <div className="relative z-10 flex w-64 max-w-[80vw] flex-col bg-white shadow-xl">
            <button
              type="button"
              aria-label="Close navigation menu"
              onClick={() => setMobileOpen(false)}
              className="absolute right-3 top-4 rounded-lg p-1.5 text-ink-subtle hover:bg-slate-100"
            >
              <X className="h-5 w-5" />
            </button>
            {sidebarContent}
          </div>
        </div>
      )}

      {/* Main area */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-16 items-center justify-between gap-3 border-b border-line bg-white px-4 lg:px-6">
          <div className="flex items-center gap-3">
            <button
              type="button"
              aria-label="Open navigation menu"
              onClick={() => setMobileOpen(true)}
              className="rounded-lg p-2 text-ink-muted hover:bg-slate-100 lg:hidden"
            >
              <Menu className="h-5 w-5" />
            </button>
            <form onSubmit={handleGlobalSearch} className="relative hidden sm:block">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-subtle"
                aria-hidden="true"
              />
              <input
                type="search"
                aria-label="Search transactions by reference, merchant, or customer"
                placeholder="Search txn ref, customer, merchant…"
                value={globalSearch}
                onChange={(e) => setGlobalSearch(e.target.value)}
                className="w-64 rounded-lg border border-line bg-canvas/70 py-1.5 pl-9 pr-3 text-sm text-ink placeholder:text-ink-subtle focus:bg-white md:w-80"
              />
            </form>
          </div>

          <div className="flex items-center gap-3">
            <button
              type="button"
              aria-label="View high priority alerts in review queue"
              onClick={() => navigate('/queue?risk_tier=CRITICAL&status=PENDING')}
              className="relative rounded-lg p-2 text-ink-muted hover:bg-slate-100 hover:text-ink"
              title="Critical pending alerts"
            >
              <Bell className="h-5 w-5" />
              <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-brand" />
            </button>

            {user && <RoleBadge role={user.role} />}

            <div ref={menuRef} className="relative">
              <button
                type="button"
                aria-label="User account menu"
                aria-expanded={menuOpen}
                onClick={() => setMenuOpen((prev) => !prev)}
                className="flex items-center gap-2 rounded-lg border border-line bg-white px-2.5 py-1.5 text-left hover:bg-slate-50"
              >
                <span className="flex h-7 w-7 items-center justify-center rounded-full bg-ink text-xs font-semibold text-white">
                  {(user?.full_name ?? 'U').slice(0, 1).toUpperCase()}
                </span>
                <div className="hidden text-left md:block">
                  <p className="max-w-[140px] truncate text-xs font-semibold text-ink">
                    {user?.full_name}
                  </p>
                  <p className="max-w-[140px] truncate text-[11px] text-ink-muted">
                    @{user?.username}
                  </p>
                </div>
              </button>

              {menuOpen && (
                <div
                  role="menu"
                  className="absolute right-0 mt-2 w-56 rounded-card border border-line bg-white py-1.5 shadow-lg"
                >
                  <div className="border-b border-line px-3.5 py-2">
                    <p className="text-xs font-semibold text-ink">{user?.full_name}</p>
                    <p className="truncate text-[11px] text-ink-muted">{user?.email}</p>
                  </div>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenuOpen(false);
                      setPwModalOpen(true);
                    }}
                    className="flex w-full items-center gap-2.5 px-3.5 py-2 text-xs font-medium text-ink hover:bg-slate-50"
                  >
                    <KeyRound className="h-4 w-4 text-ink-muted" />
                    Change password
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => void handleLogout()}
                    className="flex w-full items-center gap-2.5 px-3.5 py-2 text-xs font-medium text-[#D92D20] hover:bg-red-50"
                  >
                    <LogOut className="h-4 w-4" />
                    Sign out
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>

        <main className="mx-auto w-full max-w-[1440px] flex-1 p-4 sm:p-6">
          <Outlet />
        </main>
      </div>

      <ChangePasswordModal open={pwModalOpen} onClose={() => setPwModalOpen(false)} />
    </div>
  );
}
