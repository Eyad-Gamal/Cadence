import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { motion, useMotionValue, useSpring, useTransform } from 'framer-motion';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Camera,
  CheckCircle2,
  Clock,
  KeyRound,
  Lock,
  Mic,
  MicOff,
  Radio,
  ShieldCheck,
  Sliders,
  Users,
  Video,
  VideoOff,
  Volume2,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { api, ApiError, getRoomRole } from '../lib/api';
import {
  deriveRoomKey,
  extractFragmentKeyFromHash,
  getRoomFragmentKey,
  saveRoomFragmentKey,
  saveRoomSession,
  type E2EEKeyBundle,
} from '../lib/crypto';
import { useSeo } from '../lib/seo';
import { AudioVisualizer } from '../components/room/AudioVisualizer';
import {
  acquireHighFidelityMedia,
  applyQualityToCameraTrack,
  readVideoTrackTelemetry,
  VIDEO_QUALITY_PROFILES,
  type VideoQualityPreset,
  type VideoTrackTelemetry,
} from '../lib/webrtc';
import type { LobbyJoinState, RoomPublicInfo } from '../types';

interface MediaDeviceOption {
  deviceId: string;
  label: string;
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'CD';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function LobbyPage() {
  const { code = '' } = useParams<{ code: string }>();
  const roomCode = code.trim().toUpperCase();
  const navigate = useNavigate();
  const location = useLocation();
  const { user, loading: authLoading, isAuthenticated } = useAuth();

  useSeo({
    title: 'Ready Room — Cadence',
    description:
      'Preview your camera, verify audio levels, and configure end-to-end encryption before joining your Cadence studio room.',
    canonicalPath: '/room/lobby',
    noIndex: true,
  });

  // Room metadata state
  const [roomInfo, setRoomInfo] = useState<RoomPublicInfo | null>(null);
  const [roomLoading, setRoomLoading] = useState(true);
  const [roomError, setRoomError] = useState<string | null>(null);

  // Media preview & devices state
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [previewStream, setPreviewStream] = useState<MediaStream | null>(null);
  const [audioEnabled, setAudioEnabled] = useState(true);
  const [videoEnabled, setVideoEnabled] = useState(true);
  const [hardwareNotice, setHardwareNotice] = useState<string | null>(null);
  const [hasCameraTrack, setHasCameraTrack] = useState(false);
  const [hasMicTrack, setHasMicTrack] = useState(false);
  const [videoQuality, setVideoQuality] = useState<VideoQualityPreset>('1080p');
  const [streamTelemetry, setStreamTelemetry] = useState<VideoTrackTelemetry | null>(null);
  const [switchingQuality, setSwitchingQuality] = useState(false);
  const isInsecureContext =
    typeof window !== 'undefined' && window.isSecureContext === false;

  const [cameras, setCameras] = useState<MediaDeviceOption[]>([]);
  const [mics, setMics] = useState<MediaDeviceOption[]>([]);
  const [speakers, setSpeakers] = useState<MediaDeviceOption[]>([]);
  const [selectedCamera, setSelectedCamera] = useState('');
  const [selectedMic, setSelectedMic] = useState('');
  const [selectedSpeaker, setSelectedSpeaker] = useState('');
  const [showDevices, setShowDevices] = useState(false);

  // Access & E2EE state
  const [password, setPassword] = useState('');
  const [e2eePassphrase, setE2eePassphrase] = useState('');
  const [fragmentKey, setFragmentKey] = useState<string>(() => {
    const rawHash = typeof window !== 'undefined' ? window.location.hash : '';
    const extracted = extractFragmentKeyFromHash(rawHash);
    if (extracted && roomCode) {
      saveRoomFragmentKey(roomCode, extracted);
      return extracted;
    }
    return roomCode ? getRoomFragmentKey(roomCode) : '';
  });
  const [showE2eeInput, setShowE2eeInput] = useState(false);
  const [keyBundle, setKeyBundle] = useState<E2EEKeyBundle | null>(null);
  const [joining, setJoining] = useState(false);
  const [joinError, setJoinError] = useState<string | null>(null);

  // Subtle 3D cinema-monitor perspective tilt
  const mouseX = useMotionValue(0);
  const mouseY = useMotionValue(0);
  const rotateY = useSpring(useTransform(mouseX, [-0.5, 0.5], [-4, 4]), {
    stiffness: 180,
    damping: 22,
  });
  const rotateX = useSpring(useTransform(mouseY, [-0.5, 0.5], [3.5, -3.5]), {
    stiffness: 180,
    damping: 22,
  });

  const handleMonitorMove = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    mouseX.set((e.clientX - rect.left) / rect.width - 0.5);
    mouseY.set((e.clientY - rect.top) / rect.height - 0.5);
  };

  const handleMonitorLeave = () => {
    mouseX.set(0);
    mouseY.set(0);
  };

  // Load room public details
  useEffect(() => {
    if (!roomCode) {
      setRoomError('Invalid room code.');
      setRoomLoading(false);
      return;
    }

    let cancelled = false;
    setRoomLoading(true);
    setRoomError(null);

    api
      .getRoomPublicInfo(roomCode)
      .then((res) => {
        if (!cancelled) {
          setRoomInfo(res.room);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setRoomError(
            err instanceof ApiError
              ? err.message
              : 'We could not find this studio room. Check the room code and try again.'
          );
        }
      })
      .finally(() => {
        if (!cancelled) setRoomLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [roomCode]);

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

  // Derive preview E2EE fingerprint live
  useEffect(() => {
    if (!roomCode) return;
    let active = true;
    void deriveRoomKey(roomCode, e2eePassphrase, fragmentKey).then((bundle) => {
      if (active) setKeyBundle(bundle);
    });
    return () => {
      active = false;
    };
  }, [roomCode, e2eePassphrase, fragmentKey]);

  const stopActiveStream = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
  }, []);

  const refreshDevices = useCallback(async () => {
    if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return;
    try {
      const list = await navigator.mediaDevices.enumerateDevices();
      const videoInputs = list
        .filter((d) => d.kind === 'videoinput')
        .map((d, idx) => ({
          deviceId: d.deviceId,
          label: d.label || `Studio Camera ${idx + 1}`,
        }));
      const audioInputs = list
        .filter((d) => d.kind === 'audioinput')
        .map((d, idx) => ({
          deviceId: d.deviceId,
          label: d.label || `Microphone ${idx + 1}`,
        }));
      const audioOutputs = list
        .filter((d) => d.kind === 'audiooutput')
        .map((d, idx) => ({
          deviceId: d.deviceId,
          label: d.label || `Speaker ${idx + 1}`,
        }));

      setCameras(videoInputs);
      setMics(audioInputs);
      setSpeakers(audioOutputs);

      setSelectedCamera((prev) => prev || videoInputs[0]?.deviceId || '');
      setSelectedMic((prev) => prev || audioInputs[0]?.deviceId || '');
      setSelectedSpeaker((prev) => prev || audioOutputs[0]?.deviceId || '');
    } catch {
      // Ignore enumerateDevices restrictions
    }
  }, []);

  const initPreviewMedia = useCallback(
    async (camId?: string, micId?: string, quality: VideoQualityPreset = '1080p') => {
      stopActiveStream();
      setHardwareNotice(null);

      const acquired = await acquireHighFidelityMedia({
        quality,
        videoDeviceId: camId,
        audioDeviceId: micId,
        exactDevices: Boolean(camId || micId),
      });

      streamRef.current = acquired.stream;
      setPreviewStream(acquired.stream);
      setHasCameraTrack(acquired.hasCamera);
      setHasMicTrack(acquired.hasMic);
      setStreamTelemetry(readVideoTrackTelemetry(acquired.stream));

      if (!acquired.hasCamera) {
        setVideoEnabled(false);
        if (!acquired.hasMic) {
          setAudioEnabled(false);
        }
        setHardwareNotice(
          typeof window !== 'undefined' && window.isSecureContext === false
            ? 'Camera and microphone access require an HTTPS connection.'
            : acquired.hasMic
            ? 'No camera detected — joining in audio-only mode.'
            : 'Camera and microphone unavailable — joining in observer mode.'
        );
      }

      await refreshDevices();
    },
    [refreshDevices, stopActiveStream]
  );

  // Acquire initial Full HD media on mount and release on unmount
  useEffect(() => {
    void initPreviewMedia(undefined, undefined, '1080p');
    return () => {
      stopActiveStream();
    };
  }, [initPreviewMedia, stopActiveStream]);

  // Attach preview stream to <video> and refresh actual resolution/FPS telemetry
  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    el.srcObject = previewStream;
    setStreamTelemetry(readVideoTrackTelemetry(previewStream));
    if (previewStream) {
      void el.play().catch(() => undefined);
    }
  }, [previewStream, videoEnabled]);

  const handleQualityChange = async (nextQuality: VideoQualityPreset) => {
    if (nextQuality === videoQuality || switchingQuality) return;
    setVideoQuality(nextQuality);

    if (!hasCameraTrack || !previewStream) return;
    setSwitchingQuality(true);
    try {
      const applied = await applyQualityToCameraTrack(previewStream, nextQuality);
      if (applied) {
        setStreamTelemetry(readVideoTrackTelemetry(previewStream));
      } else {
        await initPreviewMedia(
          selectedCamera || undefined,
          selectedMic || undefined,
          nextQuality
        );
      }
    } finally {
      setSwitchingQuality(false);
    }
  };

  // Apply mute/camera toggles to active preview tracks
  useEffect(() => {
    if (!previewStream) return;
    previewStream.getAudioTracks().forEach((track) => {
      track.enabled = audioEnabled;
    });
  }, [previewStream, audioEnabled]);

  useEffect(() => {
    if (!previewStream) return;
    previewStream.getVideoTracks().forEach((track) => {
      track.enabled = videoEnabled;
    });
  }, [previewStream, videoEnabled]);

  const handleDeviceChange = (kind: 'camera' | 'mic', deviceId: string) => {
    if (kind === 'camera') {
      setSelectedCamera(deviceId);
      void initPreviewMedia(deviceId, selectedMic || undefined, videoQuality);
    } else {
      setSelectedMic(deviceId);
      void initPreviewMedia(selectedCamera || undefined, deviceId, videoQuality);
    }
  };

  const lobbyHash = fragmentKey ? `#k=${encodeURIComponent(fragmentKey)}` : '';
  const lobbyNextPath = `/room/${encodeURIComponent(roomCode)}/lobby${lobbyHash}`;

  const handleJoinStudio = async (e: React.FormEvent) => {
    e.preventDefault();
    setJoinError(null);

    if (!isAuthenticated) {
      navigate(`/login?next=${encodeURIComponent(lobbyNextPath)}`);
      return;
    }

    const isKnownHost = getRoomRole(roomCode) === 'host';
    if (roomInfo?.hasPassword && !isKnownHost && !password.trim()) {
      setJoinError('Enter the room password to verify entry.');
      return;
    }

    setJoining(true);
    try {
      const verification = await api.verifyRoom(
        roomCode,
        password.trim() || undefined
      );

      saveRoomSession(roomCode, {
        roomToken: verification.roomToken,
        role: verification.role,
        waitingApproval: verification.waitingApproval,
        audioEnabled: audioEnabled && hasMicTrack,
        videoEnabled: videoEnabled && hasCameraTrack,
        videoQuality,
        audioDeviceId: selectedMic || undefined,
        videoDeviceId: selectedCamera || undefined,
        speakerDeviceId: selectedSpeaker || undefined,
        e2eePassphrase: e2eePassphrase.trim(),
      });

      stopActiveStream();

      const navState: LobbyJoinState = {
        audioEnabled: audioEnabled && hasMicTrack,
        videoEnabled: videoEnabled && hasCameraTrack,
        audioDeviceId: selectedMic || undefined,
        videoDeviceId: selectedCamera || undefined,
        passphrase: e2eePassphrase.trim(),
        waitingApproval: verification.waitingApproval,
      };

      navigate(`/room/${encodeURIComponent(roomCode)}${lobbyHash}`, { state: navState });
    } catch (err) {
      setJoinError(
        err instanceof ApiError
          ? err.message
          : 'Could not verify room access. Check your password and try again.'
      );
    } finally {
      setJoining(false);
    }
  };

  const displayName = user?.name || 'Studio Guest';
  const showLiveCamera = hasCameraTrack && videoEnabled && Boolean(previewStream);

  return (
    <div className="min-h-screen bg-[#F6F3EC] text-[#1C1917] studio-grid-bg flex flex-col">
      {/* Top Architectural Header */}
      <header className="w-full border-b border-[#DDD6C7] bg-[#F6F3EC]/90 backdrop-blur-md">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <Link
              to={isAuthenticated ? '/dashboard' : '/'}
              className="inline-flex items-center gap-2 text-sm font-medium text-[#57534E] hover:text-[#1C1917] transition-colors"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>{isAuthenticated ? 'Dashboard' : 'Cadence'}</span>
            </Link>
            <span className="text-[#C9BFA9]">/</span>
            <span className="font-mono text-xs uppercase tracking-wider px-2.5 py-1 rounded-md bg-[#EFEAE0] border border-[#DDD6C7] text-[#1C1917]">
              {roomCode || 'ROOM'}
            </span>
          </div>

          <div className="flex items-center gap-2.5 text-xs font-mono text-[#3D6B59]">
            <ShieldCheck className="w-4 h-4" />
            <span className="hidden sm:inline">Ready Room · AES-256-GCM</span>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-8 sm:py-12 flex items-center">
        {roomLoading ? (
          <div className="w-full max-w-xl mx-auto p-8 rounded-2xl bg-[#EFEAE0] border border-[#DDD6C7] text-center space-y-3 shadow-card">
            <div className="w-8 h-8 mx-auto rounded-full border-2 border-[#D14D28] border-t-transparent animate-spin" />
            <p className="font-serif text-lg text-[#1C1917]">Preparing your studio...</p>
            <p className="text-xs font-mono text-[#78716C]">
              Fetching room telemetry for {roomCode}
            </p>
          </div>
        ) : roomError || !roomInfo ? (
          <div className="w-full max-w-lg mx-auto p-8 rounded-2xl bg-[#EFEAE0] border border-[#DDD6C7] shadow-card space-y-5">
            <div className="w-11 h-11 rounded-xl bg-[#F8E3DC] border border-[#E6B8A8] flex items-center justify-center text-[#D14D28]">
              <AlertCircle className="w-6 h-6" />
            </div>
            <div>
              <h1 className="font-serif text-2xl font-semibold text-[#1C1917]">
                Room Unavailable
              </h1>
              <p className="mt-2 text-sm text-[#57534E] leading-relaxed">
                {roomError || 'This room could not be found.'}
              </p>
            </div>
            <div className="flex items-center gap-3">
              <Link
                to="/dashboard"
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#1C1917] text-[#F6F3EC] text-sm font-medium shadow-tactile-ink tactile-btn"
              >
                <ArrowLeft className="w-4 h-4" />
                <span>Return to Dashboard</span>
              </Link>
            </div>
          </div>
        ) : (
          <div className="w-full grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
            {/* LEFT: 3D Cinema-Monitor Camera Preview & Hardware Strip */}
            <section className="lg:col-span-7 space-y-4">
              <div
                className="perspective-1000"
                onMouseMove={handleMonitorMove}
                onMouseLeave={handleMonitorLeave}
              >
                <motion.div
                  style={{ rotateX, rotateY }}
                  className="relative rounded-3xl p-3 sm:p-4 bg-[#1C1917] border-2 border-[#2F2A25] shadow-[0_28px_60px_-20px_rgba(28,25,23,0.42),inset_0_1px_0_rgba(255,255,255,0.08)]"
                >
                  {/* Physical Monitor Top Bezel Telemetry */}
                  <div className="flex items-center justify-between gap-2 px-2 pb-2.5 text-[11px] font-mono text-[#A89F95]">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className={`w-2 h-2 rounded-full shrink-0 ${
                          showLiveCamera
                            ? 'bg-[#4F8A70] shadow-[0_0_8px_rgba(79,138,112,0.9)]'
                            : 'bg-[#C88A2B]'
                        }`}
                      />
                      <span className="truncate">
                        {showLiveCamera ? 'MONITOR · LIVE PREVIEW' : 'MONITOR · STANDBY'}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {showLiveCamera && streamTelemetry && (
                        <span
                          className="px-2 py-0.5 rounded bg-[#202F28] border border-[#385B4B] text-[#8ACBB0] text-[10px]"
                          title="Actual live camera capture resolution and frame rate"
                        >
                          {streamTelemetry.formatted}
                        </span>
                      )}
                      <span>{roomCode}</span>
                    </div>
                  </div>

                  {/* Viewport Frame (100% pure un-tinted 16:9 <video> rendering) */}
                  <div className="relative aspect-video w-full rounded-2xl overflow-hidden bg-[#100E0C] border border-[#2C2723]">
                    <video
                      ref={videoRef}
                      autoPlay
                      playsInline
                      muted
                      onLoadedMetadata={() =>
                        setStreamTelemetry(readVideoTrackTelemetry(previewStream))
                      }
                      className={`w-full h-full object-contain bg-[#100E0C] -scale-x-100 ${
                        showLiveCamera ? 'opacity-100' : 'opacity-0 pointer-events-none'
                      }`}
                    />

                    {/* Warm Editorial Monogram Fallback when Camera is Off or Missing */}
                    {!showLiveCamera && (
                      <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center bg-[radial-gradient(circle_at_50%_30%,#2A2520_0%,#151311_80%)]">
                        <div className="w-24 h-24 rounded-full bg-gradient-to-br from-[#3E352E] to-[#241F1B] border border-[#54493F] shadow-[inset_0_1px_1px_rgba(255,255,255,0.14),0_16px_32px_rgba(0,0,0,0.45)] flex items-center justify-center font-serif text-3xl text-[#F4EFE6]">
                          {getInitials(displayName)}
                        </div>
                        <p className="mt-4 font-serif text-lg text-[#F4EFE6]">
                          {displayName}
                        </p>
                        <p className="mt-1 text-xs font-mono text-[#A89F95] max-w-sm">
                          {hardwareNotice || 'Camera is turned off — preview paused'}
                        </p>
                      </div>
                    )}

                    {/* Live Acoustic Waveform Overlay inside Monitor */}
                    <div className="absolute bottom-3 left-3 right-3 flex items-center justify-between gap-3 px-3.5 py-2 rounded-xl bg-[#141210]/85 border border-[#322C27] backdrop-blur-md">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <Radio
                          className={`w-3.5 h-3.5 shrink-0 ${
                            audioEnabled && hasMicTrack
                              ? 'text-[#4F8A70]'
                              : 'text-[#8C8379]'
                          }`}
                        />
                        <span className="text-xs font-mono text-[#E6DFD4] truncate">
                          {audioEnabled && hasMicTrack
                            ? 'Mic live'
                            : hasMicTrack
                            ? 'Mic muted'
                            : 'Observer audio mode'}
                        </span>
                      </div>
                      <AudioVisualizer
                        stream={previewStream}
                        enabled={audioEnabled && hasMicTrack}
                        barCount={14}
                        variant="broadcast-dark"
                        compact
                      />
                    </div>
                  </div>

                  {/* Hardware Media Toggle Strip */}
                  <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2 px-1">
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => hasMicTrack && setAudioEnabled((v) => !v)}
                        disabled={!hasMicTrack}
                        className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border text-xs font-medium transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                          audioEnabled && hasMicTrack
                            ? 'bg-[#28231F] hover:bg-[#322C27] border-[#423A33] text-[#F4EFE6]'
                            : 'bg-[#D14D28] hover:bg-[#DF5B36] border-[#E56D4A] text-[#FAF7F2]'
                        }`}
                      >
                        {audioEnabled && hasMicTrack ? (
                          <Mic className="w-4 h-4 text-[#5CA382]" />
                        ) : (
                          <MicOff className="w-4 h-4" />
                        )}
                        <span>{audioEnabled && hasMicTrack ? 'Mic On' : 'Mic Off'}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => hasCameraTrack && setVideoEnabled((v) => !v)}
                        disabled={!hasCameraTrack}
                        className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border text-xs font-medium transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                          videoEnabled && hasCameraTrack
                            ? 'bg-[#28231F] hover:bg-[#322C27] border-[#423A33] text-[#F4EFE6]'
                            : 'bg-[#D14D28] hover:bg-[#DF5B36] border-[#E56D4A] text-[#FAF7F2]'
                        }`}
                      >
                        {videoEnabled && hasCameraTrack ? (
                          <Video className="w-4 h-4 text-[#5CA382]" />
                        ) : (
                          <VideoOff className="w-4 h-4" />
                        )}
                        <span>{videoEnabled && hasCameraTrack ? 'Cam On' : 'Cam Off'}</span>
                      </button>
                    </div>

                    <div className="flex items-center gap-2">
                      {/* Camera Quality Selector Pills */}
                      <div
                        className="inline-flex items-center p-0.5 rounded-xl bg-[#141210] border border-[#322C27]"
                        role="group"
                        aria-label="Camera capture quality"
                      >
                        {(['1080p', '720p', '480p'] as VideoQualityPreset[]).map((preset) => {
                          const active = videoQuality === preset;
                          return (
                            <button
                              key={preset}
                              type="button"
                              disabled={switchingQuality}
                              onClick={() => void handleQualityChange(preset)}
                              title={`Capture at ${VIDEO_QUALITY_PROFILES[preset].label}`}
                              className={`px-2 py-1 rounded-lg text-[11px] font-mono transition-colors cursor-pointer disabled:opacity-50 ${
                                active
                                  ? 'bg-[#4F8A70] text-[#FAF7F2] font-semibold'
                                  : 'text-[#A89F95] hover:text-[#F4EFE6]'
                              }`}
                            >
                              {preset}
                            </button>
                          );
                        })}
                      </div>

                      <button
                        type="button"
                        onClick={() => setShowDevices((v) => !v)}
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#25211D] hover:bg-[#2F2A25] border border-[#3A332D] text-xs font-mono text-[#D6CEC2] transition-colors cursor-pointer"
                      >
                        <Sliders className="w-3.5 h-3.5" />
                        <span>Devices</span>
                      </button>
                    </div>
                  </div>
                </motion.div>
              </div>

              {/* HTTPS Secure-Context Notice or Audio/Observer Notice */}
              {isInsecureContext ? (
                <div
                  role="status"
                  className="flex items-start gap-3 px-4 py-3.5 rounded-xl bg-[#F5EBD8] border border-[#D8B97F] text-xs text-[#5A3F13] leading-relaxed"
                >
                  <Lock className="w-4 h-4 text-[#B07319] shrink-0 mt-0.5" />
                  <span>
                    <strong className="text-[#2E1F08]">
                      HTTPS required for camera &amp; microphone:
                    </strong>{' '}
                    Modern browsers only allow camera and mic access over a secure{' '}
                    <code className="px-1 py-0.5 rounded bg-[#EBD9B7] text-[#2E1F08]">
                      https://
                    </code>{' '}
                    connection (or <code className="px-1 py-0.5 rounded bg-[#EBD9B7] text-[#2E1F08]">localhost</code>). Open this studio over HTTPS to broadcast audio/video, or join now in observer mode.
                  </span>
                </div>
              ) : hardwareNotice ? (
                <div className="flex items-center gap-3 px-4 py-3 rounded-xl bg-[#EFEAE0] border border-[#DDD6C7] text-xs text-[#57534E]">
                  <Camera className="w-4 h-4 text-[#C88A2B] shrink-0" />
                  <span>
                    <strong className="text-[#1C1917]">Audio &amp; observer mode:</strong>{' '}
                    {hardwareNotice} You can still collaborate on the whiteboard, chat,
                    share files, and watch live streams.
                  </span>
                </div>
              ) : null}

              {/* Device Selector Panel */}
              {showDevices && (
                <motion.div
                  initial={{ opacity: 0, y: -6 }}
                  animate={{ opacity: 1, y: 0 }}
                  className="p-4 rounded-2xl bg-[#EFEAE0] border border-[#DDD6C7] grid grid-cols-1 sm:grid-cols-3 gap-3 shadow-card"
                >
                  <label className="space-y-1.5 text-xs">
                    <span className="flex items-center gap-1.5 font-mono text-[#57534E]">
                      <Camera className="w-3.5 h-3.5" /> Camera
                    </span>
                    <select
                      value={selectedCamera}
                      onChange={(e) => handleDeviceChange('camera', e.target.value)}
                      disabled={cameras.length === 0}
                      className="w-full px-2.5 py-2 rounded-lg bg-[#F6F3EC] border border-[#C9BFA9] text-[#1C1917] text-xs focus:outline-none focus:border-[#D14D28]"
                    >
                      {cameras.length === 0 ? (
                        <option value="">No camera detected</option>
                      ) : (
                        cameras.map((cam) => (
                          <option key={cam.deviceId} value={cam.deviceId}>
                            {cam.label}
                          </option>
                        ))
                      )}
                    </select>
                  </label>

                  <label className="space-y-1.5 text-xs">
                    <span className="flex items-center gap-1.5 font-mono text-[#57534E]">
                      <Mic className="w-3.5 h-3.5" /> Microphone
                    </span>
                    <select
                      value={selectedMic}
                      onChange={(e) => handleDeviceChange('mic', e.target.value)}
                      disabled={mics.length === 0}
                      className="w-full px-2.5 py-2 rounded-lg bg-[#F6F3EC] border border-[#C9BFA9] text-[#1C1917] text-xs focus:outline-none focus:border-[#D14D28]"
                    >
                      {mics.length === 0 ? (
                        <option value="">No microphone detected</option>
                      ) : (
                        mics.map((mic) => (
                          <option key={mic.deviceId} value={mic.deviceId}>
                            {mic.label}
                          </option>
                        ))
                      )}
                    </select>
                  </label>

                  <label className="space-y-1.5 text-xs">
                    <span className="flex items-center gap-1.5 font-mono text-[#57534E]">
                      <Volume2 className="w-3.5 h-3.5" /> Speaker
                    </span>
                    <select
                      value={selectedSpeaker}
                      onChange={(e) => setSelectedSpeaker(e.target.value)}
                      disabled={speakers.length === 0}
                      className="w-full px-2.5 py-2 rounded-lg bg-[#F6F3EC] border border-[#C9BFA9] text-[#1C1917] text-xs focus:outline-none focus:border-[#D14D28]"
                    >
                      {speakers.length === 0 ? (
                        <option value="">System default</option>
                      ) : (
                        speakers.map((spk) => (
                          <option key={spk.deviceId} value={spk.deviceId}>
                            {spk.label}
                          </option>
                        ))
                      )}
                    </select>
                  </label>
                </motion.div>
              )}
            </section>

            {/* RIGHT: Editorial Studio Entry Card */}
            <section className="lg:col-span-5">
              <div className="p-6 sm:p-7 rounded-3xl bg-[#EFEAE0] border border-[#DDD6C7] shadow-card space-y-6">
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-mono border ${
                        roomInfo.isActive
                          ? 'bg-[#E1ECE7] border-[#B6D3C5] text-[#2F5B48]'
                          : 'bg-[#F8E3DC] border-[#E6B8A8] text-[#A83718]'
                      }`}
                    >
                      <span
                        className={`w-1.5 h-1.5 rounded-full ${
                          roomInfo.isActive ? 'bg-[#3D6B59]' : 'bg-[#D14D28]'
                        }`}
                      />
                      {roomInfo.isActive ? 'Studio Active' : 'Session Ended'}
                    </span>

                    {roomInfo.waitingRoomEnabled && (
                      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-mono bg-[#F5EBD8] border border-[#DFCA9F] text-[#8A5D18]">
                        <Clock className="w-3 h-3" />
                        Waiting Room
                      </span>
                    )}
                  </div>

                  <h1 className="font-serif text-2xl sm:text-3xl font-semibold tracking-tight text-[#1C1917]">
                    {roomInfo.title}
                  </h1>

                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[#57534E]">
                    <span>
                      Hosted by <strong className="text-[#1C1917]">{roomInfo.hostName}</strong>
                    </span>
                    <span className="inline-flex items-center gap-1 font-mono">
                      <Users className="w-3.5 h-3.5" />
                      {roomInfo.participantCount} in room
                    </span>
                  </div>
                </div>

                {!roomInfo.isActive ? (
                  <div className="p-4 rounded-2xl bg-[#F6F3EC] border border-[#DDD6C7] space-y-3">
                    <p className="text-sm text-[#57534E]">
                      This studio meeting has already been concluded by the host.
                    </p>
                    <Link
                      to="/dashboard"
                      className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#1C1917] text-[#F6F3EC] text-sm font-medium shadow-tactile-ink tactile-btn"
                    >
                      <span>Create a New Room</span>
                      <ArrowRight className="w-4 h-4" />
                    </Link>
                  </div>
                ) : !authLoading && !isAuthenticated ? (
                  <div className="p-5 rounded-2xl bg-[#F6F3EC] border border-[#DDD6C7] space-y-4">
                    <p className="text-sm text-[#57534E] leading-relaxed">
                      Sign in with your Cadence account to verify access and join{' '}
                      <strong className="text-[#1C1917]">{roomInfo.title}</strong>.
                    </p>
                    <div className="flex flex-col sm:flex-row gap-2.5">
                      <Link
                        to={`/login?next=${encodeURIComponent(lobbyNextPath)}`}
                        className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-[#D14D28] hover:bg-[#BA411F] text-[#FAF7F2] text-sm font-semibold shadow-tactile-accent tactile-btn"
                      >
                        <span>Sign In to Join</span>
                        <ArrowRight className="w-4 h-4" />
                      </Link>
                      <Link
                        to={`/register?next=${encodeURIComponent(lobbyNextPath)}`}
                        className="inline-flex items-center justify-center px-4 py-3 rounded-xl bg-[#EFEAE0] hover:bg-[#E6DFD1] border border-[#C9BFA9] text-[#1C1917] text-sm font-medium tactile-btn"
                      >
                        Create Account
                      </Link>
                    </div>
                  </div>
                ) : (
                  <form onSubmit={handleJoinStudio} className="space-y-4">
                    {/* Room Password Field (when password protected) */}
                    {roomInfo.hasPassword && (
                      <div className="space-y-1.5">
                        <label
                          htmlFor="lobby-room-password"
                          className="flex items-center gap-1.5 text-xs font-semibold text-[#1C1917]"
                        >
                          <Lock className="w-3.5 h-3.5 text-[#D14D28]" />
                          <span>Room Password Required</span>
                        </label>
                        <input
                          id="lobby-room-password"
                          type="password"
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          placeholder={
                            getRoomRole(roomCode) === 'host'
                              ? 'Optional for room host (or enter password)'
                              : 'Enter studio room password'
                          }
                          autoComplete="off"
                          required={getRoomRole(roomCode) !== 'host'}
                          className="w-full px-3.5 py-2.5 rounded-xl bg-[#F6F3EC] border border-[#C9BFA9] focus:border-[#D14D28] focus:outline-none text-sm text-[#1C1917] placeholder:text-[#78716C]"
                        />
                      </div>
                    )}

                    {/* Optional Shared E2EE Passphrase */}
                    <div className="p-3.5 rounded-2xl bg-[#F6F3EC] border border-[#DDD6C7] space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 text-xs font-medium text-[#1C1917]">
                          <ShieldCheck className="w-4 h-4 text-[#3D6B59]" />
                          <span>Client-Side E2EE Key</span>
                        </div>
                        <button
                          type="button"
                          onClick={() => setShowE2eeInput((v) => !v)}
                          className="text-[11px] font-mono text-[#D14D28] hover:underline cursor-pointer"
                        >
                          {showE2eeInput ? 'Hide passphrase' : '+ Custom passphrase'}
                        </button>
                      </div>

                      {keyBundle && (
                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between text-[11px] font-mono text-[#57534E]">
                            <span>Safety Fingerprint:</span>
                            <span className="text-[#1C1917] font-semibold">
                              {keyBundle.fingerprint}
                            </span>
                          </div>
                          <p className="text-[11px] text-[#57534E] leading-relaxed">
                            {keyBundle.keySource === 'fragment+passphrase'
                              ? 'Chat uses AES-256-GCM derived from the invite #k= key and your custom passphrase.'
                              : keyBundle.keySource === 'fragment'
                                ? 'Chat uses AES-256-GCM derived from the zero-knowledge invite #k= key.'
                                : keyBundle.keySource === 'passphrase'
                                  ? 'Chat uses AES-256-GCM derived from your custom shared passphrase.'
                                  : 'Chat uses AES-256-GCM with a room-code fallback key. Set a custom passphrase for stronger privacy.'}
                          </p>
                        </div>
                      )}

                      {showE2eeInput && (
                        <div className="pt-1 space-y-1">
                          <label
                            htmlFor="lobby-e2ee-passphrase"
                            className="flex items-center gap-1.5 text-[11px] text-[#57534E]"
                          >
                            <KeyRound className="w-3 h-3 text-[#C88A2B]" />
                            <span>Optional shared chat passphrase (never sent to server)</span>
                          </label>
                          <input
                            id="lobby-e2ee-passphrase"
                            type="password"
                            value={e2eePassphrase}
                            onChange={(e) => setE2eePassphrase(e.target.value)}
                            placeholder="Shared secret for zero-knowledge chat"
                            className="w-full px-3 py-2 rounded-lg bg-[#EFEAE0] border border-[#C9BFA9] focus:border-[#3D6B59] focus:outline-none text-xs text-[#1C1917]"
                          />
                        </div>
                      )}
                    </div>

                    {joinError && (
                      <div
                        role="alert"
                        className="flex items-start gap-2 px-3.5 py-2.5 rounded-xl bg-[#F8E3DC] border border-[#E2A997] text-xs text-[#9E2F14]"
                      >
                        <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                        <span>{joinError}</span>
                      </div>
                    )}

                    <button
                      type="submit"
                      disabled={joining}
                      className="w-full inline-flex items-center justify-center gap-2 px-5 py-3.5 rounded-xl bg-[#D14D28] hover:bg-[#BA411F] disabled:opacity-60 text-[#FAF7F2] text-sm font-semibold shadow-tactile-accent tactile-btn cursor-pointer"
                    >
                      {joining ? (
                        <>
                          <span className="w-4 h-4 rounded-full border-2 border-[#FAF7F2] border-t-transparent animate-spin" />
                          <span>Verifying Studio Access...</span>
                        </>
                      ) : (
                        <>
                          <CheckCircle2 className="w-4 h-4" />
                          <span>Enter Studio Room</span>
                          <ArrowRight className="w-4 h-4" />
                        </>
                      )}
                    </button>

                    <p className="text-[11px] text-center text-[#78716C] font-mono">
                      Joining as <span className="text-[#1C1917]">{displayName}</span>
                    </p>
                  </form>
                )}
              </div>
            </section>
          </div>
        )}
      </main>
    </div>
  );
}

export default LobbyPage;
