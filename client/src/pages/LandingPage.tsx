import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowRight,
  ChevronDown,
  FileCheck2,
  KeyRound,
  Lock,
  MonitorUp,
  PenTool,
  Radio,
  ShieldCheck,
  Sliders,
  Video,
} from 'lucide-react';
import { SiteHeader } from '../components/layout/SiteHeader';
import { SiteFooter } from '../components/layout/SiteFooter';
import { StudioScene3D } from '../components/three/StudioScene3D';
import { TactileButton } from '../components/ui/TactileButton';
import { TiltCard3D } from '../components/ui/TiltCard3D';
import { useAuth } from '../context/AuthContext';
import {
  extractFragmentKeyFromHash,
  getRoomFragmentKey,
  saveRoomFragmentKey,
} from '../lib/crypto';
import { useSeo } from '../lib/seo';

const FEATURES = [
  {
    index: '01',
    icon: Video,
    tag: '1080P HD · DUAL STREAM',
    title: 'Simultaneous Camera & Screen Share',
    description:
      'Stream true 1080p HD camera video alongside a crisp 6 Mbps screen share without hiding your face. Click any tile or cycle feeds smoothly with our multi-stream stage switcher.',
    accent: 'text-terracotta bg-terracotta-soft border-terracotta/25',
  },
  {
    index: '02',
    icon: PenTool,
    tag: '3600 × 2400 ARTBOARD',
    title: 'Pannable, Zoomable Studio Whiteboard',
    description:
      'Sketch architectures, annotate designs, and pan or scroll-zoom across an expansive synchronized drafting board with full-stage expansion, PNG snapshots, and live host lock.',
    accent: 'text-sage bg-sage-soft border-sage/25',
  },
  {
    index: '03',
    icon: Lock,
    tag: 'AES-256-GCM E2EE',
    title: 'End-to-End Encrypted Chat & Safety Keys',
    description:
      'Derive a non-extractable AES-256-GCM room key in your browser via Web Crypto PBKDF2 SHA-256 from the invite #k= URL fragment key and/or custom passphrase (or a room-code fallback when neither is set), with unique 12-byte IVs and visual fingerprints, reinforced by authenticated encryption at rest.',
    accent: 'text-ochre bg-ochre-soft border-ochre/30',
  },
  {
    index: '04',
    icon: FileCheck2,
    tag: 'HOST GOVERNANCE + FILES',
    title: 'Studio Moderation & Verified File Drop',
    description:
      'Run orderly sessions with waiting rooms, one-click Mute All, and persistent Server Mute & Cam Lock. Share files up to 10 MB with magic-byte verification and room-scoped downloads.',
    accent: 'text-ink bg-stone-deep border-stone-strong',
  },
];

const FAQS = [
  {
    q: 'How does Cadence protect video calls and chat messages?',
    a: 'Video and audio streams travel peer-to-peer over WebRTC using mandatory DTLS and SRTP encryption. Chat messages use client-side Web Crypto API AES-256-GCM end-to-end encryption derived from the invite #k= URL fragment key and/or a custom shared passphrase (or a room-code fallback key when neither is set) with unique 12-byte initialization vectors, alongside AES-256-GCM authenticated encryption at rest on the server.',
  },
  {
    q: 'Do participants need to install desktop software to join a room?',
    a: 'No downloads or browser extensions are required. Every Cadence studio room runs directly in modern desktop and mobile browsers using native WebRTC, Canvas, and Web Crypto APIs.',
  },
  {
    q: 'Can hosts control who enters a studio room and manage participant mics or cameras?',
    a: 'Yes. Hosts can require a room password, enable a waiting room to admit or decline guests individually, lock or unlock the collaborative whiteboard in real time, mute all participants, apply persistent Server Mute or Server Camera Lock, and end the session for everyone.',
  },
  {
    q: 'How are uploaded files checked and shared inside a meeting?',
    a: 'Every uploaded file is validated against an allowlist of MIME types and inspected by magic-byte signature verification up to 10 MB, stored with a randomized filename outside public directories, and served strictly to authenticated participants holding a valid room access token.',
  },
];

function extractRoomCode(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const match = trimmed.match(/(?:\/room\/|\/join\/)([A-Za-z0-9-]+)/i);
  if (match && match[1]) {
    return match[1].toUpperCase();
  }
  return trimmed.replace(/[^A-Za-z0-9-]/g, '').toUpperCase();
}

export const LandingPage: React.FC = () => {
  const { isAuthenticated } = useAuth();
  const navigate = useNavigate();
  const [joinInput, setJoinInput] = useState('');
  const [joinError, setJoinError] = useState('');
  const [openFaq, setOpenFaq] = useState<number | null>(0);

  useSeo({
    title: 'Cadence — Encrypted Spatial Video Studio & Real-Time Collaboration',
    description:
      'Host 1080p peer-to-peer WebRTC video rooms with simultaneous camera and screen sharing, a 3600×2400 pan-and-zoom collaborative whiteboard, AES-256-GCM end-to-end encrypted chat, and host moderation controls.',
    canonicalPath: '/',
  });

  const handleJoinSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const code = extractRoomCode(joinInput);
    if (code.length < 4) {
      setJoinError('Enter a valid room code such as ABC-DEF-GHI or paste an invite link.');
      return;
    }
    setJoinError('');
    const hashIdx = joinInput.indexOf('#');
    const pastedKey =
      hashIdx >= 0 ? extractFragmentKeyFromHash(joinInput.slice(hashIdx)) : '';
    if (pastedKey) {
      saveRoomFragmentKey(code, pastedKey);
    }
    const activeKey = pastedKey || getRoomFragmentKey(code);
    const hashSuffix = activeKey ? `#k=${encodeURIComponent(activeKey)}` : '';
    navigate(`/room/${encodeURIComponent(code)}/lobby${hashSuffix}`);
  };

  return (
    <div className="paper-grain min-h-screen flex flex-col bg-paper text-ink overflow-x-clip">
      <SiteHeader />

      <main className="flex-1">
        {/* Editorial Split Hero */}
        <section className="relative overflow-hidden border-b border-stone-line studio-grid-bg">
          <div className="mx-auto max-w-7xl px-4 py-12 sm:px-6 lg:px-8 lg:py-20">
            <div className="grid grid-cols-1 items-center gap-12 lg:grid-cols-12 lg:gap-10">
              {/* Left Copy + Tactile Action Bar */}
              <motion.div
                initial={{ opacity: 0, y: 14 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
                className="lg:col-span-6 space-y-7"
              >
                <div className="inline-flex items-center gap-2.5 rounded-full border border-stone-strong bg-paper/95 px-3.5 py-1.5 shadow-sm">
                  <span className="h-2 w-2 rounded-full bg-terracotta" />
                  <span className="font-mono text-[11px] font-medium uppercase tracking-[0.16em] text-ink-muted">
                    1080p WebRTC · AES-256-GCM · Browser Native
                  </span>
                </div>

                <h1 className="font-display text-4xl font-semibold leading-[1.06] tracking-tight text-ink sm:text-5xl lg:text-[3.75rem]">
                  Video rooms built like a{' '}
                  <span className="italic font-medium text-terracotta">precision instrument.</span>
                </h1>

                <p className="max-w-xl text-base leading-relaxed text-ink-muted sm:text-lg">
                  Gather your team in a calm, low-latency studio. 1080p HD WebRTC video with
                  simultaneous camera and screen sharing, a multi-feed stage switcher, an expansive
                  pan-and-zoom whiteboard, and end-to-end encrypted messaging — right in the browser.
                </p>

                {/* Tactile Instant-Action Bar */}
                <div className="rounded-2xl border border-stone-strong bg-stone-surface/90 p-4 shadow-card space-y-4">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                    <TactileButton
                      to={isAuthenticated ? '/dashboard' : '/register?next=/dashboard'}
                      variant="accent"
                      size="lg"
                      className="w-full sm:w-auto shrink-0"
                    >
                      <Radio className="h-4 w-4" />
                      <span>Start a Studio Room</span>
                    </TactileButton>

                    <span className="hidden sm:inline-block font-mono text-xs text-ink-subtle px-1">
                      OR
                    </span>

                    <form
                      onSubmit={handleJoinSubmit}
                      className="flex flex-1 items-center gap-2"
                      noValidate
                    >
                      <label htmlFor="hero-room-code" className="sr-only">
                        Room code or invite link
                      </label>
                      <input
                        id="hero-room-code"
                        type="text"
                        value={joinInput}
                        onChange={(e) => {
                          setJoinInput(e.target.value);
                          if (joinError) setJoinError('');
                        }}
                        placeholder="ABC-DEF-GHI"
                        autoComplete="off"
                        className="w-full min-w-0 rounded-xl border border-stone-strong bg-paper px-3.5 py-3 font-mono text-sm uppercase tracking-wider text-ink placeholder:text-ink-subtle/70 focus:border-ink focus:outline-none focus:ring-2 focus:ring-terracotta/25"
                      />
                      <TactileButton type="submit" variant="primary" size="md" className="shrink-0 py-3">
                        <span>Join</span>
                        <ArrowRight className="h-4 w-4" />
                      </TactileButton>
                    </form>
                  </div>

                  {joinError && (
                    <p role="alert" className="text-xs font-medium text-terracotta">
                      {joinError}
                    </p>
                  )}

                  <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-stone-line pt-3 font-mono text-[11px] text-ink-muted">
                    <span className="inline-flex items-center gap-1.5">
                      <ShieldCheck className="h-3.5 w-3.5 text-sage" />
                      No app install
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <MonitorUp className="h-3.5 w-3.5 text-terracotta" />
                      Camera + screen together
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <KeyRound className="h-3.5 w-3.5 text-ochre" />
                      Host lock &amp; waiting rooms
                    </span>
                  </div>
                </div>
              </motion.div>

              {/* Right Interactive 3D Spatial Studio Diorama */}
              <motion.div
                initial={{ opacity: 0, scale: 0.97 }}
                animate={{ opacity: 1, scale: 1 }}
                transition={{ duration: 0.55, delay: 0.08, ease: [0.22, 1, 0.36, 1] }}
                className="lg:col-span-6 h-[390px] sm:h-[470px] lg:h-[520px] overflow-hidden"
              >
                <StudioScene3D />
              </motion.div>
            </div>
          </div>
        </section>

        {/* Architectural Spec Strip */}
        <section
          aria-label="Technical specifications"
          className="border-b border-stone-line bg-stone-surface/65"
        >
          <div className="mx-auto grid max-w-7xl grid-cols-2 divide-x divide-y sm:divide-y-0 divide-stone-line sm:grid-cols-4">
            {[
              { code: 'VIDEO', value: '1080p HD Mesh', note: '4 Mbps Cam · 6 Mbps Screen' },
              { code: 'CIPHER', value: 'AES-256-GCM', note: 'Client E2EE + At-Rest' },
              { code: 'CANVAS', value: '3600 × 2400', note: 'Pan, Zoom & Full-Stage' },
              { code: 'HOST', value: 'Live Controls', note: 'Server Mute & Cam Lock' },
            ].map((item) => (
              <div key={item.code} className="px-5 py-5 sm:px-6">
                <span className="block font-mono text-[10px] uppercase tracking-[0.18em] text-ink-subtle">
                  {item.code}
                </span>
                <span className="mt-1 block font-display text-lg font-semibold text-ink">
                  {item.value}
                </span>
                <span className="mt-0.5 block font-mono text-[11px] text-ink-muted">
                  {item.note}
                </span>
              </div>
            ))}
          </div>
        </section>

        {/* Architectural Feature Showcase */}
        <section
          id="capabilities"
          className="scroll-mt-20 mx-auto max-w-7xl px-4 py-20 sm:px-6 lg:px-8"
        >
          <div className="max-w-2xl space-y-3">
            <span className="font-mono text-xs font-semibold uppercase tracking-[0.18em] text-terracotta">
              01 / Studio Architecture
            </span>
            <h2 className="font-display text-3xl font-semibold tracking-tight text-ink sm:text-4xl">
              Every essential studio tool, crafted without clutter.
            </h2>
            <p className="text-base leading-relaxed text-ink-muted">
              No bloated wrappers, noisy popups, or compressed potato-quality video. Cadence pairs
              tactile studio ergonomics with native browser performance for teams that care about
              clarity.
            </p>
          </div>

          <div className="mt-12 grid grid-cols-1 gap-6 md:grid-cols-2">
            {FEATURES.map((feature) => {
              const Icon = feature.icon;
              return (
                <TiltCard3D key={feature.index} className="p-7">
                  <div className="flex h-full flex-col justify-between space-y-6">
                    <div className="flex items-start justify-between gap-4">
                      <div
                        className={`inline-flex h-12 w-12 items-center justify-center rounded-xl border ${feature.accent}`}
                      >
                        <Icon className="h-5 w-5" />
                      </div>
                      <span className="font-mono text-xs font-medium tracking-widest text-ink-subtle">
                        {feature.index} · {feature.tag}
                      </span>
                    </div>

                    <div className="space-y-2.5">
                      <h3 className="font-display text-2xl font-semibold tracking-tight text-ink">
                        {feature.title}
                      </h3>
                      <p className="text-sm leading-relaxed text-ink-muted">
                        {feature.description}
                      </p>
                    </div>
                  </div>
                </TiltCard3D>
              );
            })}
          </div>
        </section>

        {/* Security & Encryption Blueprint (Matte Charcoal Studio Card) */}
        <section
          id="security"
          className="scroll-mt-20 border-y border-stone-line bg-stone-surface/75 py-20"
        >
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div className="rounded-[28px] border border-[#2C2723] bg-studio-bg p-6 text-studio-ivory shadow-2xl sm:p-12">
              <div className="grid grid-cols-1 gap-10 lg:grid-cols-12">
                <div className="lg:col-span-5 space-y-5">
                  <div className="inline-flex items-center gap-2 rounded-full border border-[#352F2A] bg-studio-surface px-3 py-1 font-mono text-[11px] uppercase tracking-[0.16em] text-[#C8BFAF]">
                    <span className="h-2 w-2 rounded-full bg-sage-light" />
                    02 / Security Blueprint
                  </div>

                  <h2 className="font-display text-3xl font-semibold leading-tight tracking-tight text-studio-ivory sm:text-4xl">
                    Verifiable cryptography at every boundary.
                  </h2>

                  <p className="text-sm leading-relaxed text-[#B6ACA0] sm:text-base">
                    Security in Cadence is structural, not marketing gloss. Every authentication
                    secret, WebRTC signaling message, chat packet, and uploaded artifact is scoped
                    and verified before it crosses a room boundary.
                  </p>

                  <div className="flex flex-wrap items-center gap-3 pt-2">
                    <TactileButton
                      to={isAuthenticated ? '/dashboard' : '/register'}
                      variant="accent"
                      size="md"
                    >
                      <span>Create an Encrypted Room</span>
                      <ArrowRight className="h-4 w-4" />
                    </TactileButton>
                    <Link
                      to="/security"
                      className="inline-flex items-center gap-1.5 rounded-xl border border-[#3B3530] bg-studio-surface px-4 py-2.5 text-sm font-medium text-[#E7E0D4] hover:border-[#574F47] hover:text-studio-ivory transition-colors"
                    >
                      <span>Read Security Architecture</span>
                      <ArrowRight className="h-3.5 w-3.5" />
                    </Link>
                  </div>
                </div>

                <div className="lg:col-span-7 grid grid-cols-1 gap-4 sm:grid-cols-2">
                  {[
                    {
                      badge: 'LAYER 01',
                      title: 'Peer-Isolated Signaling & TURN',
                      body: 'WebRTC offers, answers, and ICE candidates relay strictly between admitted sockets inside the same room, with room-authenticated TURN support.',
                    },
                    {
                      badge: 'LAYER 02',
                      title: 'AES-256-GCM Dual Encryption',
                      body: 'Browser Web Crypto AES-256-GCM E2EE derived from the invite #k= URL fragment key and/or custom passphrase (or room-code fallback) with PBKDF2 SHA-256 + 12-byte IVs, backed by authenticated AES-256-GCM encryption at rest.',
                    },
                    {
                      badge: 'LAYER 03',
                      title: 'scrypt & Scoped Room Tokens',
                      body: 'User and room passwords use salted scrypt with constant-time comparison. Active rooms require short-lived scoped JWT room tokens.',
                    },
                    {
                      badge: 'LAYER 04',
                      title: 'Host Authority & File Guard',
                      body: 'Waiting room queues, persistent Server Mute & Cam Lock, whiteboard lock, plus magic-byte verification and forced attachment downloads.',
                    },
                  ].map((item) => (
                    <div
                      key={item.badge}
                      className="rounded-2xl border border-[#2C2723] bg-studio-surface p-5 space-y-2.5"
                    >
                      <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.18em] text-terracotta">
                        {item.badge}
                      </span>
                      <h3 className="font-display text-lg font-semibold text-studio-ivory">
                        {item.title}
                      </h3>
                      <p className="text-xs leading-relaxed text-[#B6ACA0]">{item.body}</p>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* FAQ Accordion (synced with JSON-LD FAQPage) */}
        <section
          id="faq"
          className="scroll-mt-20 mx-auto max-w-4xl px-4 py-20 sm:px-6 lg:px-8"
        >
          <div className="space-y-3 text-center">
            <span className="font-mono text-xs font-semibold uppercase tracking-[0.18em] text-terracotta">
              03 / Questions &amp; Answers
            </span>
            <h2 className="font-display text-3xl font-semibold tracking-tight text-ink sm:text-4xl">
              Clear answers before you go live.
            </h2>
          </div>

          <div className="mt-10 divide-y divide-stone-line rounded-2xl border border-stone-line bg-paper shadow-card overflow-hidden">
            {FAQS.map((item, index) => {
              const isOpen = openFaq === index;
              const panelId = `faq-panel-${index}`;
              return (
                <div key={item.q}>
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    aria-controls={panelId}
                    onClick={() => setOpenFaq(isOpen ? null : index)}
                    className="flex w-full items-center justify-between gap-4 px-6 py-5 text-left hover:bg-stone-surface/55 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-terracotta"
                  >
                    <span className="font-display text-lg font-medium text-ink">{item.q}</span>
                    <ChevronDown
                      className={`h-5 w-5 shrink-0 text-ink-muted transition-transform duration-200 ${
                        isOpen ? 'rotate-180 text-terracotta' : ''
                      }`}
                    />
                  </button>
                  <AnimatePresence initial={false}>
                    {isOpen && (
                      <motion.div
                        id={panelId}
                        initial={{ height: 0, opacity: 0 }}
                        animate={{ height: 'auto', opacity: 1 }}
                        exit={{ height: 0, opacity: 0 }}
                        transition={{ duration: 0.22, ease: 'easeOut' }}
                        className="overflow-hidden"
                      >
                        <div className="px-6 pb-6 pt-1 text-sm leading-relaxed text-ink-muted">
                          {item.a}
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              );
            })}
          </div>
        </section>

        {/* Final Studio CTA */}
        <section className="mx-auto max-w-7xl px-4 pb-20 sm:px-6 lg:px-8">
          <div className="flex flex-col items-start justify-between gap-6 rounded-3xl border border-stone-strong bg-stone-surface p-8 sm:flex-row sm:items-center sm:p-10 shadow-card">
            <div className="space-y-2">
              <span className="inline-flex items-center gap-1.5 font-mono text-[11px] uppercase tracking-[0.16em] text-sage">
                <Sliders className="h-3.5 w-3.5" />
                Ready in seconds
              </span>
              <h2 className="font-display text-2xl font-semibold text-ink sm:text-3xl">
                Open your first encrypted studio room.
              </h2>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <TactileButton
                to={isAuthenticated ? '/dashboard' : '/register'}
                variant="primary"
                size="lg"
              >
                <span>{isAuthenticated ? 'Go to Studio Console' : 'Create Free Account'}</span>
                <ArrowRight className="h-4 w-4" />
              </TactileButton>
            </div>
          </div>
        </section>
      </main>

      <SiteFooter />
    </div>
  );
};
