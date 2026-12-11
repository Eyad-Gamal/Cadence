import React from 'react';
import { Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import {
  ArrowRight,
  FileCheck2,
  KeyRound,
  Lock,
  Radio,
  Scale,
  Server,
  ShieldCheck,
} from 'lucide-react';
import { SiteHeader } from '../components/layout/SiteHeader';
import { SiteFooter } from '../components/layout/SiteFooter';
import { TactileButton } from '../components/ui/TactileButton';
import { useAuth } from '../context/AuthContext';
import { useSeo } from '../lib/seo';

export type LegalPageSection = 'privacy' | 'terms' | 'security';

interface LegalPageProps {
  section: LegalPageSection;
}

const PAGE_META: Record<
  LegalPageSection,
  {
    eyebrow: string;
    title: string;
    seoTitle: string;
    description: string;
    canonicalPath: string;
    subtitle: string;
    updated: string;
  }
> = {
  security: {
    eyebrow: 'ARCHITECTURE · CRYPTOGRAPHY',
    title: 'Security & Encryption Architecture',
    seoTitle: 'Security & Encryption Architecture — Cadence',
    description:
      'Explore how Cadence protects 1080p WebRTC video calls with DTLS/SRTP, AES-256-GCM end-to-end encrypted chat, salted scrypt credentials, room-scoped tokens, and magic-byte file verification.',
    canonicalPath: '/security',
    subtitle:
      'Every room boundary, media channel, chat packet, and uploaded file in Cadence is verified and encrypted using standard, auditable primitives.',
    updated: 'Last reviewed December 2026',
  },
  privacy: {
    eyebrow: 'TRUST · DATA STEWARDSHIP',
    title: 'Privacy Policy',
    seoTitle: 'Privacy Policy — Cadence',
    description:
      'Read how Cadence handles media streams, end-to-end encrypted chat, account credentials, and uploaded room files with zero ad tracking or data resale.',
    canonicalPath: '/privacy',
    subtitle:
      'Cadence is built to keep private conversations private. Media streams travel peer-to-peer, chat supports client-side E2EE, and we never run third-party ad trackers.',
    updated: 'Effective December 2026',
  },
  terms: {
    eyebrow: 'AGREEMENT · SERVICE TERMS',
    title: 'Terms of Service',
    seoTitle: 'Terms of Service — Cadence',
    description:
      'Terms governing your use of Cadence encrypted video rooms, collaborative whiteboard sessions, host moderation controls, and studio file sharing.',
    canonicalPath: '/terms',
    subtitle:
      'Plain-language terms for hosting and joining sessions on Cadence. Clear expectations for accounts, room hosts, participants, and acceptable use.',
    updated: 'Effective December 2026',
  },
};

const NAV_TABS: { id: LegalPageSection; label: string; to: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: 'security', label: 'Security Architecture', to: '/security', icon: ShieldCheck },
  { id: 'privacy', label: 'Privacy Policy', to: '/privacy', icon: Lock },
  { id: 'terms', label: 'Terms of Service', to: '/terms', icon: Scale },
];

export const LegalPage: React.FC<LegalPageProps> = ({ section }) => {
  const { isAuthenticated } = useAuth();
  const meta = PAGE_META[section];

  useSeo({
    title: meta.seoTitle,
    description: meta.description,
    canonicalPath: meta.canonicalPath,
  });

  return (
    <div className="paper-grain min-h-screen flex flex-col bg-paper text-ink overflow-x-clip">
      <SiteHeader />

      <main className="flex-1">
        {/* Editorial Header */}
        <section className="border-b border-stone-line studio-grid-bg">
          <div className="mx-auto max-w-5xl px-4 py-12 sm:px-6 lg:px-8 lg:py-16 space-y-6">
            <div className="flex flex-wrap items-center gap-2">
              {NAV_TABS.map((tab) => {
                const Icon = tab.icon;
                const active = tab.id === section;
                return (
                  <Link
                    key={tab.id}
                    to={tab.to}
                    aria-current={active ? 'page' : undefined}
                    className={`inline-flex items-center gap-2 rounded-xl border px-3.5 py-2 text-xs font-semibold transition-all ${
                      active
                        ? 'border-ink bg-ink text-paper shadow-tactile-sm'
                        : 'border-stone-strong bg-paper/90 text-ink-muted hover:border-ink hover:text-ink'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    <span>{tab.label}</span>
                  </Link>
                );
              })}
            </div>

            <motion.div
              key={section}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.3 }}
              className="space-y-4"
            >
              <span className="inline-flex items-center gap-2 font-mono text-xs font-semibold uppercase tracking-[0.18em] text-terracotta">
                <span className="h-2 w-2 rounded-full bg-terracotta" />
                {meta.eyebrow}
              </span>
              <h1 className="font-display text-4xl font-semibold tracking-tight text-ink sm:text-5xl">
                {meta.title}
              </h1>
              <p className="max-w-3xl text-base leading-relaxed text-ink-muted sm:text-lg">
                {meta.subtitle}
              </p>
              <p className="font-mono text-xs uppercase tracking-wider text-ink-subtle">
                {meta.updated}
              </p>
            </motion.div>
          </div>
        </section>

        {/* Document Body */}
        <article className="mx-auto max-w-5xl px-4 py-14 sm:px-6 lg:px-8 space-y-12">
          {section === 'security' && (
            <>
              {/* Spec Summary Grid */}
              <section aria-label="Cryptographic specification summary" className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                {[
                  { label: 'MEDIA TRANSPORT', value: 'DTLS 1.2 + SRTP', detail: 'Peer-to-peer WebRTC mesh' },
                  { label: 'CLIENT E2EE', value: 'AES-256-GCM', detail: 'PBKDF2 120k SHA-256 + 12B IV' },
                  { label: 'AT-REST STORAGE', value: 'AES-256-GCM', detail: 'Authenticated ciphertext + tag' },
                  { label: 'PASSWORD KDF', value: 'Node scrypt', detail: '16B random salt + timingSafeEqual' },
                ].map((spec) => (
                  <div
                    key={spec.label}
                    className="rounded-2xl border border-stone-line bg-stone-surface/80 p-5 space-y-1.5"
                  >
                    <span className="block font-mono text-[10px] uppercase tracking-[0.16em] text-ink-subtle">
                      {spec.label}
                    </span>
                    <span className="block font-display text-xl font-semibold text-ink">
                      {spec.value}
                    </span>
                    <span className="block font-mono text-[11px] text-ink-muted">
                      {spec.detail}
                    </span>
                  </div>
                ))}
              </section>

              {/* Deep Architecture Cards */}
              <section className="grid grid-cols-1 gap-6 md:grid-cols-2">
                <div className="rounded-2xl border border-stone-line bg-paper p-7 shadow-card space-y-3">
                  <div className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-terracotta/25 bg-terracotta-soft text-terracotta">
                    <Radio className="h-5 w-5" />
                  </div>
                  <h2 className="font-display text-2xl font-semibold text-ink">
                    1. Peer-Isolated WebRTC Media &amp; TURN
                  </h2>
                  <p className="text-sm leading-relaxed text-ink-muted">
                    Audio, 1080p camera video, and concurrent screen-share tracks flow directly
                    between browsers using WebRTC’s mandatory DTLS key exchange and SRTP media
                    encryption. Signaling offers, answers, and ICE candidates are strictly
                    authorized and relayed only between admitted sockets in the same room. When a
                    TURN relay is configured for restrictive NATs, ICE credentials are delivered
                    exclusively via an authenticated room-token endpoint.
                  </p>
                </div>

                <div className="rounded-2xl border border-stone-line bg-paper p-7 shadow-card space-y-3">
                  <div className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-sage/25 bg-sage-soft text-sage">
                    <Lock className="h-5 w-5" />
                  </div>
                  <h2 className="font-display text-2xl font-semibold text-ink">
                    2. Dual-Layer Encrypted Messaging
                  </h2>
                  <p className="text-sm leading-relaxed text-ink-muted">
                    Room chat uses browser-native Web Crypto API AES-256-GCM end-to-end encryption
                    with a non-extractable 256-bit key derived via PBKDF2 (120,000 SHA-256
                    iterations) from the invite URL <code className="font-mono text-xs">#k=</code>{' '}
                    fragment key and/or an optional custom passphrase (falling back to a room-code
                    key when neither is set), with a fresh 12-byte random IV per message and a
                    visual safety fingerprint. Every persisted message row is additionally sealed at
                    rest using server-side AES-256-GCM authenticated encryption with separate IV and
                    authentication tag columns.
                  </p>
                </div>

                <div className="rounded-2xl border border-stone-line bg-paper p-7 shadow-card space-y-3">
                  <div className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-ochre/30 bg-ochre-soft text-ochre">
                    <KeyRound className="h-5 w-5" />
                  </div>
                  <h2 className="font-display text-2xl font-semibold text-ink">
                    3. Scoped Credentials &amp; Host Authority
                  </h2>
                  <p className="text-sm leading-relaxed text-ink-muted">
                    User and room passwords are never stored in plaintext — they are salted with 16
                    cryptographically random bytes, hashed with scrypt, and verified with
                    constant-time comparison. Active studio sessions require a short-lived,
                    room-scoped JWT token distinct from the user auth cookie. Host governance
                    actions — waiting room admission, whiteboard locking, Server Mute, and Server
                    Camera Lock — are enforced authoritatively on the server and persist across
                    rejoins by user ID.
                  </p>
                </div>

                <div className="rounded-2xl border border-stone-line bg-paper p-7 shadow-card space-y-3">
                  <div className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-stone-strong bg-stone-deep text-ink">
                    <FileCheck2 className="h-5 w-5" />
                  </div>
                  <h2 className="font-display text-2xl font-semibold text-ink">
                    4. Magic-Byte File Verification Pipeline
                  </h2>
                  <p className="text-sm leading-relaxed text-ink-muted">
                    Uploaded room files (up to 10 MB) are validated against a strict MIME and
                    extension allowlist, inspected at the binary magic-byte level to reject spoofed
                    executables or scripts, written outside public static directories under random
                    UUID filenames, and streamed back only to authenticated room members with
                    forced <code className="font-mono text-xs">Content-Disposition: attachment</code>{' '}
                    and <code className="font-mono text-xs">X-Content-Type-Options: nosniff</code>{' '}
                    headers.
                  </p>
                </div>
              </section>

              {/* Matte Charcoal Deployment Hardening Panel */}
              <section className="rounded-3xl border border-[#2C2723] bg-studio-bg p-8 text-studio-ivory shadow-xl space-y-5">
                <div className="flex items-center gap-2.5 font-mono text-xs uppercase tracking-[0.16em] text-sage-light">
                  <Server className="h-4 w-4" />
                  <span>Production Defense-in-Depth</span>
                </div>
                <h2 className="font-display text-2xl font-semibold text-studio-ivory sm:text-3xl">
                  Hardened HTTP Headers, Validation &amp; Transport Security
                </h2>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-3 text-xs leading-relaxed text-[#C8BFAF]">
                  <div className="rounded-xl border border-[#2C2723] bg-studio-surface p-4 space-y-1.5">
                    <span className="font-mono text-[11px] font-semibold text-studio-ivory">
                      Strict Schema &amp; Rate Limits
                    </span>
                    <p>
                      Every REST payload and Socket.io event is validated with strict Zod schemas.
                      Dedicated brute-force rate limiters guard authentication, room verification,
                      file uploads, and real-time event floods.
                    </p>
                  </div>
                  <div className="rounded-xl border border-[#2C2723] bg-studio-surface p-4 space-y-1.5">
                    <span className="font-mono text-[11px] font-semibold text-studio-ivory">
                      Helmet CSP &amp; CORS Allowlist
                    </span>
                    <p>
                      Strict Content-Security-Policy, Deny framing, explicit CORS origin allowlists,
                      secure cookie attributes, and automatic secret strength checks prevent
                      misconfigured production boots.
                    </p>
                  </div>
                  <div className="rounded-xl border border-[#2C2723] bg-studio-surface p-4 space-y-1.5">
                    <span className="font-mono text-[11px] font-semibold text-studio-ivory">
                      Self-Hosted Data Sovereignty
                    </span>
                    <p>
                      Cadence deploys cleanly on your own infrastructure behind automatic HTTPS
                      reverse proxies so room metadata, encrypted logs, and uploaded artifacts stay
                      under your direct operational control.
                    </p>
                  </div>
                </div>
              </section>
            </>
          )}

          {section === 'privacy' && (
            <div className="space-y-8">
              {[
                {
                  heading: '1. Information We Collect',
                  body: 'When you create a Cadence account, we store your display name, email address, a salted scrypt password hash, and account creation timestamp. When you create or join a room, we record basic room metadata (title, room code, host ID, active status, and participant join/leave timestamps) necessary to operate real-time sessions and waiting rooms.',
                },
                {
                  heading: '2. Video, Audio & Screen Sharing Streams',
                  body: 'Cadence uses direct peer-to-peer WebRTC connections encrypted in transit with DTLS and SRTP. Your live camera video, microphone audio, and screen-share feeds are not recorded, archived, or inspected by Cadence servers. When a TURN server is used to traverse strict firewalls, it relays only encrypted SRTP packets without access to decryption keys.',
                },
                {
                  heading: '3. End-to-End Encrypted Chat & Shared Files',
                  body: 'Chat messages are encrypted in your browser with Web Crypto AES-256-GCM (derived from the invite #k= URL fragment key and/or custom passphrase, or a room-code fallback when neither is set) before transmission; the server stores only ciphertext alongside an additional at-rest AES-256-GCM layer. Files you choose to upload to a room are verified for safety, stored under randomized filenames outside public web roots, and accessible solely to authenticated participants of that room.',
                },
                {
                  heading: '4. Cookies, Local Storage & Zero Trackers',
                  body: 'Cadence uses strictly necessary HttpOnly authentication cookies and browser session storage for room-scoped access tokens, #k= invite fragment keys, and local audio/video preferences. We do not embed advertising pixels, behavioral analytics scripts, or third-party data brokers, and we never sell or rent user information.',
                },
                {
                  heading: '5. Data Retention & Your Control',
                  body: 'Room hosts can end sessions at any time, immediately closing active real-time rooms. On self-hosted Cadence deployments, the server operator retains full control over database backups, room history retention policies, and file cleanup schedules. To request account or data deletion on a hosted instance, contact the instance administrator.',
                },
              ].map((item) => (
                <section
                  key={item.heading}
                  className="rounded-2xl border border-stone-line bg-paper p-6 sm:p-7 shadow-card space-y-2.5"
                >
                  <h2 className="font-display text-2xl font-semibold text-ink">{item.heading}</h2>
                  <p className="text-sm leading-relaxed text-ink-muted sm:text-base">{item.body}</p>
                </section>
              ))}
            </div>
          )}

          {section === 'terms' && (
            <div className="space-y-8">
              {[
                {
                  heading: '1. Acceptance & Account Responsibility',
                  body: 'By registering an account or entering a Cadence studio room, you agree to these Terms of Service. You are responsible for maintaining the confidentiality of your login credentials, room passwords, and shared E2EE passphrases, as well as all activity conducted under your account.',
                },
                {
                  heading: '2. Acceptable Use',
                  body: 'You agree not to use Cadence to transmit unlawful content, distribute malware or spoofed files, attempt unauthorized access to rooms or signaling channels, circumvent host moderation controls, or interfere with network stability through automated abuse or denial-of-service traffic.',
                },
                {
                  heading: '3. Room Hosts & Moderation Authority',
                  body: 'Room hosts control access and live studio governance for their sessions. Hosts may require room passwords, enable waiting rooms to admit or decline guests, lock the collaborative whiteboard, silence microphones or disable cameras (including persistent Server Mute and Cam Lock for the active session), and end the meeting for all participants.',
                },
                {
                  heading: '4. Shared Content & File Uploads',
                  body: 'You retain ownership of drawings, messages, and files you share inside Cadence rooms. By uploading a file or drawing on a shared whiteboard, you grant fellow admitted room participants permission to view and download that material within the session. Uploads are limited to supported document, image, and archive formats up to 10 MB.',
                },
                {
                  heading: '5. Availability & Limitation of Liability',
                  body: 'Cadence is provided on an “as is” and “as available” basis. Real-time audio and video quality depends on participant hardware, browser capabilities, and network conditions. To the fullest extent permitted by law, Cadence and its operators are not liable for indirect, incidental, or consequential damages arising from session interruptions or loss of user-managed passphrases.',
                },
              ].map((item) => (
                <section
                  key={item.heading}
                  className="rounded-2xl border border-stone-line bg-paper p-6 sm:p-7 shadow-card space-y-2.5"
                >
                  <h2 className="font-display text-2xl font-semibold text-ink">{item.heading}</h2>
                  <p className="text-sm leading-relaxed text-ink-muted sm:text-base">{item.body}</p>
                </section>
              ))}
            </div>
          )}

          {/* Bottom Studio Action Banner */}
          <section className="flex flex-col items-start justify-between gap-5 rounded-3xl border border-stone-strong bg-stone-surface p-7 sm:flex-row sm:items-center shadow-card">
            <div className="space-y-1.5">
              <span className="font-mono text-[11px] uppercase tracking-[0.16em] text-sage">
                Ready for your next session
              </span>
              <h2 className="font-display text-2xl font-semibold text-ink">
                Launch a private 1080p studio room in seconds.
              </h2>
            </div>
            <TactileButton
              to={isAuthenticated ? '/dashboard' : '/register'}
              variant="primary"
              size="md"
              className="shrink-0"
            >
              <span>{isAuthenticated ? 'Open Studio Console' : 'Get Started Free'}</span>
              <ArrowRight className="h-4 w-4" />
            </TactileButton>
          </section>
        </article>
      </main>

      <SiteFooter />
    </div>
  );
};
