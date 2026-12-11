import React, { useEffect } from 'react';
import { motion } from 'framer-motion';
import {
  Lock,
  MessageSquare,
  Mic,
  MicOff,
  MonitorOff,
  MonitorUp,
  PenTool,
  PhoneOff,
  Users,
  Video,
  VideoOff,
} from 'lucide-react';

interface FloatingDockProps {
  audioEnabled: boolean;
  videoEnabled: boolean;
  serverMuted?: boolean;
  serverCameraDisabled?: boolean;
  screenSharing: boolean;
  whiteboardOpen: boolean;
  whiteboardLocked: boolean;
  chatOpen: boolean;
  participantsOpen: boolean;
  participantCount: number;
  waitingCount: number;
  unreadChatCount: number;
  isHost: boolean;
  onToggleAudio: () => void;
  onToggleVideo: () => void;
  onToggleScreenShare: () => void;
  onToggleWhiteboard: () => void;
  onToggleChat: () => void;
  onToggleParticipants: () => void;
  onLeave: () => void;
}

interface DockKeyProps {
  label: string;
  shortcut?: string;
  active?: boolean;
  danger?: boolean;
  locked?: boolean;
  accent?: 'sage' | 'vermilion' | 'ochre';
  badgeCount?: number;
  badgeTone?: 'vermilion' | 'ochre';
  subBadge?: React.ReactNode;
  onClick: () => void;
  children: React.ReactNode;
}

const DockKey: React.FC<DockKeyProps> = ({
  label,
  shortcut,
  active = false,
  danger = false,
  locked = false,
  accent = 'sage',
  badgeCount = 0,
  badgeTone = 'vermilion',
  subBadge,
  onClick,
  children,
}) => {
  const ledColor =
    accent === 'vermilion'
      ? 'bg-[#D14D28] shadow-[0_0_6px_rgba(209,77,40,0.8)]'
      : accent === 'ochre'
      ? 'bg-[#D89B3C] shadow-[0_0_6px_rgba(216,155,60,0.75)]'
      : 'bg-[#4F8A70] shadow-[0_0_6px_rgba(79,138,112,0.8)]';

  return (
    <div className="relative group flex flex-col items-center">
      {/* Tooltip */}
      <div className="pointer-events-none absolute -top-11 left-1/2 -translate-x-1/2 whitespace-nowrap px-2.5 py-1 rounded-lg bg-[#12100E] border border-[#352F29] text-[#F4EFE6] text-[11px] font-medium shadow-lg opacity-0 translate-y-1 group-hover:opacity-100 group-hover:translate-y-0 transition-all duration-150 flex items-center gap-1.5 z-30">
        <span>{label}</span>
        {shortcut && (
          <kbd className="px-1.5 py-0.5 rounded bg-[#27221E] border border-[#3E3730] text-[10px] font-mono text-[#B7AEA2]">
            {shortcut}
          </kbd>
        )}
      </div>

      <motion.button
        type="button"
        onClick={onClick}
        aria-label={label}
        aria-pressed={active}
        whileHover={{ y: -3, scale: 1.05 }}
        whileTap={{ y: 1, scale: 0.95 }}
        transition={{ type: 'spring', stiffness: 460, damping: 24 }}
        className={`relative flex items-center justify-center w-9 h-9 sm:w-12 sm:h-12 rounded-xl border transition-colors cursor-pointer ${
          danger
            ? 'bg-[#D14D28] hover:bg-[#DF5B36] text-[#FAF7F2] border-[#E56D4A] shadow-[0_3px_0_#8C2D14,0_8px_18px_rgba(209,77,40,0.35)] active:shadow-[0_1px_0_#8C2D14]'
            : locked
            ? 'bg-[#2B1B17] hover:bg-[#35201B] text-[#F1A38D] border-[#7A3828] shadow-[0_3px_0_#100E0C]'
            : active
            ? 'bg-[#2D2722] hover:bg-[#362F29] text-[#F4EFE6] border-[#4B423A] shadow-[0_3px_0_#100E0C,inset_0_1px_0_rgba(255,255,255,0.08)] active:shadow-[0_1px_0_#100E0C]'
            : 'bg-[#221E1B] hover:bg-[#2B2622] text-[#C8C0B4] border-[#332D28] shadow-[0_3px_0_#100E0C,inset_0_1px_0_rgba(255,255,255,0.05)] active:shadow-[0_1px_0_#100E0C]'
        }`}
      >
        {children}

        {badgeCount > 0 && (
          <span
            className={`absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 rounded-full text-[10px] font-mono font-semibold flex items-center justify-center border border-[#141210] ${
              badgeTone === 'ochre'
                ? 'bg-[#D89B3C] text-[#1A1510]'
                : 'bg-[#D14D28] text-[#FAF7F2]'
            }`}
          >
            {badgeCount > 99 ? '99+' : badgeCount}
          </span>
        )}

        {subBadge && (
          <span className="absolute -bottom-1 -right-1 flex items-center justify-center w-4 h-4 rounded-full bg-[#181512] border border-[#3E3730] text-[#D89B3C]">
            {subBadge}
          </span>
        )}
      </motion.button>

      {/* Recessed Hardware Status LED */}
      {!danger && (
        <span
          className={`mt-1.5 w-1.5 h-1.5 rounded-full transition-all duration-200 ${
            active ? ledColor : 'bg-[#352F29]'
          }`}
        />
      )}
    </div>
  );
};

export const FloatingDock: React.FC<FloatingDockProps> = ({
  audioEnabled,
  videoEnabled,
  serverMuted = false,
  serverCameraDisabled = false,
  screenSharing,
  whiteboardOpen,
  whiteboardLocked,
  chatOpen,
  participantsOpen,
  participantCount,
  waitingCount,
  unreadChatCount,
  isHost,
  onToggleAudio,
  onToggleVideo,
  onToggleScreenShare,
  onToggleWhiteboard,
  onToggleChat,
  onToggleParticipants,
  onLeave,
}) => {
  // Global keyboard shortcuts (disabled when typing in inputs/textareas)
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }

      switch (event.key.toLowerCase()) {
        case 'm':
          event.preventDefault();
          onToggleAudio();
          break;
        case 'v':
          event.preventDefault();
          onToggleVideo();
          break;
        case 's':
          event.preventDefault();
          onToggleScreenShare();
          break;
        case 'w':
          event.preventDefault();
          onToggleWhiteboard();
          break;
        case 'c':
          event.preventDefault();
          onToggleChat();
          break;
        case 'p':
          event.preventDefault();
          onToggleParticipants();
          break;
        default:
          break;
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    onToggleAudio,
    onToggleVideo,
    onToggleScreenShare,
    onToggleWhiteboard,
    onToggleChat,
    onToggleParticipants,
  ]);

  return (
    <motion.nav
      aria-label="Meeting Studio Controls"
      initial={{ y: 24, opacity: 0 }}
      animate={{ y: 0, opacity: 1 }}
      transition={{ type: 'spring', stiffness: 320, damping: 28 }}
      className="flex items-start gap-1 sm:gap-2.5 px-2 sm:px-4 pt-2.5 pb-2 max-w-full rounded-2xl bg-[#1A1714]/95 border border-[#342E28] shadow-[0_20px_48px_-12px_rgba(0,0,0,0.85),inset_0_1px_0_rgba(255,255,255,0.06)] backdrop-blur-xl"
    >
      {/* Audio / Video Group */}
      <DockKey
        label={
          serverMuted
            ? 'Server Muted by host'
            : audioEnabled
            ? 'Mute microphone'
            : 'Unmute microphone'
        }
        shortcut="M"
        active={audioEnabled && !serverMuted}
        locked={serverMuted}
        accent={audioEnabled && !serverMuted ? 'sage' : 'vermilion'}
        subBadge={
          serverMuted ? <Lock className="w-2.5 h-2.5 text-[#E56A46]" /> : undefined
        }
        onClick={onToggleAudio}
      >
        {audioEnabled && !serverMuted ? (
          <Mic className="w-5 h-5" />
        ) : (
          <MicOff className="w-5 h-5 text-[#E56A46]" />
        )}
      </DockKey>

      <DockKey
        label={
          serverCameraDisabled
            ? 'Camera locked by host'
            : videoEnabled
            ? 'Turn off camera'
            : 'Turn on camera'
        }
        shortcut="V"
        active={videoEnabled && !serverCameraDisabled}
        locked={serverCameraDisabled}
        accent={videoEnabled && !serverCameraDisabled ? 'sage' : 'vermilion'}
        subBadge={
          serverCameraDisabled ? (
            <Lock className="w-2.5 h-2.5 text-[#E56A46]" />
          ) : undefined
        }
        onClick={onToggleVideo}
      >
        {videoEnabled && !serverCameraDisabled ? (
          <Video className="w-5 h-5" />
        ) : (
          <VideoOff className="w-5 h-5 text-[#E56A46]" />
        )}
      </DockKey>

      <div className="self-center h-8 w-px bg-[#2F2924] mx-0.5 mb-2" />

      {/* Collaboration Group */}
      <DockKey
        label={screenSharing ? 'Stop sharing screen' : 'Share screen'}
        shortcut="S"
        active={screenSharing}
        accent="vermilion"
        onClick={onToggleScreenShare}
      >
        {screenSharing ? (
          <MonitorOff className="w-5 h-5 text-[#E56A46]" />
        ) : (
          <MonitorUp className="w-5 h-5" />
        )}
      </DockKey>

      <DockKey
        label={whiteboardOpen ? 'Close whiteboard' : 'Open collaborative whiteboard'}
        shortcut="W"
        active={whiteboardOpen}
        accent="ochre"
        subBadge={whiteboardLocked ? <Lock className="w-2.5 h-2.5" /> : undefined}
        onClick={onToggleWhiteboard}
      >
        <PenTool className="w-5 h-5" />
      </DockKey>

      <DockKey
        label={chatOpen ? 'Close encrypted chat & files' : 'Encrypted chat & files'}
        shortcut="C"
        active={chatOpen}
        accent="sage"
        badgeCount={!chatOpen ? unreadChatCount : 0}
        onClick={onToggleChat}
      >
        <MessageSquare className="w-5 h-5" />
      </DockKey>

      <DockKey
        label={`Participants (${participantCount})`}
        shortcut="P"
        active={participantsOpen}
        accent="sage"
        badgeCount={isHost && waitingCount > 0 ? waitingCount : 0}
        badgeTone="ochre"
        onClick={onToggleParticipants}
      >
        <Users className="w-5 h-5" />
      </DockKey>

      <div className="self-center h-8 w-px bg-[#2F2924] mx-0.5 mb-2" />

      {/* Leave / Hang Up */}
      <DockKey label="Leave meeting" danger onClick={onLeave}>
        <PhoneOff className="w-5 h-5" />
      </DockKey>
    </motion.nav>
  );
};
