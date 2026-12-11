import React, { useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import {
  Crop,
  Crown,
  FlipHorizontal2,
  Lock,
  Maximize2,
  Mic,
  MicOff,
  Minimize2,
  MonitorUp,
  Scan,
  VideoOff,
  WifiOff,
} from 'lucide-react';
import type { PeerConnectionHealth } from '../../lib/webrtc';
import { useAudioLevel } from './AudioVisualizer';

export interface VideoTileParticipant {
  socketId: string;
  userId: string | number;
  name: string;
  avatarUrl?: string | null;
  role: 'host' | 'participant';
  audioEnabled: boolean;
  videoEnabled: boolean;
  screenSharing: boolean;
  serverMuted?: boolean;
  serverCameraDisabled?: boolean;
  cameraStreamId?: string | null;
  screenStreamId?: string | null;
  isLocal?: boolean;
}

export type VideoFeedKind = 'camera' | 'screen';

interface VideoTileProps {
  feedId: string;
  feedKind: VideoFeedKind;
  participant: VideoTileParticipant;
  stream: MediaStream | null;
  isSpotlight?: boolean;
  isCompact?: boolean;
  isFocused?: boolean;
  isHost?: boolean;
  speakerDeviceId?: string;
  connectionHealth?: PeerConnectionHealth;
  onSelectFeed?: (feedId: string) => void;
  onToggleFocus?: (feedId: string) => void;
  onHostSetServerMute?: (socketId: string, muted: boolean) => void;
  onHostSetServerCamera?: (socketId: string, disabled: boolean) => void;
  onHostDisableCamera?: (socketId: string) => void;
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'CD';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

const CERAMIC_TONES = [
  'from-[#3B332C] to-[#26211D] text-[#F4EFE6] border-[#51463C]',
  'from-[#35463E] to-[#222E28] text-[#E9F2EC] border-[#4E6B5D]',
  'from-[#4B342B] to-[#30201A] text-[#FCEBE4] border-[#734A3B]',
  'from-[#463D2B] to-[#2D271B] text-[#F7EFDC] border-[#6A5A3E]',
  'from-[#363742] to-[#22232B] text-[#ECEEF6] border-[#525466]',
];

function getToneForName(name: string): string {
  let hash = 0;
  for (let i = 0; i < name.length; i += 1) {
    hash = (hash * 31 + name.charCodeAt(i)) | 0;
  }
  return CERAMIC_TONES[Math.abs(hash) % CERAMIC_TONES.length];
}

export const VideoTile: React.FC<VideoTileProps> = ({
  feedId,
  feedKind,
  participant,
  stream,
  isSpotlight = false,
  isCompact = false,
  isFocused = false,
  isHost = false,
  speakerDeviceId,
  connectionHealth,
  onSelectFeed,
  onToggleFocus,
  onHostSetServerMute,
  onHostSetServerCamera,
  onHostDisableCamera,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [mirrored, setMirrored] = useState(Boolean(participant.isLocal));
  // Fit/Fill mode: Spotlight and Screen Shares default to 'contain' (zero crop/zoom pixelation)
  const [userFitOverride, setUserFitOverride] = useState<'contain' | 'cover' | null>(null);
  const isScreenFeed = feedKind === 'screen';
  const effectiveFitMode: 'contain' | 'cover' = isScreenFeed
    ? 'contain'
    : userFitOverride ?? (isSpotlight ? 'contain' : 'cover');

  const isServerMuted = Boolean(participant.serverMuted);
  const isCamLocked = Boolean(participant.serverCameraDisabled);
  const canHostModerate =
    isHost && !participant.isLocal && participant.role !== 'host' && !isScreenFeed;

  // Only show acoustic speaking ring on the participant's camera/voice tile
  const { level, isSpeaking } = useAudioLevel(
    stream,
    !isScreenFeed && participant.audioEnabled && !isServerMuted
  );

  const hasLiveVideoTrack = Boolean(
    stream &&
      stream
        .getVideoTracks()
        .some((track) => track.readyState === 'live' && track.enabled)
  );
  const showVideo =
    (isScreenFeed || (participant.videoEnabled && !isCamLocked)) && hasLiveVideoTrack;

  useEffect(() => {
    const videoEl = videoRef.current;
    if (!videoEl) return;

    if (stream && videoEl.srcObject !== stream) {
      videoEl.srcObject = stream;
    } else if (!stream) {
      videoEl.srcObject = null;
    }

    if (stream) {
      const playPromise = videoEl.play();
      if (playPromise && typeof playPromise.catch === 'function') {
        playPromise.catch(() => undefined);
      }
    }
  }, [stream, showVideo]);

  useEffect(() => {
    const videoEl = videoRef.current as
      | (HTMLVideoElement & { setSinkId?: (id: string) => Promise<void> })
      | null;
    if (!videoEl || participant.isLocal || !speakerDeviceId || !videoEl.setSinkId) {
      return;
    }
    void videoEl.setSinkId(speakerDeviceId).catch(() => undefined);
  }, [speakerDeviceId, participant.isLocal]);

  const shouldMirror =
    Boolean(participant.isLocal) && mirrored && !isScreenFeed;
  const initials = getInitials(participant.name);
  const ceramicTone = getToneForName(participant.name);
  const isUnstable =
    connectionHealth === 'disconnected' || connectionHealth === 'failed';

  const displayLabel = isScreenFeed
    ? participant.isLocal
      ? 'Your Screen'
      : `${participant.name}'s Screen`
    : participant.isLocal
    ? `${participant.name} (You)`
    : participant.name;

  const handleTileClick = () => {
    if (onSelectFeed) {
      onSelectFeed(feedId);
    }
  };

  return (
    <motion.div
      layout
      transition={{ type: 'spring', stiffness: 320, damping: 32 }}
      onClick={handleTileClick}
      role={onSelectFeed ? 'button' : undefined}
      tabIndex={onSelectFeed ? 0 : undefined}
      onKeyDown={
        onSelectFeed
          ? (e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onSelectFeed(feedId);
              }
            }
          : undefined
      }
      aria-label={`Focus ${displayLabel}`}
      className={`group relative w-full h-full overflow-hidden rounded-2xl select-none transition-all duration-200 ${
        onSelectFeed ? 'cursor-pointer' : ''
      } ${
        isScreenFeed ? 'bg-[#100E0C]' : 'bg-[#1F1C19]'
      } ${
        isSpeaking
          ? 'ring-2 ring-[#4F8A70] shadow-[0_0_0_4px_rgba(79,138,112,0.16)]'
          : isScreenFeed
          ? 'border border-[#4B2B21] hover:border-[#D14D28]/70 shadow-[0_12px_32px_-16px_rgba(0,0,0,0.8)]'
          : 'border border-[#2C2723] hover:border-[#494038] shadow-[0_12px_32px_-16px_rgba(0,0,0,0.75)]'
      }`}
    >
      {/* Video Element (100% true-to-life untouched video rendering, always mounted for audio) */}
      <video
        ref={videoRef}
        autoPlay
        playsInline
        muted={Boolean(participant.isLocal)}
        className={`w-full h-full ${
          effectiveFitMode === 'contain'
            ? 'object-contain bg-[#100E0C]'
            : 'object-cover bg-[#100E0C]'
        } ${showVideo ? 'opacity-100' : 'opacity-0 pointer-events-none'} ${
          shouldMirror ? '-scale-x-100' : ''
        }`}
      />

      {/* Fallback Surface: Screen Connecting OR Ceramic Camera Monogram */}
      {!showVideo && (
        <div className="absolute inset-0 flex flex-col items-center justify-center bg-[radial-gradient(circle_at_50%_35%,#2A2521_0%,#191614_78%)] p-4">
          {isScreenFeed ? (
            <div className="flex flex-col items-center gap-2 text-center">
              <div className="w-12 h-12 rounded-2xl bg-[#2A1D19] border border-[#5B3124] flex items-center justify-center text-[#E56A46]">
                <MonitorUp className="w-6 h-6 animate-pulse" />
              </div>
              {!isCompact && (
                <p className="text-xs font-mono text-[#B8AFA4]">
                  Connecting screen stream...
                </p>
              )}
            </div>
          ) : (
            <>
              <div className="relative flex items-center justify-center">
                {isSpeaking && (
                  <span
                    className="absolute inset-0 rounded-full border-2 border-[#4F8A70]/70 animate-ping"
                    style={{ animationDuration: '1.6s' }}
                  />
                )}
                <div
                  className={`relative flex items-center justify-center rounded-full bg-gradient-to-br border shadow-[inset_0_1px_1px_rgba(255,255,255,0.12),0_12px_24px_rgba(0,0,0,0.4)] font-serif tracking-tight ${ceramicTone} ${
                    isCompact
                      ? 'w-12 h-12 text-base'
                      : isSpotlight
                      ? 'w-28 h-28 text-4xl'
                      : 'w-20 h-20 text-2xl'
                  }`}
                  style={{
                    transform: isSpeaking
                      ? `scale(${(1 + level * 0.08).toFixed(3)})`
                      : 'scale(1)',
                    transition: 'transform 120ms ease-out',
                  }}
                >
                  {initials}
                </div>
              </div>
              {!isCompact && (
                <div className="mt-3 flex items-center gap-1.5 text-xs text-[#9C9288] font-mono">
                  <VideoOff className="w-3.5 h-3.5 text-[#7D746B]" />
                  <span>Camera off</span>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* Top Left Badges: Screen LIVE Badge / Camera Presenting Pill / Moderation Locks / Reconnecting */}
      <div className="absolute top-2.5 left-2.5 flex flex-wrap items-center gap-1.5 z-10 max-w-[70%]">
        {isScreenFeed ? (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#D14D28] text-[#FAF7F2] text-[10px] font-mono font-semibold tracking-wider uppercase shadow-md">
            <span className="w-1.5 h-1.5 rounded-full bg-[#FAF7F2] animate-pulse" />
            <span>LIVE</span>
          </span>
        ) : participant.screenSharing ? (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#241B18]/90 border border-[#6E3929] text-[#F2A791] text-[10px] font-mono backdrop-blur-sm">
            <MonitorUp className="w-3 h-3 text-[#D14D28]" />
            {!isCompact && <span>Sharing</span>}
          </span>
        ) : null}

        {!isScreenFeed && isServerMuted && (
          <span
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#3A1F18]/95 border border-[#8E3C27] text-[#FAD0C3] text-[10px] font-mono backdrop-blur-sm"
            title="Server Muted by host"
          >
            <Lock className="w-2.5 h-2.5 text-[#E56A46]" />
            <span>{isCompact ? 'Muted' : 'Server Muted'}</span>
          </span>
        )}

        {!isScreenFeed && isCamLocked && (
          <span
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#3A1F18]/95 border border-[#8E3C27] text-[#FAD0C3] text-[10px] font-mono backdrop-blur-sm"
            title="Camera locked by host"
          >
            <Lock className="w-2.5 h-2.5 text-[#E56A46]" />
            <span>{isCompact ? 'Cam Lock' : 'Cam Locked'}</span>
          </span>
        )}

        {isUnstable && (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#2C241E]/90 border border-[#C88A2B]/40 text-[#E6B566] text-[10px] font-mono">
            <WifiOff className="w-3 h-3" />
            <span>Reconnecting</span>
          </span>
        )}
      </div>

      {/* Top Right Hover Actions: Host Quick Moderation, Fit/Fill, Mirror (local camera), Spotlight Focus/Exit */}
      <div className="absolute top-2.5 right-2.5 flex items-center gap-1.5 z-10 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity duration-200">
        {canHostModerate && onHostSetServerMute && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onHostSetServerMute(participant.socketId, !isServerMuted);
            }}
            title={
              isServerMuted
                ? `Remove Server Mute for ${participant.name}`
                : `Server Mute ${participant.name}`
            }
            aria-label={
              isServerMuted
                ? `Remove Server Mute for ${participant.name}`
                : `Server Mute ${participant.name}`
            }
            className={`inline-flex items-center gap-0.5 p-1.5 rounded-lg border backdrop-blur-sm transition-colors cursor-pointer ${
              isServerMuted
                ? 'bg-[#D14D28] text-[#FAF7F2] border-[#E86D4A]'
                : 'bg-[#141210]/85 hover:bg-[#3A211A] text-[#E6DFD4] border-[#3A332D]'
            }`}
          >
            <MicOff className="w-3.5 h-3.5" />
            <Lock className="w-2.5 h-2.5" />
          </button>
        )}

        {canHostModerate && onHostSetServerCamera && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onHostSetServerCamera(participant.socketId, !isCamLocked);
            }}
            title={
              isCamLocked
                ? `Unlock camera for ${participant.name}`
                : `Lock camera off for ${participant.name}`
            }
            aria-label={
              isCamLocked
                ? `Unlock camera for ${participant.name}`
                : `Lock camera off for ${participant.name}`
            }
            className={`inline-flex items-center gap-0.5 p-1.5 rounded-lg border backdrop-blur-sm transition-colors cursor-pointer ${
              isCamLocked
                ? 'bg-[#D14D28] text-[#FAF7F2] border-[#E86D4A]'
                : 'bg-[#141210]/85 hover:bg-[#3A211A] text-[#E6DFD4] border-[#3A332D]'
            }`}
          >
            <VideoOff className="w-3.5 h-3.5" />
            <Lock className="w-2.5 h-2.5" />
          </button>
        )}

        {canHostModerate &&
          onHostDisableCamera &&
          participant.videoEnabled &&
          !isCamLocked && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onHostDisableCamera(participant.socketId);
              }}
              title={`Turn off ${participant.name}'s camera once`}
              aria-label={`Turn off ${participant.name}'s camera`}
              className="p-1.5 rounded-lg bg-[#141210]/85 hover:bg-[#3A211A] text-[#E6DFD4] border border-[#3A332D] backdrop-blur-sm transition-colors cursor-pointer"
            >
              <VideoOff className="w-3.5 h-3.5 text-[#E56A46]" />
            </button>
          )}

        {showVideo && !isScreenFeed && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setUserFitOverride(effectiveFitMode === 'contain' ? 'cover' : 'contain');
            }}
            title={
              effectiveFitMode === 'contain'
                ? 'Fill tile (crop to frame)'
                : 'Fit full HD frame (no crop)'
            }
            aria-label={
              effectiveFitMode === 'contain'
                ? 'Fill tile (crop to frame)'
                : 'Fit full HD frame (no crop)'
            }
            className={`p-1.5 rounded-lg border backdrop-blur-sm transition-colors cursor-pointer ${
              effectiveFitMode === 'contain'
                ? 'bg-[#20332B]/90 text-[#9ED3BA] border-[#4F8A70]'
                : 'bg-[#141210]/85 hover:bg-[#2A2521] text-[#E6DFD4] border-[#3A332D]'
            }`}
          >
            {effectiveFitMode === 'contain' ? (
              <Crop className="w-3.5 h-3.5" />
            ) : (
              <Scan className="w-3.5 h-3.5" />
            )}
          </button>
        )}
        {participant.isLocal && showVideo && !isScreenFeed && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setMirrored((prev) => !prev);
            }}
            title={mirrored ? 'Unmirror local preview' : 'Mirror local preview'}
            aria-label={mirrored ? 'Unmirror local preview' : 'Mirror local preview'}
            className="p-1.5 rounded-lg bg-[#141210]/85 hover:bg-[#2A2521] text-[#E6DFD4] border border-[#3A332D] backdrop-blur-sm transition-colors cursor-pointer"
          >
            <FlipHorizontal2 className="w-3.5 h-3.5" />
          </button>
        )}
        {onToggleFocus && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onToggleFocus(feedId);
            }}
            title={isFocused ? 'Return to grid view' : 'Focus on main stage'}
            aria-label={isFocused ? 'Return to grid view' : 'Focus on main stage'}
            className={`p-1.5 rounded-lg border backdrop-blur-sm transition-colors cursor-pointer ${
              isFocused
                ? 'bg-[#D14D28] text-[#FAF7F2] border-[#E46B48]'
                : 'bg-[#141210]/85 hover:bg-[#2A2521] text-[#E6DFD4] border-[#3A332D]'
            }`}
          >
            {isFocused ? (
              <Minimize2 className="w-3.5 h-3.5" />
            ) : (
              <Maximize2 className="w-3.5 h-3.5" />
            )}
          </button>
        )}
      </div>

      {/* Bottom Nameplate & Mic Status */}
      <div className="absolute bottom-2.5 left-2.5 right-2.5 flex items-center justify-between gap-2 z-10">
        <div className="flex items-center gap-1.5 min-w-0 px-2.5 py-1 rounded-lg bg-[#141210]/85 border border-[#322C27] backdrop-blur-md">
          {isScreenFeed ? (
            <MonitorUp className="w-3.5 h-3.5 text-[#E56A46] shrink-0" />
          ) : participant.role === 'host' ? (
            <Crown
              className="w-3.5 h-3.5 text-[#D89B3C] shrink-0"
              aria-label="Meeting Host"
            />
          ) : null}
          <span className="text-xs font-medium text-[#F4EFE6] truncate">
            {displayLabel}
          </span>
        </div>

        {!isScreenFeed && (
          <div
            className={`flex items-center justify-center w-7 h-7 rounded-lg border backdrop-blur-md shrink-0 transition-colors ${
              participant.audioEnabled
                ? isSpeaking
                  ? 'bg-[#4F8A70] border-[#6BA58B] text-[#FAF7F2]'
                  : 'bg-[#141210]/85 border-[#322C27] text-[#C6BEB2]'
                : 'bg-[#D14D28]/90 border-[#E56A46] text-[#FAF7F2]'
            }`}
            title={participant.audioEnabled ? 'Microphone active' : 'Microphone muted'}
          >
            {participant.audioEnabled ? (
              <Mic className="w-3.5 h-3.5" />
            ) : (
              <MicOff className="w-3.5 h-3.5" />
            )}
          </div>
        )}
      </div>
    </motion.div>
  );
};
