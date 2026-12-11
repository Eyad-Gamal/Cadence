import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Check,
  Copy,
  KeyRound,
  Lock,
  ShieldCheck,
  ShieldAlert,
  X,
} from 'lucide-react';
import {
  buildRoomInviteUrl,
  getRoomFragmentKey,
  type E2EEKeyBundle,
} from '../../lib/crypto';

interface SecurityBadgePopoverProps {
  roomCode: string;
  keyBundle: E2EEKeyBundle | null;
  currentPassphrase: string;
  fragmentKey?: string;
  externalOpen?: boolean;
  onExternalOpenHandled?: () => void;
  onUpdatePassphrase: (passphrase: string) => Promise<void>;
}

function describeKeySource(keyBundle: E2EEKeyBundle | null): {
  badgeLabel: string;
  detailText: string;
} {
  if (!keyBundle) {
    return {
      badgeLabel: 'Web Crypto unavailable',
      detailText:
        'Browser Web Crypto API is unavailable; chat falls back to transport encryption.',
    };
  }
  switch (keyBundle.keySource) {
    case 'fragment+passphrase':
      return {
        badgeLabel: 'Invite #k= + Passphrase',
        detailText:
          'Chat uses AES-256-GCM derived from the invite URL #k= fragment key layered with your shared passphrase.',
      };
    case 'fragment':
      return {
        badgeLabel: 'Invite #k= Key',
        detailText:
          'Chat uses AES-256-GCM derived from the 256-bit invite URL #k= key (never sent to the server).',
      };
    case 'passphrase':
      return {
        badgeLabel: 'Custom Passphrase',
        detailText:
          'Chat uses AES-256-GCM derived from your custom shared passphrase.',
      };
    case 'fallback':
    default:
      return {
        badgeLabel: 'Room-Code Fallback',
        detailText:
          'Chat uses AES-256-GCM with a room-code fallback key. Set a custom passphrase for stronger end-to-end privacy.',
      };
  }
}

export const SecurityBadgePopover: React.FC<SecurityBadgePopoverProps> = ({
  roomCode,
  keyBundle,
  currentPassphrase,
  fragmentKey,
  externalOpen,
  onExternalOpenHandled,
  onUpdatePassphrase,
}) => {
  const [open, setOpen] = useState(false);
  const [draftPassphrase, setDraftPassphrase] = useState(currentPassphrase);
  const [saving, setSaving] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);
  const [copiedFp, setCopiedFp] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const passphraseInputRef = useRef<HTMLInputElement | null>(null);
  const focusInputOnOpenRef = useRef(false);

  useEffect(() => {
    setDraftPassphrase(currentPassphrase);
  }, [currentPassphrase]);

  useEffect(() => {
    if (!externalOpen) return;
    focusInputOnOpenRef.current = true;
    setOpen(true);
    onExternalOpenHandled?.();
  }, [externalOpen, onExternalOpenHandled]);

  useEffect(() => {
    if (!open || !focusInputOnOpenRef.current) return;
    focusInputOnOpenRef.current = false;
    const timer = window.setTimeout(() => {
      passphraseInputRef.current?.focus();
    }, 60);
    return () => window.clearTimeout(timer);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const handleOutsideClick = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handleOutsideClick);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [open]);

  const handleCopyInvite = async () => {
    const activeFragmentKey = fragmentKey?.trim() || getRoomFragmentKey(roomCode);
    const url = buildRoomInviteUrl(window.location.origin, roomCode, activeFragmentKey);
    try {
      await navigator.clipboard.writeText(url);
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 2000);
    } catch {
      // Clipboard fallback ignored
    }
  };

  const handleCopyFingerprint = async () => {
    if (!keyBundle?.fingerprint) return;
    try {
      await navigator.clipboard.writeText(keyBundle.fingerprint);
      setCopiedFp(true);
      setTimeout(() => setCopiedFp(false), 2000);
    } catch {
      // Clipboard fallback ignored
    }
  };

  const handleApplyPassphrase = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await onUpdatePassphrase(draftPassphrase);
    } finally {
      setSaving(false);
    }
  };

  const { badgeLabel, detailText } = describeKeySource(keyBundle);
  const isStrongKey = Boolean(keyBundle && !keyBundle.isWeakFallback);

  return (
    <div ref={containerRef} className="relative z-50">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-xl border text-xs font-mono transition-colors cursor-pointer ${
          isStrongKey
            ? 'bg-[#1D2823] hover:bg-[#23322B] border-[#365748] text-[#9ED3BA]'
            : 'bg-[#2C241D] hover:bg-[#352B22] border-[#664F33] text-[#E6B566]'
        }`}
        aria-expanded={open}
        aria-haspopup="dialog"
        title="Inspect end-to-end encryption details"
      >
        {isStrongKey ? (
          <ShieldCheck className="w-3.5 h-3.5 text-[#5CA382]" />
        ) : (
          <ShieldAlert className="w-3.5 h-3.5 text-[#D89B3C]" />
        )}
        <span className="hidden sm:inline">E2EE</span>
        <span className="text-[11px] opacity-85">
          {keyBundle ? keyBundle.fingerprint.slice(0, 9) : 'Standard'}
        </span>
      </button>

      <AnimatePresence>
        {open && (
          <motion.div
            role="dialog"
            aria-label="Room Encryption & Verification"
            initial={{ opacity: 0, y: 8, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 6, scale: 0.97 }}
            transition={{ duration: 0.16 }}
            className="absolute right-0 mt-2.5 w-80 sm:w-96 max-w-[calc(100vw-1.5rem)] rounded-2xl bg-[#1C1916] border border-[#342E28] shadow-[0_24px_60px_-12px_rgba(0,0,0,0.85)] p-4 z-50 text-[#F4EFE6]"
          >
            <div className="flex items-start justify-between gap-2 pb-3 border-b border-[#2B2621]">
              <div className="flex items-center gap-2.5">
                <div
                  className={`w-9 h-9 rounded-xl border flex items-center justify-center ${
                    isStrongKey
                      ? 'bg-[#203029] border-[#385B4B] text-[#6AB694]'
                      : 'bg-[#2C2318] border-[#664F33] text-[#E6B566]'
                  }`}
                >
                  {isStrongKey ? (
                    <ShieldCheck className="w-5 h-5" />
                  ) : (
                    <ShieldAlert className="w-5 h-5" />
                  )}
                </div>
                <div>
                  <h3 className="text-sm font-semibold text-[#F4EFE6]">
                    Studio Encryption Active
                  </h3>
                  <p className="text-[11px] text-[#9C9288] font-mono">
                    DTLS-SRTP Media · AES-256-GCM Chat
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="p-1 rounded-lg text-[#9C9288] hover:text-[#F4EFE6] hover:bg-[#2A2521] transition-colors cursor-pointer"
                aria-label="Close security panel"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Verification Fingerprint */}
            <div className="mt-3.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] uppercase tracking-wider text-[#9C9288] font-mono">
                  Safety Fingerprint
                </span>
                <span
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[10px] font-mono ${
                    isStrongKey
                      ? 'bg-[#203029] border-[#385B4B] text-[#8ACBB0]'
                      : 'bg-[#2C2318] border-[#664F33] text-[#E6B566]'
                  }`}
                >
                  <Lock className="w-2.5 h-2.5" />
                  {badgeLabel}
                </span>
              </div>

              <div className="flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl bg-[#141210] border border-[#2C2722]">
                <code className="text-xs sm:text-sm font-mono tracking-wider text-[#E8E0D4]">
                  {keyBundle ? keyBundle.fingerprint : 'Web Crypto unavailable'}
                </code>
                {keyBundle && (
                  <button
                    type="button"
                    onClick={handleCopyFingerprint}
                    className="p-1.5 rounded-lg text-[#9C9288] hover:text-[#F4EFE6] hover:bg-[#25211D] transition-colors cursor-pointer"
                    title="Copy safety fingerprint"
                  >
                    {copiedFp ? (
                      <Check className="w-3.5 h-3.5 text-[#5CA382]" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                  </button>
                )}
              </div>
              <p className="text-[11px] text-[#8F867D] leading-relaxed">
                {detailText} Compare this fingerprint aloud with peers to verify everyone holds the same key.
              </p>
            </div>

            {/* Optional Shared E2EE Passphrase */}
            <form
              onSubmit={handleApplyPassphrase}
              className="mt-4 pt-3.5 border-t border-[#2B2621] space-y-2"
            >
              <label
                htmlFor="e2ee-room-passphrase"
                className="flex items-center gap-1.5 text-xs font-medium text-[#DED6CA]"
              >
                <KeyRound className="w-3.5 h-3.5 text-[#D89B3C]" />
                <span>Shared E2EE Passphrase (Optional)</span>
              </label>
              <div className="flex gap-2">
                <input
                  ref={passphraseInputRef}
                  id="e2ee-room-passphrase"
                  type="password"
                  value={draftPassphrase}
                  onChange={(e) => setDraftPassphrase(e.target.value)}
                  placeholder="Extra zero-knowledge key..."
                  className="flex-1 min-w-0 px-3 py-1.5 rounded-lg bg-[#141210] border border-[#342E28] focus:border-[#4F8A70] focus:outline-none text-xs text-[#F4EFE6] placeholder:text-[#6E665E]"
                />
                <button
                  type="submit"
                  disabled={saving}
                  className="px-3 py-1.5 rounded-lg bg-[#4F8A70] hover:bg-[#5B9B7E] disabled:opacity-60 text-[#FAF7F2] text-xs font-medium transition-colors cursor-pointer"
                >
                  {saving ? 'Deriving...' : 'Apply'}
                </button>
              </div>
            </form>

            {/* Invite Copy Footer */}
            <div className="mt-4 pt-3 border-t border-[#2B2621] flex items-center justify-between gap-2">
              <div className="text-xs font-mono text-[#9C9288]">
                Room <span className="text-[#F4EFE6]">{roomCode}</span>
              </div>
              <button
                type="button"
                onClick={handleCopyInvite}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#27221E] hover:bg-[#312B26] border border-[#3A332D] text-xs text-[#E8E0D4] transition-colors cursor-pointer"
              >
                {copiedCode ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-[#5CA382]" />
                    <span>Invite Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    <span>Copy Invite Link</span>
                  </>
                )}
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
