import React, { useCallback, useEffect, useState } from 'react';
import { Navigate } from 'react-router-dom';
import {
  Activity,
  AlertCircle,
  Ban,
  Check,
  CheckCircle2,
  Cpu,
  Database,
  FileText,
  HardDrive,
  Lock,
  MonitorUp,
  Pause,
  PenTool,
  Play,
  Power,
  Radio,
  RefreshCw,
  Search,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { SiteHeader } from '../components/layout/SiteHeader';
import { SiteFooter } from '../components/layout/SiteFooter';
import { TactileButton } from '../components/ui/TactileButton';
import { GrowthBarChart, TrafficTelemetryChart } from '../components/ui/TelemetryCharts';
import { useAuth } from '../context/AuthContext';
import { api, ApiError } from '../lib/api';
import { useSeo } from '../lib/seo';
import type {
  AdminDatabaseReport,
  AdminOverview,
  AdminRoomRow,
  AdminUserRow,
} from '../types';

type AdminTab = 'overview' | 'users' | 'rooms' | 'database';

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function formatUptime(totalSeconds: number): string {
  const secs = Math.max(0, Math.floor(totalSeconds));
  const d = Math.floor(secs / 86400);
  const h = Math.floor((secs % 86400) / 3600);
  const m = Math.floor((secs % 3600) / 60);
  if (d > 0) return `${d}d ${h}h ${m}m`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m ${secs % 60}s`;
}

function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  try {
    const d = new Date(iso);
    return d.toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

export const AdminPage: React.FC = () => {
  const { user, loading: authLoading, isAuthenticated } = useAuth();

  useSeo({
    title: 'Operations Console — Cadence',
    description: 'Private studio telemetry and administration.',
    canonicalPath: '/admin',
    noIndex: true,
  });

  const [activeTab, setActiveTab] = useState<AdminTab>('overview');
  const [trafficWindow, setTrafficWindow] = useState<'60m' | '24h'>('60m');
  const [autoRefresh, setAutoRefresh] = useState(true);

  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [usersData, setUsersData] = useState<{ total: number; users: AdminUserRow[] } | null>(null);
  const [roomsData, setRoomsData] = useState<{ total: number; rooms: AdminRoomRow[] } | null>(null);
  const [dbReport, setDbReport] = useState<AdminDatabaseReport | null>(null);

  const [userSearch, setUserSearch] = useState('');
  const [roomSearch, setRoomSearch] = useState('');
  const [roomStatus, setRoomStatus] = useState<'all' | 'active' | 'ended'>('all');

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [forbidden, setForbidden] = useState(false);

  const [confirmForceEndCode, setConfirmForceEndCode] = useState<string | null>(null);
  const [endingCode, setEndingCode] = useState<string | null>(null);

  const [moderationDialog, setModerationDialog] = useState<{
    action: 'ban' | 'unban' | 'delete';
    target: AdminUserRow;
  } | null>(null);
  const [moderationReason, setModerationReason] = useState('');
  const [moderatingUser, setModeratingUser] = useState(false);
  const [toast, setToast] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  const [lastUpdatedAt, setLastUpdatedAt] = useState<number | null>(null);
  const [secondsAgo, setSecondsAgo] = useState<number>(0);

  const fetchOverview = useCallback(async () => {
    const data = await api.getAdminOverview();
    setOverview(data);
    setLastUpdatedAt(Date.now());
    setSecondsAgo(0);
  }, []);

  const fetchUsers = useCallback(async (search: string) => {
    const data = await api.getAdminUsers({ search: search.trim() || undefined, limit: 50, offset: 0 });
    setUsersData(data);
  }, []);

  const fetchRooms = useCallback(async (status: 'all' | 'active' | 'ended', search: string) => {
    const data = await api.getAdminRooms({
      status,
      search: search.trim() || undefined,
      limit: 50,
    });
    setRoomsData(data);
  }, []);

  const fetchDatabase = useCallback(async () => {
    const data = await api.getAdminDatabase();
    setDbReport(data);
  }, []);

  const refreshActiveData = useCallback(
    async (showSpinner = false) => {
      if (!user?.isAdmin) return;
      if (showSpinner) setRefreshing(true);
      try {
        await fetchOverview();
        if (activeTab === 'users') {
          await fetchUsers(userSearch);
        } else if (activeTab === 'rooms') {
          await fetchRooms(roomStatus, roomSearch);
        } else if (activeTab === 'database') {
          await fetchDatabase();
        }
        setError(null);
      } catch (err) {
        if (err instanceof ApiError && err.status === 403) {
          setForbidden(true);
        } else {
          setError(err instanceof ApiError ? err.message : 'Unable to load operations telemetry.');
        }
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [
      user?.isAdmin,
      activeTab,
      userSearch,
      roomStatus,
      roomSearch,
      fetchOverview,
      fetchUsers,
      fetchRooms,
      fetchDatabase,
    ]
  );

  // Initial & tab-change fetch
  useEffect(() => {
    if (authLoading || !isAuthenticated || !user?.isAdmin) return;
    void refreshActiveData(false);
  }, [authLoading, isAuthenticated, user?.isAdmin, activeTab, refreshActiveData]);

  // Auto-refresh every 5s when enabled
  useEffect(() => {
    if (!autoRefresh || authLoading || !isAuthenticated || !user?.isAdmin || forbidden) return;
    const intervalId = window.setInterval(() => {
      void refreshActiveData(false);
    }, 5000);
    return () => window.clearInterval(intervalId);
  }, [autoRefresh, authLoading, isAuthenticated, user?.isAdmin, forbidden, refreshActiveData]);

  // "Updated Xs ago" ticker
  useEffect(() => {
    if (!lastUpdatedAt) return;
    const id = window.setInterval(() => {
      setSecondsAgo(Math.max(0, Math.floor((Date.now() - lastUpdatedAt) / 1000)));
    }, 1000);
    return () => window.clearInterval(id);
  }, [lastUpdatedAt]);

  const handleForceEndRoom = async (roomCode: string) => {
    setEndingCode(roomCode);
    try {
      await api.forceEndAdminRoom(roomCode);
      setConfirmForceEndCode(null);
      await refreshActiveData(true);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to force-end room.');
    } finally {
      setEndingCode(null);
    }
  };

  useEffect(() => {
    if (!moderationDialog) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !moderatingUser) {
        setModerationDialog(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [moderationDialog, moderatingUser]);

  const showToast = useCallback((type: 'success' | 'error', message: string) => {
    setToast({ type, message });
    window.setTimeout(() => {
      setToast((curr) => (curr && curr.message === message ? null : curr));
    }, 6000);
  }, []);

  const openModerationDialog = (action: 'ban' | 'unban' | 'delete', target: AdminUserRow) => {
    setModerationReason('');
    setModerationDialog({ action, target });
  };

  const handleConfirmModeration = async () => {
    if (!moderationDialog || moderatingUser) return;
    const { action, target } = moderationDialog;
    const trimmedReason = moderationReason.trim() || undefined;
    setModeratingUser(true);
    try {
      if (action === 'ban' || action === 'unban') {
        const res = await api.banAdminUser(target.id, {
          banned: action === 'ban',
          reason: trimmedReason,
        });
        const emailNote = res.emailSent
          ? 'Notification email sent.'
          : 'Email delivery skipped (SMTP not configured).';
        showToast(
          'success',
          action === 'ban'
            ? `Suspended ${target.name} (${target.email}). ${emailNote}`
            : `Reinstated ${target.name} (${target.email}). ${emailNote}`
        );
      } else {
        const res = await api.deleteAdminUser(target.id, { reason: trimmedReason });
        const emailNote = res.emailSent
          ? 'Deletion email sent.'
          : 'Email delivery skipped (SMTP not configured).';
        showToast('success', `Deleted account ${target.name} (${target.email}). ${emailNote}`);
      }
      setModerationDialog(null);
      setModerationReason('');
      await refreshActiveData(true);
    } catch (err) {
      showToast(
        'error',
        err instanceof ApiError ? err.message : 'Unable to complete account moderation action.'
      );
    } finally {
      setModeratingUser(false);
    }
  };

  if (authLoading) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-paper text-ink gap-4">
        <div className="h-10 w-10 rounded-full border-2 border-stone-strong border-t-terracotta animate-spin" />
        <p className="font-mono text-xs uppercase tracking-[0.18em] text-ink-muted">
          Verifying administrator credentials…
        </p>
      </div>
    );
  }

  if (!isAuthenticated) {
    return <Navigate to="/login?next=/admin" replace />;
  }

  if (!user?.isAdmin || forbidden) {
    return (
      <div className="paper-grain min-h-screen flex flex-col bg-paper text-ink">
        <SiteHeader />
        <main className="flex-1 flex items-center justify-center px-4 py-16">
          <div className="max-w-md w-full rounded-3xl border border-stone-strong bg-stone-surface/90 p-8 text-center shadow-card space-y-5">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl border border-terracotta/30 bg-terracotta-soft text-terracotta">
              <ShieldAlert className="h-7 w-7" />
            </div>
            <div className="space-y-2">
              <span className="font-mono text-xs font-semibold uppercase tracking-[0.18em] text-terracotta">
                403 · Restricted Console
              </span>
              <h1 className="font-display text-3xl font-semibold text-ink">
                Administrator Access Required
              </h1>
              <p className="text-sm leading-relaxed text-ink-muted">
                This operations and telemetry console is restricted to authorized Cadence studio
                operators configured in <code className="font-mono text-xs">ADMIN_EMAILS</code>.
              </p>
            </div>
            <div className="pt-2">
              <TactileButton to="/dashboard" variant="primary" size="md">
                Return to Studio Console
              </TactileButton>
            </div>
          </div>
        </main>
        <SiteFooter />
      </div>
    );
  }

  const trafficSeries =
    trafficWindow === '60m'
      ? overview?.traffic.series60m || []
      : overview?.traffic.series24h || [];

  const totalStorageBytes =
    (overview?.system.storage.dbBytes || 0) + (overview?.system.storage.uploadsBytes || 0);

  return (
    <div className="paper-grain min-h-screen flex flex-col bg-paper text-ink">
      <SiteHeader />

      <main className="flex-1 mx-auto w-full max-w-7xl px-4 py-8 sm:px-6 lg:px-8 space-y-8">
        {/* Console Header + Live Controls */}
        <section className="flex flex-col gap-5 border-b border-stone-line pb-6 lg:flex-row lg:items-end lg:justify-between">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2.5 font-mono text-[11px] uppercase tracking-[0.16em] text-ink-muted">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-sage/30 bg-sage-soft px-2.5 py-0.5 text-sage font-semibold">
                <span className="h-1.5 w-1.5 rounded-full bg-sage animate-pulse" />
                LIVE TELEMETRY
              </span>
              {overview && (
                <>
                  <span>{overview.system.env}</span>
                  <span>·</span>
                  <span>{overview.system.nodeVersion}</span>
                </>
              )}
            </div>
            <h1 className="font-display text-3xl font-semibold tracking-tight text-ink sm:text-4xl">
              Owner Operations Console
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <span className="rounded-lg border border-stone-line bg-stone-surface/75 px-3 py-2 font-mono text-[11px] text-ink-muted">
              {lastUpdatedAt ? `Updated ${secondsAgo}s ago` : 'Loading…'}
            </span>

            <button
              type="button"
              onClick={() => setAutoRefresh((prev) => !prev)}
              className={`tactile-btn inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 font-mono text-xs font-medium ${
                autoRefresh
                  ? 'border-sage/40 bg-sage-soft text-sage'
                  : 'border-stone-strong bg-paper text-ink-muted hover:text-ink'
              }`}
            >
              {autoRefresh ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
              <span>{autoRefresh ? 'Auto 5s ON' : 'Auto 5s OFF'}</span>
            </button>

            <button
              type="button"
              onClick={() => void refreshActiveData(true)}
              disabled={refreshing}
              className="tactile-btn inline-flex items-center gap-1.5 rounded-lg border border-stone-strong bg-paper px-3.5 py-2 font-mono text-xs font-semibold text-ink hover:bg-stone-surface disabled:opacity-60"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
          </div>
        </section>

        {error && (
          <div
            role="alert"
            className="flex items-center gap-2.5 rounded-xl border border-terracotta/40 bg-terracotta-soft px-4 py-3 text-sm font-medium text-[#8F2F14]"
          >
            <AlertCircle className="h-4 w-4 shrink-0 text-terracotta" />
            <span>{error}</span>
          </div>
        )}

        {toast && (
          <div
            role="status"
            className={`flex items-center justify-between gap-3 rounded-xl border px-4 py-3 text-sm font-medium ${
              toast.type === 'success'
                ? 'border-sage/35 bg-sage-soft text-sage'
                : 'border-terracotta/40 bg-terracotta-soft text-[#8F2F14]'
            }`}
          >
            <div className="flex items-center gap-2.5 min-w-0">
              {toast.type === 'success' ? (
                <CheckCircle2 className="h-4 w-4 shrink-0" />
              ) : (
                <AlertCircle className="h-4 w-4 shrink-0 text-terracotta" />
              )}
              <span>{toast.message}</span>
            </div>
            <button
              type="button"
              onClick={() => setToast(null)}
              aria-label="Dismiss notification"
              className="rounded-lg p-1 opacity-70 hover:opacity-100"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        {/* Top Hardware KPI Row */}
        <section
          aria-label="Key live metrics"
          className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6"
        >
          {[
            {
              label: 'ACTIVE ROOMS',
              icon: Radio,
              value: overview ? `${overview.live.activeRooms}` : '—',
              sub: overview
                ? `${overview.live.liveParticipants} live · ${overview.live.waitingParticipants} waiting`
                : 'Loading…',
              tone: 'text-sage',
            },
            {
              label: 'SOCKETS & SCREENS',
              icon: MonitorUp,
              value: overview ? `${overview.live.connectedSockets}` : '—',
              sub: overview
                ? `${overview.live.liveScreenShares} active screen shares`
                : 'Loading…',
              tone: 'text-terracotta',
            },
            {
              label: 'TRAFFIC (60M)',
              icon: Activity,
              value: overview ? `${overview.traffic.requestsLast60m}` : '—',
              sub: overview
                ? `${overview.traffic.avgLatencyMs.toFixed(1)} ms avg latency`
                : 'Loading…',
              tone: 'text-ink',
            },
            {
              label: 'REGISTERED USERS',
              icon: Users,
              value: overview ? `${overview.counts.users}` : '—',
              sub: overview
                ? `${overview.counts.rooms} total rooms created`
                : 'Loading…',
              tone: 'text-ochre',
            },
            {
              label: 'SERVER RAM & UPTIME',
              icon: Cpu,
              value: overview ? formatBytes(overview.system.memory.rssBytes) : '—',
              sub: overview
                ? `Up ${formatUptime(overview.system.uptimeSeconds)}`
                : 'Loading…',
              tone: 'text-ink',
            },
            {
              label: 'STORAGE FOOTPRINT',
              icon: HardDrive,
              value: overview ? formatBytes(totalStorageBytes) : '—',
              sub: overview
                ? `DB ${formatBytes(overview.system.storage.dbBytes)} · ${overview.system.storage.uploadsCount} files`
                : 'Loading…',
              tone: 'text-sage',
            },
          ].map((kpi) => {
            const Icon = kpi.icon;
            return (
              <div
                key={kpi.label}
                className="rounded-2xl border border-stone-line bg-stone-surface/75 p-4 shadow-sm space-y-2"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-ink-subtle">
                    {kpi.label}
                  </span>
                  <Icon className={`h-4 w-4 ${kpi.tone}`} />
                </div>
                <div className="font-display text-2xl font-semibold tracking-tight text-ink">
                  {kpi.value}
                </div>
                <div className="font-mono text-[11px] text-ink-muted truncate" title={kpi.sub}>
                  {kpi.sub}
                </div>
              </div>
            );
          })}
        </section>

        {/* Navigation Tabs */}
        <div
          role="tablist"
          aria-label="Operations sections"
          className="flex flex-wrap items-center gap-2 border-b border-stone-line pb-3"
        >
          {[
            { id: 'overview' as AdminTab, label: 'Overview & Traffic', icon: Activity },
            {
              id: 'users' as AdminTab,
              label: `Users${overview ? ` (${overview.counts.users})` : ''}`,
              icon: Users,
            },
            {
              id: 'rooms' as AdminTab,
              label: `Rooms${overview ? ` (${overview.counts.rooms})` : ''}`,
              icon: Radio,
            },
            { id: 'database' as AdminTab, label: 'Database & Storage', icon: Database },
          ].map((tab) => {
            const Icon = tab.icon;
            const selected = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => setActiveTab(tab.id)}
                className={`tactile-btn inline-flex items-center gap-2 rounded-xl border px-4 py-2 text-sm font-semibold transition-all ${
                  selected
                    ? 'border-ink bg-ink text-paper shadow-tactile-sm'
                    : 'border-stone-line bg-paper text-ink-muted hover:border-stone-strong hover:text-ink'
                }`}
              >
                <Icon className="h-4 w-4" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        {/* TAB 1: OVERVIEW & TRAFFIC */}
        {activeTab === 'overview' && (
          <div className="space-y-6">
            {loading && !overview ? (
              <div className="h-72 animate-pulse rounded-3xl border border-stone-line bg-stone-surface/70" />
            ) : overview ? (
              <>
                {/* Traffic & Growth Charts */}
                <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
                  <section className="lg:col-span-7 rounded-3xl border border-stone-line bg-paper p-6 shadow-card space-y-5">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-terracotta">
                          HTTP &amp; SOCKET TELEMETRY
                        </span>
                        <h2 className="font-display text-xl font-semibold text-ink">
                          Live Request &amp; Signaling Volume
                        </h2>
                      </div>
                      <div className="inline-flex rounded-xl border border-stone-strong bg-stone-surface p-0.5 font-mono text-xs">
                        {(['60m', '24h'] as const).map((w) => (
                          <button
                            key={w}
                            type="button"
                            onClick={() => setTrafficWindow(w)}
                            className={`rounded-lg px-3 py-1 font-semibold transition-colors ${
                              trafficWindow === w
                                ? 'bg-paper text-ink shadow-sm'
                                : 'text-ink-muted hover:text-ink'
                            }`}
                          >
                            {w}
                          </button>
                        ))}
                      </div>
                    </div>

                    <TrafficTelemetryChart data={trafficSeries} windowLabel={trafficWindow} />

                    <div className="grid grid-cols-2 gap-3 border-t border-stone-line pt-4 sm:grid-cols-5 font-mono text-xs">
                      <div>
                        <span className="block text-[10px] text-ink-subtle">TOTAL REQ</span>
                        <span className="font-semibold text-ink">{overview.traffic.totalRequests}</span>
                      </div>
                      <div>
                        <span className="block text-[10px] text-ink-subtle">SOCKET EVENTS</span>
                        <span className="font-semibold text-sage">
                          {overview.traffic.totalSocketEvents}
                        </span>
                      </div>
                      <div>
                        <span className="block text-[10px] text-ink-subtle">4XX / 5XX</span>
                        <span className="font-semibold text-ink">
                          {overview.traffic.errors4xx} /{' '}
                          <span className={overview.traffic.errors5xx > 0 ? 'text-terracotta' : ''}>
                            {overview.traffic.errors5xx}
                          </span>
                        </span>
                      </div>
                      <div>
                        <span className="block text-[10px] text-ink-subtle">RATE LIMIT 429</span>
                        <span className="font-semibold text-ochre">
                          {overview.traffic.rateLimited}
                        </span>
                      </div>
                      <div>
                        <span className="block text-[10px] text-ink-subtle">AUTH DENIED</span>
                        <span className="font-semibold text-terracotta">
                          {overview.traffic.authDenied}
                        </span>
                      </div>
                    </div>
                  </section>

                  <section className="lg:col-span-5 rounded-3xl border border-stone-line bg-paper p-6 shadow-card space-y-5">
                    <div>
                      <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-sage">
                        ADOPTION
                      </span>
                      <h2 className="font-display text-xl font-semibold text-ink">
                        14-Day Studio Growth
                      </h2>
                    </div>

                    <GrowthBarChart days={overview.growth.days14} />

                    <div className="grid grid-cols-3 gap-3 border-t border-stone-line pt-4 font-mono text-xs">
                      <div>
                        <span className="block text-[10px] text-ink-subtle">PARTICIPANTS</span>
                        <span className="font-semibold text-ink">
                          {overview.counts.participants}
                        </span>
                      </div>
                      <div>
                        <span className="block text-[10px] text-ink-subtle">CHAT MSGS</span>
                        <span className="font-semibold text-ink">{overview.counts.messages}</span>
                      </div>
                      <div>
                        <span className="block text-[10px] text-ink-subtle">FILES SHARED</span>
                        <span className="font-semibold text-ink">{overview.counts.files}</span>
                      </div>
                    </div>
                  </section>
                </div>

                {/* Top Endpoints & Security Events */}
                <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
                  <section className="lg:col-span-6 rounded-3xl border border-stone-line bg-paper p-6 shadow-card space-y-4">
                    <div className="flex items-center justify-between">
                      <div>
                        <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-ink-subtle">
                          LATENCY PROFILE
                        </span>
                        <h2 className="font-display text-xl font-semibold text-ink">
                          Top Endpoints
                        </h2>
                      </div>
                      <span className="font-mono text-[11px] text-ink-muted">
                        Heap {formatBytes(overview.system.memory.heapUsedBytes)} /{' '}
                        {formatBytes(overview.system.memory.heapTotalBytes)}
                      </span>
                    </div>

                    {overview.topEndpoints.length === 0 ? (
                      <p className="py-8 text-center text-sm text-ink-muted">
                        No endpoint traffic recorded since server start.
                      </p>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-left text-xs">
                          <thead>
                            <tr className="border-b border-stone-line font-mono text-[10px] uppercase tracking-wider text-ink-subtle">
                              <th className="py-2 pr-3">Normalized Route</th>
                              <th className="py-2 px-3 text-right">Hits</th>
                              <th className="py-2 pl-3 text-right">Avg Latency</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-stone-line/70 font-mono">
                            {overview.topEndpoints.map((ep) => (
                              <tr key={ep.route} className="hover:bg-stone-surface/50">
                                <td className="py-2.5 pr-3 text-ink break-all">{ep.route}</td>
                                <td className="py-2.5 px-3 text-right font-semibold text-ink">
                                  {ep.count}
                                </td>
                                <td className="py-2.5 pl-3 text-right text-ink-muted">
                                  {ep.avgMs.toFixed(1)} ms
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </section>

                  <section className="lg:col-span-6 rounded-3xl border border-stone-line bg-paper p-6 shadow-card space-y-4">
                    <div className="flex items-center justify-between">
                      <div>
                        <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-terracotta">
                          DEFENSE FEED
                        </span>
                        <h2 className="font-display text-xl font-semibold text-ink">
                          Recent Security Events
                        </h2>
                      </div>
                      <ShieldCheck className="h-5 w-5 text-sage" />
                    </div>

                    {overview.securityEvents.length === 0 ? (
                      <div className="rounded-2xl border border-dashed border-stone-strong bg-stone-surface/50 py-10 px-4 text-center space-y-1.5">
                        <p className="text-sm font-medium text-ink">All quiet on the perimeter</p>
                        <p className="font-mono text-[11px] text-ink-muted">
                          Zero auth denials, rate-limit trips, or upload blocks recorded.
                        </p>
                      </div>
                    ) : (
                      <div className="max-h-72 overflow-y-auto divide-y divide-stone-line/70 pr-1">
                        {overview.securityEvents.map((ev, idx) => (
                          <div
                            key={`${ev.timestamp}-${idx}`}
                            className="flex items-start justify-between gap-3 py-2.5 text-xs"
                          >
                            <div className="min-w-0 space-y-0.5">
                              <div className="flex items-center gap-2">
                                <span className="inline-flex rounded-md border border-terracotta/30 bg-terracotta-soft px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#8F2F14]">
                                  {String(ev.code)}
                                </span>
                                <span className="font-mono text-ink truncate">
                                  {ev.target || ev.path || '/'}
                                </span>
                              </div>
                              {ev.detail && (
                                <p className="text-[11px] text-ink-muted truncate">{ev.detail}</p>
                              )}
                            </div>
                            <div className="shrink-0 text-right font-mono text-[10px] text-ink-subtle">
                              <div>{ev.ip}</div>
                              <div>{formatDateTime(ev.timestamp)}</div>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </section>
                </div>
              </>
            ) : null}
          </div>
        )}

        {/* TAB 2: USERS */}
        {activeTab === 'users' && (
          <section className="rounded-3xl border border-stone-line bg-paper p-6 shadow-card space-y-5">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-ink-subtle">
                  DIRECTORY
                </span>
                <h2 className="font-display text-2xl font-semibold text-ink">
                  Registered Accounts{' '}
                  {usersData && (
                    <span className="font-mono text-sm font-normal text-ink-muted">
                      ({usersData.total})
                    </span>
                  )}
                </h2>
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void fetchUsers(userSearch);
                }}
                className="relative w-full sm:w-80"
              >
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-subtle" />
                <input
                  type="search"
                  value={userSearch}
                  onChange={(e) => {
                    const val = e.target.value;
                    setUserSearch(val);
                    void fetchUsers(val);
                  }}
                  placeholder="Search by name or email…"
                  aria-label="Search registered users"
                  className="w-full rounded-xl border border-stone-strong bg-stone-surface/50 pl-9 pr-3 py-2 text-sm text-ink placeholder:text-ink-subtle focus:border-ink focus:bg-paper focus:outline-none"
                />
              </form>
            </div>

            {!usersData ? (
              <div className="h-48 animate-pulse rounded-2xl bg-stone-surface/70" />
            ) : usersData.users.length === 0 ? (
              <p className="py-10 text-center text-sm text-ink-muted">No matching users found.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-stone-line font-mono text-[10px] uppercase tracking-wider text-ink-subtle">
                      <th className="py-2.5 pr-4">User</th>
                      <th className="py-2.5 px-3">Email</th>
                      <th className="py-2.5 px-3">Status</th>
                      <th className="py-2.5 px-3">Joined</th>
                      <th className="py-2.5 px-3 text-right">Hosted</th>
                      <th className="py-2.5 px-3 text-right">Sessions</th>
                      <th className="py-2.5 px-3 text-right">Files</th>
                      <th className="py-2.5 pl-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-line/70">
                    {usersData.users.map((u) => (
                      <tr key={u.id} className="hover:bg-stone-surface/45">
                        <td className="py-3 pr-4">
                          <div className="flex items-center gap-2.5">
                            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-ink font-mono text-[11px] font-semibold text-paper">
                              {u.name.slice(0, 2).toUpperCase()}
                            </span>
                            <span className="font-medium text-ink">{u.name}</span>
                            {u.isAdmin && (
                              <span className="rounded-md border border-terracotta/30 bg-terracotta-soft px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#8F2F14]">
                                ADMIN
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-3 px-3 font-mono text-xs text-ink-muted">{u.email}</td>
                        <td className="py-3 px-3">
                          {u.isBanned ? (
                            <div className="space-y-0.5">
                              <span className="inline-flex items-center gap-1 rounded-full border border-terracotta/35 bg-terracotta-soft px-2 py-0.5 font-mono text-[10px] font-semibold text-[#8F2F14]">
                                <span className="h-1.5 w-1.5 rounded-full bg-terracotta" />
                                Banned
                              </span>
                              {u.banReason && (
                                <p
                                  title={u.banReason}
                                  className="max-w-[180px] truncate text-[11px] text-ink-muted"
                                >
                                  {u.banReason}
                                </p>
                              )}
                            </div>
                          ) : (
                            <span className="inline-flex items-center gap-1 rounded-full border border-sage/30 bg-sage-soft px-2 py-0.5 font-mono text-[10px] font-semibold text-sage">
                              <span className="h-1.5 w-1.5 rounded-full bg-sage" />
                              Active
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-3 font-mono text-xs text-ink-muted">
                          {formatDateTime(u.createdAt)}
                        </td>
                        <td className="py-3 px-3 text-right font-mono text-xs font-semibold text-ink">
                          {u.roomsHosted}
                        </td>
                        <td className="py-3 px-3 text-right font-mono text-xs text-ink-muted">
                          {u.sessionsJoined}
                        </td>
                        <td className="py-3 px-3 text-right font-mono text-xs text-ink-muted">
                          {u.filesUploaded}
                        </td>
                        <td className="py-3 pl-3 text-right">
                          {u.isAdmin ? (
                            <span className="font-mono text-[10px] uppercase tracking-wider text-ink-subtle">
                              Protected
                            </span>
                          ) : (
                            <div className="inline-flex items-center justify-end gap-1.5">
                              {u.isBanned ? (
                                <button
                                  type="button"
                                  onClick={() => openModerationDialog('unban', u)}
                                  className="tactile-btn inline-flex items-center gap-1 rounded-lg border border-sage/35 bg-sage-soft px-2.5 py-1 font-mono text-[11px] font-semibold text-sage hover:bg-sage hover:text-paper"
                                >
                                  <UserCheck className="h-3 w-3" />
                                  <span>Unban</span>
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => openModerationDialog('ban', u)}
                                  className="tactile-btn inline-flex items-center gap-1 rounded-lg border border-ochre/40 bg-ochre-soft px-2.5 py-1 font-mono text-[11px] font-semibold text-[#8A5A11] hover:bg-ochre hover:text-paper"
                                >
                                  <Ban className="h-3 w-3" />
                                  <span>Ban</span>
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => openModerationDialog('delete', u)}
                                title={`Delete ${u.name}`}
                                aria-label={`Delete account ${u.name}`}
                                className="tactile-btn inline-flex items-center gap-1 rounded-lg border border-terracotta/35 bg-terracotta-soft/80 px-2.5 py-1 font-mono text-[11px] font-semibold text-[#9B3418] hover:bg-terracotta hover:text-paper"
                              >
                                <Trash2 className="h-3 w-3" />
                                <span>Delete</span>
                              </button>
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}

        {/* TAB 3: ROOMS */}
        {activeTab === 'rooms' && (
          <section className="rounded-3xl border border-stone-line bg-paper p-6 shadow-card space-y-5">
            <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
              <div>
                <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-ink-subtle">
                  LIVE GOVERNANCE
                </span>
                <h2 className="font-display text-2xl font-semibold text-ink">
                  Studio Rooms{' '}
                  {roomsData && (
                    <span className="font-mono text-sm font-normal text-ink-muted">
                      ({roomsData.total})
                    </span>
                  )}
                </h2>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <div className="inline-flex rounded-xl border border-stone-strong bg-stone-surface p-0.5 font-mono text-xs">
                  {(['all', 'active', 'ended'] as const).map((status) => (
                    <button
                      key={status}
                      type="button"
                      onClick={() => {
                        setRoomStatus(status);
                        void fetchRooms(status, roomSearch);
                      }}
                      className={`rounded-lg px-3 py-1.5 capitalize font-semibold transition-colors ${
                        roomStatus === status
                          ? 'bg-paper text-ink shadow-sm'
                          : 'text-ink-muted hover:text-ink'
                      }`}
                    >
                      {status}
                    </button>
                  ))}
                </div>

                <div className="relative w-full sm:w-64">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-subtle" />
                  <input
                    type="search"
                    value={roomSearch}
                    onChange={(e) => {
                      const val = e.target.value;
                      setRoomSearch(val);
                      void fetchRooms(roomStatus, val);
                    }}
                    placeholder="Filter code, title, host…"
                    aria-label="Filter rooms"
                    className="w-full rounded-xl border border-stone-strong bg-stone-surface/50 pl-9 pr-3 py-2 text-sm text-ink placeholder:text-ink-subtle focus:border-ink focus:bg-paper focus:outline-none"
                  />
                </div>
              </div>
            </div>

            {!roomsData ? (
              <div className="h-48 animate-pulse rounded-2xl bg-stone-surface/70" />
            ) : roomsData.rooms.length === 0 ? (
              <p className="py-10 text-center text-sm text-ink-muted">No rooms match this filter.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-stone-line font-mono text-[10px] uppercase tracking-wider text-ink-subtle">
                      <th className="py-2.5 pr-3">Room</th>
                      <th className="py-2.5 px-3">Host</th>
                      <th className="py-2.5 px-3">Live</th>
                      <th className="py-2.5 px-3">Locks</th>
                      <th className="py-2.5 px-3 text-right">Msgs / Files</th>
                      <th className="py-2.5 pl-3 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-line/70">
                    {roomsData.rooms.map((r) => {
                      const confirming = confirmForceEndCode === r.roomCode;
                      return (
                        <tr key={r.id || r.roomCode} className="hover:bg-stone-surface/45">
                          <td className="py-3 pr-3">
                            <div className="flex items-center gap-2">
                              <span
                                className={`h-2 w-2 rounded-full shrink-0 ${
                                  r.isActive ? 'bg-sage' : 'bg-ink-subtle/50'
                                }`}
                              />
                              <div>
                                <div className="font-semibold text-ink">{r.title}</div>
                                <div className="font-mono text-[11px] text-ink-muted">
                                  {r.roomCode} · {formatDateTime(r.createdAt)}
                                </div>
                              </div>
                            </div>
                          </td>
                          <td className="py-3 px-3">
                            <div className="text-xs font-medium text-ink">{r.hostName}</div>
                            <div className="font-mono text-[11px] text-ink-muted">{r.hostEmail}</div>
                          </td>
                          <td className="py-3 px-3 font-mono text-xs">
                            <span className="text-ink font-semibold">{r.liveParticipants}</span>
                            <span className="text-ink-subtle"> / {r.totalParticipants}</span>
                            {r.liveScreenShares > 0 && (
                              <span className="ml-2 rounded bg-terracotta-soft px-1.5 py-0.5 text-[10px] font-semibold text-terracotta">
                                {r.liveScreenShares} SCR
                              </span>
                            )}
                          </td>
                          <td className="py-3 px-3">
                            <div className="flex items-center gap-1.5 text-ink-muted">
                              {r.hasPassword && (
                                <span
                                  title="Password protected"
                                  className="inline-flex h-6 w-6 items-center justify-center rounded-md border border-stone-line bg-stone-surface"
                                >
                                  <Lock className="h-3 w-3" />
                                </span>
                              )}
                              {r.waitingRoomEnabled && (
                                <span
                                  title="Waiting room enabled"
                                  className="inline-flex h-6 w-6 items-center justify-center rounded-md border border-stone-line bg-stone-surface text-sage"
                                >
                                  <Shield className="h-3 w-3" />
                                </span>
                              )}
                              {r.whiteboardLocked && (
                                <span
                                  title="Whiteboard locked"
                                  className="inline-flex h-6 w-6 items-center justify-center rounded-md border border-stone-line bg-stone-surface text-ochre"
                                >
                                  <PenTool className="h-3 w-3" />
                                </span>
                              )}
                              {!r.hasPassword && !r.waitingRoomEnabled && !r.whiteboardLocked && (
                                <span className="font-mono text-[11px] text-ink-subtle">Open</span>
                              )}
                            </div>
                          </td>
                          <td className="py-3 px-3 text-right font-mono text-xs text-ink-muted">
                            {r.messageCount} / {r.fileCount}
                          </td>
                          <td className="py-3 pl-3 text-right">
                            {r.isActive ? (
                              confirming ? (
                                <div className="inline-flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => void handleForceEndRoom(r.roomCode)}
                                    disabled={endingCode === r.roomCode}
                                    className="tactile-btn rounded-lg border border-terracotta bg-terracotta px-2.5 py-1 font-mono text-[11px] font-semibold text-paper disabled:opacity-60"
                                  >
                                    {endingCode === r.roomCode ? 'Closing…' : 'Confirm'}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmForceEndCode(null)}
                                    className="rounded-lg border border-stone-line bg-paper px-2 py-1 font-mono text-[11px] text-ink-muted hover:text-ink"
                                  >
                                    Cancel
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setConfirmForceEndCode(r.roomCode)}
                                  className="tactile-btn inline-flex items-center gap-1 rounded-lg border border-terracotta/35 bg-terracotta-soft/75 px-2.5 py-1 font-mono text-[11px] font-semibold text-[#9B3418] hover:bg-terracotta hover:text-paper"
                                >
                                  <Power className="h-3 w-3" />
                                  <span>Force End</span>
                                </button>
                              )
                            ) : (
                              <span className="font-mono text-[11px] text-ink-subtle">Ended</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}

        {/* TAB 4: DATABASE & STORAGE */}
        {activeTab === 'database' && (
          <div className="space-y-6">
            {!dbReport ? (
              <div className="h-56 animate-pulse rounded-3xl border border-stone-line bg-stone-surface/70" />
            ) : (
              <>
                {/* 5 SQLite Table Cards */}
                <section aria-label="Database table counts" className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
                  {dbReport.tables.map((t) => (
                    <div
                      key={t.name}
                      className="rounded-2xl border border-stone-line bg-stone-surface/80 p-4 space-y-1.5"
                    >
                      <span className="block font-mono text-[11px] text-ink-muted truncate">
                        {t.name}
                      </span>
                      <span className="block font-display text-2xl font-semibold text-ink">
                        {t.rowCount.toLocaleString()}
                      </span>
                      <span className="block font-mono text-[10px] uppercase tracking-wider text-ink-subtle">
                        rows
                      </span>
                    </div>
                  ))}
                </section>

                {/* Encrypted Messages Zero-Knowledge Audit */}
                <section className="rounded-3xl border border-stone-line bg-paper p-6 shadow-card space-y-4">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                      <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-sage">
                        CRYPTOGRAPHIC AUDIT
                      </span>
                      <h2 className="font-display text-xl font-semibold text-ink">
                        Encrypted Message Ledger
                      </h2>
                    </div>

                    <div className="inline-flex items-center gap-2 rounded-xl border border-sage/30 bg-sage-soft px-3.5 py-2 text-xs font-medium text-sage">
                      <Lock className="h-3.5 w-3.5 shrink-0" />
                      <span>Zero-Knowledge: private messages stay encrypted and unreadable</span>
                    </div>
                  </div>

                  {dbReport.encryptedMessagesAudit.length === 0 ? (
                    <p className="py-8 text-center text-sm text-ink-muted">
                      No encrypted chat messages stored yet.
                    </p>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead>
                          <tr className="border-b border-stone-line font-mono text-[10px] uppercase tracking-wider text-ink-subtle">
                            <th className="py-2 pr-3">Room</th>
                            <th className="py-2 px-3">Sender</th>
                            <th className="py-2 px-3">Client E2EE</th>
                            <th className="py-2 px-3">IV + AuthTag</th>
                            <th className="py-2 px-3 text-right">Cipher Size</th>
                            <th className="py-2 pl-3 text-right">Stored At</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-stone-line/70 font-mono">
                          {dbReport.encryptedMessagesAudit.map((m) => (
                            <tr key={m.id} className="hover:bg-stone-surface/45">
                              <td className="py-2.5 pr-3 font-semibold text-ink">{m.roomCode}</td>
                              <td className="py-2.5 px-3 font-sans text-ink">{m.senderName}</td>
                              <td className="py-2.5 px-3">
                                <span
                                  className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[10px] font-semibold border ${
                                    m.e2eeClient
                                      ? 'border-sage/30 bg-sage-soft text-sage'
                                      : 'border-stone-line bg-stone-surface text-ink-muted'
                                  }`}
                                >
                                  {m.e2eeClient ? 'E2EE AES-GCM' : 'Server GCM'}
                                </span>
                              </td>
                              <td className="py-2.5 px-3">
                                {m.hasIv && m.hasAuthTag ? (
                                  <span className="inline-flex items-center gap-1 text-sage">
                                    <Check className="h-3.5 w-3.5" />
                                    Verified
                                  </span>
                                ) : (
                                  <span className="text-terracotta">Missing</span>
                                )}
                              </td>
                              <td className="py-2.5 px-3 text-right text-ink">
                                {formatBytes(m.cipherBytes)}
                              </td>
                              <td className="py-2.5 pl-3 text-right text-ink-muted">
                                {formatDateTime(m.createdAt)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </section>

                {/* Shared Files Audit */}
                <section className="rounded-3xl border border-stone-line bg-paper p-6 shadow-card space-y-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-ochre">
                        ARTIFACT STORAGE
                      </span>
                      <h2 className="font-display text-xl font-semibold text-ink">
                        Shared Files Audit
                      </h2>
                    </div>
                    <FileText className="h-5 w-5 text-ink-muted" />
                  </div>

                  {dbReport.files.length === 0 ? (
                    <p className="py-8 text-center text-sm text-ink-muted">
                      No uploaded room files stored yet.
                    </p>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead>
                          <tr className="border-b border-stone-line font-mono text-[10px] uppercase tracking-wider text-ink-subtle">
                            <th className="py-2 pr-3">File Name</th>
                            <th className="py-2 px-3">Room</th>
                            <th className="py-2 px-3">Uploader</th>
                            <th className="py-2 px-3">MIME Type</th>
                            <th className="py-2 px-3 text-right">Size</th>
                            <th className="py-2 pl-3 text-right">Uploaded</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-stone-line/70 font-mono">
                          {dbReport.files.map((f) => (
                            <tr key={f.id} className="hover:bg-stone-surface/45">
                              <td className="py-2.5 pr-3 font-sans font-medium text-ink">
                                {f.fileName}
                              </td>
                              <td className="py-2.5 px-3 font-semibold text-ink">{f.roomCode}</td>
                              <td className="py-2.5 px-3 font-sans text-ink-muted">
                                {f.uploaderName}
                              </td>
                              <td className="py-2.5 px-3 text-ink-muted">{f.mimeType}</td>
                              <td className="py-2.5 px-3 text-right text-ink">
                                {formatBytes(f.fileSize)}
                              </td>
                              <td className="py-2.5 pl-3 text-right text-ink-muted">
                                {formatDateTime(f.createdAt)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </section>
              </>
            )}
          </div>
        )}
      </main>

      <SiteFooter />

      {/* Accessible Account Moderation Confirmation Dialog */}
      {moderationDialog && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink/55 backdrop-blur-sm p-4"
          onClick={() => {
            if (!moderatingUser) setModerationDialog(null);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="moderation-dialog-title"
            aria-describedby="moderation-dialog-desc"
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-3xl border border-stone-strong bg-paper p-6 shadow-2xl space-y-5"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div
                  className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border ${
                    moderationDialog.action === 'unban'
                      ? 'border-sage/35 bg-sage-soft text-sage'
                      : moderationDialog.action === 'ban'
                        ? 'border-ochre/40 bg-ochre-soft text-[#8A5A11]'
                        : 'border-terracotta/35 bg-terracotta-soft text-terracotta'
                  }`}
                >
                  {moderationDialog.action === 'unban' ? (
                    <UserCheck className="h-5 w-5" />
                  ) : moderationDialog.action === 'ban' ? (
                    <Ban className="h-5 w-5" />
                  ) : (
                    <Trash2 className="h-5 w-5" />
                  )}
                </div>
                <div>
                  <h2
                    id="moderation-dialog-title"
                    className="font-display text-xl font-semibold text-ink"
                  >
                    {moderationDialog.action === 'ban'
                      ? 'Suspend Account?'
                      : moderationDialog.action === 'unban'
                        ? 'Reinstate Account?'
                        : 'Delete Account Permanently?'}
                  </h2>
                  <p className="font-mono text-xs text-ink-muted">
                    {moderationDialog.target.name} · {moderationDialog.target.email}
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={moderatingUser}
                onClick={() => setModerationDialog(null)}
                aria-label="Close moderation dialog"
                className="rounded-lg p-1.5 text-ink-muted hover:bg-stone-surface hover:text-ink disabled:opacity-50"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <p id="moderation-dialog-desc" className="text-sm leading-relaxed text-ink-muted">
              {moderationDialog.action === 'ban'
                ? 'Suspending this account will immediately disconnect active live rooms, revoke access, and email the user.'
                : moderationDialog.action === 'unban'
                  ? 'Reinstating this account will restore login access and send a reinstatement notification email.'
                  : 'Deleting this account permanently removes the user profile, hosted rooms, and uploaded files, disconnects live sockets, and sends a notification email.'}
            </p>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label
                  htmlFor="moderation-reason"
                  className="block font-mono text-[11px] font-semibold uppercase tracking-wider text-ink-muted"
                >
                  Reason (sent to user by email)
                </label>
                <span className="font-mono text-[10px] text-ink-subtle">
                  {moderationReason.length}/300
                </span>
              </div>
              <textarea
                id="moderation-reason"
                rows={3}
                maxLength={300}
                disabled={moderatingUser}
                value={moderationReason}
                onChange={(e) => setModerationReason(e.target.value)}
                placeholder="Optional explanation included in the branded email notification…"
                className="w-full resize-none rounded-xl border border-stone-strong bg-paper px-3.5 py-2.5 text-sm text-ink placeholder:text-ink-subtle/75 focus:border-ink focus:outline-none focus:ring-2 focus:ring-terracotta/25"
              />
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-1">
              <TactileButton
                type="button"
                variant="secondary"
                size="md"
                disabled={moderatingUser}
                onClick={() => setModerationDialog(null)}
              >
                Cancel
              </TactileButton>
              <TactileButton
                type="button"
                variant={moderationDialog.action === 'unban' ? 'primary' : 'accent'}
                size="md"
                disabled={moderatingUser}
                onClick={() => void handleConfirmModeration()}
              >
                {moderatingUser
                  ? 'Applying…'
                  : moderationDialog.action === 'ban'
                    ? 'Confirm Ban'
                    : moderationDialog.action === 'unban'
                      ? 'Confirm Unban'
                      : 'Delete Permanently'}
              </TactileButton>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default AdminPage;
