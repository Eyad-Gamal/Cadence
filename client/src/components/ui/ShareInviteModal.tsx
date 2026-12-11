import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Lock,
  Mail,
  MessageCircle,
  QrCode,
  Send,
  ShieldCheck,
  X,
} from 'lucide-react';
import { api, ApiError } from '../../lib/api';
import { BrandQrCode } from './BrandQrCode';

export interface ShareInviteModalProps {
  isOpen: boolean;
  onClose: () => void;
  roomCode: string;
  roomTitle: string;
  inviteUrl: string;
  hasPassword?: boolean;
  theme?: 'light' | 'dark';
}

type ShareTab = 'email' | 'whatsapp' | 'qr';

export const ShareInviteModal: React.FC<ShareInviteModalProps> = ({
  isOpen,
  onClose,
  roomCode,
  roomTitle,
  inviteUrl,
  hasPassword = false,
  theme = 'light',
}) => {
  const [activeTab, setActiveTab] = useState<ShareTab>('email');
  const [copiedLink, setCopiedLink] = useState(false);
  const [copiedWhatsappMsg, setCopiedWhatsappMsg] = useState(false);

  // Email invite form state
  const [recipientEmail, setRecipientEmail] = useState('');
  const [personalNote, setPersonalNote] = useState('');
  const [sendingEmail, setSendingEmail] = useState(false);
  const [emailError, setEmailError] = useState<string | null>(null);
  const [sentToEmail, setSentToEmail] = useState<string | null>(null);

  const isDark = theme === 'dark';
  const hasFragmentKey = inviteUrl.includes('#k=');

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  useEffect(() => {
    if (isOpen) {
      setEmailError(null);
      setSentToEmail(null);
    }
  }, [isOpen, roomCode]);

  const whatsappMessage = useMemo(() => {
    const lines = [
      `Join my encrypted Cadence studio room: *${roomTitle || 'Cadence Session'}*`,
      `Room Code: \`${roomCode.toUpperCase()}\``,
    ];
    if (hasPassword) {
      lines.push('Note: This room is password-protected (ask me for the room password).');
    }
    lines.push('', `Join directly: ${inviteUrl}`);
    return lines.join('\n');
  }, [roomTitle, roomCode, hasPassword, inviteUrl]);

  const whatsappHref = useMemo(
    () => `https://wa.me/?text=${encodeURIComponent(whatsappMessage)}`,
    [whatsappMessage]
  );

  if (!isOpen) return null;

  const copyText = async (text: string, onSuccess: () => void) => {
    try {
      await navigator.clipboard.writeText(text);
      onSuccess();
    } catch {
      window.prompt('Copy invite:', text);
    }
  };

  const handleCopyLink = () => {
    void copyText(inviteUrl, () => {
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 2200);
    });
  };

  const handleCopyWhatsappMessage = () => {
    void copyText(whatsappMessage, () => {
      setCopiedWhatsappMsg(true);
      window.setTimeout(() => setCopiedWhatsappMsg(false), 2200);
    });
  };

  const handleSendEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    setEmailError(null);
    const trimmedEmail = recipientEmail.trim();
    if (!trimmedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      setEmailError('Enter a valid recipient email address.');
      return;
    }

    setSendingEmail(true);
    try {
      await api.inviteRoomByEmail(roomCode, {
        email: trimmedEmail,
        inviteUrl,
        personalNote: personalNote.trim() || undefined,
      });
      setSentToEmail(trimmedEmail);
      setRecipientEmail('');
      setPersonalNote('');
    } catch (err) {
      if (err instanceof ApiError) {
        setEmailError(err.message);
      } else {
        setEmailError('Could not send the invitation email right now. Please try again.');
      }
    } finally {
      setSendingEmail(false);
    }
  };

  // Theme-aware tokens (Warm Architectural Studio vs Matte Espresso Broadcast)
  const panelCls = isDark
    ? 'border-[#2E2924] bg-[#191614] text-[#F4EFE6]'
    : 'border-stone-strong bg-paper text-ink';
  const surfaceCls = isDark
    ? 'border-[#2E2924] bg-[#211D1A] text-[#F4EFE6]'
    : 'border-stone-line bg-stone-surface/85 text-ink';
  const mutedTextCls = isDark ? 'text-[#B5ABA0]' : 'text-ink-muted';
  const inputCls = isDark
    ? 'border-[#38322C] bg-[#141210] text-[#F4EFE6] placeholder:text-[#7A7168] focus:border-[#D14D28]'
    : 'border-stone-strong bg-paper text-ink placeholder:text-ink-subtle/75 focus:border-ink';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="share-invite-modal-title"
        onClick={(e) => e.stopPropagation()}
        className={`w-full max-w-lg max-h-[92vh] overflow-y-auto rounded-3xl border p-6 shadow-2xl space-y-5 ${panelCls}`}
      >
        {/* Modal Header */}
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-terracotta">
                STUDIO INVITATION
              </span>
              <code
                className={`rounded-md px-2 py-0.5 font-mono text-[11px] font-semibold tracking-wider ${
                  isDark ? 'bg-[#26211D] text-[#F4EFE6]' : 'bg-stone-surface text-ink'
                }`}
              >
                {roomCode.toUpperCase()}
              </code>
              {hasPassword && (
                <span
                  className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-mono text-[10px] ${
                    isDark
                      ? 'bg-[#2A2318] text-[#E6B15C]'
                      : 'bg-ochre-soft text-[#8A5A11]'
                  }`}
                >
                  <Lock className="h-2.5 w-2.5" />
                  Password Protected
                </span>
              )}
            </div>
            <h2
              id="share-invite-modal-title"
              className="font-display text-2xl font-semibold truncate"
            >
              Invite to {roomTitle || 'Studio Room'}
            </h2>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close invite dialog"
            className={`rounded-xl p-2 transition-colors ${
              isDark
                ? 'text-[#B5ABA0] hover:bg-[#2A2520] hover:text-[#F4EFE6]'
                : 'text-ink-muted hover:bg-stone-surface hover:text-ink'
            }`}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Direct Invite Link Copy Strip */}
        <div className={`rounded-2xl border p-3 space-y-2 ${surfaceCls}`}>
          <div className="flex items-center justify-between gap-2">
            <span className={`font-mono text-[10px] uppercase tracking-[0.14em] ${mutedTextCls}`}>
              Direct Studio Link
            </span>
            {hasFragmentKey && (
              <span className="inline-flex items-center gap-1 font-mono text-[10px] text-[#4F8A70]">
                <ShieldCheck className="h-3 w-3" />
                Includes E2EE key
              </span>
            )}
          </div>
          <div className="flex items-center gap-2">
            <input
              type="text"
              readOnly
              value={inviteUrl}
              aria-label="Room invite URL"
              onFocus={(e) => e.currentTarget.select()}
              className={`w-full min-w-0 rounded-xl border px-3 py-2 font-mono text-xs focus:outline-none ${inputCls}`}
            />
            <button
              type="button"
              onClick={handleCopyLink}
              className="tactile-btn shrink-0 inline-flex items-center gap-1.5 rounded-xl border border-terracotta bg-terracotta px-3.5 py-2 font-mono text-xs font-semibold text-paper hover:bg-terracotta-hover"
            >
              {copiedLink ? (
                <>
                  <Check className="h-3.5 w-3.5" />
                  <span>Copied</span>
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" />
                  <span>Copy</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* 3-Tab Switcher: Email / WhatsApp / QR Code */}
        <div
          role="tablist"
          aria-label="Invite channels"
          className={`grid grid-cols-3 gap-1.5 rounded-2xl border p-1 ${surfaceCls}`}
        >
          {[
            { id: 'email' as ShareTab, label: 'Email Invite', icon: Mail },
            { id: 'whatsapp' as ShareTab, label: 'WhatsApp', icon: MessageCircle },
            { id: 'qr' as ShareTab, label: 'QR Code', icon: QrCode },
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
                className={`inline-flex items-center justify-center gap-1.5 rounded-xl py-2.5 px-2 text-xs font-semibold transition-all ${
                  selected
                    ? isDark
                      ? 'bg-[#F4EFE6] text-[#141210] shadow-sm'
                      : 'bg-ink text-paper shadow-sm'
                    : isDark
                      ? 'text-[#B5ABA0] hover:text-[#F4EFE6]'
                      : 'text-ink-muted hover:text-ink'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        {/* TAB 1: EMAIL INVITE */}
        {activeTab === 'email' && (
          <div role="tabpanel" className="space-y-4">
            {sentToEmail ? (
              <div
                className={`rounded-2xl border p-5 text-center space-y-3 ${
                  isDark
                    ? 'border-[#3D6B59]/50 bg-[#1B2823] text-[#E1ECE7]'
                    : 'border-sage/35 bg-sage-soft text-sage'
                }`}
              >
                <CheckCircle2 className="mx-auto h-8 w-8" />
                <div className="space-y-1">
                  <p className="font-display text-lg font-semibold">
                    Invitation email sent to {sentToEmail}
                  </p>
                  <p className={`text-xs ${isDark ? 'text-[#B8D2C6]' : 'text-ink-muted'}`}>
                    Your guest received a branded Cadence invite card with the direct room link.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setSentToEmail(null)}
                  className="tactile-btn inline-flex items-center gap-1.5 rounded-xl border border-current px-3.5 py-2 font-mono text-xs font-semibold hover:opacity-85"
                >
                  <Mail className="h-3.5 w-3.5" />
                  <span>Invite another guest</span>
                </button>
              </div>
            ) : (
              <form onSubmit={handleSendEmail} className="space-y-4" noValidate>
                {emailError && (
                  <div
                    role="alert"
                    className={`flex items-start gap-2.5 rounded-xl border px-3.5 py-2.5 text-xs font-medium ${
                      isDark
                        ? 'border-[#D14D28]/50 bg-[#2C1A16] text-[#F5B09B]'
                        : 'border-terracotta/40 bg-terracotta-soft text-[#8F2F14]'
                    }`}
                  >
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-terracotta" />
                    <span>{emailError}</span>
                  </div>
                )}

                <div className="space-y-1.5">
                  <label
                    htmlFor="invite-recipient-email"
                    className={`block font-mono text-[11px] font-semibold uppercase tracking-wider ${mutedTextCls}`}
                  >
                    Guest Email Address
                  </label>
                  <input
                    id="invite-recipient-email"
                    type="email"
                    required
                    value={recipientEmail}
                    onChange={(e) => {
                      setRecipientEmail(e.target.value);
                      if (emailError) setEmailError(null);
                    }}
                    placeholder="colleague@studio.com"
                    className={`w-full rounded-xl border px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-terracotta/25 ${inputCls}`}
                  />
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label
                      htmlFor="invite-personal-note"
                      className={`block font-mono text-[11px] font-semibold uppercase tracking-wider ${mutedTextCls}`}
                    >
                      Personal Note (Optional)
                    </label>
                    <span className={`font-mono text-[10px] ${mutedTextCls}`}>
                      {personalNote.length}/280
                    </span>
                  </div>
                  <textarea
                    id="invite-personal-note"
                    rows={3}
                    maxLength={280}
                    value={personalNote}
                    onChange={(e) => setPersonalNote(e.target.value)}
                    placeholder="Quick note about the agenda or timing…"
                    className={`w-full resize-none rounded-xl border px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-terracotta/25 ${inputCls}`}
                  />
                </div>

                <button
                  type="submit"
                  disabled={sendingEmail}
                  className="tactile-btn w-full inline-flex items-center justify-center gap-2 rounded-xl border border-[#B03D1D] bg-terracotta px-5 py-3 text-sm font-semibold text-paper shadow-tactile-accent hover:bg-terracotta-hover disabled:opacity-60"
                >
                  <Send className="h-4 w-4" />
                  <span>{sendingEmail ? 'Sending Invitation…' : 'Send Branded Email Invite'}</span>
                </button>
              </form>
            )}
          </div>
        )}

        {/* TAB 2: WHATSAPP */}
        {activeTab === 'whatsapp' && (
          <div role="tabpanel" className="space-y-4">
            <div className={`rounded-2xl border p-4 space-y-2 ${surfaceCls}`}>
              <span className={`block font-mono text-[10px] uppercase tracking-[0.14em] ${mutedTextCls}`}>
                Ready-to-send message preview
              </span>
              <pre
                className={`whitespace-pre-wrap break-all font-sans text-xs leading-relaxed ${
                  isDark ? 'text-[#E7E0D4]' : 'text-ink'
                }`}
              >
                {whatsappMessage}
              </pre>
            </div>

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <a
                href={whatsappHref}
                target="_blank"
                rel="noopener noreferrer"
                className="tactile-btn inline-flex items-center justify-center gap-2 rounded-xl border border-[#2E5445] bg-[#3D6B59] px-4 py-3 text-sm font-semibold text-[#F6F3EC] shadow-sm hover:bg-[#32594A]"
              >
                <MessageCircle className="h-4 w-4" />
                <span>Share on WhatsApp</span>
                <ExternalLink className="h-3.5 w-3.5 opacity-80" />
              </a>

              <button
                type="button"
                onClick={handleCopyWhatsappMessage}
                className={`tactile-btn inline-flex items-center justify-center gap-2 rounded-xl border px-4 py-3 text-sm font-semibold ${
                  isDark
                    ? 'border-[#38322C] bg-[#26211D] text-[#F4EFE6] hover:bg-[#2F2924]'
                    : 'border-stone-strong bg-stone-surface text-ink hover:bg-stone-deep'
                }`}
              >
                {copiedWhatsappMsg ? (
                  <>
                    <Check className="h-4 w-4 text-[#4F8A70]" />
                    <span>Message Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-4 w-4" />
                    <span>Copy Invite Message</span>
                  </>
                )}
              </button>
            </div>
          </div>
        )}

        {/* TAB 3: BRANDED QR CODE */}
        {activeTab === 'qr' && (
          <div role="tabpanel" className="space-y-4">
            <p className={`text-center text-xs leading-relaxed ${mutedTextCls}`}>
              Point any iPhone or Android camera at this studio card to open the encrypted lobby
              instantly.
            </p>

            <BrandQrCode
              value={inviteUrl}
              roomCode={roomCode}
              roomTitle={roomTitle}
              showDownloadButton
            />

            <div className="flex justify-center">
              <button
                type="button"
                onClick={handleCopyLink}
                className={`tactile-btn inline-flex items-center gap-1.5 rounded-xl border px-4 py-2 font-mono text-xs font-medium ${
                  isDark
                    ? 'border-[#38322C] bg-[#26211D] text-[#F4EFE6] hover:bg-[#2F2924]'
                    : 'border-stone-line bg-paper text-ink hover:border-stone-strong'
                }`}
              >
                {copiedLink ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-[#4F8A70]" />
                    <span>Invite Link Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" />
                    <span>Copy Invite Link</span>
                  </>
                )}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
