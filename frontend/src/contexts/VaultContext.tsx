import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { apiRequest } from '../lib/api';
import {
  createVaultKeyBundle,
  rewrapVaultKey,
  unlockWithMasterPassword,
  unlockWithRecoveryKey,
  type UnlockedVaultKeys,
  type VaultKeyStatus,
} from '../lib/crypto';
import { useAuth } from './AuthContext';

interface VaultContextValue {
  vaultStatus: VaultKeyStatus | null;
  keys: UnlockedVaultKeys | null;
  isUnlocked: boolean;
  statusLoading: boolean;
  refreshVaultStatus: () => Promise<VaultKeyStatus | null>;
  initializeVaultMasterPassword: (masterPassword: string) => Promise<string>;
  unlockVault: (masterPassword: string) => Promise<void>;
  unlockVaultWithRecovery: (recoveryKey: string) => Promise<void>;
  rotateMasterPassword: (newMasterPassword: string) => Promise<string>;
  lockVault: () => void;
}

const VaultContext = createContext<VaultContextValue | null>(null);

export function VaultProvider({ children }: { children: React.ReactNode }) {
  const { user, setAuthState, notify } = useAuth();
  const [vaultStatus, setVaultStatus] = useState<VaultKeyStatus | null>(null);
  const [keys, setKeys] = useState<UnlockedVaultKeys | null>(null);
  const [statusLoading, setStatusLoading] = useState(false);
  const lastActivityRef = useRef<number>(Date.now());

  const lockVault = useCallback(() => {
    setKeys(null);
  }, []);

  const refreshVaultStatus = useCallback(async () => {
    if (!user) {
      setVaultStatus(null);
      setKeys(null);
      return null;
    }
    setStatusLoading(true);
    try {
      const status = await apiRequest<VaultKeyStatus>('/vault/status');
      setVaultStatus(status);
      return status;
    } catch {
      return null;
    } finally {
      setStatusLoading(false);
    }
  }, [user]);

  useEffect(() => {
    if (!user) {
      setVaultStatus(null);
      setKeys(null);
      return;
    }
    void refreshVaultStatus();
  }, [user, refreshVaultStatus]);

  // Auto-lock timer on user inactivity
  useEffect(() => {
    if (!keys || !user) return;
    const timeoutMs = (user.autoLockMinutes || 15) * 60 * 1000;

    const bump = () => {
      lastActivityRef.current = Date.now();
    };
    const events = ['mousemove', 'keydown', 'click', 'scroll'] as const;
    events.forEach((ev) => window.addEventListener(ev, bump, { passive: true }));

    const timer = window.setInterval(() => {
      if (Date.now() - lastActivityRef.current >= timeoutMs) {
        lockVault();
        notify('Vault locked automatically due to inactivity.', 'info');
      }
    }, 15_000);

    return () => {
      events.forEach((ev) => window.removeEventListener(ev, bump));
      window.clearInterval(timer);
    };
  }, [keys, user, lockVault, notify]);

  const initializeVaultMasterPassword = useCallback(
    async (masterPassword: string) => {
      const bundle = await createVaultKeyBundle(masterPassword);
      await apiRequest('/vault/initialize', {
        method: 'POST',
        body: JSON.stringify(bundle.serverPayload),
      });
      setKeys({ dek: bundle.dek, searchKey: bundle.searchKey });
      await refreshVaultStatus();
      if (user) {
        setAuthState(user, true);
      }
      return bundle.recoveryKey;
    },
    [refreshVaultStatus, setAuthState, user]
  );

  const unlockVault = useCallback(
    async (masterPassword: string) => {
      const status = vaultStatus ?? (await refreshVaultStatus());
      if (!status || !status.keySetupComplete) {
        throw new Error('Vault key has not been initialized yet');
      }
      const unlocked = await unlockWithMasterPassword(masterPassword, status);
      lastActivityRef.current = Date.now();
      setKeys(unlocked);
    },
    [vaultStatus, refreshVaultStatus]
  );

  const unlockVaultWithRecovery = useCallback(
    async (recoveryKey: string) => {
      const status = vaultStatus ?? (await refreshVaultStatus());
      if (!status || !status.keySetupComplete) {
        throw new Error('Vault key has not been initialized yet');
      }
      const unlocked = await unlockWithRecoveryKey(recoveryKey, status);
      lastActivityRef.current = Date.now();
      setKeys(unlocked);
    },
    [vaultStatus, refreshVaultStatus]
  );

  const rotateMasterPassword = useCallback(
    async (newMasterPassword: string) => {
      if (!keys) throw new Error('Unlock your vault before changing the master password');
      const { recoveryKey, serverPayload } = await rewrapVaultKey(keys.dek, newMasterPassword);
      await apiRequest('/vault/change-master-key', {
        method: 'POST',
        body: JSON.stringify(serverPayload),
      });
      await refreshVaultStatus();
      return recoveryKey;
    },
    [keys, refreshVaultStatus]
  );

  return (
    <VaultContext.Provider
      value={{
        vaultStatus,
        keys,
        isUnlocked: Boolean(keys),
        statusLoading,
        refreshVaultStatus,
        initializeVaultMasterPassword,
        unlockVault,
        unlockVaultWithRecovery,
        rotateMasterPassword,
        lockVault,
      }}
    >
      {children}
    </VaultContext.Provider>
  );
}

export function useVault() {
  const ctx = useContext(VaultContext);
  if (!ctx) throw new Error('useVault must be used inside VaultProvider');
  return ctx;
}
