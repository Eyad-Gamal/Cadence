import React, { Suspense, lazy } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation, useParams } from 'react-router-dom';
import { MotionConfig } from 'framer-motion';
import { AuthProvider, useAuth } from './context/AuthContext';
import { LandingPage } from './pages/LandingPage';
import { AuthPage } from './pages/AuthPage';
import { DashboardPage } from './pages/DashboardPage';
import { LegalPage } from './pages/LegalPage';

const LobbyPage = lazy(() => import('./pages/LobbyPage'));
const RoomPage = lazy(() => import('./pages/RoomPage'));
const AdminPage = lazy(() => import('./pages/AdminPage'));
const VerifyEmailPage = lazy(() => import('./pages/VerifyEmailPage'));

const StudioLoadingScreen: React.FC<{ label?: string }> = ({ label = 'Preparing studio…' }) => (
  <div className="min-h-screen flex flex-col items-center justify-center bg-paper text-ink gap-4 px-4">
    <div className="h-10 w-10 rounded-full border-2 border-stone-strong border-t-terracotta animate-spin" />
    <p className="font-mono text-xs uppercase tracking-[0.18em] text-ink-muted">{label}</p>
  </div>
);

const ProtectedRoute: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { isAuthenticated, loading } = useAuth();
  const location = useLocation();

  if (loading) {
    return <StudioLoadingScreen label="Verifying studio session…" />;
  }

  if (!isAuthenticated) {
    const next = `${location.pathname}${location.search}${location.hash}`;
    return <Navigate to={`/login?next=${encodeURIComponent(next)}`} replace />;
  }

  return <>{children}</>;
};

const JoinRedirect: React.FC = () => {
  const { code } = useParams<{ code: string }>();
  const location = useLocation();
  if (!code) return <Navigate to="/" replace />;
  const hash = location.hash || (typeof window !== 'undefined' ? window.location.hash : '');
  return (
    <Navigate
      to={`/room/${encodeURIComponent(code.toUpperCase())}/lobby${hash}`}
      replace
    />
  );
};

export function App() {
  return (
    <MotionConfig reducedMotion="user">
      <AuthProvider>
        <BrowserRouter>
          <Routes>
            <Route path="/" element={<LandingPage />} />
            <Route path="/login" element={<AuthPage mode="login" />} />
            <Route path="/register" element={<AuthPage mode="register" />} />
            <Route
              path="/verify"
              element={
                <Suspense fallback={<StudioLoadingScreen label="Verifying email…" />}>
                  <VerifyEmailPage />
                </Suspense>
              }
            />
            <Route path="/security" element={<LegalPage section="security" />} />
            <Route path="/privacy" element={<LegalPage section="privacy" />} />
            <Route path="/terms" element={<LegalPage section="terms" />} />
            <Route
              path="/dashboard"
              element={
                <ProtectedRoute>
                  <DashboardPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/admin"
              element={
                <Suspense fallback={<StudioLoadingScreen label="Loading operations console…" />}>
                  <AdminPage />
                </Suspense>
              }
            />
            <Route path="/join/:code" element={<JoinRedirect />} />
            <Route
              path="/room/:code/lobby"
              element={
                <Suspense fallback={<StudioLoadingScreen label="Loading ready room…" />}>
                  <LobbyPage />
                </Suspense>
              }
            />
            <Route
              path="/room/:code"
              element={
                <Suspense fallback={<StudioLoadingScreen label="Connecting live studio…" />}>
                  <RoomPage />
                </Suspense>
              }
            />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </BrowserRouter>
      </AuthProvider>
    </MotionConfig>
  );
}

export default App;
