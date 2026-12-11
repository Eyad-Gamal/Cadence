import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api } from '../lib/api';
import type { User } from '../types';

interface AuthContextValue {
  user: User | null;
  token: string | null;
  loading: boolean;
  isAuthenticated: boolean;
  emailVerificationRequired: boolean;
  login: (email: string, password: string) => Promise<User>;
  register: (name: string, email: string, password: string) => Promise<User>;
  logout: () => Promise<void>;
  refreshUser: () => Promise<User | null>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [emailVerificationRequired, setEmailVerificationRequired] = useState<boolean>(false);
  const [loading, setLoading] = useState<boolean>(true);

  const refreshUser = useCallback(async (): Promise<User | null> => {
    try {
      const { user: fetched, emailVerificationRequired: required } = await api.getMe();
      setUser(fetched);
      setEmailVerificationRequired(Boolean(required));
      return fetched;
    } catch {
      setUser(null);
      setEmailVerificationRequired(false);
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshUser();
  }, [refreshUser]);

  const login = useCallback(async (email: string, password: string): Promise<User> => {
    const result = await api.login({ email, password });
    setUser(result.user);
    if (typeof result.emailVerificationRequired === 'boolean') {
      setEmailVerificationRequired(result.emailVerificationRequired);
    }
    return result.user;
  }, []);

  const register = useCallback(
    async (name: string, email: string, password: string): Promise<User> => {
      const result = await api.register({ name, email, password });
      setUser(result.user);
      if (typeof result.emailVerificationRequired === 'boolean') {
        setEmailVerificationRequired(result.emailVerificationRequired);
      }
      return result.user;
    },
    []
  );

  const logout = useCallback(async (): Promise<void> => {
    await api.logout();
    setUser(null);
    setEmailVerificationRequired(false);
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      token: null,
      loading,
      isAuthenticated: Boolean(user),
      emailVerificationRequired,
      login,
      register,
      logout,
      refreshUser,
    }),
    [user, loading, emailVerificationRequired, login, register, logout, refreshUser]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside <AuthProvider>');
  }
  return ctx;
}
