import React, { useCallback, useEffect, useMemo } from 'react';
import { motion } from 'framer-motion';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  LayoutGrid,
  MonitorUp,
  PanelRightClose,
  PanelRightOpen,
  PenTool,
  QrCode,
  Users,
  Video,
} from 'lucide-react';
import type { PeerConnectionHealth } from '../../lib/webrtc';
import { VideoTile, type VideoTileParticipant } from './VideoTile';

export interface StageFeedItem {
  id: string;
  kind: 'whiteboard' | 'screen' | 'camera';
  label: string;
  shortLabel: string;
  participant?: VideoTileParticipant;
  stream?: MediaStream | null;
}

interface VideoGridProps {
  participants: VideoTileParticipant[];
  cameraStreams: Record<string, MediaStream | null>;
  screenStreams: Record<string, MediaStream | null>;
  connectionStates: Record<string, PeerConnectionHealth>;
  focusedFeedId: string | null;
  onSelectFeed: (feedId: string | null) => void;
  filmstripCollapsed: boolean;
  onToggleFilmstrip: () => void;
  isHost?: boolean;
  onHostSetServerMute?: (socketId: string, muted: boolean) => void;
  onHostSetServerCamera?: (socketId: string, disabled: boolean) => void;
  onHostDisableCamera?: (socketId: string) => void;
  speakerDeviceId?: string;
  whiteboardOpen: boolean;
  whiteboardSlot?: React.ReactNode;
  onCopyInviteLink?: () => void;
  onOpenInviteModal?: () => void;
  inviteCopied?: boolean;
}

function getGridClasses(count: number): string {
  if (count <= 1) {
    return 'grid-cols-1 max-w-4xl mx-auto w-full';
  }
  if (count === 2) {
    return 'grid-cols-1 md:grid-cols-2';
  }
  if (count <= 4) {
    return 'grid-cols-1 sm:grid-cols-2 grid-rows-2';
  }
  if (count <= 6) {
    return 'grid-cols-2 lg:grid-cols-3';
  }
  return 'grid-cols-2 md:grid-cols-3';
}

export const VideoGrid: React.FC<VideoGridProps> = ({
  participants,
  cameraStreams,
  screenStreams,
  connectionStates,
  focusedFeedId,
  onSelectFeed,
  filmstripCollapsed,
  onToggleFilmstrip,
  isHost = false,
  onHostSetServerMute,
  onHostSetServerCamera,
  onHostDisableCamera,
  speakerDeviceId,
  whiteboardOpen,
  whiteboardSlot,
  onCopyInviteLink,
  onOpenInviteModal,
  inviteCopied = false,
}) => {
  // Build unified list of switchable feeds: Whiteboard + all LIVE Screen Shares + all Cameras
  const allFeeds = useMemo<StageFeedItem[]>(() => {
    const list: StageFeedItem[] = [];

    if (whiteboardOpen) {
      list.push({
        id: 'whiteboard',
        kind: 'whiteboard',
        label: 'Whiteboard',
        shortLabel: 'Whiteboard',
      });
    }

    // Active screen shares (concurrent with each presenter's camera!)
    for (const p of participants) {
      if (p.screenSharing) {
        list.push({
          id: `screen:${p.socketId}`,
          kind: 'screen',
          label: p.isLocal ? 'Your Screen' : `${p.name}'s Screen`,
          shortLabel: p.isLocal ? 'Your Screen' : `${p.name}'s Screen`,
          participant: p,
          stream: screenStreams[p.socketId] ?? null,
        });
      }
    }

    // Every participant's camera feed (always present even while sharing screen!)
    for (const p of participants) {
      list.push({
        id: `cam:${p.socketId}`,
        kind: 'camera',
        label: p.isLocal ? 'Your Camera' : `${p.name}'s Camera`,
        shortLabel: p.isLocal ? 'You' : p.name,
        participant: p,
        stream: cameraStreams[p.socketId] ?? null,
      });
    }

    return list;
  }, [participants, cameraStreams, screenStreams, whiteboardOpen]);

  const activeFocusedFeed = useMemo(
    () => (focusedFeedId ? allFeeds.find((f) => f.id === focusedFeedId) ?? null : null),
    [focusedFeedId, allFeeds]
  );

  const isSpotlightMode = Boolean(activeFocusedFeed);

  // Cycle Prev/Next feed cleanly across Whiteboard, LIVE Screens, and Cameras
  const cycleFeed = useCallback(
    (direction: -1 | 1) => {
      if (allFeeds.length === 0) return;
      if (!activeFocusedFeed) {
        onSelectFeed(direction === 1 ? allFeeds[0].id : allFeeds[allFeeds.length - 1].id);
        return;
      }
      const idx = allFeeds.findIndex((f) => f.id === activeFocusedFeed.id);
      const nextIdx = (idx + direction + allFeeds.length) % allFeeds.length;
      onSelectFeed(allFeeds[nextIdx].id);
    },
    [allFeeds, activeFocusedFeed, onSelectFeed]
  );

  // Keyboard shortcuts: `[` and `]` cycle active stage feeds smoothly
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

      if (event.key === '[') {
        event.preventDefault();
        cycleFeed(-1);
      } else if (event.key === ']') {
        event.preventDefault();
        cycleFeed(1);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [cycleFeed]);

  const showSwitcherBar =
    allFeeds.length > 1 || whiteboardOpen || isSpotlightMode;

  const tileFeeds = useMemo(
    () => allFeeds.filter((f) => f.kind !== 'whiteboard'),
    [allFeeds]
  );

  const filmstripFeeds = useMemo(() => {
    if (!activeFocusedFeed) return [];
    return allFeeds.filter((f) => f.id !== activeFocusedFeed.id);
  }, [allFeeds, activeFocusedFeed]);

  const handleToggleTileFocus = (feedId: string) => {
    onSelectFeed(focusedFeedId === feedId ? null : feedId);
  };

  return (
    <div className="flex flex-col gap-2.5 w-full h-full min-h-0">
      {/* Discord-Style Quick Stage Switcher Bar */}
      {showSwitcherBar && (
        <div className="flex items-center justify-between gap-2 px-2 py-1.5 rounded-xl bg-[#1A1714]/95 border border-[#2D2722] shrink-0">
          <div className="flex items-center gap-1.5 min-w-0 flex-1">
            {/* Prev / Next Feed Cyclers */}
            <div className="flex items-center gap-0.5 shrink-0">
              <button
                type="button"
                onClick={() => cycleFeed(-1)}
                title="Previous stream or camera ([)"
                aria-label="Previous stream or camera"
                className="p-1.5 rounded-lg bg-[#221E1B] hover:bg-[#2C2722] border border-[#322C27] text-[#C8C0B4] hover:text-[#F4EFE6] transition-colors cursor-pointer"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => cycleFeed(1)}
                title="Next stream or camera (])"
                aria-label="Next stream or camera"
                className="p-1.5 rounded-lg bg-[#221E1B] hover:bg-[#2C2722] border border-[#322C27] text-[#C8C0B4] hover:text-[#F4EFE6] transition-colors cursor-pointer"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="h-4 w-px bg-[#2F2924] shrink-0" />

            {/* Scrollable Feed Pills */}
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5 min-w-0">
              <button
                type="button"
                onClick={() => onSelectFeed(null)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-medium whitespace-nowrap border transition-colors cursor-pointer shrink-0 ${
                  !isSpotlightMode
                    ? 'bg-[#2E2823] border-[#4A4037] text-[#F4EFE6]'
                    : 'bg-[#151311] hover:bg-[#231F1B] border-[#2C2722] text-[#A89F95]'
                }`}
              >
                <LayoutGrid className="w-3.5 h-3.5" />
                <span>Grid View</span>
              </button>

              {allFeeds.map((feed) => {
                const isSelected = activeFocusedFeed?.id === feed.id;
                if (feed.kind === 'whiteboard') {
                  return (
                    <button
                      key={feed.id}
                      type="button"
                      onClick={() => onSelectFeed(feed.id)}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-medium whitespace-nowrap border transition-colors cursor-pointer shrink-0 ${
                        isSelected
                          ? 'bg-[#3A2B18] border-[#C88A2B] text-[#F7DFB3]'
                          : 'bg-[#151311] hover:bg-[#251E15] border-[#2C2722] text-[#D8B478]'
                      }`}
                    >
                      <PenTool className="w-3 h-3" />
                      <span>Whiteboard</span>
                    </button>
                  );
                }

                if (feed.kind === 'screen') {
                  return (
                    <button
                      key={feed.id}
                      type="button"
                      onClick={() => onSelectFeed(feed.id)}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-medium whitespace-nowrap border transition-colors cursor-pointer shrink-0 ${
                        isSelected
                          ? 'bg-[#D14D28] border-[#E86D4A] text-[#FAF7F2] shadow-sm'
                          : 'bg-[#251A16] hover:bg-[#32201B] border-[#593024] text-[#F5B9A7]'
                      }`}
                    >
                      <span
                        className={`w-1.5 h-1.5 rounded-full animate-pulse ${
                          isSelected ? 'bg-[#FAF7F2]' : 'bg-[#D14D28]'
                        }`}
                      />
                      <MonitorUp className="w-3 h-3" />
                      <span>{feed.shortLabel}</span>
                    </button>
                  );
                }

                return (
                  <button
                    key={feed.id}
                    type="button"
                    onClick={() => onSelectFeed(feed.id)}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-medium whitespace-nowrap border transition-colors cursor-pointer shrink-0 ${
                      isSelected
                        ? 'bg-[#20332B] border-[#4F8A70] text-[#D7F2E4]'
                        : 'bg-[#151311] hover:bg-[#231F1B] border-[#2C2722] text-[#BEB5AA]'
                    }`}
                  >
                    <Video className="w-3 h-3 opacity-80" />
                    <span>{feed.shortLabel}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Collapse / Expand Filmstrip Button in Spotlight Mode */}
          {isSpotlightMode && filmstripFeeds.length > 0 && (
            <button
              type="button"
              onClick={onToggleFilmstrip}
              title={filmstripCollapsed ? 'Show side feeds' : 'Collapse side feeds for maximum stage'}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] font-mono whitespace-nowrap transition-colors cursor-pointer shrink-0 ${
                filmstripCollapsed
                  ? 'bg-[#D14D28] border-[#E46B48] text-[#FAF7F2]'
                  : 'bg-[#221E1B] hover:bg-[#2C2722] border-[#352F29] text-[#C8C0B4]'
              }`}
            >
              {filmstripCollapsed ? (
                <>
                  <PanelRightOpen className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Show Feeds ({filmstripFeeds.length})</span>
                </>
              ) : (
                <>
                  <PanelRightClose className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Maximize</span>
                </>
              )}
            </button>
          )}
        </div>
      )}

      {/* SPOTLIGHT MODE: Focused Whiteboard, Screen Share, or Camera + Optional Collapsible Filmstrip */}
      {isSpotlightMode && activeFocusedFeed ? (
        <div className="flex flex-col lg:flex-row gap-3 flex-1 w-full min-h-0">
          <motion.div
            layout
            transition={{ type: 'spring', stiffness: 300, damping: 32 }}
            className="flex-1 min-w-0 min-h-0 h-full"
          >
            {activeFocusedFeed.kind === 'whiteboard' && whiteboardSlot ? (
              whiteboardSlot
            ) : activeFocusedFeed.participant ? (
              <VideoTile
                feedId={activeFocusedFeed.id}
                feedKind={activeFocusedFeed.kind === 'screen' ? 'screen' : 'camera'}
                participant={activeFocusedFeed.participant}
                stream={activeFocusedFeed.stream ?? null}
                isSpotlight
                isFocused
                isHost={isHost}
                speakerDeviceId={speakerDeviceId}
                connectionHealth={connectionStates[activeFocusedFeed.participant.socketId]}
                onToggleFocus={handleToggleTileFocus}
                onHostSetServerMute={onHostSetServerMute}
                onHostSetServerCamera={onHostSetServerCamera}
                onHostDisableCamera={onHostDisableCamera}
              />
            ) : null}
          </motion.div>

          {/* Compact Filmstrip Rail (includes presenter's own camera right next to their screen share!) */}
          {!filmstripCollapsed && filmstripFeeds.length > 0 && (
            <div className="flex lg:flex-col gap-2.5 overflow-x-auto lg:overflow-y-auto lg:overflow-x-hidden shrink-0 pb-1 lg:pb-0 lg:w-60 xl:w-64">
              {filmstripFeeds.map((feed) => {
                if (feed.kind === 'whiteboard') {
                  return (
                    <button
                      key={feed.id}
                      type="button"
                      onClick={() => onSelectFeed('whiteboard')}
                      className="w-44 h-28 sm:w-48 sm:h-32 lg:w-full lg:h-32 shrink-0 rounded-2xl bg-[#27211B] hover:bg-[#312920] border border-[#5B4526] flex flex-col items-center justify-center gap-2 text-[#F2D5A0] transition-colors cursor-pointer"
                    >
                      <div className="w-9 h-9 rounded-xl bg-[#3A2B18] border border-[#8E652B] flex items-center justify-center">
                        <PenTool className="w-4 h-4 text-[#E6B566]" />
                      </div>
                      <span className="text-xs font-medium">Open Whiteboard</span>
                    </button>
                  );
                }

                if (!feed.participant) return null;

                return (
                  <div
                    key={feed.id}
                    className="w-44 h-28 sm:w-48 sm:h-32 lg:w-full lg:h-36 shrink-0"
                  >
                    <VideoTile
                      feedId={feed.id}
                      feedKind={feed.kind === 'screen' ? 'screen' : 'camera'}
                      participant={feed.participant}
                      stream={feed.stream ?? null}
                      isCompact
                      isHost={isHost}
                      speakerDeviceId={speakerDeviceId}
                      connectionHealth={connectionStates[feed.participant.socketId]}
                      onSelectFeed={(id) => onSelectFeed(id)}
                      onToggleFocus={handleToggleTileFocus}
                      onHostSetServerMute={onHostSetServerMute}
                      onHostSetServerCamera={onHostSetServerCamera}
                      onHostDisableCamera={onHostDisableCamera}
                    />
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        /* GRID VIEW: All Cameras + All Active Screen Shares side by side; click any tile to focus */
        <>
          {participants.length === 1 && !whiteboardOpen && (
            <div
              role="status"
              className="mx-auto w-full max-w-4xl flex flex-wrap items-center justify-between gap-2.5 px-3.5 py-2 rounded-xl bg-[#1A1714]/95 border border-[#2F2A25] text-xs text-[#D6CEC2] shrink-0"
            >
              <div className="flex items-center gap-2 min-w-0">
                <Users className="w-4 h-4 shrink-0 text-[#D89B3C]" />
                <span>You&apos;re the only participant in this room so far</span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {onOpenInviteModal && (
                  <button
                    type="button"
                    onClick={onOpenInviteModal}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#D14D28] hover:bg-[#DF5B36] border border-[#E46B48] text-[11px] font-medium text-[#FAF7F2] transition-colors cursor-pointer shrink-0"
                  >
                    <QrCode className="w-3.5 h-3.5" />
                    <span>Invite</span>
                  </button>
                )}
                {onCopyInviteLink && (
                  <button
                    type="button"
                    onClick={onCopyInviteLink}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#27221E] hover:bg-[#312B26] border border-[#3A332D] text-[11px] font-mono text-[#F4EFE6] transition-colors cursor-pointer shrink-0"
                  >
                    {inviteCopied ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-[#5CA382]" />
                        <span className="text-[#8ACBB0]">Invite Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5 text-[#D89B3C]" />
                        <span>Copy Link</span>
                      </>
                    )}
                  </button>
                )}
              </div>
            </div>
          )}
          <motion.div
            layout
            className={`grid gap-3.5 flex-1 w-full min-h-0 auto-rows-fr ${getGridClasses(
              tileFeeds.length
            )}`}
          >
            {tileFeeds.map((feed) => {
              if (!feed.participant) return null;
              return (
                <div key={feed.id} className="min-h-[200px] h-full w-full">
                  <VideoTile
                    feedId={feed.id}
                    feedKind={feed.kind === 'screen' ? 'screen' : 'camera'}
                    participant={feed.participant}
                    stream={feed.stream ?? null}
                    isSpotlight={tileFeeds.length === 1}
                    isHost={isHost}
                    speakerDeviceId={speakerDeviceId}
                    connectionHealth={connectionStates[feed.participant.socketId]}
                    onSelectFeed={(id) => onSelectFeed(id)}
                    onToggleFocus={handleToggleTileFocus}
                    onHostSetServerMute={onHostSetServerMute}
                    onHostSetServerCamera={onHostSetServerCamera}
                    onHostDisableCamera={onHostDisableCamera}
                  />
                </div>
              );
            })}
          </motion.div>
        </>
      )}
    </div>
  );
};
