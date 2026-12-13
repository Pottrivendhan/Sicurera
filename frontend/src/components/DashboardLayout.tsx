import React, { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useNavigate } from 'react-router-dom';
import {
  LayoutDashboard,
  FolderLock,
  KeyRound,
  UserSquare2,
  FileText,
  Star,
  Clock,
  Trash2,
  Settings,
  Search,
  Lock,
  LogOut,
  Menu,
  X,
  User,
  FileCheck2,
  Folder,
  AlertCircle,
  Palette,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useTheme, VAULT_THEMES } from '../contexts/ThemeContext';
import { useVault } from '../contexts/VaultContext';
import { apiRequest } from '../lib/api';
import { buildQueryBlindTokens, decryptJson } from '../lib/crypto';
import type {
  ApiCredential,
  ApiDocument,
  ApiFolder,
  ApiPersonalInfo,
  ApiSecureNote,
  DecryptedCredentialPayload,
  DecryptedDocumentMetadata,
  DecryptedNotePayload,
  DecryptedPersonalInfoPayload,
} from '../types/vault';
import { Badge, Button, Modal } from './ui';
import { SicureraLogo } from './SicureraLogo';

const NAV_ITEMS = [
  { to: '/dashboard', label: 'Overview', icon: LayoutDashboard },
  { to: '/documents', label: 'My Documents', icon: FolderLock },
  { to: '/passwords', label: 'Password Manager', icon: KeyRound },
  { to: '/personal-info', label: 'Personal Information', icon: UserSquare2 },
  { to: '/notes', label: 'Secure Notes', icon: FileText },
  { to: '/favorites', label: 'Favorites', icon: Star },
  { to: '/recent', label: 'Recently Added', icon: Clock },
  { to: '/trash', label: 'Trash', icon: Trash2 },
  { to: '/settings', label: 'Settings', icon: Settings },
];

interface SearchResultItem {
  id: string;
  type: 'folder' | 'document' | 'credential' | 'note' | 'personalInfo';
  title: string;
  subtitle: string;
  to: string;
}

export function DashboardLayout() {
  const { user, logout, notify, refreshAuth } = useAuth();
  const { theme, setTheme } = useTheme();
  const { keys, lockVault } = useVault();
  const navigate = useNavigate();

  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [searching, setSearching] = useState(false);
  const [searchResults, setSearchResults] = useState<SearchResultItem[]>([]);

  const [verifyModalOpen, setVerifyModalOpen] = useState(false);
  const [verifyTokenInput, setVerifyTokenInput] = useState('');
  const [verifying, setVerifying] = useState(false);

  useEffect(() => {
    const trimmed = searchQuery.trim();
    if (!trimmed || !keys) {
      setSearchResults([]);
      return;
    }

    const timer = window.setTimeout(async () => {
      setSearching(true);
      try {
        const tokens = await buildQueryBlindTokens(keys.searchKey, trimmed);
        const res = await apiRequest<{
          folders: ApiFolder[];
          documents: ApiDocument[];
          credentials: ApiCredential[];
          notes: ApiSecureNote[];
          personalInfo: ApiPersonalInfo[];
        }>('/workspace/search', {
          method: 'POST',
          body: JSON.stringify({ queryText: trimmed, tokens }),
        });

        const items: SearchResultItem[] = [];
        for (const f of res.folders) {
          items.push({
            id: f.id,
            type: 'folder',
            title: f.folderName,
            subtitle: 'Folder',
            to: `/folders/${f.id}`,
          });
        }
        for (const d of res.documents) {
          try {
            const meta = await decryptJson<DecryptedDocumentMetadata>(
              keys,
              d.encryptedMetadata,
              d.metadataNonce,
              'document-meta'
            );
            items.push({
              id: d.id,
              type: 'document',
              title: meta.title,
              subtitle: `Document · ${meta.category || meta.originalFilename}`,
              to: d.folderId ? `/folders/${d.folderId}` : '/documents',
            });
          } catch {
            // skip unreadable
          }
        }
        for (const c of res.credentials) {
          try {
            const payload = await decryptJson<DecryptedCredentialPayload>(
              keys,
              c.encryptedPayload,
              c.nonce,
              'credential'
            );
            items.push({
              id: c.id,
              type: 'credential',
              title: payload.websiteName,
              subtitle: `Password · ${payload.username || payload.email || payload.category}`,
              to: '/passwords',
            });
          } catch {
            // skip
          }
        }
        for (const n of res.notes) {
          try {
            const payload = await decryptJson<DecryptedNotePayload>(keys, n.encryptedPayload, n.nonce, 'note');
            items.push({
              id: n.id,
              type: 'note',
              title: payload.title,
              subtitle: `Secure Note · ${payload.category}`,
              to: '/notes',
            });
          } catch {
            // skip
          }
        }
        for (const p of res.personalInfo) {
          try {
            const payload = await decryptJson<DecryptedPersonalInfoPayload>(
              keys,
              p.encryptedPayload,
              p.nonce,
              'personal-info'
            );
            items.push({
              id: p.id,
              type: 'personalInfo',
              title: payload.label,
              subtitle: `Personal Info · ${p.category}`,
              to: '/personal-info',
            });
          } catch {
            // skip
          }
        }

        setSearchResults(items);
        setSearchOpen(true);
      } catch {
        setSearchResults([]);
      } finally {
        setSearching(false);
      }
    }, 260);

    return () => window.clearTimeout(timer);
  }, [searchQuery, keys]);

  async function handleResendVerification() {
    try {
      const res = await apiRequest<{ sent: boolean; devVerificationToken?: string }>(
        '/auth/resend-verification',
        { method: 'POST' }
      );
      if (res.devVerificationToken) {
        setVerifyTokenInput(res.devVerificationToken);
      }
      setVerifyModalOpen(true);
      notify('Verification token issued. Enter it to verify your email.', 'info');
    } catch {
      notify('Could not issue verification token.', 'error');
    }
  }

  async function handleSubmitVerification(e: React.FormEvent) {
    e.preventDefault();
    setVerifying(true);
    try {
      await apiRequest('/auth/verify-email', {
        method: 'POST',
        body: JSON.stringify({ token: verifyTokenInput.trim() }),
      });
      await refreshAuth();
      setVerifyModalOpen(false);
      notify('Email verified successfully!', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Verification failed', 'error');
    } finally {
      setVerifying(false);
    }
  }

  async function handleLogout() {
    lockVault();
    await logout();
    navigate('/login');
  }

  return (
    <div className="min-h-screen vx-bg-primary text-[#F8FAFC] flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:inset-y-0 vx-bg-secondary border-r border-slate-800/80 z-30">
        <div className="h-16 px-4 flex items-center border-b border-slate-800/80">
          <Link to="/dashboard" className="flex items-center">
            <SicureraLogo size="sm" showSubtitle />
          </Link>
        </div>

        <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                className={({ isActive }) =>
                  `flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition-all ${
                    isActive
                      ? 'bg-white/10 text-white border border-[var(--accent-primary)]/40 shadow-sm'
                      : 'text-slate-400 hover:text-slate-100 hover:bg-white/5 border border-transparent'
                  }`
                }
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{item.label}</span>
              </NavLink>
            );
          })}
        </nav>

        <div className="p-3 border-t border-slate-800/80 space-y-2">
          <div className="px-3 py-2 rounded-xl bg-black/35 border border-slate-800 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span className="w-2 h-2 rounded-full bg-[#22C55E] animate-pulse" />
              <span className="text-xs text-slate-300 font-medium">AES-256-GCM Unlocked</span>
            </div>
            <button
              type="button"
              onClick={() => {
                lockVault();
                navigate('/vault-unlock');
              }}
              className="text-slate-400 hover:text-amber-300 transition cursor-pointer"
              title="Lock Vault"
            >
              <Lock className="w-3.5 h-3.5" />
            </button>
          </div>
          <Link
            to="/profile"
            className="flex items-center gap-2.5 px-3 py-2 rounded-xl hover:bg-white/5 transition"
          >
            <div className="w-8 h-8 rounded-full bg-[var(--accent-primary)]/20 border border-[var(--accent-primary)]/45 flex items-center justify-center text-xs font-semibold vx-accent-2-text">
              {user?.fullName?.slice(0, 2).toUpperCase() || 'VX'}
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-xs font-medium text-white truncate">{user?.fullName}</p>
              <p className="text-[11px] text-slate-400 truncate">@{user?.username}</p>
            </div>
          </Link>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/70 backdrop-blur-sm"
            onClick={() => setMobileMenuOpen(false)}
          />
          <div className="relative w-72 max-w-[85vw] bg-[#111827] border-r border-slate-800 flex flex-col h-full z-10">
            <div className="h-16 px-4 flex items-center justify-between border-b border-slate-800">
              <SicureraLogo size="sm" showSubtitle={false} />
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="p-1.5 text-slate-400 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <nav className="flex-1 p-3 space-y-1 overflow-y-auto">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                return (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    onClick={() => setMobileMenuOpen(false)}
                    className={({ isActive }) =>
                      `flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium ${
                        isActive
                          ? 'bg-[#6366F1]/15 text-white border border-[#6366F1]/30'
                          : 'text-slate-400 hover:text-white hover:bg-slate-800/50'
                      }`
                    }
                  >
                    <Icon className="w-4 h-4" />
                    <span>{item.label}</span>
                  </NavLink>
                );
              })}
            </nav>
          </div>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 lg:pl-64 flex flex-col min-w-0">
        {/* Top Bar */}
        <header className="sticky top-0 z-20 h-16 vx-bg-primary/90 backdrop-blur-xl border-b border-slate-800/80 px-4 sm:px-6 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 flex-1 max-w-xl relative">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 rounded-xl bg-slate-800/60 text-slate-300 hover:text-white"
              aria-label="Open navigation"
            >
              <Menu className="w-5 h-5" />
            </button>

            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onFocus={() => searchResults.length > 0 && setSearchOpen(true)}
                placeholder="Search encrypted vault (certificates, passwords, folders, tags)..."
                className="w-full h-10 pl-10 pr-4 rounded-xl vx-bg-secondary border border-slate-800 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-[var(--accent-primary)] focus:ring-2 focus:ring-[var(--accent-primary)]/25 transition"
              />
              {searchOpen && searchQuery.trim().length > 0 && (
                <div className="absolute left-0 right-0 mt-2 glass-card rounded-2xl border border-slate-700/80 shadow-2xl overflow-hidden z-40">
                  <div className="px-4 py-2 border-b border-slate-800 flex items-center justify-between">
                    <span className="text-xs text-slate-400">
                      {searching ? 'Searching blind index...' : `${searchResults.length} vault match(es)`}
                    </span>
                    <button
                      type="button"
                      onClick={() => setSearchOpen(false)}
                      className="text-xs text-slate-400 hover:text-white"
                    >
                      Close
                    </button>
                  </div>
                  <div className="max-h-80 overflow-y-auto divide-y divide-slate-800/60">
                    {searchResults.length === 0 && !searching && (
                      <div className="p-4 text-sm text-slate-400 text-center">
                        No matching items found in your vault.
                      </div>
                    )}
                    {searchResults.map((item) => (
                      <button
                        key={`${item.type}-${item.id}`}
                        type="button"
                        onClick={() => {
                          setSearchOpen(false);
                          setSearchQuery('');
                          navigate(item.to);
                        }}
                        className="w-full px-4 py-2.5 flex items-center gap-3 hover:bg-slate-800/60 text-left transition cursor-pointer"
                      >
                        {item.type === 'folder' && <Folder className="w-4 h-4 text-[#6366F1]" />}
                        {item.type === 'document' && <FileCheck2 className="w-4 h-4 text-[#22D3EE]" />}
                        {item.type === 'credential' && <KeyRound className="w-4 h-4 text-[#22C55E]" />}
                        {item.type === 'note' && <FileText className="w-4 h-4 text-amber-400" />}
                        {item.type === 'personalInfo' && <UserSquare2 className="w-4 h-4 text-pink-400" />}
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-medium text-white truncate">{item.title}</p>
                          <p className="text-xs text-slate-400 truncate">{item.subtitle}</p>
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                const idx = VAULT_THEMES.findIndex((t) => t.id === theme);
                const next = VAULT_THEMES[(idx + 1) % VAULT_THEMES.length];
                void setTheme(next.id);
                notify(`Theme: ${next.name}`, 'info');
              }}
              title="Switch Security & Storage Theme"
            >
              <Palette className="w-3.5 h-3.5 vx-accent-text" />
              <span className="hidden md:inline">Theme</span>
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                lockVault();
                navigate('/vault-unlock');
              }}
              title="Lock Vault"
            >
              <Lock className="w-3.5 h-3.5 text-amber-400" />
              <span className="hidden sm:inline">Lock</span>
            </Button>
            <Button variant="ghost" size="sm" onClick={() => navigate('/profile')} title="Profile">
              <User className="w-4 h-4" />
            </Button>
            <Button variant="ghost" size="sm" onClick={handleLogout} title="Sign Out">
              <LogOut className="w-4 h-4 text-slate-400 hover:text-rose-400" />
            </Button>
          </div>
        </header>

        {!user?.emailVerified && (
          <div className="bg-amber-500/10 border-b border-amber-500/20 px-4 sm:px-6 py-2.5 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs text-amber-200">
              <AlertCircle className="w-4 h-4 text-amber-400 shrink-0" />
              <span>Your email address is not verified yet. Verify it to strengthen account recovery.</span>
            </div>
            <Button size="sm" variant="outline" onClick={handleResendVerification}>
              Verify Email
            </Button>
          </div>
        )}

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-7xl w-full mx-auto">
          <Outlet />
        </main>
      </div>

      <Modal
        open={verifyModalOpen}
        onClose={() => setVerifyModalOpen(false)}
        title="Verify Your Email Address"
        description="Paste the verification token below to confirm ownership of your account email."
      >
        <form onSubmit={handleSubmitVerification} className="space-y-4">
          <div className="p-3 rounded-xl bg-slate-900/80 border border-slate-800 text-xs text-slate-300">
            <Badge variant="cyan" className="mb-1.5">
              Verification Token
            </Badge>
            <p className="text-slate-400">
              In local development, your verification token is pre-filled below. In production, check your inbox.
            </p>
          </div>
          <input
            type="text"
            required
            value={verifyTokenInput}
            onChange={(e) => setVerifyTokenInput(e.target.value)}
            placeholder="Paste verification token"
            className="w-full h-10 px-3.5 rounded-xl bg-[#0B1020] border border-slate-700 text-sm font-mono text-white"
          />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setVerifyModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={verifying}>
              Verify Email
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
