/* eslint-disable react-refresh/only-export-components */
import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import {
  registerUnauthorizedHandler,
  TOKEN_EXPIRY_KEY,
  TOKEN_STORAGE_KEY,
} from '@/api/client';
import { authApi } from '@/api/endpoints';
import type { Role, User } from '@/types/api';

interface AuthContextValue {
  user: User | null;
  loading: boolean;
  isAuthenticated: boolean;
  hasRole: (...roles: Role[]) => boolean;
  login: (username: string, password: string) => Promise<User>;
  signup: (payload: {
    username: string;
    full_name: string;
    email: string;
    password: string;
    role: 'VIEWER' | 'ANALYST';
  }) => Promise<User>;
  logout: () => Promise<void>;
  refreshUser: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const expiryTimerRef = useRef<number | null>(null);

  const clearSessionState = useCallback(() => {
    if (expiryTimerRef.current !== null) {
      window.clearTimeout(expiryTimerRef.current);
      expiryTimerRef.current = null;
    }
    sessionStorage.removeItem(TOKEN_STORAGE_KEY);
    sessionStorage.removeItem(TOKEN_EXPIRY_KEY);
    setUser(null);
  }, []);

  const scheduleAutoLogout = useCallback(
    (expiresAtIso: string | null) => {
      if (expiryTimerRef.current !== null) {
        window.clearTimeout(expiryTimerRef.current);
        expiryTimerRef.current = null;
      }
      if (!expiresAtIso) return;
      const msLeft = new Date(expiresAtIso).getTime() - Date.now();
      if (msLeft <= 0) {
        clearSessionState();
        return;
      }
      expiryTimerRef.current = window.setTimeout(() => {
        clearSessionState();
      }, Math.min(msLeft, 2_147_483_647));
    },
    [clearSessionState],
  );

  const refreshUser = useCallback(async () => {
    const token = sessionStorage.getItem(TOKEN_STORAGE_KEY);
    if (!token) {
      setUser(null);
      setLoading(false);
      return;
    }
    try {
      const me = await authApi.me();
      setUser(me);
      scheduleAutoLogout(sessionStorage.getItem(TOKEN_EXPIRY_KEY));
    } catch {
      clearSessionState();
    } finally {
      setLoading(false);
    }
  }, [clearSessionState, scheduleAutoLogout]);

  useEffect(() => {
    registerUnauthorizedHandler(() => {
      clearSessionState();
    });
    void refreshUser();
    return () => {
      registerUnauthorizedHandler(null);
      if (expiryTimerRef.current !== null) {
        window.clearTimeout(expiryTimerRef.current);
      }
    };
  }, [clearSessionState, refreshUser]);

  const login = useCallback(
    async (username: string, password: string): Promise<User> => {
      const res = await authApi.login(username, password);
      sessionStorage.setItem(TOKEN_STORAGE_KEY, res.access_token);
      sessionStorage.setItem(TOKEN_EXPIRY_KEY, res.expires_at);
      setUser(res.user);
      scheduleAutoLogout(res.expires_at);
      return res.user;
    },
    [scheduleAutoLogout],
  );

  const signup = useCallback(
    async (payload: {
      username: string;
      full_name: string;
      email: string;
      password: string;
      role: 'VIEWER' | 'ANALYST';
    }): Promise<User> => {
      const res = await authApi.signup(payload);
      sessionStorage.setItem(TOKEN_STORAGE_KEY, res.access_token);
      sessionStorage.setItem(TOKEN_EXPIRY_KEY, res.expires_at);
      setUser(res.user);
      scheduleAutoLogout(res.expires_at);
      return res.user;
    },
    [scheduleAutoLogout],
  );

  const logout = useCallback(async () => {
    try {
      if (sessionStorage.getItem(TOKEN_STORAGE_KEY)) {
        await authApi.logout();
      }
    } catch {
      // Ignore network/401 errors during logout cleanup
    } finally {
      clearSessionState();
    }
  }, [clearSessionState]);

  const hasRole = useCallback(
    (...roles: Role[]) => {
      if (!user) return false;
      return roles.includes(user.role);
    },
    [user],
  );

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        isAuthenticated: Boolean(user),
        hasRole,
        login,
        signup,
        logout,
        refreshUser,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used within AuthProvider');
  }
  return ctx;
}
