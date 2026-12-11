import React, { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Activity, ArrowUpRight, LayoutGrid, LogOut, Menu, X } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { TactileButton } from '../ui/TactileButton';

export const BrandMark: React.FC<{ className?: string }> = ({ className = 'h-8 w-8' }) => (
  <svg
    viewBox="0 0 64 64"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    className={className}
    aria-hidden="true"
  >
    <rect width="64" height="64" rx="14" fill="#1C1917" />
    <rect x="3" y="3" width="58" height="58" rx="11" stroke="#3B3530" strokeWidth="1.5" />
    <circle cx="32" cy="32" r="18" stroke="#F6F3EC" strokeWidth="2.5" />
    <path
      d="M41.5 23.5A12.5 12.5 0 1 0 41.5 40.5"
      stroke="#D14D28"
      strokeWidth="4"
      strokeLinecap="round"
    />
    <circle cx="42" cy="32" r="4" fill="#F6F3EC" />
  </svg>
);

export const SiteHeader: React.FC = () => {
  const { user, isAuthenticated, logout } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const isLanding = location.pathname === '/';
  const showPublicNav =
    isLanding ||
    location.pathname === '/security' ||
    location.pathname === '/privacy' ||
    location.pathname === '/terms';

  const handleLogout = async () => {
    setMobileMenuOpen(false);
    await logout();
    navigate('/');
  };

  // Close mobile drawer on route or hash navigation
  useEffect(() => {
    setMobileMenuOpen(false);
  }, [location.pathname, location.hash]);

  // Lock body scroll while mobile drawer is open, and handle Escape / >=768px resize
  useEffect(() => {
    if (!mobileMenuOpen) return;

    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMobileMenuOpen(false);
      }
    };

    const handleResize = () => {
      if (window.innerWidth >= 768) {
        setMobileMenuOpen(false);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('resize', handleResize);

    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('resize', handleResize);
    };
  }, [mobileMenuOpen]);

  return (
    <>
      <header className="sticky top-0 z-30 border-b border-stone-line bg-paper/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-2 px-4 py-3.5 sm:px-6 lg:px-8">
          <Link
            to="/"
            className="group flex items-center gap-2.5 sm:gap-3 min-w-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-terracotta rounded-lg"
          >
            <BrandMark className="h-9 w-9 shrink-0 transition-transform duration-200 group-hover:-rotate-3" />
            <div className="leading-tight min-w-0">
              <span className="font-display text-xl font-semibold tracking-tight text-ink">
                Cadence
              </span>
              <span className="hidden sm:block font-mono text-[10px] uppercase tracking-[0.18em] text-ink-muted">
                Spatial Studio
              </span>
            </div>
          </Link>

          {showPublicNav && (
            <nav
              aria-label="Primary"
              className="hidden md:flex items-center gap-7 text-sm font-medium text-ink-muted"
            >
              {isLanding ? (
                <>
                  <a href="#capabilities" className="hover:text-ink transition-colors">
                    Features
                  </a>
                  <Link to="/security" className="hover:text-ink transition-colors">
                    Security
                  </Link>
                  <a href="#faq" className="hover:text-ink transition-colors">
                    FAQ
                  </a>
                </>
              ) : (
                <>
                  <Link to="/" className="hover:text-ink transition-colors">
                    Overview
                  </Link>
                  <Link
                    to="/security"
                    className={`transition-colors ${
                      location.pathname === '/security' ? 'text-ink font-semibold' : 'hover:text-ink'
                    }`}
                  >
                    Security
                  </Link>
                  <Link
                    to="/privacy"
                    className={`transition-colors ${
                      location.pathname === '/privacy' ? 'text-ink font-semibold' : 'hover:text-ink'
                    }`}
                  >
                    Privacy
                  </Link>
                  <Link
                    to="/terms"
                    className={`transition-colors ${
                      location.pathname === '/terms' ? 'text-ink font-semibold' : 'hover:text-ink'
                    }`}
                  >
                    Terms
                  </Link>
                </>
              )}
            </nav>
          )}

          <div className="flex items-center gap-2.5 sm:gap-3 shrink-0">
            {isAuthenticated && user ? (
              <>
                {user.isAdmin === true && (
                  <Link
                    to="/admin"
                    className={`tactile-btn hidden md:inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 font-mono text-[11px] font-semibold uppercase tracking-wider transition-colors ${
                      location.pathname === '/admin'
                        ? 'border-terracotta bg-terracotta text-paper'
                        : 'border-terracotta/40 bg-terracotta-soft/80 text-[#9B3418] hover:border-terracotta hover:bg-terracotta-soft'
                    }`}
                  >
                    <Activity className="h-3.5 w-3.5" />
                    <span>Ops Console</span>
                  </Link>
                )}
                <TactileButton
                  to="/dashboard"
                  variant="secondary"
                  size="sm"
                  className="hidden md:inline-flex"
                >
                  <LayoutGrid className="h-3.5 w-3.5" />
                  <span>Studio Console</span>
                </TactileButton>
                <div className="hidden md:flex items-center gap-2 rounded-lg border border-stone-line bg-stone-surface/70 px-2.5 py-1.5">
                  <span className="flex h-6 w-6 items-center justify-center rounded-md bg-ink font-mono text-[11px] font-semibold text-paper">
                    {user.name.slice(0, 2).toUpperCase()}
                  </span>
                  <span className="max-w-[110px] truncate text-xs font-medium text-ink">
                    {user.name}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => void handleLogout()}
                  title="Sign out"
                  aria-label="Sign out"
                  className="tactile-btn hidden md:inline-flex h-8 w-8 items-center justify-center rounded-lg border border-stone-line bg-paper text-ink-muted hover:border-stone-strong hover:text-ink"
                >
                  <LogOut className="h-3.5 w-3.5" />
                </button>
              </>
            ) : (
              <>
                <TactileButton
                  to="/login"
                  variant="ghost"
                  size="sm"
                  className="hidden md:inline-flex"
                >
                  Sign in
                </TactileButton>
                <TactileButton
                  to="/register"
                  variant="primary"
                  size="sm"
                  className="hidden md:inline-flex"
                >
                  <span>Open Studio</span>
                  <ArrowUpRight className="h-3.5 w-3.5" />
                </TactileButton>
              </>
            )}

            <button
              type="button"
              onClick={() => setMobileMenuOpen((prev) => !prev)}
              aria-expanded={mobileMenuOpen}
              aria-controls="mobile-nav-drawer"
              aria-label={mobileMenuOpen ? 'Close menu' : 'Open menu'}
              className="tactile-btn inline-flex md:hidden h-9 w-9 items-center justify-center rounded-lg border border-stone-strong bg-stone-surface text-ink hover:bg-stone-deep focus:outline-none focus-visible:ring-2 focus-visible:ring-terracotta"
            >
              {mobileMenuOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
            </button>
          </div>
        </div>
      </header>

      {/* Mobile Navigation Drawer (< md) */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 md:hidden">
          <div
            className="fixed inset-0 bg-ink/45 backdrop-blur-[2px]"
            aria-hidden="true"
            onClick={() => setMobileMenuOpen(false)}
          />
          <div
            id="mobile-nav-drawer"
            role="dialog"
            aria-modal="true"
            aria-label="Mobile navigation"
            className="fixed inset-y-0 right-0 w-full max-w-xs bg-paper border-l border-stone-strong shadow-2xl flex flex-col justify-between overflow-y-auto"
          >
            <div>
              <div className="flex items-center justify-between border-b border-stone-line px-4 py-3.5">
                <Link
                  to="/"
                  onClick={() => setMobileMenuOpen(false)}
                  className="flex items-center gap-2.5"
                >
                  <BrandMark className="h-8 w-8" />
                  <span className="font-display text-lg font-semibold text-ink">Cadence</span>
                </Link>
                <button
                  type="button"
                  onClick={() => setMobileMenuOpen(false)}
                  aria-label="Close menu"
                  className="tactile-btn inline-flex h-9 w-9 items-center justify-center rounded-lg border border-stone-line bg-stone-surface text-ink"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <nav aria-label="Mobile primary" className="px-4 py-5 space-y-1.5">
                {isLanding ? (
                  <>
                    <a
                      href="#capabilities"
                      onClick={() => setMobileMenuOpen(false)}
                      className="block rounded-xl px-3.5 py-2.5 text-sm font-medium text-ink hover:bg-stone-surface transition-colors"
                    >
                      Features
                    </a>
                    <Link
                      to="/security"
                      onClick={() => setMobileMenuOpen(false)}
                      className="block rounded-xl px-3.5 py-2.5 text-sm font-medium text-ink hover:bg-stone-surface transition-colors"
                    >
                      Security
                    </Link>
                    <a
                      href="#faq"
                      onClick={() => setMobileMenuOpen(false)}
                      className="block rounded-xl px-3.5 py-2.5 text-sm font-medium text-ink hover:bg-stone-surface transition-colors"
                    >
                      FAQ
                    </a>
                  </>
                ) : (
                  <>
                    <Link
                      to="/"
                      onClick={() => setMobileMenuOpen(false)}
                      className="block rounded-xl px-3.5 py-2.5 text-sm font-medium text-ink hover:bg-stone-surface transition-colors"
                    >
                      Overview
                    </Link>
                    <Link
                      to="/security"
                      onClick={() => setMobileMenuOpen(false)}
                      className={`block rounded-xl px-3.5 py-2.5 text-sm font-medium transition-colors ${
                        location.pathname === '/security'
                          ? 'bg-stone-surface font-semibold text-ink'
                          : 'text-ink hover:bg-stone-surface'
                      }`}
                    >
                      Security
                    </Link>
                    <Link
                      to="/privacy"
                      onClick={() => setMobileMenuOpen(false)}
                      className={`block rounded-xl px-3.5 py-2.5 text-sm font-medium transition-colors ${
                        location.pathname === '/privacy'
                          ? 'bg-stone-surface font-semibold text-ink'
                          : 'text-ink hover:bg-stone-surface'
                      }`}
                    >
                      Privacy
                    </Link>
                    <Link
                      to="/terms"
                      onClick={() => setMobileMenuOpen(false)}
                      className={`block rounded-xl px-3.5 py-2.5 text-sm font-medium transition-colors ${
                        location.pathname === '/terms'
                          ? 'bg-stone-surface font-semibold text-ink'
                          : 'text-ink hover:bg-stone-surface'
                      }`}
                    >
                      Terms
                    </Link>
                  </>
                )}
              </nav>
            </div>

            <div className="border-t border-stone-line bg-stone-surface/65 p-4 space-y-2.5">
              {isAuthenticated && user ? (
                <>
                  <div className="flex items-center gap-2.5 rounded-xl border border-stone-line bg-paper px-3 py-2.5">
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-ink font-mono text-xs font-semibold text-paper">
                      {user.name.slice(0, 2).toUpperCase()}
                    </span>
                    <div className="min-w-0">
                      <p className="truncate text-xs font-semibold text-ink">{user.name}</p>
                      <p className="truncate font-mono text-[10px] text-ink-muted">{user.email}</p>
                    </div>
                  </div>

                  <TactileButton
                    to="/dashboard"
                    variant="secondary"
                    size="md"
                    onClick={() => setMobileMenuOpen(false)}
                    className="w-full justify-start"
                  >
                    <LayoutGrid className="h-4 w-4" />
                    <span>Studio Console</span>
                  </TactileButton>

                  {user.isAdmin === true && (
                    <Link
                      to="/admin"
                      onClick={() => setMobileMenuOpen(false)}
                      className="tactile-btn flex w-full items-center gap-2 rounded-xl border border-terracotta/40 bg-terracotta-soft/80 px-4 py-2.5 font-mono text-xs font-semibold uppercase tracking-wider text-[#9B3418]"
                    >
                      <Activity className="h-4 w-4" />
                      <span>Ops Console</span>
                    </Link>
                  )}

                  <button
                    type="button"
                    onClick={() => void handleLogout()}
                    className="tactile-btn flex w-full items-center justify-center gap-2 rounded-xl border border-stone-strong bg-paper px-4 py-2.5 text-sm font-medium text-ink hover:bg-stone-deep"
                  >
                    <LogOut className="h-4 w-4" />
                    <span>Sign out</span>
                  </button>
                </>
              ) : (
                <div className="space-y-2.5">
                  <TactileButton
                    to="/login"
                    variant="secondary"
                    size="md"
                    onClick={() => setMobileMenuOpen(false)}
                    className="w-full"
                  >
                    Sign in
                  </TactileButton>
                  <TactileButton
                    to="/register"
                    variant="primary"
                    size="md"
                    onClick={() => setMobileMenuOpen(false)}
                    className="w-full"
                  >
                    <span>Open Studio</span>
                    <ArrowUpRight className="h-4 w-4" />
                  </TactileButton>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
};
