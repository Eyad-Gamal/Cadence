import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  Check,
  Clock,
  Copy,
  FileUp,
  Info,
  KeyRound,
  PhoneOff,
  Radio,
  Share2,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  UserX,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import {
  api,
  clearRoomToken,
  getRoomRole,
  getRoomToken,
  setRoomToken,
} from '../lib/api';
import {
  buildRoomInviteUrl,
  clearRoomFragmentKey,
  clearRoomSession,
  decryptMessage,
  deriveRoomKey,
  encryptMessage,
  extractFragmentKeyFromHash,
  getRoomFragmentKey,
  getRoomSession,
  saveRoomFragmentKey,
  saveRoomSession,
  type E2EEKeyBundle,
} from '../lib/crypto';
import { useSeo } from '../lib/seo';
import { createRoomSocket, type CadenceSocket } from '../lib/socket';
import {
  acquireHighFidelityMedia,
  readVideoTrackTelemetry,
  VIDEO_QUALITY_PROFILES,
  WebRTCMeshManager,
  type PeerConnectionHealth,
  type VideoQualityPreset,
  type VideoTrackTelemetry,
} from '../lib/webrtc';
import { VideoGrid } from '../components/room/VideoGrid';
import type { VideoTileParticipant } from '../components/room/VideoTile';
import { FloatingDock } from '../components/room/FloatingDock';
import { WhiteboardCanvas } from '../components/room/WhiteboardCanvas';
import {
  ChatFilesDrawer,
  type DisplayChatMessage,
} from '../components/room/ChatFilesDrawer';
import { ParticipantsPanel } from '../components/room/ParticipantsPanel';
import { SecurityBadgePopover } from '../components/room/SecurityBadgePopover';
import { ShareInviteModal } from '../components/ui/ShareInviteModal';
import type {
  ChatMessage,
  DrawStroke,
  LobbyJoinState,
  PeerInfo,
  RoomPublicInfo,
  SharedFile,
  WaitingPeer,
} from '../types';

type RoomPhase = 'connecting' | 'waiting' | 'live' | 'rejected' | 'ended' | 'moderated';

interface StudioToast {
  id: string;
  title: string;
  detail?: string;
  tone?: 'neutral' | 'sage' | 'vermilion' | 'ochre';
}

function formatDuration(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  const pad = (n: number) => n.toString().padStart(2, '0');
  return h > 0 ? `${pad(h)}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

export function RoomPage() {
  const { code = '' } = useParams<{ code: string }>();
  const roomCode = code.trim().toUpperCase();
  const navigate = useNavigate();
  const location = useLocation();
  const { user, loading: authLoading, isAuthenticated, refreshUser } = useAuth();

  const lobbyState = (location.state as LobbyJoinState | null) ?? null;
  const savedSession = useMemo(() => getRoomSession(roomCode), [roomCode]);
  const initialRoomToken = savedSession?.roomToken || getRoomToken(roomCode) || '';
  const initialRole = savedSession?.role || getRoomRole(roomCode) || 'participant';

  const [roomToken, setActiveRoomToken] = useState<string>(initialRoomToken);
  const [phase, setPhase] = useState<RoomPhase>(
    lobbyState?.waitingApproval || savedSession?.waitingApproval ? 'waiting' : 'connecting'
  );
  const [roomInfo, setRoomInfo] = useState<RoomPublicInfo | null>(null);
  const [selfPeer, setSelfPeer] = useState<PeerInfo | null>(null);
  const [peers, setPeers] = useState<PeerInfo[]>([]);
  const [waitingList, setWaitingList] = useState<WaitingPeer[]>([]);
  const [endedNotice, setEndedNotice] = useState<string>('The studio session has concluded.');
  const [rejectedReason, setRejectedReason] = useState<string>(
    'The host declined your request to enter this room.'
  );
  const [moderationNotice, setModerationNotice] = useState<{
    action: 'banned' | 'deleted';
    reason: string | null;
  } | null>(null);
  const [inviteModalOpen, setInviteModalOpen] = useState(false);

  // Separate simultaneous Camera + Screen Share streams (local & remote)
  const [audioEnabled, setAudioEnabled] = useState<boolean>(
    lobbyState?.audioEnabled ?? savedSession?.audioEnabled ?? true
  );
  const [videoEnabled, setVideoEnabled] = useState<boolean>(
    lobbyState?.videoEnabled ?? savedSession?.videoEnabled ?? true
  );
  const [serverMuted, setServerMuted] = useState<boolean>(false);
  const [serverCameraDisabled, setServerCameraDisabled] = useState<boolean>(false);
  const [screenSharing, setScreenSharing] = useState<boolean>(false);
  const [cameraQuality, setCameraQuality] = useState<VideoQualityPreset>(
    savedSession?.videoQuality ?? '1080p'
  );
  const [cameraTelemetry, setCameraTelemetry] = useState<VideoTrackTelemetry | null>(null);
  const [qualityMenuOpen, setQualityMenuOpen] = useState(false);
  const [switchingQuality, setSwitchingQuality] = useState(false);
  const qualityMenuRef = useRef<HTMLDivElement | null>(null);
  const [localCameraStream, setLocalCameraStream] = useState<MediaStream | null>(null);
  const [localScreenStream, setLocalScreenStream] = useState<MediaStream | null>(null);
  const [remoteCameraStreams, setRemoteCameraStreams] = useState<
    Record<string, MediaStream | null>
  >({});
  const [remoteScreenStreams, setRemoteScreenStreams] = useState<
    Record<string, MediaStream | null>
  >({});
  const [connectionStates, setConnectionStates] = useState<Record<string, PeerConnectionHealth>>(
    {}
  );

  // Discord-Style Multi-Feed Stage & Studio Panels
  const [focusedFeedId, setFocusedFeedId] = useState<string | null>(null);
  const [filmstripCollapsed, setFilmstripCollapsed] = useState<boolean>(false);
  const [whiteboardOpen, setWhiteboardOpen] = useState(false);
  const [whiteboardLocked, setWhiteboardLocked] = useState(false);
  const [strokes, setStrokes] = useState<DrawStroke[]>([]);
  const [activeSidePanel, setActiveSidePanel] = useState<'none' | 'chat' | 'participants'>('none');
  const [chatTab, setChatTab] = useState<'chat' | 'files'>('chat');
  const [unreadChatCount, setUnreadChatCount] = useState(0);

  // E2EE Chat & Shared Files
  const [passphrase, setPassphrase] = useState<string>(
    lobbyState?.passphrase ?? savedSession?.e2eePassphrase ?? ''
  );
  const [fragmentKey, setFragmentKey] = useState<string>(() => {
    const rawHash = typeof window !== 'undefined' ? window.location.hash : '';
    const extracted = extractFragmentKeyFromHash(rawHash);
    if (extracted && roomCode) {
      saveRoomFragmentKey(roomCode, extracted);
      return extracted;
    }
    return roomCode ? getRoomFragmentKey(roomCode) : '';
  });
  const [securityPopoverOpenTrigger, setSecurityPopoverOpenTrigger] = useState(false);
  const [keyBundle, setKeyBundle] = useState<E2EEKeyBundle | null>(null);
  const [rawMessages, setRawMessages] = useState<ChatMessage[]>([]);
  const [displayMessages, setDisplayMessages] = useState<DisplayChatMessage[]>([]);
  const [files, setFiles] = useState<SharedFile[]>([]);

  // Telemetry & Toasts
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [copiedCode, setCopiedCode] = useState(false);
  const [copiedInvite, setCopiedInvite] = useState(false);
  const [toasts, setToasts] = useState<StudioToast[]>([]);

  // Imperative refs
  const socketRef = useRef<CadenceSocket | null>(null);
  const webrtcRef = useRef<WebRTCMeshManager | null>(null);
  const mediaStateRef = useRef({
    audioEnabled,
    videoEnabled,
    screenSharing,
    serverMuted,
    serverCameraDisabled,
  });
  const activeSidePanelRef = useRef(activeSidePanel);
  const roomTokenRef = useRef(roomToken);
  const focusedFeedIdRef = useRef(focusedFeedId);
  const joinedOnceRef = useRef(false);
  const pendingIcePromiseRef = useRef<Promise<void> | null>(null);

  mediaStateRef.current = {
    audioEnabled,
    videoEnabled,
    screenSharing,
    serverMuted,
    serverCameraDisabled,
  };
  activeSidePanelRef.current = activeSidePanel;
  roomTokenRef.current = roomToken;
  focusedFeedIdRef.current = focusedFeedId;

  useSeo({
    title: roomInfo?.title ? `${roomInfo.title} — Cadence Studio` : 'Live Studio — Cadence',
    description: 'Encrypted WebRTC meeting room with real-time whiteboard and file sharing.',
    canonicalPath: `/room/${roomCode}`,
    noIndex: true,
  });

  const pushToast = useCallback(
    (title: string, detail?: string, tone: StudioToast['tone'] = 'neutral') => {
      const id = `t_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
      setToasts((prev) => [...prev.slice(-3), { id, title, detail, tone }]);
      setTimeout(() => {
        setToasts((prev) => prev.filter((item) => item.id !== id));
      }, 4200);
    },
    []
  );

  const emitLocalMediaState = useCallback(
    (overrides?: Partial<{ audioEnabled: boolean; videoEnabled: boolean; screenSharing: boolean }>) => {
      const socket = socketRef.current;
      if (!socket) return;
      const mesh = webrtcRef.current;
      const nextAudio = overrides?.audioEnabled ?? mediaStateRef.current.audioEnabled;
      const nextVideo = overrides?.videoEnabled ?? mediaStateRef.current.videoEnabled;
      const nextScreen = overrides?.screenSharing ?? mediaStateRef.current.screenSharing;

      socket.emit('toggle-media-state', {
        audioEnabled: nextAudio,
        videoEnabled: nextVideo,
        screenSharing: nextScreen,
        cameraStreamId: mesh?.getCameraStreamId() ?? null,
        screenStreamId: nextScreen ? mesh?.getScreenStreamId() ?? null : null,
      });
    },
    []
  );

  // Extract and store #k= fragment key from URL hash (never sent to server)
  useEffect(() => {
    if (!roomCode) return;
    const rawHash = location.hash || (typeof window !== 'undefined' ? window.location.hash : '');
    const extracted = extractFragmentKeyFromHash(rawHash);
    if (extracted) {
      saveRoomFragmentKey(roomCode, extracted);
      setFragmentKey(extracted);
    } else {
      const stored = getRoomFragmentKey(roomCode);
      setFragmentKey(stored || '');
    }
  }, [roomCode, location.hash]);

  // Redirect unauthenticated or unverified users cleanly to lobby/login while preserving #k=
  useEffect(() => {
    if (authLoading || phase === 'moderated') return;
    const rawHash = location.hash || (typeof window !== 'undefined' ? window.location.hash : '');
    const extracted = extractFragmentKeyFromHash(rawHash);
    const activeFragmentKey = extracted || fragmentKey || getRoomFragmentKey(roomCode);
    if (extracted && roomCode) {
      saveRoomFragmentKey(roomCode, extracted);
    }
    const hashSuffix = activeFragmentKey ? `#k=${encodeURIComponent(activeFragmentKey)}` : '';

    if (!isAuthenticated) {
      navigate(
        `/login?next=${encodeURIComponent(`/room/${encodeURIComponent(roomCode)}/lobby${hashSuffix}`)}`,
        { replace: true }
      );
      return;
    }
    if (!roomToken) {
      navigate(`/room/${encodeURIComponent(roomCode)}/lobby${hashSuffix}`, { replace: true });
    }
  }, [authLoading, isAuthenticated, roomToken, roomCode, location.hash, fragmentKey, navigate]);

  // Derive Web Crypto AES-256-GCM room key whenever roomCode, passphrase, or fragmentKey changes
  useEffect(() => {
    if (!roomCode) return;
    let active = true;
    void deriveRoomKey(roomCode, passphrase, fragmentKey).then((bundle) => {
      if (active) setKeyBundle(bundle);
    });
    return () => {
      active = false;
    };
  }, [roomCode, passphrase, fragmentKey]);

  // Re-decrypt message history whenever rawMessages or E2EE keyBundle updates
  useEffect(() => {
    let cancelled = false;

    const decryptAll = async () => {
      const resolved = await Promise.all(
        rawMessages.map(async (msg): Promise<DisplayChatMessage> => {
          const isSelf = Boolean(user && String(msg.senderId) === String(user.id));
          if (msg.e2eeClient && msg.iv && keyBundle) {
            const dec = await decryptMessage(keyBundle.key, msg.content, msg.iv);
            return {
              id: msg.id,
              senderId: msg.senderId,
              senderName: msg.senderName,
              plaintext: dec.plaintext,
              e2eeClient: true,
              decryptedOk: dec.ok,
              createdAt: msg.createdAt,
              isSelf,
            };
          }
          return {
            id: msg.id,
            senderId: msg.senderId,
            senderName: msg.senderName,
            plaintext: msg.content,
            e2eeClient: Boolean(msg.e2eeClient),
            decryptedOk: true,
            createdAt: msg.createdAt,
            isSelf,
          };
        })
      );

      if (!cancelled) {
        setDisplayMessages(resolved);
      }
    };

    void decryptAll();
    return () => {
      cancelled = true;
    };
  }, [rawMessages, keyBundle, user]);

  // Elapsed meeting timer while live
  useEffect(() => {
    if (phase !== 'live') return;
    const interval = setInterval(() => {
      setElapsedSeconds((prev) => prev + 1);
    }, 1000);
    return () => clearInterval(interval);
  }, [phase]);

  // Close quality popover on outside click / Escape
  useEffect(() => {
    if (!qualityMenuOpen) return;
    const onOutside = (e: MouseEvent) => {
      if (qualityMenuRef.current && !qualityMenuRef.current.contains(e.target as Node)) {
        setQualityMenuOpen(false);
      }
    };
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setQualityMenuOpen(false);
    };
    document.addEventListener('mousedown', onOutside);
    document.addEventListener('keydown', onEsc);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      document.removeEventListener('keydown', onEsc);
    };
  }, [qualityMenuOpen]);

  // Helper to acquire high-fidelity Full HD local hardware stream with graceful fallback
  const acquireLocalMedia = useCallback(async (): Promise<{
    stream: MediaStream | null;
    hasAudio: boolean;
    hasVideo: boolean;
  }> => {
    const wantAudio = lobbyState?.audioEnabled ?? savedSession?.audioEnabled ?? true;
    const wantVideo = lobbyState?.videoEnabled ?? savedSession?.videoEnabled ?? true;
    const audioDeviceId = lobbyState?.audioDeviceId ?? savedSession?.audioDeviceId;
    const videoDeviceId = lobbyState?.videoDeviceId ?? savedSession?.videoDeviceId;
    const initialQuality: VideoQualityPreset = savedSession?.videoQuality ?? '1080p';

    const acquired = await acquireHighFidelityMedia({
      quality: initialQuality,
      audioDeviceId,
      videoDeviceId,
      exactDevices: false,
    });

    if (acquired.stream) {
      acquired.stream.getAudioTracks().forEach((t) => {
        t.enabled = wantAudio;
      });
      acquired.stream.getVideoTracks().forEach((t) => {
        t.enabled = wantVideo;
      });
    }

    return {
      stream: acquired.stream,
      hasAudio: acquired.hasMic && wantAudio,
      hasVideo: acquired.hasCamera && wantVideo,
    };
  }, [lobbyState, savedSession]);

  // Main Socket.io + Dual-Stream WebRTC mesh lifecycle
  useEffect(() => {
    if (authLoading || !isAuthenticated || !roomToken || !roomCode) return;

    let unmounted = false;
    let initialStream: MediaStream | null = null;

    const bootstrapRoom = async () => {
      const [mediaResult, iceResponse] = await Promise.all([
        acquireLocalMedia(),
        api
          .getIceServers(roomCode, roomToken)
          .catch(() => ({ iceServers: [] as RTCIceServer[] })),
      ]);

      if (unmounted) {
        mediaResult.stream?.getTracks().forEach((t) => t.stop());
        return;
      }

      initialStream = mediaResult.stream;
      setLocalCameraStream(mediaResult.stream);
      setCameraTelemetry(readVideoTrackTelemetry(mediaResult.stream));
      setAudioEnabled(mediaResult.hasAudio);
      setVideoEnabled(mediaResult.hasVideo);

      const socket = createRoomSocket({
        roomToken,
      });
      socketRef.current = socket;

      const mesh = new WebRTCMeshManager(
        socket,
        mediaResult.stream,
        {
          onRemoteStreamsUpdated: (socketId, { cameraStream, screenStream }) => {
            if (unmounted) return;
            setRemoteCameraStreams((prev) => ({ ...prev, [socketId]: cameraStream }));
            setRemoteScreenStreams((prev) => ({ ...prev, [socketId]: screenStream }));
          },
          onRemotePeerRemoved: (socketId) => {
            if (unmounted) return;
            setRemoteCameraStreams((prev) => {
              const next = { ...prev };
              delete next[socketId];
              return next;
            });
            setRemoteScreenStreams((prev) => {
              const next = { ...prev };
              delete next[socketId];
              return next;
            });
            setConnectionStates((prev) => {
              const next = { ...prev };
              delete next[socketId];
              return next;
            });
          },
          onConnectionStateChange: (socketId, state) => {
            if (unmounted) return;
            setConnectionStates((prev) => ({ ...prev, [socketId]: state }));
          },
          onLocalCameraStreamChanged: (stream) => {
            if (unmounted) return;
            setLocalCameraStream(stream);
            setCameraTelemetry(readVideoTrackTelemetry(stream));
          },
          onLocalScreenStreamChanged: (stream) => {
            if (unmounted) return;
            setLocalScreenStream(stream);
          },
          onScreenShareEnded: () => {
            if (unmounted) return;
            setScreenSharing(false);
            setLocalScreenStream(null);
            socket.emit('toggle-media-state', {
              audioEnabled: mediaStateRef.current.audioEnabled,
              videoEnabled: mediaStateRef.current.videoEnabled,
              screenSharing: false,
              cameraStreamId: mesh.getCameraStreamId(),
              screenStreamId: null,
            });
          },
        },
        savedSession?.videoQuality ?? '1080p',
        iceResponse.iceServers
      );
      webrtcRef.current = mesh;

      socket.on('connect', () => {
        if (unmounted) return;
        socket.emit('join-room', {
          roomCode,
          mediaState: {
            audioEnabled: mediaResult.hasAudio,
            videoEnabled: mediaResult.hasVideo,
            screenSharing: false,
            cameraStreamId: mediaResult.stream?.id ?? null,
            screenStreamId: null,
          },
        });
      });

      socket.on('waiting-for-host', (payload) => {
        if (unmounted) return;
        setPhase('waiting');
        if (payload?.title) {
          setRoomInfo((prev) =>
            prev
              ? { ...prev, title: payload.title || prev.title }
              : {
                  roomCode,
                  title: payload.title || 'Cadence Studio',
                  hostName: 'Host',
                  hasPassword: false,
                  isActive: true,
                  waitingRoomEnabled: true,
                  whiteboardLocked: false,
                  participantCount: 1,
                }
          );
        }
      });

      socket.on('host-admitted', (payload) => {
        if (unmounted) return;
        if (payload?.roomToken) {
          roomTokenRef.current = payload.roomToken;
          setRoomToken(roomCode, payload.roomToken);
          setActiveRoomToken(payload.roomToken);
          // Fetch authenticated STUN/TURN servers with the newly admitted room token
          const icePromise = api
            .getIceServers(roomCode, payload.roomToken)
            .then((res) => {
              if (!unmounted && res.iceServers?.length) {
                mesh.setIceServers(res.iceServers);
              }
            })
            .catch(() => undefined)
            .finally(() => {
              if (pendingIcePromiseRef.current === icePromise) {
                pendingIcePromiseRef.current = null;
              }
            });
          pendingIcePromiseRef.current = icePromise;
        }
        pushToast('Admitted to studio', 'Connecting you to the room...', 'sage');
        setTimeout(() => {
          if (!unmounted && !joinedOnceRef.current && socket.connected) {
            socket.emit('join-room', {
              roomCode,
              mediaState: {
                audioEnabled: mediaStateRef.current.audioEnabled,
                videoEnabled: mediaStateRef.current.videoEnabled,
                screenSharing: false,
                cameraStreamId: mesh.getCameraStreamId(),
                screenStreamId: null,
              },
            });
          }
        }, 450);
      });

      socket.on('host-rejected', (payload) => {
        if (unmounted) return;
        setRejectedReason(
          payload?.reason || 'The host declined your entry request for this studio.'
        );
        setPhase('rejected');
        mesh.destroy(true);
        socket.disconnect();
      });

      socket.on('room-joined', (payload) => {
        if (unmounted) return;
        joinedOnceRef.current = true;
        setRoomInfo(payload.room);
        setSelfPeer(payload.self);

        // Enforce persisted host Server Mute / Server Camera Lock immediately on join/reload
        const selfServerMuted = Boolean(payload.self?.serverMuted);
        const selfServerCamDisabled = Boolean(payload.self?.serverCameraDisabled);
        setServerMuted(selfServerMuted);
        setServerCameraDisabled(selfServerCamDisabled);
        if (selfServerMuted) {
          mesh.setAudioEnabled(false);
          setAudioEnabled(false);
        }
        if (selfServerCamDisabled) {
          mesh.setVideoEnabled(false);
          setVideoEnabled(false);
        }

        const existingPeers = payload.peers || [];
        setPeers(existingPeers);
        setWaitingList(payload.waitingList || []);
        setStrokes(payload.whiteboardStrokes || []);
        setWhiteboardLocked(Boolean(payload.whiteboardLocked));
        setPhase('live');

        // Seed stream hints for all existing peers before WebRTC offers arrive
        for (const p of existingPeers) {
          mesh.updatePeerStreamHints(p.socketId, {
            cameraStreamId: p.cameraStreamId,
            screenStreamId: p.screenStreamId,
            screenSharing: p.screenSharing,
            videoEnabled: p.videoEnabled,
          });
        }

        // If an existing peer is already screen sharing when we join, auto-focus their screen!
        const activePresenter = existingPeers.find((p) => p.screenSharing);
        if (activePresenter && !focusedFeedIdRef.current) {
          setFocusedFeedId(`screen:${activePresenter.socketId}`);
        }

        // Glare-free signaling: newly joined peer creates offers to existing peers
        const existingPeerIds = existingPeers.map((p) => p.socketId);
        if (existingPeerIds.length > 0) {
          void (async () => {
            if (pendingIcePromiseRef.current) {
              await Promise.race([
                pendingIcePromiseRef.current,
                new Promise<void>((r) => setTimeout(r, 1500)),
              ]);
            }
            if (!unmounted) {
              await mesh.connectToPeers(existingPeerIds);
            }
          })();
        }

        // Load persisted encrypted chat messages & shared files
        void api
          .getRoomHistory(roomCode, roomTokenRef.current)
          .then((history) => {
            if (unmounted) return;
            setRawMessages((prev) => {
              const seen = new Set(history.messages.map((m) => String(m.id)));
              const extras = prev.filter((m) => !seen.has(String(m.id)));
              return [...history.messages, ...extras];
            });
            setFiles((prev) => {
              const seen = new Set(history.files.map((f) => String(f.id)));
              const extras = prev.filter((f) => !seen.has(String(f.id)));
              return [...history.files, ...extras];
            });
            setWhiteboardLocked(Boolean(history.whiteboardLocked));
          })
          .catch(() => undefined);
      });

      socket.on('waiting-list-updated', (payload) => {
        if (unmounted) return;
        const nextList = Array.isArray(payload) ? payload : payload.waitingList || [];
        setWaitingList((prev) => {
          if (nextList.length > prev.length) {
            const newest = nextList[nextList.length - 1];
            if (newest) {
              pushToast(
                `${newest.name} is in the waiting room`,
                'Open Participants to admit or decline.',
                'ochre'
              );
            }
          }
          return nextList;
        });
      });

      socket.on('user-connected', ({ peer }) => {
        if (unmounted || !peer) return;
        mesh.updatePeerStreamHints(peer.socketId, {
          cameraStreamId: peer.cameraStreamId,
          screenStreamId: peer.screenStreamId,
          screenSharing: peer.screenSharing,
          videoEnabled: peer.videoEnabled,
        });
        setPeers((prev) => {
          if (prev.some((p) => p.socketId === peer.socketId)) {
            return prev.map((p) => (p.socketId === peer.socketId ? peer : p));
          }
          return [...prev, peer];
        });
        pushToast(`${peer.name} joined the studio`, undefined, 'sage');
      });

      socket.on('user-disconnected', ({ socketId }) => {
        if (unmounted) return;
        mesh.removePeer(socketId);
        setPeers((prev) => {
          const leaving = prev.find((p) => p.socketId === socketId);
          if (leaving) {
            pushToast(`${leaving.name} left the studio`);
          }
          return prev.filter((p) => p.socketId !== socketId);
        });
      });

      socket.on('peer-media-state', (update) => {
        if (unmounted) return;
        mesh.updatePeerStreamHints(update.socketId, {
          cameraStreamId: update.cameraStreamId,
          screenStreamId: update.screenStreamId,
          screenSharing: update.screenSharing,
          videoEnabled: update.videoEnabled,
        });

        setPeers((prev) => {
          const previousPeer = prev.find((p) => p.socketId === update.socketId);
          const startedScreenShare =
            Boolean(update.screenSharing) && !previousPeer?.screenSharing;

          if (startedScreenShare) {
            if (!focusedFeedIdRef.current) {
              setFocusedFeedId(`screen:${update.socketId}`);
            }
            if (previousPeer) {
              pushToast(
                `${previousPeer.name} started sharing their screen`,
                'Switch feeds anytime from the top stage bar.',
                'sage'
              );
            }
          }

          return prev.map((p) =>
            p.socketId === update.socketId
              ? {
                  ...p,
                  audioEnabled: update.audioEnabled,
                  videoEnabled: update.videoEnabled,
                  screenSharing: update.screenSharing,
                  serverMuted:
                    update.serverMuted !== undefined ? update.serverMuted : p.serverMuted,
                  serverCameraDisabled:
                    update.serverCameraDisabled !== undefined
                      ? update.serverCameraDisabled
                      : p.serverCameraDisabled,
                  cameraStreamId:
                    update.cameraStreamId !== undefined
                      ? update.cameraStreamId
                      : p.cameraStreamId,
                  screenStreamId:
                    update.screenStreamId !== undefined
                      ? update.screenStreamId
                      : update.screenSharing
                      ? p.screenStreamId
                      : null,
                }
              : p
          );
        });
      });

      socket.on('whiteboard-draw', (stroke) => {
        if (unmounted) return;
        setStrokes((prev) => [...prev, stroke]);
      });

      socket.on('whiteboard-clear', () => {
        if (unmounted) return;
        setStrokes([]);
      });

      socket.on('whiteboard-undo', (payload) => {
        if (unmounted) return;
        setStrokes(payload.strokes || []);
      });

      socket.on('whiteboard-lock-changed', ({ locked }) => {
        if (unmounted) return;
        setWhiteboardLocked(locked);
        pushToast(
          locked ? 'Whiteboard locked by host' : 'Whiteboard unlocked',
          locked ? 'View-only mode for participants.' : 'Everyone can draw now.',
          'ochre'
        );
      });

      socket.on('chat-message', (msg) => {
        if (unmounted) return;
        setRawMessages((prev) => {
          if (prev.some((existing) => String(existing.id) === String(msg.id))) {
            return prev;
          }
          return [...prev, msg];
        });
        if (activeSidePanelRef.current !== 'chat') {
          setUnreadChatCount((c) => c + 1);
        }
      });

      socket.on('file-shared', (payload) => {
        if (unmounted) return;
        const shared: SharedFile = 'file' in payload ? payload.file : payload;
        if (!shared || !shared.id) return;
        setFiles((prev) => {
          if (prev.some((f) => String(f.id) === String(shared.id))) return prev;
          return [shared, ...prev];
        });
        if (activeSidePanelRef.current !== 'chat') {
          setUnreadChatCount((c) => c + 1);
        }
        const isFromMe = user && String(shared.uploaderId) === String(user.id);
        if (!isFromMe) {
          pushToast(`${shared.uploaderName} shared a file`, shared.fileName, 'sage');
        }
      });

      socket.on('host-muted-you', (payload) => {
        if (unmounted) return;
        mesh.setAudioEnabled(false);
        setAudioEnabled(false);
        socket.emit('toggle-media-state', {
          audioEnabled: false,
          videoEnabled: mediaStateRef.current.videoEnabled,
          screenSharing: mediaStateRef.current.screenSharing,
          cameraStreamId: mesh.getCameraStreamId(),
          screenStreamId: mediaStateRef.current.screenSharing
            ? mesh.getScreenStreamId()
            : null,
        });
        pushToast(
          'Microphone muted by host',
          payload?.byName ? `${payload.byName} muted your audio.` : undefined,
          'vermilion'
        );
      });

      socket.on('host-camera-disabled-you', (payload) => {
        if (unmounted) return;
        mesh.setVideoEnabled(false);
        setVideoEnabled(false);
        socket.emit('toggle-media-state', {
          audioEnabled: mediaStateRef.current.audioEnabled,
          videoEnabled: false,
          screenSharing: mediaStateRef.current.screenSharing,
          cameraStreamId: mesh.getCameraStreamId(),
          screenStreamId: mediaStateRef.current.screenSharing
            ? mesh.getScreenStreamId()
            : null,
        });
        pushToast(
          'Camera turned off by host',
          payload?.byName ? `${payload.byName} turned off your camera.` : undefined,
          'vermilion'
        );
      });

      socket.on('host-server-mute-changed', (payload) => {
        if (unmounted) return;
        const locked = Boolean(payload?.muted);
        setServerMuted(locked);
        if (locked) {
          mesh.setAudioEnabled(false);
          setAudioEnabled(false);
          pushToast(
            'Server Muted by host',
            payload?.byName
              ? `${payload.byName} locked your microphone off.`
              : 'Your microphone is locked until the host unlocks it.',
            'vermilion'
          );
        } else {
          pushToast(
            'Server Mute removed',
            payload?.byName
              ? `${payload.byName} unlocked your microphone.`
              : 'You can unmute your microphone now.',
            'sage'
          );
        }
      });

      socket.on('host-server-camera-changed', (payload) => {
        if (unmounted) return;
        const locked = Boolean(payload?.disabled);
        setServerCameraDisabled(locked);
        if (locked) {
          mesh.setVideoEnabled(false);
          setVideoEnabled(false);
          pushToast(
            'Camera locked by host',
            payload?.byName
              ? `${payload.byName} locked your camera off.`
              : 'Your camera is locked until the host unlocks it.',
            'vermilion'
          );
        } else {
          pushToast(
            'Camera lock removed',
            payload?.byName
              ? `${payload.byName} unlocked your camera.`
              : 'You can turn your camera back on now.',
            'sage'
          );
        }
      });

      socket.on('account-moderated', (payload) => {
        if (unmounted) return;
        const action = payload?.action === 'deleted' ? 'deleted' : 'banned';
        setInviteModalOpen(false);
        setModerationNotice({
          action,
          reason: payload?.reason?.trim() ? payload.reason.trim() : null,
        });
        setPhase('moderated');
        clearRoomToken(roomCode);
        clearRoomSession(roomCode);
        clearRoomFragmentKey(roomCode);
        mesh.destroy(true);
        socket.disconnect();
        void refreshUser().catch(() => undefined);
      });

      socket.on('meeting-ended', (payload) => {
        if (unmounted) return;
        setEndedNotice(
          payload?.reason ||
            (payload?.byName
              ? `${payload.byName} ended the meeting for everyone.`
              : 'The host ended this studio session.')
        );
        setPhase('ended');
        clearRoomToken(roomCode);
        clearRoomSession(roomCode);
        clearRoomFragmentKey(roomCode);
        mesh.destroy(true);
        socket.disconnect();
      });

      socket.on('room-error', (err) => {
        if (unmounted) return;
        if (err.code === 'ROOM_ENDED') {
          setEndedNotice(err.message || 'This studio meeting has already ended.');
          setPhase('ended');
          clearRoomToken(roomCode);
          clearRoomSession(roomCode);
          clearRoomFragmentKey(roomCode);
          mesh.destroy(true);
          socket.disconnect();
          return;
        }
        pushToast('Room notice', err.message, 'vermilion');
      });

      socket.on('connect_error', (err) => {
        if (unmounted) return;
        pushToast('Connection issue', err.message || 'Retrying studio connection...', 'vermilion');
      });
    };

    void bootstrapRoom();

    return () => {
      unmounted = true;
      joinedOnceRef.current = false;
      pendingIcePromiseRef.current = null;
      if (webrtcRef.current) {
        webrtcRef.current.destroy(true);
        webrtcRef.current = null;
      } else if (initialStream) {
        initialStream.getTracks().forEach((t) => t.stop());
      }
      if (socketRef.current) {
        socketRef.current.disconnect();
        socketRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authLoading, isAuthenticated, roomCode]);

  const isHost = (selfPeer?.role || initialRole) === 'host';
  const localSocketId = selfPeer?.socketId || socketRef.current?.id || 'local-self';

  // Local media controls (Camera & Screen Share stay 100% independent; honor Host Server Locks!)
  const handleToggleAudio = useCallback(() => {
    if (mediaStateRef.current.serverMuted) {
      pushToast(
        'Server Muted by host',
        'Your microphone is locked until the host removes Server Mute.',
        'vermilion'
      );
      return;
    }

    const mesh = webrtcRef.current;
    const next = !mediaStateRef.current.audioEnabled;

    if (mesh) {
      const hasTrack = (mesh.getCameraStream()?.getAudioTracks().length ?? 0) > 0;
      if (!hasTrack && next) {
        pushToast('No microphone detected', 'Joined in observer mode without mic input.', 'ochre');
        return;
      }
      mesh.setAudioEnabled(next);
    }

    setAudioEnabled(next);
    emitLocalMediaState({ audioEnabled: next });
  }, [emitLocalMediaState, pushToast]);

  const handleToggleVideo = useCallback(() => {
    if (mediaStateRef.current.serverCameraDisabled) {
      pushToast(
        'Camera locked by host',
        'Your camera is locked until the host removes the Camera Lock.',
        'vermilion'
      );
      return;
    }

    const mesh = webrtcRef.current;
    const next = !mediaStateRef.current.videoEnabled;

    if (mesh) {
      const hasTrack = (mesh.getCameraStream()?.getVideoTracks().length ?? 0) > 0;
      if (!hasTrack && next) {
        pushToast('No camera detected', 'Joined in studio audio/observer mode.', 'ochre');
        return;
      }
      mesh.setVideoEnabled(next);
    }

    setVideoEnabled(next);
    emitLocalMediaState({ videoEnabled: next });
  }, [emitLocalMediaState, pushToast]);

  const handleChangeCameraQuality = useCallback(
    async (nextQuality: VideoQualityPreset) => {
      if (switchingQuality) return;
      setSwitchingQuality(true);
      setCameraQuality(nextQuality);

      try {
        const mesh = webrtcRef.current;
        if (mesh) {
          await mesh.setCameraQuality(nextQuality);
          setCameraTelemetry(readVideoTrackTelemetry(mesh.getCameraStream()));
        }
        const existing = getRoomSession(roomCode);
        if (existing) {
          saveRoomSession(roomCode, { ...existing, videoQuality: nextQuality });
        }
        const profile = VIDEO_QUALITY_PROFILES[nextQuality];
        pushToast(
          `Camera quality set to ${profile.label}`,
          `Up to ${(profile.maxBitrate / 1_000_000).toFixed(1)} Mbps · maintain-resolution`,
          'sage'
        );
      } finally {
        setSwitchingQuality(false);
        setQualityMenuOpen(false);
      }
    },
    [roomCode, switchingQuality, pushToast]
  );

  const handleToggleScreenShare = useCallback(async () => {
    const mesh = webrtcRef.current;
    if (!mesh) return;

    if (mediaStateRef.current.screenSharing) {
      await mesh.stopScreenShare();
      setScreenSharing(false);
      setLocalScreenStream(null);
      emitLocalMediaState({ screenSharing: false });
      pushToast('Screen sharing stopped', 'Your camera stream stayed active throughout.');
      return;
    }

    try {
      const screenStream = await mesh.startScreenShare();
      if (screenStream) {
        setScreenSharing(true);
        setLocalScreenStream(screenStream);
        emitLocalMediaState({ screenSharing: true });
        setFocusedFeedId(`screen:${localSocketId}`);
        pushToast(
          'Screen stream live',
          'Your camera remains active alongside your screen share.',
          'sage'
        );
      }
    } catch (err) {
      const isCancelled =
        err instanceof Error && (err.name === 'NotAllowedError' || err.name === 'AbortError');
      const msg = isCancelled
        ? 'Screen sharing cancelled — no screen or window was selected.'
        : err instanceof Error
        ? err.message
        : 'Unable to start screen sharing.';
      pushToast('Screen share', msg, 'ochre');
    }
  }, [emitLocalMediaState, localSocketId, pushToast]);

  // Whiteboard open/close + stage sync
  const handleToggleWhiteboard = useCallback(() => {
    setWhiteboardOpen((prev) => {
      const next = !prev;
      if (next) {
        setFocusedFeedId('whiteboard');
      } else if (focusedFeedIdRef.current === 'whiteboard') {
        setFocusedFeedId(null);
        setFilmstripCollapsed(false);
      }
      return next;
    });
  }, []);

  const handleCloseWhiteboard = useCallback(() => {
    setWhiteboardOpen(false);
    if (focusedFeedIdRef.current === 'whiteboard') {
      setFocusedFeedId(null);
      setFilmstripCollapsed(false);
    }
  }, []);

  const handleEmitStroke = useCallback(
    (stroke: Omit<DrawStroke, 'userId'>) => {
      setStrokes((prev) => [...prev, { ...stroke, userId: user?.id }]);
      socketRef.current?.emit('whiteboard-draw', stroke);
    },
    [user?.id]
  );

  const handleUndoWhiteboard = useCallback((strokeId?: string) => {
    socketRef.current?.emit('whiteboard-undo', strokeId ? { strokeId } : undefined);
  }, []);

  const handleClearWhiteboard = useCallback(() => {
    setStrokes([]);
    socketRef.current?.emit('whiteboard-clear');
  }, []);

  // Encrypted chat handler
  const handleSendMessage = useCallback(
    async (plaintext: string) => {
      const socket = socketRef.current;
      if (!socket) return;

      if (keyBundle) {
        const encrypted = await encryptMessage(keyBundle.key, plaintext);
        socket.emit('chat-message', {
          content: encrypted.ciphertext,
          iv: encrypted.iv,
          e2eeClient: true,
        });
      } else {
        socket.emit('chat-message', {
          content: plaintext,
          e2eeClient: false,
        });
      }
    },
    [keyBundle]
  );

  const handleUpdatePassphrase = useCallback(
    async (nextPass: string) => {
      setPassphrase(nextPass);
      const activeFragmentKey = fragmentKey || getRoomFragmentKey(roomCode);
      const bundle = await deriveRoomKey(roomCode, nextPass, activeFragmentKey);
      setKeyBundle(bundle);
      const existing = getRoomSession(roomCode);
      if (existing) {
        saveRoomSession(roomCode, { ...existing, e2eePassphrase: nextPass });
      }
      pushToast(
        'Encryption key updated',
        nextPass.trim()
          ? 'Custom room passphrase applied to E2EE chat.'
          : activeFragmentKey
          ? 'Restored invite #k= E2EE key.'
          : 'Restored default room-code fallback key.',
        'sage'
      );
    },
    [roomCode, fragmentKey, pushToast]
  );

  const handleOpenSecuritySettings = useCallback(() => {
    if (typeof window !== 'undefined' && window.innerWidth < 640) {
      setActiveSidePanel('none');
    }
    setSecurityPopoverOpenTrigger(true);
  }, []);

  const currentInviteUrl = useMemo(() => {
    const activeFragmentKey = fragmentKey?.trim() || getRoomFragmentKey(roomCode);
    return buildRoomInviteUrl(window.location.origin, roomCode, activeFragmentKey);
  }, [fragmentKey, roomCode]);

  const handleCopyInviteLink = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(currentInviteUrl);
      setCopiedInvite(true);
      pushToast('Invite link copied', 'Share this link with participants to join.', 'sage');
      setTimeout(() => setCopiedInvite(false), 2000);
    } catch {
      window.prompt('Copy invite link:', currentInviteUrl);
    }
  }, [currentInviteUrl, pushToast]);

  // Host moderation controls
  const handleAdmitWaiting = useCallback((targetSocketId: string) => {
    socketRef.current?.emit('host-admit-participant', { targetSocketId });
  }, []);

  const handleRejectWaiting = useCallback((targetSocketId: string) => {
    socketRef.current?.emit('host-reject-participant', { targetSocketId });
  }, []);

  const handleMuteParticipant = useCallback((targetSocketId: string) => {
    socketRef.current?.emit('host-mute-participant', { targetSocketId });
  }, []);

  const handleDisableParticipantCamera = useCallback((targetSocketId: string) => {
    socketRef.current?.emit('host-disable-camera', { targetSocketId });
  }, []);

  const handleSetServerMute = useCallback((targetSocketId: string, muted: boolean) => {
    socketRef.current?.emit('host-set-server-mute', { targetSocketId, muted });
  }, []);

  const handleSetServerCamera = useCallback((targetSocketId: string, disabled: boolean) => {
    socketRef.current?.emit('host-set-server-camera', { targetSocketId, disabled });
  }, []);

  const handleMuteAllParticipants = useCallback(() => {
    socketRef.current?.emit('host-mute-all', {});
    pushToast('Muted all participants', 'All non-host microphones were muted.', 'ochre');
  }, [pushToast]);

  const handleToggleWhiteboardLock = useCallback((locked: boolean) => {
    socketRef.current?.emit('host-toggle-whiteboard', { locked });
  }, []);

  const handleEndMeetingForAll = useCallback(async () => {
    socketRef.current?.emit('host-end-meeting');
    try {
      await api.endRoom(roomCode);
    } catch {
      // Socket event already handles authoritative teardown
    }
  }, [roomCode]);

  const handleLeaveMeeting = useCallback(() => {
    webrtcRef.current?.destroy(true);
    socketRef.current?.disconnect();
    clearRoomSession(roomCode);
    navigate('/dashboard');
  }, [navigate, roomCode]);

  const handleCopyCode = async () => {
    try {
      await navigator.clipboard.writeText(roomCode);
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 1800);
    } catch {
      // Ignore clipboard failure
    }
  };

  // Combine self + remote peers into unified VideoGrid roster
  const allParticipants = useMemo<VideoTileParticipant[]>(() => {
    const localParticipant: VideoTileParticipant = {
      socketId: localSocketId,
      userId: selfPeer?.userId || user?.id || 'me',
      name: selfPeer?.name || user?.name || 'You',
      avatarUrl: selfPeer?.avatarUrl ?? user?.avatarUrl ?? null,
      role: isHost ? 'host' : 'participant',
      audioEnabled: audioEnabled && !serverMuted,
      videoEnabled: videoEnabled && !serverCameraDisabled,
      screenSharing,
      serverMuted,
      serverCameraDisabled,
      cameraStreamId: localCameraStream?.id ?? null,
      screenStreamId: screenSharing ? localScreenStream?.id ?? null : null,
      isLocal: true,
    };

    const remotes: VideoTileParticipant[] = peers
      .filter((p) => p.socketId !== localSocketId)
      .map((p) => ({
        ...p,
        isLocal: false,
      }));

    return [localParticipant, ...remotes];
  }, [
    localSocketId,
    selfPeer,
    user,
    isHost,
    audioEnabled,
    videoEnabled,
    serverMuted,
    serverCameraDisabled,
    screenSharing,
    localCameraStream,
    localScreenStream,
    peers,
  ]);

  // Separate Camera and Screen Share stream maps keyed by socketId
  const cameraStreamMap = useMemo<Record<string, MediaStream | null>>(
    () => ({
      ...remoteCameraStreams,
      [localSocketId]: localCameraStream,
    }),
    [remoteCameraStreams, localSocketId, localCameraStream]
  );

  const screenStreamMap = useMemo<Record<string, MediaStream | null>>(
    () => ({
      ...remoteScreenStreams,
      [localSocketId]: screenSharing ? localScreenStream : null,
    }),
    [remoteScreenStreams, localSocketId, screenSharing, localScreenStream]
  );

  // Gracefully recover focus if the focused feed disappears (screen stopped / peer disconnected)
  useEffect(() => {
    if (!focusedFeedId) return;

    if (focusedFeedId === 'whiteboard') {
      if (!whiteboardOpen) {
        const nextScreen = allParticipants.find((p) => p.screenSharing);
        setFocusedFeedId(nextScreen ? `screen:${nextScreen.socketId}` : null);
      }
      return;
    }

    if (focusedFeedId.startsWith('screen:')) {
      const targetId = focusedFeedId.slice('screen:'.length);
      const stillSharing = allParticipants.some(
        (p) => p.socketId === targetId && p.screenSharing
      );
      if (!stillSharing) {
        const otherScreen = allParticipants.find((p) => p.screenSharing);
        if (otherScreen) {
          setFocusedFeedId(`screen:${otherScreen.socketId}`);
        } else if (whiteboardOpen) {
          setFocusedFeedId('whiteboard');
        } else {
          setFocusedFeedId(null);
          setFilmstripCollapsed(false);
        }
      }
      return;
    }

    if (focusedFeedId.startsWith('cam:')) {
      const targetId = focusedFeedId.slice('cam:'.length);
      const stillPresent = allParticipants.some((p) => p.socketId === targetId);
      if (!stillPresent) {
        setFocusedFeedId(null);
        setFilmstripCollapsed(false);
      }
    }
  }, [focusedFeedId, allParticipants, whiteboardOpen]);

  // --- WAITING ROOM VIEW ---
  if (phase === 'waiting') {
    return (
      <div className="min-h-screen bg-[#141210] text-[#F4EFE6] flex flex-col items-center justify-center p-6">
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          className="max-w-md w-full p-8 rounded-3xl bg-[#1F1C19] border border-[#2F2A25] shadow-[0_28px_70px_-15px_rgba(0,0,0,0.8)] text-center space-y-5"
        >
          <div className="w-14 h-14 mx-auto rounded-2xl bg-[#292219] border border-[#5D4728] flex items-center justify-center text-[#E6B566]">
            <Clock className="w-7 h-7 animate-pulse" />
          </div>
          <div className="space-y-2">
            <span className="inline-block px-2.5 py-0.5 rounded-full bg-[#26211D] border border-[#38312B] text-[11px] font-mono text-[#B7AEA2]">
              {roomCode}
            </span>
            <h1 className="font-serif text-2xl font-semibold text-[#F4EFE6]">
              Waiting for the Host
            </h1>
            <p className="text-sm text-[#A89F95] leading-relaxed">
              You are in the studio waiting lounge for{' '}
              <strong className="text-[#F4EFE6]">{roomInfo?.title || roomCode}</strong>.
              You will enter automatically as soon as the host admits you.
            </p>
          </div>
          <div className="pt-2 flex items-center justify-center gap-3">
            <button
              type="button"
              onClick={handleLeaveMeeting}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#2A2520] hover:bg-[#352F29] border border-[#3E3730] text-xs font-medium text-[#E8E0D4] transition-colors cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Leave Waiting Lounge</span>
            </button>
          </div>
        </motion.div>
      </div>
    );
  }

  // --- REJECTED VIEW ---
  if (phase === 'rejected') {
    return (
      <div className="min-h-screen bg-[#141210] text-[#F4EFE6] flex flex-col items-center justify-center p-6">
        <div className="max-w-md w-full p-8 rounded-3xl bg-[#1F1C19] border border-[#382924] text-center space-y-5 shadow-2xl">
          <div className="w-14 h-14 mx-auto rounded-2xl bg-[#341E19] border border-[#7A3828] flex items-center justify-center text-[#E56A46]">
            <UserX className="w-7 h-7" />
          </div>
          <div className="space-y-2">
            <h1 className="font-serif text-2xl font-semibold">Entry Declined</h1>
            <p className="text-sm text-[#A89F95]">{rejectedReason}</p>
          </div>
          <Link
            to="/dashboard"
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#D14D28] hover:bg-[#DF5B36] text-[#FAF7F2] text-sm font-medium transition-colors"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Back to Dashboard</span>
          </Link>
        </div>
      </div>
    );
  }

  // --- ACCOUNT MODERATED (BANNED / DELETED) VIEW ---
  if (phase === 'moderated') {
    const isDeleted = moderationNotice?.action === 'deleted';
    return (
      <div className="min-h-screen bg-[#141210] text-[#F4EFE6] flex flex-col items-center justify-center p-6">
        <motion.div
          initial={{ opacity: 0, scale: 0.97 }}
          animate={{ opacity: 1, scale: 1 }}
          className="max-w-md w-full p-8 rounded-3xl bg-[#1F1C19] border border-[#5B2E22] text-center space-y-5 shadow-2xl"
        >
          <div className="w-14 h-14 mx-auto rounded-2xl bg-[#341E19] border border-[#7A3828] flex items-center justify-center text-[#E56A46]">
            <ShieldAlert className="w-7 h-7" />
          </div>
          <div className="space-y-2">
            <h1 className="font-serif text-2xl font-semibold text-[#F4EFE6]">
              {isDeleted ? 'Account Removed' : 'Account Suspended'}
            </h1>
            <p className="text-sm text-[#A89F95] leading-relaxed">
              {isDeleted
                ? 'Your Cadence account was removed by an administrator and your live session has been disconnected.'
                : 'Your Cadence account was suspended by an administrator and your live session has been disconnected.'}
            </p>
            {moderationNotice?.reason && (
              <div className="mt-3 px-3.5 py-2.5 rounded-xl bg-[#161311] border border-[#3B2822] text-xs text-[#F4C4B4] text-left">
                <span className="font-mono text-[10px] uppercase tracking-wider text-[#B68B7D] block mb-1">
                  Reason
                </span>
                {moderationNotice.reason}
              </div>
            )}
          </div>
          <Link
            to="/login"
            className="inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-[#D14D28] hover:bg-[#DF5B36] text-[#FAF7F2] text-sm font-semibold transition-colors"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Go to Sign In</span>
          </Link>
        </motion.div>
      </div>
    );
  }

  // --- MEETING ENDED SUMMARY VIEW ---
  if (phase === 'ended') {
    return (
      <div className="min-h-screen bg-[#141210] text-[#F4EFE6] flex flex-col items-center justify-center p-6">
        <motion.div
          initial={{ opacity: 0, scale: 0.97 }}
          animate={{ opacity: 1, scale: 1 }}
          className="max-w-md w-full p-8 rounded-3xl bg-[#1F1C19] border border-[#2F2A25] text-center space-y-5 shadow-2xl"
        >
          <div className="w-14 h-14 mx-auto rounded-2xl bg-[#27221E] border border-[#3D362F] flex items-center justify-center text-[#D14D28]">
            <PhoneOff className="w-7 h-7" />
          </div>
          <div className="space-y-2">
            <h1 className="font-serif text-2xl font-semibold">Session Concluded</h1>
            <p className="text-sm text-[#A89F95]">{endedNotice}</p>
          </div>
          <div className="flex items-center justify-center gap-4 py-3 px-4 rounded-2xl bg-[#161412] border border-[#2B2621] text-xs font-mono text-[#B7AEA2]">
            <span>Room {roomCode}</span>
            <span className="text-[#453E37]">|</span>
            <span>Duration {formatDuration(elapsedSeconds)}</span>
          </div>
          <Link
            to="/dashboard"
            className="inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-[#D14D28] hover:bg-[#DF5B36] text-[#FAF7F2] text-sm font-semibold transition-colors"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Return to Studio Dashboard</span>
          </Link>
        </motion.div>
      </div>
    );
  }

  // --- LIVE MEETING STUDIO SUITE ---
  return (
    <div className="h-[100dvh] w-full overflow-hidden bg-[#141210] text-[#F4EFE6] flex flex-col select-none">
      {/* Top Broadcast Status Bar */}
      <header className="h-14 px-3 sm:px-5 border-b border-[#26221E] bg-[#181512]/95 backdrop-blur-md flex items-center justify-between gap-3 shrink-0 z-30">
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex items-center gap-2 px-2.5 py-1 rounded-lg bg-[#241C19] border border-[#492A21] text-[11px] font-mono text-[#F2A791] shrink-0">
            <Radio className="w-3.5 h-3.5 text-[#D14D28] animate-pulse" />
            <span>{phase === 'connecting' ? 'SYNC' : 'LIVE'}</span>
            <span className="text-[#9E796D]">·</span>
            <span>{formatDuration(elapsedSeconds)}</span>
          </div>

          <div className="min-w-0">
            <h1 className="font-serif text-sm sm:text-base font-medium text-[#F4EFE6] truncate">
              {roomInfo?.title || 'Cadence Studio'}
            </h1>
          </div>

          <button
            type="button"
            onClick={handleCopyCode}
            title="Copy room code"
            className="hidden md:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#201D1A] hover:bg-[#2A2521] border border-[#312B26] text-[11px] font-mono text-[#C4BCB0] transition-colors cursor-pointer shrink-0"
          >
            <span>{roomCode}</span>
            {copiedCode ? (
              <Check className="w-3 h-3 text-[#5CA382]" />
            ) : (
              <Copy className="w-3 h-3 text-[#8E857B]" />
            )}
          </button>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {/* Multi-Channel Invite (Email / WhatsApp / Branded QR) */}
          <button
            type="button"
            onClick={() => setInviteModalOpen(true)}
            title="Invite guests via Email, WhatsApp, or QR Code"
            className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-xl bg-[#D14D28] hover:bg-[#DF5B36] border border-[#E56D4A] text-xs font-medium text-[#FAF7F2] transition-colors cursor-pointer"
          >
            <Share2 className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Invite</span>
          </button>

          {/* Live HD Camera Quality Selector & Telemetry Pill */}
          <div ref={qualityMenuRef} className="relative">
            <button
              type="button"
              onClick={() => setQualityMenuOpen((prev) => !prev)}
              aria-expanded={qualityMenuOpen}
              aria-haspopup="menu"
              title="Camera resolution and WebRTC bitrate settings"
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-[#201D1A] hover:bg-[#2A2521] border border-[#322C27] text-xs font-mono text-[#D6CEC2] transition-colors cursor-pointer"
            >
              <SlidersHorizontal className="w-3.5 h-3.5 text-[#D89B3C]" />
              <span>{cameraQuality}</span>
              {cameraTelemetry && videoEnabled && (
                <span className="hidden lg:inline text-[11px] text-[#8E857B]">
                  · {cameraTelemetry.formatted}
                </span>
              )}
            </button>

            <AnimatePresence>
              {qualityMenuOpen && (
                <motion.div
                  role="menu"
                  initial={{ opacity: 0, y: 6, scale: 0.97 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: 4, scale: 0.97 }}
                  transition={{ duration: 0.14 }}
                  className="absolute right-0 mt-2 w-64 rounded-2xl bg-[#1C1916] border border-[#342E28] shadow-[0_20px_50px_-12px_rgba(0,0,0,0.85)] p-3 z-50 text-[#F4EFE6]"
                >
                  <div className="pb-2 mb-2 border-b border-[#2B2621]">
                    <p className="text-xs font-semibold text-[#F4EFE6]">
                      Camera & Stream Fidelity
                    </p>
                    <p className="text-[11px] font-mono text-[#8E857B] mt-0.5">
                      {cameraTelemetry
                        ? `Live: ${cameraTelemetry.formatted}`
                        : 'Observer mode (no camera active)'}
                    </p>
                  </div>

                  <div className="space-y-1">
                    {(['1080p', '720p', '480p'] as VideoQualityPreset[]).map((preset) => {
                      const profile = VIDEO_QUALITY_PROFILES[preset];
                      const active = cameraQuality === preset;
                      return (
                        <button
                          key={preset}
                          type="button"
                          role="menuitemradio"
                          aria-checked={active}
                          disabled={switchingQuality}
                          onClick={() => void handleChangeCameraQuality(preset)}
                          className={`w-full flex items-center justify-between px-2.5 py-2 rounded-xl text-left text-xs transition-colors cursor-pointer disabled:opacity-50 ${
                            active
                              ? 'bg-[#20332B] border border-[#4F8A70] text-[#D7F2E4]'
                              : 'bg-[#141210] hover:bg-[#25211D] border border-transparent text-[#D6CEC2]'
                          }`}
                        >
                          <div>
                            <div className="font-medium">{profile.label}</div>
                            <div className="text-[10px] font-mono opacity-75">
                              {(profile.maxBitrate / 1_000_000).toFixed(1)} Mbps · {profile.frameRate}fps
                            </div>
                          </div>
                          {active && <Check className="w-3.5 h-3.5 text-[#5CA382]" />}
                        </button>
                      );
                    })}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          <SecurityBadgePopover
            roomCode={roomCode}
            keyBundle={keyBundle}
            currentPassphrase={passphrase}
            fragmentKey={fragmentKey}
            externalOpen={securityPopoverOpenTrigger}
            onExternalOpenHandled={() => setSecurityPopoverOpenTrigger(false)}
            onUpdatePassphrase={handleUpdatePassphrase}
          />
        </div>
      </header>

      {/* Main Broadcast Stage + Slide-In Drawers */}
      <div className="relative flex-1 flex min-h-0 overflow-hidden">
        <main className="relative flex-1 flex flex-col min-w-0 min-h-0 p-2.5 sm:p-3 pb-24 gap-2">
          {phase === 'live' && keyBundle?.isWeakFallback && (
            <div
              role="status"
              className="mx-auto w-full max-w-4xl flex flex-wrap items-center justify-between gap-2.5 px-3.5 py-2 rounded-xl bg-[#2A2116]/95 border border-[#5C4422] text-xs text-[#F3D7A4] shrink-0"
            >
              <div className="flex items-start gap-2 min-w-0 flex-1">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-[#D89B3C]" />
                <span className="leading-snug">
                  Using default room-code encryption key. Set a custom passphrase for stronger
                  end-to-end privacy.
                </span>
              </div>
              <button
                type="button"
                onClick={handleOpenSecuritySettings}
                className="shrink-0 inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#D89B3C] hover:bg-[#E3A94D] text-[#1C1917] font-semibold text-[11px] transition-colors cursor-pointer"
              >
                <KeyRound className="w-3 h-3" />
                <span>Set Passphrase</span>
              </button>
            </div>
          )}

          {phase === 'connecting' ? (
            <div className="flex-1 flex flex-col items-center justify-center gap-3 text-center">
              <div className="w-9 h-9 rounded-full border-2 border-[#D14D28] border-t-transparent animate-spin" />
              <p className="font-serif text-lg text-[#F4EFE6]">
                Establishing encrypted studio mesh...
              </p>
              <p className="text-xs font-mono text-[#8E857B]">
                Negotiating encrypted media &amp; deriving AES-256-GCM keys
              </p>
            </div>
          ) : (
            <VideoGrid
              participants={allParticipants}
              cameraStreams={cameraStreamMap}
              screenStreams={screenStreamMap}
              connectionStates={connectionStates}
              focusedFeedId={focusedFeedId}
              onSelectFeed={(nextId) => {
                setFocusedFeedId(nextId);
                if (nextId === null) {
                  setFilmstripCollapsed(false);
                }
              }}
              filmstripCollapsed={filmstripCollapsed}
              onToggleFilmstrip={() => setFilmstripCollapsed((v) => !v)}
              isHost={isHost}
              onHostSetServerMute={isHost ? handleSetServerMute : undefined}
              onHostSetServerCamera={isHost ? handleSetServerCamera : undefined}
              onHostDisableCamera={isHost ? handleDisableParticipantCamera : undefined}
              speakerDeviceId={savedSession?.speakerDeviceId}
              whiteboardOpen={whiteboardOpen}
              onCopyInviteLink={() => void handleCopyInviteLink()}
              onOpenInviteModal={() => setInviteModalOpen(true)}
              inviteCopied={copiedInvite}
              whiteboardSlot={
                <WhiteboardCanvas
                  roomCode={roomCode}
                  strokes={strokes}
                  locked={whiteboardLocked}
                  isHost={isHost}
                  isExpanded={filmstripCollapsed}
                  onToggleExpand={() => setFilmstripCollapsed((v) => !v)}
                  onEmitStroke={handleEmitStroke}
                  onUndo={handleUndoWhiteboard}
                  onClear={handleClearWhiteboard}
                  onToggleLock={isHost ? handleToggleWhiteboardLock : undefined}
                  onClose={handleCloseWhiteboard}
                />
              }
            />
          )}

          {/* Floating Tactile Control Dock */}
          <div className="pointer-events-none absolute inset-x-0 bottom-3.5 flex justify-center px-3 z-20">
            <div className="pointer-events-auto">
              <FloatingDock
                audioEnabled={audioEnabled}
                videoEnabled={videoEnabled}
                serverMuted={serverMuted}
                serverCameraDisabled={serverCameraDisabled}
                screenSharing={screenSharing}
                whiteboardOpen={whiteboardOpen}
                whiteboardLocked={whiteboardLocked}
                chatOpen={activeSidePanel === 'chat'}
                participantsOpen={activeSidePanel === 'participants'}
                participantCount={allParticipants.length}
                waitingCount={waitingList.length}
                unreadChatCount={unreadChatCount}
                isHost={isHost}
                onToggleAudio={handleToggleAudio}
                onToggleVideo={handleToggleVideo}
                onToggleScreenShare={() => void handleToggleScreenShare()}
                onToggleWhiteboard={handleToggleWhiteboard}
                onToggleChat={() => {
                  setActiveSidePanel((prev) => {
                    const next = prev === 'chat' ? 'none' : 'chat';
                    if (next === 'chat') setUnreadChatCount(0);
                    return next;
                  });
                }}
                onToggleParticipants={() =>
                  setActiveSidePanel((prev) =>
                    prev === 'participants' ? 'none' : 'participants'
                  )
                }
                onLeave={handleLeaveMeeting}
              />
            </div>
          </div>

          {/* Non-Blocking Studio Toast Stack */}
          <div className="pointer-events-none absolute top-14 left-1/2 -translate-x-1/2 flex flex-col items-center gap-2 z-40 w-full max-w-sm px-3">
            <AnimatePresence>
              {toasts.map((toast) => (
                <motion.div
                  key={toast.id}
                  initial={{ opacity: 0, y: -10, scale: 0.96 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: -8, scale: 0.96 }}
                  className={`pointer-events-auto w-full flex items-start gap-2.5 px-3.5 py-2.5 rounded-xl border shadow-xl backdrop-blur-md text-xs ${
                    toast.tone === 'sage'
                      ? 'bg-[#1A2721]/95 border-[#395D4D] text-[#D8F0E4]'
                      : toast.tone === 'vermilion'
                      ? 'bg-[#2E1C17]/95 border-[#7A3828] text-[#FAD0C3]'
                      : toast.tone === 'ochre'
                      ? 'bg-[#2B2216]/95 border-[#6C5129] text-[#F5DFB6]'
                      : 'bg-[#1F1C19]/95 border-[#38312B] text-[#EFE8DC]'
                  }`}
                >
                  {toast.tone === 'sage' ? (
                    <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5 text-[#5CA382]" />
                  ) : toast.tone === 'vermilion' ? (
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-[#E56A46]" />
                  ) : toast.tone === 'ochre' ? (
                    <FileUp className="w-4 h-4 shrink-0 mt-0.5 text-[#D89B3C]" />
                  ) : (
                    <Info className="w-4 h-4 shrink-0 mt-0.5 text-[#A89F95]" />
                  )}
                  <div className="min-w-0">
                    <p className="font-medium leading-snug">{toast.title}</p>
                    {toast.detail && (
                      <p className="text-[11px] opacity-80 truncate mt-0.5">
                        {toast.detail}
                      </p>
                    )}
                  </div>
                </motion.div>
              ))}
            </AnimatePresence>
          </div>
        </main>

        {/* Collapsible Side Drawer: Encrypted Chat & Files OR Participants & Host Controls */}
        <AnimatePresence mode="wait">
          {activeSidePanel !== 'none' && (
            <div
              key={activeSidePanel}
              className="fixed inset-0 z-40 sm:static sm:z-auto sm:w-96 h-full shrink-0 flex"
            >
              {activeSidePanel === 'chat' ? (
                <ChatFilesDrawer
                  key="chat-drawer"
                  roomCode={roomCode}
                  roomToken={roomToken}
                  messages={displayMessages}
                  files={files}
                  keyBundle={keyBundle}
                  initialTab={chatTab}
                  onSendMessage={handleSendMessage}
                  onFileUploaded={(uploaded) => {
                    setFiles((prev) =>
                      prev.some((f) => String(f.id) === String(uploaded.id))
                        ? prev
                        : [uploaded, ...prev]
                    );
                    setChatTab('files');
                    pushToast('File uploaded securely', uploaded.fileName, 'sage');
                  }}
                  onOpenSecuritySettings={handleOpenSecuritySettings}
                  onUploadError={(title, detail) => pushToast(title, detail, 'vermilion')}
                  onClose={() => setActiveSidePanel('none')}
                />
              ) : (
                <ParticipantsPanel
                  key="participants-panel"
                  participants={allParticipants}
                  waitingList={waitingList}
                  isHost={isHost}
                  whiteboardLocked={whiteboardLocked}
                  onAdmitWaiting={handleAdmitWaiting}
                  onRejectWaiting={handleRejectWaiting}
                  onMuteParticipant={handleMuteParticipant}
                  onDisableParticipantCamera={handleDisableParticipantCamera}
                  onSetServerMute={handleSetServerMute}
                  onSetServerCamera={handleSetServerCamera}
                  onMuteAllParticipants={handleMuteAllParticipants}
                  onToggleWhiteboardLock={handleToggleWhiteboardLock}
                  onEndMeetingForAll={() => void handleEndMeetingForAll()}
                  onClose={() => setActiveSidePanel('none')}
                />
              )}
            </div>
          )}
        </AnimatePresence>
      </div>

      {/* Multi-Channel Room Share & Branded QR Invite Modal */}
      <ShareInviteModal
        isOpen={inviteModalOpen}
        onClose={() => setInviteModalOpen(false)}
        roomCode={roomCode}
        roomTitle={roomInfo?.title || 'Cadence Studio'}
        inviteUrl={currentInviteUrl}
        hasPassword={Boolean(roomInfo?.hasPassword)}
        theme="dark"
      />
    </div>
  );
}

export default RoomPage;
