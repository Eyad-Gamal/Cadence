import React from 'react';
import { Link } from 'react-router-dom';
import { BrandMark } from './SiteHeader';

export const SiteFooter: React.FC = () => {
  return (
    <footer className="border-t border-stone-line bg-stone-surface/65">
      <div className="mx-auto max-w-7xl px-4 py-12 sm:px-6 lg:px-8">
        <div className="grid grid-cols-1 gap-10 md:grid-cols-12">
          <div className="md:col-span-5 space-y-4">
            <Link to="/" className="inline-flex items-center gap-3">
              <BrandMark className="h-8 w-8" />
              <div>
                <span className="font-display text-lg font-semibold text-ink">Cadence</span>
                <span className="block font-mono text-[10px] uppercase tracking-[0.18em] text-ink-muted">
                  Encrypted Spatial Video Studio
                </span>
              </div>
            </Link>
            <p className="max-w-sm text-sm leading-relaxed text-ink-muted">
              Built for focused design critiques, engineering war rooms, and private sessions.
              1080p peer-to-peer WebRTC video, simultaneous camera and screen sharing, an expansive
              vector whiteboard, and verifiable AES-256-GCM cryptography.
            </p>
          </div>

          <div className="md:col-span-2 space-y-3">
            <h2 className="font-mono text-xs font-semibold uppercase tracking-[0.16em] text-ink">
              Product
            </h2>
            <ul className="space-y-2 text-sm text-ink-muted">
              <li>
                <Link to="/dashboard" className="hover:text-ink transition-colors">
                  Studio Console
                </Link>
              </li>
              <li>
                <Link to="/register" className="hover:text-ink transition-colors">
                  Create Account
                </Link>
              </li>
              <li>
                <Link to="/login" className="hover:text-ink transition-colors">
                  Sign In
                </Link>
              </li>
            </ul>
          </div>

          <div className="md:col-span-2 space-y-3">
            <h2 className="font-mono text-xs font-semibold uppercase tracking-[0.16em] text-ink">
              Trust &amp; Legal
            </h2>
            <ul className="space-y-2 text-sm text-ink-muted">
              <li>
                <Link to="/security" className="hover:text-ink transition-colors">
                  Security Architecture
                </Link>
              </li>
              <li>
                <Link to="/privacy" className="hover:text-ink transition-colors">
                  Privacy Policy
                </Link>
              </li>
              <li>
                <Link to="/terms" className="hover:text-ink transition-colors">
                  Terms of Service
                </Link>
              </li>
            </ul>
          </div>

          <div className="md:col-span-3 space-y-3">
            <h2 className="font-mono text-xs font-semibold uppercase tracking-[0.16em] text-ink">
              Protocol Stack
            </h2>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-2 font-mono text-xs text-ink-muted">
              <div>
                <dt className="text-[10px] uppercase text-ink-subtle">Media</dt>
                <dd className="text-ink">1080p DTLS/SRTP</dd>
              </div>
              <div>
                <dt className="text-[10px] uppercase text-ink-subtle">Messaging</dt>
                <dd className="text-ink">AES-256-GCM</dd>
              </div>
              <div>
                <dt className="text-[10px] uppercase text-ink-subtle">Auth</dt>
                <dd className="text-ink">scrypt · Scoped JWT</dd>
              </div>
              <div>
                <dt className="text-[10px] uppercase text-ink-subtle">Files</dt>
                <dd className="text-ink">Magic-Byte Guard</dd>
              </div>
            </dl>
          </div>
        </div>

        <div className="mt-10 flex flex-col items-start justify-between gap-3 border-t border-stone-line pt-6 text-xs text-ink-muted sm:flex-row sm:items-center">
          <p>© {new Date().getFullYear()} Cadence Studio. All rights reserved.</p>
          <p className="font-mono text-[11px]">NO DOWNLOADS · ZERO TRACKERS · SELF-HOST READY</p>
        </div>
      </div>
    </footer>
  );
};
