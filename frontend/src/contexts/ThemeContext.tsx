import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { apiRequest } from '../lib/api';
import { useAuth } from './AuthContext';

export type VaultThemeId = 'cyber-amber' | 'deep-navy' | 'emerald-shield' | 'titanium-cyan';

export interface VaultThemeMeta {
  id: VaultThemeId;
  name: string;
  tagline: string;
  swatchPrimary: string;
  swatchSecondary: string;
  swatchBg: string;
}

export const VAULT_THEMES: VaultThemeMeta[] = [
  {
    id: 'cyber-amber',
    name: 'Cyber Security Amber',
    tagline: 'Obsidian & Cyber Orange Command',
    swatchPrimary: '#F97316',
    swatchSecondary: '#FBBF24',
    swatchBg: '#121316',
  },
  {
    id: 'deep-navy',
    name: 'Deep Navy Vault',
    tagline: 'Electric Indigo & Cyan SaaS',
    swatchPrimary: '#6366F1',
    swatchSecondary: '#22D3EE',
    swatchBg: '#0B1020',
  },
  {
    id: 'emerald-shield',
    name: 'Sentinel Emerald',
    tagline: 'Carbon & Zero-Trust Green',
    swatchPrimary: '#10B981',
    swatchSecondary: '#34D399',
    swatchBg: '#09110E',
  },
  {
    id: 'titanium-cyan',
    name: 'Cloud Storage Titanium',
    tagline: 'Graphite & Cloudflare Cyan',
    swatchPrimary: '#06B6D4',
    swatchSecondary: '#38BDF8',
    swatchBg: '#0C121E',
  },
];

function normalizeThemeId(raw?: string | null): VaultThemeId {
  if (raw === 'deep-navy' || raw === 'dark') return 'deep-navy';
  if (raw === 'emerald-shield') return 'emerald-shield';
  if (raw === 'titanium-cyan' || raw === 'midnight') return 'titanium-cyan';
  return 'cyber-amber';
}

interface ThemeContextValue {
  theme: VaultThemeId;
  setTheme: (next: VaultThemeId, persist?: boolean) => Promise<void>;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const { user, refreshAuth } = useAuth();
  const [theme, setThemeState] = useState<VaultThemeId>('cyber-amber');

  useEffect(() => {
    if (user?.themePreference) {
      // Only override default cyber-amber if user explicitly picked a non-legacy theme, or map midnight -> titanium-cyan
      const normalized =
        user.themePreference === 'dark' ? 'cyber-amber' : normalizeThemeId(user.themePreference);
      setThemeState(normalized);
    }
  }, [user?.themePreference]);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
  }, [theme]);

  const setTheme = useCallback(
    async (next: VaultThemeId, persist = true) => {
      setThemeState(next);
      document.documentElement.setAttribute('data-theme', next);
      if (persist && user) {
        try {
          await apiRequest('/settings/profile', {
            method: 'PATCH',
            body: JSON.stringify({ themePreference: next }),
          });
          await refreshAuth();
        } catch {
          // Keep visual theme applied even if offline
        }
      }
    },
    [user, refreshAuth]
  );

  return <ThemeContext.Provider value={{ theme, setTheme }}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error('useTheme must be used inside ThemeProvider');
  return ctx;
}
