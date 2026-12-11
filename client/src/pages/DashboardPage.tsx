import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import {
  AlertCircle,
  ArrowRight,
  Check,
  Copy,
  Crown,
  DoorOpen,
  Eye,
  EyeOff,
  Lock,
  MailCheck,
  PenTool,
  Plus,
  Power,
  RefreshCw,
  Share2,
  Shield,
  Users,
  X,
} from 'lucide-react';
import { SiteHeader } from '../components/layout/SiteHeader';
import { SiteFooter } from '../components/layout/SiteFooter';
import { ShareInviteModal } from '../components/ui/ShareInviteModal';
import { TactileButton } from '../components/ui/TactileButton';
import { TiltCard3D } from '../components/ui/TiltCard3D';
import { useAuth } from '../context/AuthContext';
import { api, ApiError } from '../lib/api';
import {
  buildRoomInviteUrl,
  extractFragmentKeyFromHash,
  generateRoomFragmentKey,
  getRoomFragmentKey,
  saveRoomFragmentKey,
} from '../lib/crypto';
import { useSeo } from '../lib/seo';
import type { RoomSummary } from '../types';

const ROOM_PRESETS = ['Design Critique', 'Architecture Sync', 'Product Demo', 'Client Review'];

function extractCodeFromInput(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const match = trimmed.match(/(?:\/room\/|\/join\/)([A-Za-z0-9-]+)/i);
  if (match && match[1]) return match[1].toUpperCase();
  return trimmed.replace(/[^A-Za-z0-9-]/g, '').toUpperCase();
}

export const DashboardPage: React.FC = () => {
  const { user, emailVerificationRequired, refreshUser } = useAuth();
  const navigate = useNavigate();

  const [rooms, setRooms] = useState<RoomSummary[]>([]);
  const [loadingRooms, setLoadingRooms] = useState(true);
  const [roomsError, setRoomsError] = useState<string | null>(null);

  // Create Room state
  const [title, setTitle] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [waitingRoomEnabled, setWaitingRoomEnabled] = useState(false);
  const [whiteboardLocked, setWhiteboardLocked] = useState(false);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  // Join by code state
  const [joinCode, setJoinCode] = useState('');
  const [joinError, setJoinError] = useState<string | null>(null);

  // Copy & end room feedback
  const [copiedCode, setCopiedCode] = useState<string | null>(null);
  const [endingCode, setEndingCode] = useState<string | null>(null);
  const [confirmEndRoom, setConfirmEndRoom] = useState<RoomSummary | null>(null);
  const [inviteModalRoom, setInviteModalRoom] = useState<{
    room: RoomSummary;
    inviteUrl: string;
  } | null>(null);

  // Email verification resend state
  const [resendingVerification, setResendingVerification] = useState(false);
  const [verificationFeedback, setVerificationFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);

  useSeo({
    title: 'Studio Console — Cadence',
    description: 'Create password-protected WebRTC video rooms, manage waiting rooms, and rejoin active Cadence sessions.',
    canonicalPath: '/dashboard',
    noIndex: true,
  });

  const loadRooms = useCallback(async () => {
    setLoadingRooms(true);
    setRoomsError(null);
    try {
      const { rooms: fetched } = await api.listRooms();
      setRooms(fetched || []);
    } catch (err) {
      setRoomsError(err instanceof ApiError ? err.message : 'Could not load your rooms.');
    } finally {
      setLoadingRooms(false);
    }
  }, []);

  useEffect(() => {
    void loadRooms();
  }, [loadRooms]);

  useEffect(() => {
    if (!confirmEndRoom) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !endingCode) {
        setConfirmEndRoom(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [confirmEndRoom, endingCode]);

  const handleResendVerification = async () => {
    if (resendingVerification) return;
    setResendingVerification(true);
    setVerificationFeedback(null);
    try {
      const res = await api.resendVerification();
      if (res.alreadyVerified) {
        await refreshUser();
        setVerificationFeedback({
          type: 'success',
          message: 'Your email address is already verified. You can create studio rooms now.',
        });
      } else {
        setVerificationFeedback({
          type: 'success',
          message: `Verification email sent to ${user?.email || 'your inbox'}. Please check your inbox and click the verification link.`,
        });
      }
    } catch (err) {
      setVerificationFeedback({
        type: 'error',
        message:
          err instanceof ApiError
            ? err.message
            : 'Unable to resend the verification email right now. Please try again shortly.',
      });
    } finally {
      setResendingVerification(false);
    }
  };

  const handleCreateRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreateError(null);
    const trimmedTitle = title.trim();
    if (trimmedTitle.length < 2) {
      setCreateError('Give your studio room a short title (at least 2 characters).');
      return;
    }

    setCreating(true);
    try {
      const result = await api.createRoom({
        title: trimmedTitle,
        password: password.trim() ? password.trim() : undefined,
        waitingRoomEnabled,
        whiteboardLocked,
      });
      const roomCode = result.room.roomCode;
      const fragmentKey = generateRoomFragmentKey();
      saveRoomFragmentKey(roomCode, fragmentKey);
      navigate(
        `/room/${encodeURIComponent(roomCode)}/lobby#k=${encodeURIComponent(fragmentKey)}`
      );
    } catch (err) {
      setCreateError(err instanceof ApiError ? err.message : 'Failed to create studio room.');
    } finally {
      setCreating(false);
    }
  };

  const handleJoinSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const code = extractCodeFromInput(joinCode);
    if (code.length < 4) {
      setJoinError('Enter a valid room code (e.g. ABC-DEF-GHI) or invite link.');
      return;
    }
    setJoinError(null);
    const hashIdx = joinCode.indexOf('#');
    const pastedFragmentKey =
      hashIdx >= 0 ? extractFragmentKeyFromHash(joinCode.slice(hashIdx)) : '';
    if (pastedFragmentKey) {
      saveRoomFragmentKey(code, pastedFragmentKey);
    }
    const activeFragmentKey = pastedFragmentKey || getRoomFragmentKey(code);
    const hashSuffix = activeFragmentKey ? `#k=${encodeURIComponent(activeFragmentKey)}` : '';
    navigate(`/room/${encodeURIComponent(code)}/lobby${hashSuffix}`);
  };

  const handleCopyInvite = async (roomCode: string) => {
    const fragmentKey = getRoomFragmentKey(roomCode);
    const inviteUrl = buildRoomInviteUrl(window.location.origin, roomCode, fragmentKey);
    try {
      await navigator.clipboard.writeText(inviteUrl);
      setCopiedCode(roomCode);
      window.setTimeout(() => {
        setCopiedCode((curr) => (curr === roomCode ? null : curr));
      }, 2200);
    } catch {
      // Fallback prompt if clipboard API blocked
      window.prompt('Copy invite link:', inviteUrl);
    }
  };

  const handleConfirmEndRoom = async () => {
    if (!confirmEndRoom || endingCode) return;
    const roomCode = confirmEndRoom.roomCode;
    setEndingCode(roomCode);
    try {
      await api.endRoom(roomCode);
      setRooms((prev) =>
        prev.map((r) => (r.roomCode === roomCode ? { ...r, isActive: false } : r))
      );
      setConfirmEndRoom(null);
    } catch (err) {
      setRoomsError(err instanceof ApiError ? err.message : 'Unable to end room.');
      setConfirmEndRoom(null);
    } finally {
      setEndingCode(null);
    }
  };

  const activeCount = rooms.filter((r) => r.isActive).length;

  return (
    <div className="paper-grain min-h-screen flex flex-col bg-paper text-ink overflow-x-clip">
      <SiteHeader />

      <main className="flex-1 mx-auto w-full max-w-7xl px-4 py-10 sm:px-6 lg:px-8 space-y-10">
        {/* Console Header + Quick Join Bar */}
        <section className="flex flex-col gap-6 border-b border-stone-line pb-8 lg:flex-row lg:items-end lg:justify-between">
          <div className="space-y-2">
            <div className="inline-flex items-center gap-2 font-mono text-xs uppercase tracking-[0.16em] text-ink-muted">
              <span className="h-2 w-2 rounded-full bg-sage" />
              Studio Console · {activeCount} Active {activeCount === 1 ? 'Room' : 'Rooms'}
            </div>
            <h1 className="font-display text-3xl font-semibold tracking-tight text-ink sm:text-4xl">
              Good session, {user?.name?.split(' ')[0] || 'Host'}.
            </h1>
          </div>

          <form onSubmit={handleJoinSubmit} className="w-full max-w-md space-y-1.5" noValidate>
            <label
              htmlFor="dashboard-join-code"
              className="block font-mono text-[11px] uppercase tracking-[0.14em] text-ink-muted"
            >
              Join by Room Code or Invite Link
            </label>
            <div className="flex items-center gap-2">
              <input
                id="dashboard-join-code"
                type="text"
                value={joinCode}
                onChange={(e) => {
                  setJoinCode(e.target.value);
                  if (joinError) setJoinError(null);
                }}
                placeholder="ABC-DEF-GHI or https://…"
                className="w-full rounded-xl border border-stone-strong bg-paper px-3.5 py-2.5 font-mono text-sm text-ink placeholder:text-ink-subtle/70 focus:border-ink focus:outline-none focus:ring-2 focus:ring-terracotta/25"
              />
              <TactileButton type="submit" variant="primary" size="md" className="shrink-0">
                <span>Join</span>
                <ArrowRight className="h-4 w-4" />
              </TactileButton>
            </div>
            {joinError && (
              <p role="alert" className="text-xs text-terracotta font-medium">
                {joinError}
              </p>
            )}
          </form>
        </section>

        {/* Email Verification Notice Banner */}
        {emailVerificationRequired && user && !user.emailVerifiedAt && (
          <section
            role="status"
            aria-label="Email verification required"
            className="rounded-2xl border border-terracotta/40 bg-terracotta-soft/75 p-4 sm:p-5 shadow-sm flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between"
          >
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-terracotta/30 bg-paper text-terracotta">
                <MailCheck className="h-5 w-5" />
              </div>
              <div className="space-y-1">
                <h2 className="font-display text-lg font-semibold text-ink">
                  Verify your email address to host rooms
                </h2>
                <p className="text-xs sm:text-sm leading-relaxed text-[#5E2819]">
                  Email verification is required before creating a new studio room. Check{' '}
                  <strong className="font-semibold text-ink">{user.email}</strong> for your
                  verification link, or request a fresh one.
                </p>
                {verificationFeedback && (
                  <p
                    role="alert"
                    className={`text-xs font-medium pt-0.5 ${
                      verificationFeedback.type === 'success' ? 'text-sage' : 'text-[#8F2F14]'
                    }`}
                  >
                    {verificationFeedback.message}
                  </p>
                )}
              </div>
            </div>

            <TactileButton
              type="button"
              variant="accent"
              size="sm"
              disabled={resendingVerification}
              onClick={() => void handleResendVerification()}
              className="shrink-0"
            >
              <span>
                {resendingVerification ? 'Sending…' : 'Resend Verification Email'}
              </span>
            </TactileButton>
          </section>
        )}

        {/* Main Studio Grid: Create Form (Left) + Rooms Directory (Right) */}
        <div className="grid grid-cols-1 gap-8 lg:grid-cols-12 items-start">
          {/* Create Studio Room Panel */}
          <motion.section
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.35 }}
            aria-labelledby="create-room-heading"
            className="lg:col-span-5 rounded-3xl border border-stone-strong bg-stone-surface/90 p-6 sm:p-7 shadow-card space-y-6"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <span className="font-mono text-[11px] uppercase tracking-[0.16em] text-terracotta">
                  New Broadcast
                </span>
                <h2
                  id="create-room-heading"
                  className="mt-1 font-display text-2xl font-semibold text-ink"
                >
                  Create a Studio Room
                </h2>
              </div>
              <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-ink text-paper shadow-tactile-sm">
                <Plus className="h-5 w-5" />
              </span>
            </div>

            {createError && (
              <div
                role="alert"
                className="flex items-start gap-2.5 rounded-xl border border-terracotta/40 bg-terracotta-soft px-3.5 py-2.5 text-xs font-medium text-[#8F2F14]"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-terracotta" />
                <span>{createError}</span>
              </div>
            )}

            <form onSubmit={handleCreateRoom} className="space-y-5" noValidate>
              <div className="space-y-2">
                <label
                  htmlFor="room-title"
                  className="block text-xs font-semibold uppercase tracking-wider text-ink-muted"
                >
                  Session Title
                </label>
                <input
                  id="room-title"
                  type="text"
                  required
                  maxLength={80}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="Weekly Architecture Critique"
                  className="w-full rounded-xl border border-stone-strong bg-paper px-4 py-3 text-sm text-ink placeholder:text-ink-subtle/70 focus:border-ink focus:outline-none focus:ring-2 focus:ring-terracotta/25"
                />
                <div className="flex flex-wrap gap-1.5 pt-0.5">
                  {ROOM_PRESETS.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setTitle(preset)}
                      className="rounded-md border border-stone-line bg-paper/80 px-2.5 py-1 font-mono text-[11px] text-ink-muted hover:border-stone-strong hover:text-ink transition-colors"
                    >
                      {preset}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="room-password"
                  className="flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-ink-muted"
                >
                  <span>Room Password</span>
                  <span className="font-mono text-[10px] font-normal text-ink-subtle">
                    OPTIONAL
                  </span>
                </label>
                <div className="relative">
                  <input
                    id="room-password"
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Leave blank for open invite link"
                    className="w-full rounded-xl border border-stone-strong bg-paper pl-4 pr-11 py-3 text-sm text-ink placeholder:text-ink-subtle/70 focus:border-ink focus:outline-none focus:ring-2 focus:ring-terracotta/25"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'Hide room password' : 'Show room password'}
                    className="absolute right-3 top-1/2 -translate-y-1/2 rounded-md p-1 text-ink-muted hover:text-ink"
                  >
                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              {/* Tactile Governance Toggles */}
              <div className="space-y-2.5 pt-1">
                <label className="flex cursor-pointer items-center justify-between gap-4 rounded-xl border border-stone-line bg-paper px-4 py-3 hover:border-stone-strong transition-colors">
                  <div className="flex items-start gap-3">
                    <Shield className="mt-0.5 h-4 w-4 shrink-0 text-sage" />
                    <div>
                      <span className="block text-sm font-semibold text-ink">
                        Waiting Room Admission
                      </span>
                      <span className="block text-xs text-ink-muted">
                        Approve guests individually before streams connect.
                      </span>
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={waitingRoomEnabled}
                    onChange={(e) => setWaitingRoomEnabled(e.target.checked)}
                    className="h-4 w-4 accent-terracotta rounded cursor-pointer"
                  />
                </label>

                <label className="flex cursor-pointer items-center justify-between gap-4 rounded-xl border border-stone-line bg-paper px-4 py-3 hover:border-stone-strong transition-colors">
                  <div className="flex items-start gap-3">
                    <PenTool className="mt-0.5 h-4 w-4 shrink-0 text-ochre" />
                    <div>
                      <span className="block text-sm font-semibold text-ink">
                        Lock Whiteboard Initially
                      </span>
                      <span className="block text-xs text-ink-muted">
                        Only the host can draw until you unlock it live.
                      </span>
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={whiteboardLocked}
                    onChange={(e) => setWhiteboardLocked(e.target.checked)}
                    className="h-4 w-4 accent-terracotta rounded cursor-pointer"
                  />
                </label>
              </div>

              <TactileButton
                type="submit"
                variant="accent"
                size="lg"
                disabled={creating}
                className="w-full"
              >
                <span>{creating ? 'Preparing Studio Room…' : 'Launch Studio Room'}</span>
                {!creating && <ArrowRight className="h-4 w-4" />}
              </TactileButton>
            </form>
          </motion.section>

          {/* Recent & Active Rooms Grid */}
          <section aria-labelledby="rooms-list-heading" className="lg:col-span-7 space-y-5">
            <div className="flex items-center justify-between">
              <div>
                <span className="font-mono text-[11px] uppercase tracking-[0.16em] text-ink-muted">
                  Your Sessions
                </span>
                <h2
                  id="rooms-list-heading"
                  className="font-display text-2xl font-semibold text-ink"
                >
                  Recent &amp; Active Rooms
                </h2>
              </div>
              <button
                type="button"
                onClick={() => void loadRooms()}
                disabled={loadingRooms}
                className="tactile-btn inline-flex items-center gap-1.5 rounded-lg border border-stone-line bg-paper px-3 py-1.5 font-mono text-xs text-ink-muted hover:border-stone-strong hover:text-ink"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loadingRooms ? 'animate-spin' : ''}`} />
                <span>Refresh</span>
              </button>
            </div>

            {roomsError && (
              <div
                role="alert"
                className="flex items-center gap-2.5 rounded-xl border border-terracotta/40 bg-terracotta-soft px-4 py-3 text-xs font-medium text-[#8F2F14]"
              >
                <AlertCircle className="h-4 w-4 shrink-0 text-terracotta" />
                <span>{roomsError}</span>
              </div>
            )}

            {loadingRooms ? (
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                {[1, 2, 3, 4].map((n) => (
                  <div
                    key={n}
                    className="h-48 animate-pulse rounded-2xl border border-stone-line bg-stone-surface/70"
                  />
                ))}
              </div>
            ) : rooms.length === 0 ? (
              <div className="rounded-3xl border border-dashed border-stone-strong bg-stone-surface/45 px-6 py-14 text-center space-y-3">
                <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl border border-stone-line bg-paper text-ink-muted">
                  <DoorOpen className="h-5 w-5" />
                </div>
                <h3 className="font-display text-xl font-semibold text-ink">
                  No studio sessions yet
                </h3>
                <p className="mx-auto max-w-sm text-sm text-ink-muted">
                  Launch a new room on the left to generate a shareable code, or paste a teammate’s
                  room code above to join their lobby.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
                {rooms.map((room) => {
                  const isHost = Boolean(user?.id) && String(user?.id) === String(room.hostId);
                  const isCopied = copiedCode === room.roomCode;
                  const fragmentKey = getRoomFragmentKey(room.roomCode);
                  const lobbyPath = fragmentKey
                    ? `/room/${encodeURIComponent(room.roomCode)}/lobby#k=${encodeURIComponent(fragmentKey)}`
                    : `/room/${encodeURIComponent(room.roomCode)}/lobby`;
                  return (
                    <TiltCard3D key={room.id || room.roomCode} className="p-5">
                      <div className="flex h-full flex-col justify-between space-y-5">
                        <div className="space-y-3">
                          <div className="flex items-center justify-between gap-2">
                            <span
                              className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider border ${
                                room.isActive
                                  ? 'border-sage/30 bg-sage-soft text-sage'
                                  : 'border-stone-line bg-stone-surface text-ink-subtle'
                              }`}
                            >
                              <span
                                className={`h-1.5 w-1.5 rounded-full ${
                                  room.isActive ? 'bg-sage' : 'bg-ink-subtle'
                                }`}
                              />
                              {room.isActive ? 'Active' : 'Ended'}
                            </span>

                            <div className="flex items-center gap-1.5">
                              {isHost && (
                                <span className="inline-flex items-center gap-1 rounded-md border border-ochre/35 bg-ochre-soft px-2 py-0.5 font-mono text-[10px] font-semibold text-[#8A5A11]">
                                  <Crown className="h-3 w-3" />
                                  HOST
                                </span>
                              )}
                              {room.hasPassword && (
                                <span
                                  title="Password protected"
                                  className="inline-flex h-6 w-6 items-center justify-center rounded-md border border-stone-line bg-stone-surface text-ink-muted"
                                >
                                  <Lock className="h-3 w-3" />
                                </span>
                              )}
                              {room.waitingRoomEnabled && (
                                <span
                                  title="Waiting room enabled"
                                  className="inline-flex h-6 w-6 items-center justify-center rounded-md border border-stone-line bg-stone-surface text-sage"
                                >
                                  <Shield className="h-3 w-3" />
                                </span>
                              )}
                            </div>
                          </div>

                          <div>
                            <h3 className="font-display text-xl font-semibold text-ink line-clamp-1">
                              {room.title}
                            </h3>
                            <div className="mt-1.5 flex items-center justify-between gap-2">
                              <code className="rounded-md bg-stone-surface px-2 py-0.5 font-mono text-xs font-semibold tracking-wider text-ink">
                                {room.roomCode}
                              </code>
                              {typeof room.participantCount === 'number' && room.isActive && (
                                <span className="inline-flex items-center gap-1 font-mono text-[11px] text-ink-muted">
                                  <Users className="h-3 w-3" />
                                  {room.participantCount}
                                </span>
                              )}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-2 pt-3 border-t border-stone-line">
                          {room.isActive ? (
                            <TactileButton
                              to={lobbyPath}
                              variant="primary"
                              size="sm"
                              className="flex-1"
                            >
                              <span>Enter Lobby</span>
                              <ArrowRight className="h-3.5 w-3.5" />
                            </TactileButton>
                          ) : (
                            <span className="flex-1 font-mono text-[11px] text-ink-subtle">
                              Session closed
                            </span>
                          )}

                          {room.isActive && (
                            <button
                              type="button"
                              onClick={() =>
                                setInviteModalRoom({
                                  room,
                                  inviteUrl: buildRoomInviteUrl(
                                    window.location.origin,
                                    room.roomCode,
                                    fragmentKey
                                  ),
                                })
                              }
                              title="Share or invite guests"
                              aria-label={`Invite guests to ${room.title}`}
                              className="tactile-btn inline-flex items-center gap-1 rounded-lg border border-terracotta/35 bg-terracotta-soft/75 px-2.5 py-2 font-mono text-[11px] font-semibold text-[#9B3418] hover:border-terracotta hover:bg-terracotta hover:text-paper"
                            >
                              <Share2 className="h-3.5 w-3.5" />
                              <span>Invite</span>
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() => void handleCopyInvite(room.roomCode)}
                            title="Copy invite link"
                            aria-label={`Copy invite link for ${room.title}`}
                            className="tactile-btn inline-flex items-center gap-1 rounded-lg border border-stone-line bg-stone-surface px-2.5 py-2 font-mono text-[11px] font-medium text-ink hover:border-stone-strong"
                          >
                            {isCopied ? (
                              <>
                                <Check className="h-3.5 w-3.5 text-sage" />
                                <span className="text-sage">Copied</span>
                              </>
                            ) : (
                              <>
                                <Copy className="h-3.5 w-3.5 text-ink-muted" />
                                <span>Copy</span>
                              </>
                            )}
                          </button>

                          {room.isActive && isHost && (
                            <button
                              type="button"
                              onClick={() => setConfirmEndRoom(room)}
                              disabled={endingCode === room.roomCode}
                              title="End room"
                              aria-label={`End room ${room.title}`}
                              className="tactile-btn inline-flex h-8 w-8 items-center justify-center rounded-lg border border-terracotta/30 bg-terracotta-soft/70 text-terracotta hover:bg-terracotta hover:text-paper disabled:opacity-50"
                            >
                              <Power className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    </TiltCard3D>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      </main>

      <SiteFooter />

      {/* Multi-Channel Share & Branded QR Invite Modal */}
      {inviteModalRoom && (
        <ShareInviteModal
          isOpen={Boolean(inviteModalRoom)}
          onClose={() => setInviteModalRoom(null)}
          roomCode={inviteModalRoom.room.roomCode}
          roomTitle={inviteModalRoom.room.title}
          inviteUrl={inviteModalRoom.inviteUrl}
          hasPassword={inviteModalRoom.room.hasPassword}
          theme="light"
        />
      )}

      {/* Accessible End Room Confirmation Dialog */}
      {confirmEndRoom && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink/55 backdrop-blur-sm p-4"
          onClick={() => {
            if (!endingCode) setConfirmEndRoom(null);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="end-room-dialog-title"
            aria-describedby="end-room-dialog-desc"
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-3xl border border-stone-strong bg-paper p-6 shadow-2xl space-y-5"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-terracotta/35 bg-terracotta-soft text-terracotta">
                  <Power className="h-5 w-5" />
                </div>
                <div>
                  <h2
                    id="end-room-dialog-title"
                    className="font-display text-xl font-semibold text-ink"
                  >
                    End Studio Session?
                  </h2>
                  <p className="font-mono text-xs text-ink-muted">
                    {confirmEndRoom.title} · {confirmEndRoom.roomCode}
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={Boolean(endingCode)}
                onClick={() => setConfirmEndRoom(null)}
                aria-label="Close dialog"
                className="rounded-lg p-1.5 text-ink-muted hover:bg-stone-surface hover:text-ink disabled:opacity-50"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <p id="end-room-dialog-desc" className="text-sm leading-relaxed text-ink-muted">
              Ending <strong className="text-ink">{confirmEndRoom.title}</strong> (
              <code className="font-mono text-xs text-ink">{confirmEndRoom.roomCode}</code>) will
              immediately close the active session and disconnect all participants.
            </p>

            <div className="flex items-center justify-end gap-2.5 pt-2">
              <TactileButton
                type="button"
                variant="secondary"
                size="md"
                disabled={Boolean(endingCode)}
                onClick={() => setConfirmEndRoom(null)}
              >
                Cancel
              </TactileButton>
              <TactileButton
                type="button"
                variant="accent"
                size="md"
                disabled={endingCode === confirmEndRoom.roomCode}
                onClick={() => void handleConfirmEndRoom()}
              >
                {endingCode === confirmEndRoom.roomCode ? 'Ending Room…' : 'End Room'}
              </TactileButton>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
