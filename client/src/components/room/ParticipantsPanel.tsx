import React, { useState } from 'react';
import { motion } from 'framer-motion';
import {
  Check,
  Crown,
  Lock,
  Mic,
  MicOff,
  MonitorUp,
  Power,
  Shield,
  Unlock,
  UserCheck,
  UserX,
  Video,
  VideoOff,
  VolumeX,
  X,
} from 'lucide-react';
import type { WaitingPeer } from '../../types';
import type { VideoTileParticipant } from './VideoTile';

interface ParticipantsPanelProps {
  participants: VideoTileParticipant[];
  waitingList: WaitingPeer[];
  isHost: boolean;
  whiteboardLocked: boolean;
  onAdmitWaiting: (socketId: string) => void;
  onRejectWaiting: (socketId: string) => void;
  onMuteParticipant: (socketId: string) => void;
  onDisableParticipantCamera: (socketId: string) => void;
  onSetServerMute: (socketId: string, muted: boolean) => void;
  onSetServerCamera: (socketId: string, disabled: boolean) => void;
  onMuteAllParticipants: () => void;
  onToggleWhiteboardLock: (locked: boolean) => void;
  onEndMeetingForAll: () => void;
  onClose: () => void;
}

export const ParticipantsPanel: React.FC<ParticipantsPanelProps> = ({
  participants,
  waitingList,
  isHost,
  whiteboardLocked,
  onAdmitWaiting,
  onRejectWaiting,
  onMuteParticipant,
  onDisableParticipantCamera,
  onSetServerMute,
  onSetServerCamera,
  onMuteAllParticipants,
  onToggleWhiteboardLock,
  onEndMeetingForAll,
  onClose,
}) => {
  const [confirmEnd, setConfirmEnd] = useState(false);

  const nonHostCount = participants.filter((p) => !p.isLocal && p.role !== 'host').length;

  return (
    <motion.aside
      initial={{ x: 320, opacity: 0 }}
      animate={{ x: 0, opacity: 1 }}
      exit={{ x: 320, opacity: 0 }}
      transition={{ type: 'spring', stiffness: 340, damping: 32 }}
      aria-label="Participants and Host Controls"
      className="flex flex-col w-full sm:w-96 h-full bg-[#191614] border-l border-[#2C2722] text-[#F4EFE6] shrink-0 overflow-hidden"
    >
      {/* Header */}
      <div className="flex items-center justify-between px-4 py-3.5 border-b border-[#2B2621]">
        <div>
          <h2 className="text-sm font-semibold text-[#F4EFE6]">
            Studio Roster ({participants.length})
          </h2>
          <p className="text-[11px] font-mono text-[#8E857B]">
            {isHost ? 'Host Studio Moderation Enabled' : 'Live Participants'}
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close participants panel"
          className="p-1.5 rounded-lg text-[#9C9288] hover:text-[#F4EFE6] hover:bg-[#26221E] transition-colors cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-5">
        {/* Waiting Room Queue (Host Only) */}
        {isHost && waitingList.length > 0 && (
          <section className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="text-[11px] uppercase tracking-wider font-mono text-[#E6B566]">
                Waiting Room ({waitingList.length})
              </h3>
            </div>
            <div className="space-y-2">
              {waitingList.map((guest) => (
                <div
                  key={guest.socketId}
                  className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-[#272017] border border-[#5B4526]"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-[#F7E8CF] truncate">
                      {guest.name}
                    </p>
                    <p className="text-[10px] font-mono text-[#B79D72]">
                      Requesting entry
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => onAdmitWaiting(guest.socketId)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#4F8A70] hover:bg-[#5E9C80] text-[#FAF7F2] text-xs font-medium transition-colors cursor-pointer"
                      title={`Admit ${guest.name}`}
                    >
                      <UserCheck className="w-3.5 h-3.5" />
                      <span>Admit</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onRejectWaiting(guest.socketId)}
                      className="p-1.5 rounded-lg bg-[#35231D] hover:bg-[#492A20] border border-[#6E3929] text-[#F1A38D] transition-colors cursor-pointer"
                      title={`Decline ${guest.name}`}
                      aria-label={`Decline ${guest.name}`}
                    >
                      <UserX className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Active Participants List */}
        <section className="space-y-2">
          <h3 className="text-[11px] uppercase tracking-wider font-mono text-[#8E857B]">
            In Room
          </h3>
          <div className="space-y-2">
            {participants.map((p) => {
              const canModerate = isHost && !p.isLocal && p.role !== 'host';
              const isServerMuted = Boolean(p.serverMuted);
              const isCamLocked = Boolean(p.serverCameraDisabled);

              return (
                <div
                  key={p.socketId}
                  className="p-3 rounded-xl bg-[#221E1B] border border-[#312B26] space-y-2.5"
                >
                  <div className="flex items-center justify-between gap-2.5">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="w-8 h-8 rounded-full bg-[#312B26] border border-[#473E37] flex items-center justify-center text-xs font-serif text-[#F4EFE6] shrink-0">
                        {p.name.slice(0, 2).toUpperCase()}
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="text-xs font-medium text-[#F4EFE6] truncate">
                            {p.name}
                            {p.isLocal ? ' (You)' : ''}
                          </span>
                          {p.role === 'host' && (
                            <Crown
                              className="w-3.5 h-3.5 text-[#D89B3C] shrink-0"
                              aria-label="Host"
                            />
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-mono text-[#8E857B] mt-0.5">
                          <span>{p.role === 'host' ? 'Host' : 'Participant'}</span>
                          {p.screenSharing && (
                            <span className="inline-flex items-center gap-0.5 text-[#E56A46]">
                              <MonitorUp className="w-2.5 h-2.5" />
                              Sharing
                            </span>
                          )}
                          {isServerMuted && (
                            <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-[#3A1F18] border border-[#7A3828] text-[#F5B09D]">
                              <Lock className="w-2.5 h-2.5" />
                              Server Muted
                            </span>
                          )}
                          {isCamLocked && (
                            <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-[#3A1F18] border border-[#7A3828] text-[#F5B09D]">
                              <Lock className="w-2.5 h-2.5" />
                              Cam Locked
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* Live Mic & Camera Indicators */}
                    <div className="flex items-center gap-1 shrink-0">
                      <span
                        className={`relative p-1.5 rounded-lg ${
                          p.audioEnabled && !isServerMuted
                            ? 'text-[#73B597] bg-[#1B2621]'
                            : 'text-[#E56A46] bg-[#2D1D18]'
                        }`}
                        title={
                          isServerMuted
                            ? 'Server Muted by host'
                            : p.audioEnabled
                            ? 'Mic on'
                            : 'Mic muted'
                        }
                      >
                        {p.audioEnabled && !isServerMuted ? (
                          <Mic className="w-3.5 h-3.5" />
                        ) : (
                          <MicOff className="w-3.5 h-3.5" />
                        )}
                      </span>

                      <span
                        className={`relative p-1.5 rounded-lg ${
                          p.videoEnabled && !isCamLocked
                            ? 'text-[#C6BEB2] bg-[#1A1714]'
                            : isCamLocked
                            ? 'text-[#E56A46] bg-[#2D1D18]'
                            : 'text-[#867D74] bg-[#1A1714]'
                        }`}
                        title={
                          isCamLocked
                            ? 'Camera locked by host'
                            : p.videoEnabled
                            ? 'Camera on'
                            : 'Camera off'
                        }
                      >
                        {p.videoEnabled && !isCamLocked ? (
                          <Video className="w-3.5 h-3.5" />
                        ) : (
                          <VideoOff className="w-3.5 h-3.5" />
                        )}
                      </span>
                    </div>
                  </div>

                  {/* Discord-Style Host Moderation Actions */}
                  {canModerate && (
                    <div className="pt-2 border-t border-[#2C2722] flex flex-wrap items-center gap-1.5">
                      {p.audioEnabled && !isServerMuted && (
                        <button
                          type="button"
                          onClick={() => onMuteParticipant(p.socketId)}
                          title={`One-time mute ${p.name}'s mic`}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-[#2A241F] hover:bg-[#382721] border border-[#423830] text-[11px] font-mono text-[#DDD5C8] transition-colors cursor-pointer"
                        >
                          <MicOff className="w-3 h-3 text-[#E56A46]" />
                          <span>Mute Mic</span>
                        </button>
                      )}

                      {p.videoEnabled && !isCamLocked && (
                        <button
                          type="button"
                          onClick={() => onDisableParticipantCamera(p.socketId)}
                          title={`One-time turn off ${p.name}'s camera`}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-[#2A241F] hover:bg-[#382721] border border-[#423830] text-[11px] font-mono text-[#DDD5C8] transition-colors cursor-pointer"
                        >
                          <VideoOff className="w-3 h-3 text-[#E56A46]" />
                          <span>Turn Off Cam</span>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => onSetServerMute(p.socketId, !isServerMuted)}
                        title={
                          isServerMuted
                            ? `Remove Server Mute for ${p.name}`
                            : `Server Mute ${p.name} (prevents unmuting)`
                        }
                        aria-pressed={isServerMuted}
                        className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[11px] font-mono transition-colors cursor-pointer ${
                          isServerMuted
                            ? 'bg-[#D14D28] hover:bg-[#DF5B36] border-[#E86D4A] text-[#FAF7F2]'
                            : 'bg-[#191614] hover:bg-[#2E211C] border-[#3A312A] text-[#C8C0B4]'
                        }`}
                      >
                        <MicOff className="w-3 h-3" />
                        <Lock className="w-2.5 h-2.5" />
                        <span>{isServerMuted ? 'Server Muted' : 'Server Mute'}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => onSetServerCamera(p.socketId, !isCamLocked)}
                        title={
                          isCamLocked
                            ? `Unlock camera for ${p.name}`
                            : `Lock ${p.name}'s camera off (prevents re-enabling)`
                        }
                        aria-pressed={isCamLocked}
                        className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[11px] font-mono transition-colors cursor-pointer ${
                          isCamLocked
                            ? 'bg-[#D14D28] hover:bg-[#DF5B36] border-[#E86D4A] text-[#FAF7F2]'
                            : 'bg-[#191614] hover:bg-[#2E211C] border-[#3A312A] text-[#C8C0B4]'
                        }`}
                      >
                        <VideoOff className="w-3 h-3" />
                        <Lock className="w-2.5 h-2.5" />
                        <span>{isCamLocked ? 'Cam Locked' : 'Cam Lock'}</span>
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>

        {/* Host Studio Controls */}
        {isHost && (
          <section className="pt-4 border-t border-[#2B2621] space-y-3">
            <div className="flex items-center gap-1.5 text-[11px] uppercase tracking-wider font-mono text-[#9C9288]">
              <Shield className="w-3.5 h-3.5 text-[#D89B3C]" />
              <span>Host Controls</span>
            </div>

            {/* Mute All Participants */}
            <button
              type="button"
              disabled={nonHostCount === 0}
              onClick={onMuteAllParticipants}
              className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#27211C] hover:bg-[#322922] disabled:opacity-40 border border-[#3E342C] text-xs font-medium text-[#EFE8DC] transition-colors cursor-pointer disabled:cursor-not-allowed"
            >
              <VolumeX className="w-4 h-4 text-[#E56A46]" />
              <span>Mute All Participants</span>
            </button>

            {/* Whiteboard Lock Toggle */}
            <div className="flex items-center justify-between gap-3 p-3 rounded-xl bg-[#221E1B] border border-[#322C27]">
              <div className="flex items-center gap-2.5">
                {whiteboardLocked ? (
                  <Lock className="w-4 h-4 text-[#D89B3C]" />
                ) : (
                  <Unlock className="w-4 h-4 text-[#5CA382]" />
                )}
                <div>
                  <p className="text-xs font-medium text-[#F4EFE6]">
                    Lock Whiteboard
                  </p>
                  <p className="text-[11px] text-[#8E857B]">
                    {whiteboardLocked
                      ? 'Only you can draw right now'
                      : 'Everyone can sketch collaboratively'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={whiteboardLocked}
                onClick={() => onToggleWhiteboardLock(!whiteboardLocked)}
                className={`relative w-11 h-6 rounded-full transition-colors cursor-pointer shrink-0 ${
                  whiteboardLocked ? 'bg-[#D89B3C]' : 'bg-[#38322C]'
                }`}
              >
                <span
                  className={`block w-4 h-4 rounded-full bg-[#FAF7F2] shadow transition-transform ${
                    whiteboardLocked ? 'translate-x-6' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>

            {/* End Meeting for All */}
            {!confirmEnd ? (
              <button
                type="button"
                onClick={() => setConfirmEnd(true)}
                className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#341E19] hover:bg-[#46251E] border border-[#7A3828] text-xs font-medium text-[#F5B09D] transition-colors cursor-pointer"
              >
                <Power className="w-4 h-4" />
                <span>End Meeting for Everyone</span>
              </button>
            ) : (
              <div className="p-3 rounded-xl bg-[#341E19] border border-[#8E3C27] space-y-2.5">
                <p className="text-xs text-[#FAD2C6] leading-relaxed">
                  End this studio session and disconnect all participants?
                </p>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmEnd(false);
                      onEndMeetingForAll();
                    }}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-[#D14D28] hover:bg-[#E05C36] text-[#FAF7F2] text-xs font-semibold transition-colors cursor-pointer"
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span>End for All</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmEnd(false)}
                    className="px-3 py-2 rounded-lg bg-[#241A17] hover:bg-[#2F221E] text-[#D8CEC3] text-xs transition-colors cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}
          </section>
        )}
      </div>
    </motion.aside>
  );
};
