import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  User,
  KeyRound,
  Lock,
  Monitor,
  HardDrive,
  Download,
  Trash2,
  ShieldCheck,
  Activity,
  Copy,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { useAuth } from '../contexts/AuthContext';
import { useTheme, VAULT_THEMES, type VaultThemeId } from '../contexts/ThemeContext';
import { useVault } from '../contexts/VaultContext';
import { decryptJson } from '../lib/crypto';
import { formatBytes } from '../lib/passwordUtils';
import type {
  ApiCredential,
  ApiDocument,
  ApiFolder,
  ApiPersonalInfo,
  ApiSecureNote,
  AuthUser,
} from '../types/vault';
import {
  Badge,
  Button,
  Card,
  Input,
  Label,
  Modal,
  Select,
  Skeleton,
} from '../components/ui';

interface SettingsResponse {
  profile: AuthUser & {
    quotaBytes: number;
    globalUsedBytes?: number;
    globalBudgetBytes?: number;
    globalRemainingBytes?: number;
    billingProtectionActive?: boolean;
    storageProvider?: 'local' | 'r2' | 's3';
    createdAt: string;
  };
  vault: { keySetupComplete: boolean; encryptionVersion: number; updatedAt: string } | null;
  sessions: Array<{
    id: string;
    deviceName: string;
    ipAddress: string;
    rememberMe: boolean;
    lastActiveAt: string;
    createdAt: string;
    isCurrent: boolean;
  }>;
  auditLogs: Array<{
    id: string;
    action: string;
    resourceType: string | null;
    ipAddress: string | null;
    timestamp: string;
  }>;
}

export function SettingsPage() {
  const { user, refreshAuth, logout, notify } = useAuth();
  const { theme, setTheme } = useTheme();
  const { keys, rotateMasterPassword, lockVault } = useVault();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const query = useQuery({
    queryKey: ['settings'],
    queryFn: () => apiRequest<SettingsResponse>('/settings'),
  });

  // Profile state
  const [fullName, setFullName] = useState(user?.fullName || '');
  const [phoneNumber, setPhoneNumber] = useState(user?.phoneNumber || '');
  const [autoLockMinutes, setAutoLockMinutes] = useState(user?.autoLockMinutes || 15);
  const [themePreference, setThemePreference] = useState<VaultThemeId>(theme);
  const [savingProfile, setSavingProfile] = useState(false);

  // Account password state
  const [currentPassword, setCurrentPassword] = useState('');
  const [newAccPassword, setNewAccPassword] = useState('');
  const [confirmAccPassword, setConfirmAccPassword] = useState('');
  const [changingAccPass, setChangingAccPass] = useState(false);

  // Master password rotation state
  const [newMasterPass, setNewMasterPass] = useState('');
  const [confirmMasterPass, setConfirmMasterPass] = useState('');
  const [rotatingMaster, setRotatingMaster] = useState(false);
  const [newRecoveryKey, setNewRecoveryKey] = useState<string | null>(null);

  // Delete account modal
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deletePassword, setDeletePassword] = useState('');
  const [deletingAccount, setDeletingAccount] = useState(false);

  useEffect(() => {
    if (query.data?.profile) {
      setFullName(query.data.profile.fullName);
      setPhoneNumber(query.data.profile.phoneNumber || '');
      setAutoLockMinutes(query.data.profile.autoLockMinutes);
      setThemePreference(theme);
    }
  }, [query.data, theme]);

  async function handleSaveProfile(e: React.FormEvent) {
    e.preventDefault();
    setSavingProfile(true);
    try {
      await apiRequest('/settings/profile', {
        method: 'PATCH',
        body: JSON.stringify({
          fullName,
          phoneNumber: phoneNumber || null,
          autoLockMinutes: Number(autoLockMinutes),
          themePreference,
        }),
      });
      await refreshAuth();
      void queryClient.invalidateQueries({ queryKey: ['settings'] });
      notify('Profile & preferences saved', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Update failed', 'error');
    } finally {
      setSavingProfile(false);
    }
  }

  async function handleChangeAccountPassword(e: React.FormEvent) {
    e.preventDefault();
    if (newAccPassword !== confirmAccPassword) {
      notify('New account passwords do not match', 'error');
      return;
    }
    setChangingAccPass(true);
    try {
      await apiRequest('/settings/change-password', {
        method: 'POST',
        body: JSON.stringify({
          currentPassword,
          newPassword: newAccPassword,
          confirmPassword: confirmAccPassword,
        }),
      });
      setCurrentPassword('');
      setNewAccPassword('');
      setConfirmAccPassword('');
      void queryClient.invalidateQueries({ queryKey: ['settings'] });
      notify('Account password updated and other sessions revoked.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Password change failed', 'error');
    } finally {
      setChangingAccPass(false);
    }
  }

  async function handleRotateMasterPassword(e: React.FormEvent) {
    e.preventDefault();
    if (newMasterPass.length < 10 || newMasterPass !== confirmMasterPass) {
      notify('Master passwords must match and be at least 10 characters.', 'error');
      return;
    }
    setRotatingMaster(true);
    try {
      const recovery = await rotateMasterPassword(newMasterPass);
      setNewMasterPass('');
      setConfirmMasterPass('');
      setNewRecoveryKey(recovery);
      void queryClient.invalidateQueries({ queryKey: ['settings'] });
      notify('Vault Master Password rotated! Save your new Recovery Key.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Master password rotation failed', 'error');
    } finally {
      setRotatingMaster(false);
    }
  }

  async function handleExportData() {
    if (!keys) return;
    try {
      const raw = await apiRequest<{
        exportedAt: string;
        user: AuthUser;
        folders: ApiFolder[];
        documents: ApiDocument[];
        credentials: ApiCredential[];
        notes: ApiSecureNote[];
        personalInfo: ApiPersonalInfo[];
      }>('/settings/export');

      const decryptedExport = {
        exportedAt: raw.exportedAt,
        user: raw.user,
        folders: raw.folders,
        documents: await Promise.all(
          raw.documents.map(async (d) => ({
            id: d.id,
            folderId: d.folderId,
            mimeType: d.mimeType,
            fileSize: d.fileSize,
            createdAt: d.createdAt,
            metadata: await decryptJson(keys, d.encryptedMetadata, d.metadataNonce, 'document-meta').catch(() => null),
          }))
        ),
        credentials: await Promise.all(
          raw.credentials.map(async (c) => ({
            id: c.id,
            createdAt: c.createdAt,
            data: await decryptJson(keys, c.encryptedPayload, c.nonce, 'credential').catch(() => null),
          }))
        ),
        notes: await Promise.all(
          raw.notes.map(async (n) => ({
            id: n.id,
            isPinned: n.isPinned,
            createdAt: n.createdAt,
            data: await decryptJson(keys, n.encryptedPayload, n.nonce, 'note').catch(() => null),
          }))
        ),
        personalInfo: await Promise.all(
          raw.personalInfo.map(async (p) => ({
            id: p.id,
            category: p.category,
            createdAt: p.createdAt,
            data: await decryptJson(keys, p.encryptedPayload, p.nonce, 'personal-info').catch(() => null),
          }))
        ),
      };

      const blob = new Blob([JSON.stringify(decryptedExport, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `sicurera-export-${user?.username || 'data'}.json`;
      a.click();
      URL.revokeObjectURL(url);
      notify('Decrypted vault export downloaded.', 'success');
    } catch {
      notify('Could not export vault data', 'error');
    }
  }

  async function handleDeleteAccount() {
    setDeletingAccount(true);
    try {
      await apiRequest('/settings/account', {
        method: 'DELETE',
        body: JSON.stringify({ password: deletePassword }),
      });
      lockVault();
      await logout();
      notify('Your account and encrypted vault have been permanently deleted.', 'info');
      navigate('/');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Account deletion failed', 'error');
    } finally {
      setDeletingAccount(false);
    }
  }

  if (query.isLoading || !query.data) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-40" />
        <Skeleton className="h-40" />
      </div>
    );
  }

  const { profile, sessions, auditLogs, vault } = query.data;
  const usagePct = Math.min(100, Math.round((profile.storageUsedBytes / Math.max(1, profile.quotaBytes)) * 100));

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold text-white">Settings & Security</h1>
          <p className="text-sm text-[#94A3B8]">
            Manage your profile, encryption keys, active devices, data export, and audit trail.
          </p>
        </div>
        <Button variant="outline" onClick={handleExportData}>
          <Download className="w-4 h-4" />
          Export Personal Data (JSON)
        </Button>
      </div>

      {/* Profile & Preferences */}
      <Card>
        <div className="flex items-center gap-2.5 mb-5">
          <User className="w-5 h-5 text-[#6366F1]" />
          <h2 className="text-base font-semibold text-white">Profile & Vault Preferences</h2>
        </div>

        <form onSubmit={handleSaveProfile} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <Label htmlFor="setFullName">Full Name</Label>
              <Input
                id="setFullName"
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
              />
            </div>
            <div>
              <Label htmlFor="setPhone">Phone Number</Label>
              <Input
                id="setPhone"
                value={phoneNumber}
                onChange={(e) => setPhoneNumber(e.target.value)}
                placeholder="Optional"
              />
            </div>
            <div>
              <Label>Email Address</Label>
              <Input value={profile.email} disabled className="opacity-70" />
            </div>
            <div>
              <Label>Username</Label>
              <Input value={`@${profile.username}`} disabled className="opacity-70" />
            </div>
            <div>
              <Label htmlFor="autoLock">Auto-Lock Inactivity Timeout</Label>
              <Select
                id="autoLock"
                value={autoLockMinutes}
                onChange={(e) => setAutoLockMinutes(Number(e.target.value))}
              >
                <option value={5}>5 minutes</option>
                <option value={15}>15 minutes</option>
                <option value={30}>30 minutes</option>
                <option value={60}>1 hour</option>
              </Select>
            </div>
            <div>
              <Label htmlFor="themePref">Security & Storage Theme</Label>
              <Select
                id="themePref"
                value={themePreference}
                onChange={(e) => {
                  const next = e.target.value as VaultThemeId;
                  setThemePreference(next);
                  void setTheme(next, false);
                }}
              >
                {VAULT_THEMES.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name} — {t.tagline}
                  </option>
                ))}
              </Select>
            </div>
          </div>

          <div className="flex justify-end">
            <Button type="submit" loading={savingProfile}>
              Save Profile Settings
            </Button>
          </div>
        </form>
      </Card>

      {/* Password & Master Key Management */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card>
          <div className="flex items-center gap-2.5 mb-4">
            <KeyRound className="w-5 h-5 text-[#22D3EE]" />
            <h2 className="text-base font-semibold text-white">Change Account Login Password</h2>
          </div>
          <form onSubmit={handleChangeAccountPassword} className="space-y-3">
            <div>
              <Label htmlFor="curAccPass">Current Password</Label>
              <Input
                id="curAccPass"
                type="password"
                required
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
              />
            </div>
            <div>
              <Label htmlFor="newAccPass">New Account Password</Label>
              <Input
                id="newAccPass"
                type="password"
                required
                minLength={10}
                value={newAccPassword}
                onChange={(e) => setNewAccPassword(e.target.value)}
              />
            </div>
            <div>
              <Label htmlFor="confAccPass">Confirm New Password</Label>
              <Input
                id="confAccPass"
                type="password"
                required
                value={confirmAccPassword}
                onChange={(e) => setConfirmAccPassword(e.target.value)}
              />
            </div>
            <Button type="submit" loading={changingAccPass}>
              Update Account Password
            </Button>
          </form>
        </Card>

        <Card>
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-2.5">
              <Lock className="w-5 h-5 text-amber-400" />
              <h2 className="text-base font-semibold text-white">Change Vault Master Password</h2>
            </div>
            <Badge variant="accent">Key v{vault?.encryptionVersion ?? 1}</Badge>
          </div>
          <form onSubmit={handleRotateMasterPassword} className="space-y-3">
            <p className="text-xs text-slate-400">
              Re-wraps your AES-256-GCM vault key with a new Argon2id master passphrase and issues a fresh Recovery Key.
            </p>
            <div>
              <Label htmlFor="newMaster">New Vault Master Password</Label>
              <Input
                id="newMaster"
                type="password"
                required
                minLength={10}
                value={newMasterPass}
                onChange={(e) => setNewMasterPass(e.target.value)}
              />
            </div>
            <div>
              <Label htmlFor="confMaster">Confirm New Master Password</Label>
              <Input
                id="confMaster"
                type="password"
                required
                value={confirmMasterPass}
                onChange={(e) => setConfirmMasterPass(e.target.value)}
              />
            </div>
            <Button type="submit" variant="secondary" loading={rotatingMaster}>
              Rotate Vault Master Key
            </Button>
          </form>
        </Card>
      </div>

      {/* Storage & Active Sessions */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card>
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-2.5">
              <HardDrive className="w-5 h-5 text-[#22D3EE]" />
              <h2 className="text-base font-semibold text-white">Storage Quota</h2>
            </div>
            <span className="text-xs font-mono text-slate-300">
              {formatBytes(profile.storageUsedBytes)} / {formatBytes(profile.quotaBytes)}
            </span>
          </div>
          <div className="h-2.5 w-full rounded-full bg-[#0B1020] border border-slate-800 overflow-hidden mb-3">
            <div
              className="h-full bg-gradient-to-r from-[#6366F1] to-[#22D3EE]"
              style={{ width: `${Math.max(2, usagePct)}%` }}
            />
          </div>
          <p className="text-xs text-slate-400">
            {usagePct}% of your {formatBytes(profile.quotaBytes)} encrypted storage quota used (provider:{' '}
            <span className="text-slate-200 font-medium">
              {profile.storageProvider === 'r2'
                ? 'Cloudflare R2'
                : profile.storageProvider === 's3'
                  ? 'S3-Compatible'
                  : 'Local Development'}
            </span>
            ).
          </p>
          {profile.globalBudgetBytes !== undefined && (
            <div className="mt-3 pt-3 border-t border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="text-slate-400">
                Shared Free-Tier Budget: {formatBytes(profile.globalUsedBytes ?? 0)} /{' '}
                {formatBytes(profile.globalBudgetBytes)} ({formatBytes(profile.globalRemainingBytes ?? 0)} remaining)
              </span>
              <Badge variant={profile.billingProtectionActive ? 'success' : 'warning'}>
                {profile.billingProtectionActive ? 'Billing Protection: Hard Cap' : 'Paid Tier Enabled'}
              </Badge>
            </div>
          )}
        </Card>

        <Card>
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-2.5">
              <Monitor className="w-5 h-5 text-[#22C55E]" />
              <h2 className="text-base font-semibold text-white">Active Devices & Sessions</h2>
            </div>
            {sessions.length > 1 && (
              <Button
                size="sm"
                variant="outline"
                onClick={async () => {
                  await apiRequest('/settings/sessions/revoke-others', { method: 'POST' });
                  void queryClient.invalidateQueries({ queryKey: ['settings'] });
                  notify('Revoked all other sessions', 'info');
                }}
              >
                Revoke Others
              </Button>
            )}
          </div>
          <div className="space-y-2.5 max-h-60 overflow-y-auto">
            {sessions.map((s) => (
              <div
                key={s.id}
                className="flex items-center justify-between gap-3 p-3 rounded-xl bg-[#0B1020]/70 border border-slate-800 text-xs"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-medium text-white truncate">{s.deviceName}</span>
                    {s.isCurrent && <Badge variant="success">Current</Badge>}
                  </div>
                  <p className="text-slate-400 mt-0.5">
                    IP: {s.ipAddress} · Active {new Date(s.lastActiveAt).toLocaleString()}
                  </p>
                </div>
                {!s.isCurrent && (
                  <Button
                    size="sm"
                    variant="ghost"
                    className="text-rose-400"
                    onClick={async () => {
                      await apiRequest(`/settings/sessions/${s.id}`, { method: 'DELETE' });
                      void queryClient.invalidateQueries({ queryKey: ['settings'] });
                      notify('Session revoked', 'info');
                    }}
                  >
                    Revoke
                  </Button>
                )}
              </div>
            ))}
          </div>
        </Card>
      </div>

      {/* Audit Log */}
      <Card>
        <div className="flex items-center gap-2.5 mb-4">
          <Activity className="w-5 h-5 text-[#6366F1]" />
          <h2 className="text-base font-semibold text-white">Security Audit Log</h2>
        </div>
        <div className="max-h-64 overflow-y-auto divide-y divide-slate-800/70 text-xs">
          {auditLogs.map((log) => (
            <div key={log.id} className="py-2.5 flex items-center justify-between gap-4">
              <div className="flex items-center gap-2.5">
                <ShieldCheck className="w-3.5 h-3.5 text-[#22C55E] shrink-0" />
                <span className="font-mono text-slate-200">{log.action}</span>
                {log.resourceType && <Badge>{log.resourceType}</Badge>}
              </div>
              <span className="text-slate-500">
                {log.ipAddress || 'unknown'} · {new Date(log.timestamp).toLocaleString()}
              </span>
            </div>
          ))}
        </div>
      </Card>

      {/* Danger Zone */}
      <Card className="border border-rose-500/30">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-rose-300">Danger Zone — Delete Account</h2>
            <p className="text-xs text-slate-400 mt-1">
              Permanently erases your user account, encrypted vault keys, stored files, passwords, and notes.
            </p>
          </div>
          <Button variant="danger" onClick={() => setDeleteOpen(true)}>
            <Trash2 className="w-4 h-4" />
            Delete Account
          </Button>
        </div>
      </Card>

      {/* New Recovery Key Modal after rotation */}
      <Modal
        open={Boolean(newRecoveryKey)}
        onClose={() => setNewRecoveryKey(null)}
        title="New Recovery Key Generated"
        description="Your previous recovery key is invalidated. Save this new Recovery Key safely."
      >
        <div className="space-y-4">
          <div className="p-4 rounded-xl bg-[#0B1020] border border-slate-700 font-mono text-sm text-[#22D3EE] text-center break-all select-all">
            {newRecoveryKey}
          </div>
          <div className="flex justify-end gap-2">
            <Button
              variant="secondary"
              onClick={() => {
                if (newRecoveryKey) {
                  void navigator.clipboard.writeText(newRecoveryKey);
                  notify('Recovery key copied', 'info');
                }
              }}
            >
              <Copy className="w-4 h-4" /> Copy
            </Button>
            <Button onClick={() => setNewRecoveryKey(null)}>Done</Button>
          </div>
        </div>
      </Modal>

      {/* Delete Account Password Confirmation */}
      <Modal
        open={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        title="Confirm Permanent Account Deletion"
        description="Enter your account login password to permanently delete your VaultX account."
      >
        <div className="space-y-4">
          <div>
            <Label htmlFor="delAccPass">Account Password</Label>
            <Input
              id="delAccPass"
              type="password"
              value={deletePassword}
              onChange={(e) => setDeletePassword(e.target.value)}
              placeholder="Enter your account password"
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setDeleteOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              loading={deletingAccount}
              disabled={!deletePassword}
              onClick={handleDeleteAccount}
            >
              Delete Forever
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
