import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  FileCheck2,
  KeyRound,
  FileText,
  FolderLock,
  Upload,
  Plus,
  FolderPlus,
  UserSquare2,
  ShieldCheck,
  HardDrive,
  ArrowRight,
  Clock,
  CheckCircle2,
  AlertTriangle,
  Activity,
  Palette,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { useAuth } from '../contexts/AuthContext';
import { useVault } from '../contexts/VaultContext';
import { useTheme, VAULT_THEMES } from '../contexts/ThemeContext';
import { decryptJson } from '../lib/crypto';
import { evaluatePasswordStrength, formatBytes } from '../lib/passwordUtils';
import type {
  ApiCredential,
  ApiDocument,
  ApiSecureNote,
  DecryptedCredentialPayload,
  DecryptedDocumentMetadata,
  DecryptedNotePayload,
} from '../types/vault';
import { CyberSecurityHero } from '../components/CyberSecurityHero';
import { Badge, Button, Card, Skeleton } from '../components/ui';

interface OverviewResponse {
  counts: {
    documents: number;
    passwords: number;
    notes: number;
    folders: number;
    personalInfo: number;
  };
  storage: {
    usedBytes: number;
    quotaBytes: number;
    globalUsedBytes?: number;
    globalBudgetBytes?: number;
    globalRemainingBytes?: number;
    billingProtectionActive?: boolean;
    storageProvider?: 'local' | 'r2' | 's3';
  };
  security: {
    emailVerified: boolean;
    vaultKeySetupComplete: boolean;
    encryptionVersion: number;
    activeSessionsCount: number;
  };
  recentDocuments: ApiDocument[];
  recentCredentials: ApiCredential[];
  recentNotes: ApiSecureNote[];
}

export function DashboardOverviewPage() {
  const { user } = useAuth();
  const { keys, lockVault } = useVault();
  const { theme, setTheme } = useTheme();
  const navigate = useNavigate();

  const { data, isLoading } = useQuery({
    queryKey: ['workspace-overview'],
    queryFn: () => apiRequest<OverviewResponse>('/workspace/overview'),
  });

  const [decryptedDocs, setDecryptedDocs] = useState<
    Array<{
      id: string;
      title: string;
      category: string;
      folderId: string | null;
      createdAt: string;
      fileSize: number;
      mimeType: string;
      expiryDate?: string;
    }>
  >([]);
  const [decryptedItems, setDecryptedItems] = useState<
    Array<{ id: string; type: string; title: string; subtitle: string; to: string; updatedAt: string }>
  >([]);
  const [passwordHealth, setPasswordHealth] = useState<{ strong: number; weak: number }>({
    strong: 0,
    weak: 0,
  });

  useEffect(() => {
    if (!data || !keys) return;
    let cancelled = false;

    async function decryptPreview() {
      const docsOut: typeof decryptedDocs = [];
      for (const d of data!.recentDocuments) {
        try {
          const meta = await decryptJson<DecryptedDocumentMetadata>(
            keys!,
            d.encryptedMetadata,
            d.metadataNonce,
            'document-meta'
          );
          docsOut.push({
            id: d.id,
            title: meta.title,
            category: meta.category || 'Document',
            folderId: d.folderId,
            createdAt: d.createdAt,
            fileSize: d.fileSize,
            mimeType: d.mimeType,
            expiryDate: meta.expiryDate,
          });
        } catch {
          docsOut.push({
            id: d.id,
            title: 'Encrypted Document',
            category: 'Document',
            folderId: d.folderId,
            createdAt: d.createdAt,
            fileSize: d.fileSize,
            mimeType: d.mimeType,
          });
        }
      }

      const itemsOut: typeof decryptedItems = [];
      let strongCount = 0;
      let weakCount = 0;

      for (const c of data!.recentCredentials) {
        try {
          const p = await decryptJson<DecryptedCredentialPayload>(keys!, c.encryptedPayload, c.nonce, 'credential');
          const s = evaluatePasswordStrength(p.password);
          if (s.score >= 3) strongCount++;
          else weakCount++;
          itemsOut.push({
            id: c.id,
            type: 'Password',
            title: p.websiteName,
            subtitle: p.username || p.email || p.category,
            to: '/passwords',
            updatedAt: c.updatedAt,
          });
        } catch {
          // ignore
        }
      }
      for (const n of data!.recentNotes) {
        try {
          const p = await decryptJson<DecryptedNotePayload>(keys!, n.encryptedPayload, n.nonce, 'note');
          itemsOut.push({
            id: n.id,
            type: 'Secure Note',
            title: p.title,
            subtitle: p.category,
            to: '/notes',
            updatedAt: n.updatedAt,
          });
        } catch {
          // ignore
        }
      }

      itemsOut.sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());

      if (!cancelled) {
        setDecryptedDocs(docsOut);
        setDecryptedItems(itemsOut.slice(0, 6));
        setPasswordHealth({ strong: strongCount, weak: weakCount });
      }
    }

    void decryptPreview();
    return () => {
      cancelled = true;
    };
  }, [data, keys]);

  const expiringDocsCount = useMemo(() => {
    const now = Date.now();
    const thirtyDaysMs = 30 * 24 * 60 * 60 * 1000;
    return decryptedDocs.filter((d) => {
      if (!d.expiryDate) return false;
      const exp = new Date(d.expiryDate).getTime();
      return !Number.isNaN(exp) && exp - now <= thirtyDaysMs;
    }).length;
  }, [decryptedDocs]);

  const securityScore = useMemo(() => {
    if (!data) return 85;
    let score = 50; // base authenticated session + Argon2id
    if (data.security.vaultKeySetupComplete) score += 25;
    if (data.security.emailVerified) score += 15;
    if (passwordHealth.weak === 0) score += 10;
    else score += Math.max(0, 10 - passwordHealth.weak * 3);
    return Math.min(100, score);
  }, [data, passwordHealth.weak]);

  if (isLoading || !data) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-72 rounded-3xl" />
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <Skeleton key={i} className="h-28" />
          ))}
        </div>
        <Skeleton className="h-44" />
      </div>
    );
  }

  const storagePercent = Math.min(
    100,
    Math.round((data.storage.usedBytes / Math.max(1, data.storage.quotaBytes)) * 100)
  );
  const globalPercent = data.storage.globalBudgetBytes
    ? Math.min(
        100,
        Math.round(((data.storage.globalUsedBytes ?? 0) / Math.max(1, data.storage.globalBudgetBytes)) * 100)
      )
    : 0;

  return (
    <div className="space-y-6">
      {/* Cyber Security Home Hero */}
      <CyberSecurityHero
        userName={user?.fullName || user?.username || 'Vault Owner'}
        storageProvider={data.storage.storageProvider || 'local'}
        encryptionVersion={data.security.encryptionVersion}
        securityScore={securityScore}
        onUploadClick={() => navigate('/documents?action=upload')}
        onAddPasswordClick={() => navigate('/passwords/new')}
        onLockClick={() => {
          lockVault();
          navigate('/vault-unlock');
        }}
      />

      {/* Quick Theme Bar for Security & Storage Consoles */}
      <div className="glass-subtle rounded-2xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-xs text-slate-300">
          <Palette className="w-4 h-4 vx-accent-text" />
          <span className="font-medium">Security & Storage Console Theme:</span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {VAULT_THEMES.map((t) => {
            const active = theme === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => void setTheme(t.id)}
                className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-xl text-xs font-medium border transition cursor-pointer ${
                  active
                    ? 'bg-white/10 text-white border-[var(--accent-primary)]'
                    : 'bg-black/25 text-slate-400 border-white/10 hover:text-white'
                }`}
              >
                <span
                  className="w-2.5 h-2.5 rounded-full"
                  style={{ backgroundColor: t.swatchPrimary }}
                />
                <span>{t.name}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Stat Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {[
          {
            label: 'Total Documents',
            value: data.counts.documents,
            icon: FileCheck2,
            color: 'text-[#22D3EE]',
            bg: 'bg-[#22D3EE]/10 border-[#22D3EE]/25',
            to: '/documents',
          },
          {
            label: 'Passwords Stored',
            value: data.counts.passwords,
            icon: KeyRound,
            color: 'text-[var(--accent-primary)]',
            bg: 'bg-[var(--accent-primary)]/10 border-[var(--accent-primary)]/25',
            to: '/passwords',
          },
          {
            label: 'Secure Notes',
            value: data.counts.notes,
            icon: FileText,
            color: 'text-amber-400',
            bg: 'bg-amber-400/10 border-amber-400/25',
            to: '/notes',
          },
          {
            label: 'Vault Folders',
            value: data.counts.folders,
            icon: FolderLock,
            color: 'text-[#22C55E]',
            bg: 'bg-[#22C55E]/10 border-[#22C55E]/25',
            to: '/documents',
          },
        ].map((stat) => {
          const Icon = stat.icon;
          return (
            <Link key={stat.label} to={stat.to} className="block group">
              <Card className="hover:border-slate-600/80 transition h-full">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-xs text-slate-400 font-medium">{stat.label}</p>
                    <p className="text-3xl font-display font-bold text-white mt-1.5">{stat.value}</p>
                  </div>
                  <div className={`w-11 h-11 rounded-xl border flex items-center justify-center ${stat.bg}`}>
                    <Icon className={`w-5 h-5 ${stat.color}`} />
                  </div>
                </div>
              </Card>
            </Link>
          );
        })}
      </div>

      {/* Quick Actions */}
      <Card>
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-sm font-semibold text-white uppercase tracking-wider">Quick Actions</h2>
          <span className="text-xs text-slate-400">Encrypted locally before storage</span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          <Button variant="primary" className="justify-start" onClick={() => navigate('/documents?action=upload')}>
            <Upload className="w-4 h-4" />
            Upload Document
          </Button>
          <Button variant="secondary" className="justify-start" onClick={() => navigate('/passwords/new')}>
            <Plus className="w-4 h-4 vx-accent-text" />
            Add Password
          </Button>
          <Button variant="secondary" className="justify-start" onClick={() => navigate('/documents?action=new-folder')}>
            <FolderPlus className="w-4 h-4 text-[#22C55E]" />
            Create Folder
          </Button>
          <Button variant="secondary" className="justify-start" onClick={() => navigate('/notes?action=new')}>
            <FileText className="w-4 h-4 text-amber-400" />
            Add Secure Note
          </Button>
          <Button variant="secondary" className="justify-start" onClick={() => navigate('/personal-info?action=new')}>
            <UserSquare2 className="w-4 h-4 text-[#22D3EE]" />
            Add Personal Info
          </Button>
        </div>
      </Card>

      {/* Storage Efficiency + Security Posture */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card>
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-2.5">
              <HardDrive className="w-5 h-5 text-[#22D3EE]" />
              <h2 className="text-base font-semibold text-white">Storage Efficiency & Free-Tier Cap</h2>
            </div>
            <div className="flex items-center gap-2">
              <Badge variant="cyan">
                {data.storage.storageProvider === 'r2'
                  ? 'Cloudflare R2'
                  : data.storage.storageProvider === 's3'
                    ? 'S3 Storage'
                    : 'Local Encrypted'}
              </Badge>
              <span className="text-xs font-mono text-slate-300">
                {formatBytes(data.storage.usedBytes)} / {formatBytes(data.storage.quotaBytes)}
              </span>
            </div>
          </div>

          <div className="space-y-3">
            <div>
              <div className="flex justify-between text-xs text-slate-400 mb-1">
                <span>Personal Vault Quota</span>
                <span>{storagePercent}% used</span>
              </div>
              <div className="h-2.5 w-full rounded-full bg-black/40 border border-slate-800 overflow-hidden">
                <div
                  className="h-full vx-accent-gradient transition-all"
                  style={{ width: `${Math.max(2, storagePercent)}%` }}
                />
              </div>
            </div>

            {data.storage.globalBudgetBytes !== undefined && (
              <div>
                <div className="flex justify-between text-xs text-slate-400 mb-1">
                  <span>Shared 10 GB-Month Free Pool</span>
                  <span>
                    {formatBytes(data.storage.globalUsedBytes ?? 0)} / {formatBytes(data.storage.globalBudgetBytes)} ({globalPercent}%)
                  </span>
                </div>
                <div className="h-2 w-full rounded-full bg-black/40 border border-slate-800 overflow-hidden">
                  <div
                    className="h-full bg-gradient-to-r from-[#22C55E] to-[#22D3EE] transition-all"
                    style={{ width: `${Math.max(2, globalPercent)}%` }}
                  />
                </div>
              </div>
            )}
          </div>

          <div className="mt-4 pt-3 border-t border-slate-800/80 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="text-slate-400">
              {data.counts.documents} files · {data.counts.personalInfo} personal records
            </span>
            <Badge variant={data.storage.billingProtectionActive ? 'success' : 'warning'}>
              {data.storage.billingProtectionActive ? '₹0 Free-Tier Hard Cap Active' : 'Paid Expansion Enabled'}
            </Badge>
          </div>
        </Card>

        <Card>
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-2.5">
              <ShieldCheck className="w-5 h-5 text-[#22C55E]" />
              <h2 className="text-base font-semibold text-white">Security Efficiency & Posture</h2>
            </div>
            <Link to="/settings" className="text-xs vx-accent-2-text hover:text-white flex items-center gap-1">
              Audit & Sessions <ArrowRight className="w-3 h-3" />
            </Link>
          </div>
          <div className="grid grid-cols-2 gap-3 text-xs">
            <div className="p-3 rounded-xl bg-black/30 border border-slate-800 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-[#22C55E] shrink-0" />
              <span>Vault Key v{data.security.encryptionVersion} Active</span>
            </div>
            <div className="p-3 rounded-xl bg-black/30 border border-slate-800 flex items-center gap-2">
              {data.security.emailVerified ? (
                <CheckCircle2 className="w-4 h-4 text-[#22C55E] shrink-0" />
              ) : (
                <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
              )}
              <span>{data.security.emailVerified ? 'Email Verified' : 'Verify Email Recommended'}</span>
            </div>
            <div className="p-3 rounded-xl bg-black/30 border border-slate-800 flex items-center gap-2">
              <Activity className="w-4 h-4 vx-accent-text shrink-0" />
              <span>
                Passwords: {passwordHealth.strong} strong
                {passwordHealth.weak > 0 ? ` · ${passwordHealth.weak} weak` : ''}
              </span>
            </div>
            <div className="p-3 rounded-xl bg-black/30 border border-slate-800 flex items-center gap-2">
              <Clock className="w-4 h-4 text-amber-400 shrink-0" />
              <span>
                {expiringDocsCount > 0
                  ? `${expiringDocsCount} expiring cert/ID`
                  : `${data.security.activeSessionsCount} active session(s)`}
              </span>
            </div>
          </div>
        </Card>
      </div>

      {/* Recently Added Documents & Recently Accessed Items */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card>
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-base font-semibold text-white">Recently Added Documents</h2>
            <Link to="/documents" className="text-xs vx-accent-2-text hover:text-white">
              View All
            </Link>
          </div>
          {decryptedDocs.length === 0 ? (
            <p className="text-sm text-slate-400 py-6 text-center">
              No documents uploaded yet. Upload your first certificate or ID.
            </p>
          ) : (
            <div className="space-y-2.5">
              {decryptedDocs.map((doc) => (
                <Link
                  key={doc.id}
                  to={doc.folderId ? `/folders/${doc.folderId}` : '/documents'}
                  className="flex items-center justify-between p-3 rounded-xl bg-black/25 hover:bg-white/5 border border-slate-800/80 transition"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <FileCheck2 className="w-4 h-4 text-[#22D3EE] shrink-0" />
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-white truncate">{doc.title}</p>
                      <p className="text-xs text-slate-400">
                        {doc.category} · {formatBytes(doc.fileSize)}
                      </p>
                    </div>
                  </div>
                  <span className="text-[11px] text-slate-500 shrink-0">
                    {new Date(doc.createdAt).toLocaleDateString()}
                  </span>
                </Link>
              ))}
            </div>
          )}
        </Card>

        <Card>
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-base font-semibold text-white">Recent Credentials & Notes</h2>
            <Link to="/recent" className="text-xs vx-accent-2-text hover:text-white">
              View All
            </Link>
          </div>
          {decryptedItems.length === 0 ? (
            <p className="text-sm text-slate-400 py-6 text-center">
              No passwords or secure notes saved yet.
            </p>
          ) : (
            <div className="space-y-2.5">
              {decryptedItems.map((item) => (
                <Link
                  key={`${item.type}-${item.id}`}
                  to={item.to}
                  className="flex items-center justify-between p-3 rounded-xl bg-black/25 hover:bg-white/5 border border-slate-800/80 transition"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <Clock className="w-4 h-4 vx-accent-text shrink-0" />
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-white truncate">{item.title}</p>
                      <p className="text-xs text-slate-400 truncate">
                        {item.type} · {item.subtitle}
                      </p>
                    </div>
                  </div>
                  <Badge>{item.type}</Badge>
                </Link>
              ))}
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}
