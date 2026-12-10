import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { CheckCircle2, AlertTriangle, Info, X } from 'lucide-react';
import { apiRequest } from '../lib/api';
import type { AuthUser } from '../types/vault';

interface Toast {
  id: string;
  type: 'success' | 'error' | 'info';
  message: string;
}

interface AuthContextValue {
  user: AuthUser | null;
  vaultKeySetupComplete: boolean;
  loading: boolean;
  refreshAuth: () => Promise<void>;
  setAuthState: (user: AuthUser | null, vaultKeySetupComplete?: boolean) => void;
  logout: () => Promise<void>;
  notify: (message: string, type?: Toast['type']) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [vaultKeySetupComplete, setVaultKeySetupComplete] = useState(false);
  const [loading, setLoading] = useState(true);
  const [toasts, setToasts] = useState<Toast[]>([]);

  const notify = useCallback((message: string, type: Toast['type'] = 'info') => {
    const id = crypto.randomUUID();
    setToasts((prev) => [...prev.slice(-3), { id, type, message }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

  const refreshAuth = useCallback(async () => {
    try {
      const data = await apiRequest<{
        user: AuthUser;
        vault: { keySetupComplete: boolean };
      }>('/auth/me');
      setUser(data.user);
      setVaultKeySetupComplete(Boolean(data.vault?.keySetupComplete));
    } catch {
      setUser(null);
      setVaultKeySetupComplete(false);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshAuth();
  }, [refreshAuth]);

  const setAuthState = useCallback((nextUser: AuthUser | null, setupComplete?: boolean) => {
    setUser(nextUser);
    if (setupComplete !== undefined) {
      setVaultKeySetupComplete(setupComplete);
    }
  }, []);

  const logout = useCallback(async () => {
    try {
      await apiRequest('/auth/logout', { method: 'POST' });
    } catch {
      // ignore network error on logout
    } finally {
      setUser(null);
      setVaultKeySetupComplete(false);
    }
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        vaultKeySetupComplete,
        loading,
        refreshAuth,
        setAuthState,
        logout,
        notify,
      }}
    >
      {children}
      {/* Toast viewport */}
      <div className="fixed bottom-4 right-4 z-50 flex flex-col gap-2 max-w-sm w-full pointer-events-none px-4 sm:px-0">
        {toasts.map((toast) => (
          <div
            key={toast.id}
            className="pointer-events-auto glass-card rounded-xl px-4 py-3 flex items-start gap-3 shadow-2xl border border-slate-700/70 animate-in fade-in slide-in-from-bottom-2"
          >
            {toast.type === 'success' && <CheckCircle2 className="w-5 h-5 text-[#22C55E] shrink-0 mt-0.5" />}
            {toast.type === 'error' && <AlertTriangle className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />}
            {toast.type === 'info' && <Info className="w-5 h-5 text-[#22D3EE] shrink-0 mt-0.5" />}
            <p className="text-sm text-slate-100 flex-1 leading-snug">{toast.message}</p>
            <button
              type="button"
              onClick={() => setToasts((prev) => prev.filter((t) => t.id !== toast.id))}
              className="text-slate-400 hover:text-white transition"
              aria-label="Close notification"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        ))}
      </div>
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
