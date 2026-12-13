import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  KeyRound,
  Plus,
  Search,
  Copy,
  Eye,
  EyeOff,
  Star,
  Pencil,
  Trash2,
  RefreshCw,
  ExternalLink,
  Check,
  ShieldCheck,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { useAuth } from '../contexts/AuthContext';
import { useVault } from '../contexts/VaultContext';
import { buildBlindSearchTokens, decryptJson, encryptJson } from '../lib/crypto';
import { evaluatePasswordStrength, generateSecurePassword } from '../lib/passwordUtils';
import type { ApiCredential, DecryptedCredentialPayload } from '../types/vault';
import {
  Badge,
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  Input,
  Label,
  Modal,
  Select,
  Skeleton,
  Textarea,
} from '../components/ui';

interface DecryptedCredView {
  raw: ApiCredential;
  data: DecryptedCredentialPayload;
}

const CREDENTIAL_CATEGORIES = [
  'Work & Dev',
  'Banking & Finance',
  'Social & Email',
  'Education',
  'Government & Tax',
  'Shopping',
  'Other',
];

export function PasswordManagerPage() {
  const { id: editParamId } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const { notify } = useAuth();
  const { keys } = useVault();
  const queryClient = useQueryClient();

  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('All');
  const [revealedIds, setRevealedIds] = useState<Set<string>>(new Set());
  const [clipboardTimer, setClipboardTimer] = useState<{ label: string; secondsLeft: number } | null>(null);
  const clearTimerRef = useRef<number | null>(null);
  const countdownRef = useRef<number | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [websiteName, setWebsiteName] = useState('');
  const [websiteUrl, setWebsiteUrl] = useState('');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [category, setCategory] = useState('Work & Dev');
  const [notes, setNotes] = useState('');
  const [showFormPassword, setShowFormPassword] = useState(false);
  const [saving, setSaving] = useState(false);

  // Generator controls
  const [genLength, setGenLength] = useState(18);
  const [genUpper, setGenUpper] = useState(true);
  const [genLower, setGenLower] = useState(true);
  const [genNumbers, setGenNumbers] = useState(true);
  const [genSymbols, setGenSymbols] = useState(true);

  const [deleteTarget, setDeleteTarget] = useState<DecryptedCredView | null>(null);

  const query = useQuery({
    queryKey: ['credentials'],
    queryFn: () => apiRequest<{ credentials: ApiCredential[] }>('/credentials'),
  });

  const [items, setItems] = useState<DecryptedCredView[]>([]);

  useEffect(() => {
    if (!query.data || !keys) return;
    let cancelled = false;
    async function decryptAll() {
      const out: DecryptedCredView[] = [];
      for (const raw of query.data!.credentials) {
        try {
          const data = await decryptJson<DecryptedCredentialPayload>(
            keys!,
            raw.encryptedPayload,
            raw.nonce,
            'credential'
          );
          out.push({ raw, data });
        } catch {
          // skip unreadable
        }
      }
      if (!cancelled) setItems(out);
    }
    void decryptAll();
    return () => {
      cancelled = true;
    };
  }, [query.data, keys]);

  // Support /passwords/new and /passwords/:id/edit routes seamlessly
  useEffect(() => {
    if (location.pathname === '/passwords/new') {
      openCreateModal();
    } else if (editParamId && items.length > 0) {
      const found = items.find((i) => i.raw.id === editParamId);
      if (found) openEditModal(found);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.pathname, editParamId, items.length]);

  useEffect(() => {
    return () => {
      if (clearTimerRef.current) window.clearTimeout(clearTimerRef.current);
      if (countdownRef.current) window.clearInterval(countdownRef.current);
    };
  }, []);

  function openCreateModal() {
    setEditingId(null);
    setWebsiteName('');
    setWebsiteUrl('');
    setUsername('');
    setEmail('');
    setPassword('');
    setCategory('Work & Dev');
    setNotes('');
    setShowFormPassword(false);
    setModalOpen(true);
  }

  function openEditModal(item: DecryptedCredView) {
    setEditingId(item.raw.id);
    setWebsiteName(item.data.websiteName);
    setWebsiteUrl(item.data.websiteUrl);
    setUsername(item.data.username);
    setEmail(item.data.email);
    setPassword(item.data.password);
    setCategory(item.data.category || 'Other');
    setNotes(item.data.notes);
    setShowFormPassword(false);
    setModalOpen(true);
  }

  function closeModal() {
    setModalOpen(false);
    if (location.pathname !== '/passwords') {
      navigate('/passwords', { replace: true });
    }
  }

  function copyWithAutoClear(value: string, label: string, isSensitive: boolean) {
    void navigator.clipboard.writeText(value);
    if (!isSensitive) {
      notify(`${label} copied`, 'info');
      return;
    }

    if (clearTimerRef.current) window.clearTimeout(clearTimerRef.current);
    if (countdownRef.current) window.clearInterval(countdownRef.current);

    setClipboardTimer({ label, secondsLeft: 20 });
    notify(`${label} copied. Clipboard will auto-clear in 20s.`, 'success');

    countdownRef.current = window.setInterval(() => {
      setClipboardTimer((prev) => {
        if (!prev || prev.secondsLeft <= 1) {
          if (countdownRef.current) window.clearInterval(countdownRef.current);
          return null;
        }
        return { ...prev, secondsLeft: prev.secondsLeft - 1 };
      });
    }, 1000);

    clearTimerRef.current = window.setTimeout(() => {
      void navigator.clipboard.writeText('').catch(() => undefined);
      setClipboardTimer(null);
    }, 20_000);
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!keys) return;
    setSaving(true);
    try {
      const payload: DecryptedCredentialPayload = {
        websiteName: websiteName.trim(),
        websiteUrl: websiteUrl.trim(),
        username: username.trim(),
        email: email.trim(),
        password,
        category,
        notes: notes.trim(),
      };
      const encrypted = await encryptJson(keys, payload, 'credential', editingId || undefined);
      const searchTokens = await buildBlindSearchTokens(keys.searchKey, [
        payload.websiteName,
        payload.websiteUrl,
        payload.username,
        payload.email,
        payload.category,
      ]);

      if (editingId) {
        await apiRequest(`/credentials/${editingId}`, {
          method: 'PATCH',
          body: JSON.stringify({
            encryptedPayload: encrypted.cipherText,
            nonce: encrypted.nonce,
            searchTokens,
          }),
        });
        notify('Credential updated & re-encrypted', 'success');
      } else {
        await apiRequest('/credentials', {
          method: 'POST',
          body: JSON.stringify({
            encryptedPayload: encrypted.cipherText,
            nonce: encrypted.nonce,
            searchTokens,
          }),
        });
        notify('Credential encrypted and saved', 'success');
      }
      void queryClient.invalidateQueries({ queryKey: ['credentials'] });
      void queryClient.invalidateQueries({ queryKey: ['workspace-overview'] });
      closeModal();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not save credential', 'error');
    } finally {
      setSaving(false);
    }
  }

  async function handleToggleFavorite(id: string) {
    try {
      await apiRequest('/workspace/favorites/toggle', {
        method: 'POST',
        body: JSON.stringify({ resourceType: 'CREDENTIAL', resourceId: id }),
      });
      void queryClient.invalidateQueries({ queryKey: ['credentials'] });
    } catch {
      notify('Could not toggle favorite', 'error');
    }
  }

  async function handleDelete() {
    if (!deleteTarget) return;
    try {
      await apiRequest(`/credentials/${deleteTarget.raw.id}`, { method: 'DELETE' });
      setDeleteTarget(null);
      void queryClient.invalidateQueries({ queryKey: ['credentials'] });
      void queryClient.invalidateQueries({ queryKey: ['workspace-overview'] });
      notify('Credential moved to Trash', 'info');
    } catch {
      notify('Could not delete credential', 'error');
    }
  }

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((item) => {
      if (categoryFilter !== 'All' && item.data.category !== categoryFilter) return false;
      if (!q) return true;
      return (
        item.data.websiteName.toLowerCase().includes(q) ||
        item.data.username.toLowerCase().includes(q) ||
        item.data.email.toLowerCase().includes(q) ||
        item.data.websiteUrl.toLowerCase().includes(q)
      );
    });
  }, [items, search, categoryFilter]);

  const formStrength = evaluatePasswordStrength(password);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-white">Password Manager</h1>
          <p className="text-sm text-[#94A3B8]">
            Credentials encrypted client-side with AES-256-GCM before leaving your browser.
          </p>
        </div>
        <div className="flex items-center gap-3">
          {clipboardTimer && (
            <Badge variant="warning" className="py-1 px-3">
              <ShieldCheck className="w-3.5 h-3.5" />
              Clipboard clears in {clipboardTimer.secondsLeft}s
            </Badge>
          )}
          <Button onClick={openCreateModal}>
            <Plus className="w-4 h-4" />
            Add Password
          </Button>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search websites, usernames, emails..."
            className="pl-10"
          />
        </div>
        <Select
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
          className="sm:w-52"
        >
          <option value="All">All Categories</option>
          {CREDENTIAL_CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </Select>
      </div>

      {/* Credentials List */}
      {query.isLoading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <Skeleton key={i} className="h-40" />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={<KeyRound className="w-6 h-6" />}
          title="No saved passwords match"
          description="Add your website credentials, generate strong unique passwords, and copy them safely."
          action={
            <Button onClick={openCreateModal}>
              <Plus className="w-4 h-4" />
              Add First Password
            </Button>
          }
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filtered.map((item) => {
            const revealed = revealedIds.has(item.raw.id);
            const str = evaluatePasswordStrength(item.data.password);
            return (
              <Card key={item.raw.id} className="p-5 flex flex-col justify-between gap-4">
                <div>
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-10 h-10 rounded-xl bg-[#6366F1]/15 border border-[#6366F1]/30 flex items-center justify-center text-[#818CF8] font-bold shrink-0">
                        {item.data.websiteName.slice(0, 2).toUpperCase()}
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <h3 className="text-base font-semibold text-white truncate">
                            {item.data.websiteName}
                          </h3>
                          {item.data.websiteUrl && (
                            <a
                              href={
                                item.data.websiteUrl.startsWith('http')
                                  ? item.data.websiteUrl
                                  : `https://${item.data.websiteUrl}`
                              }
                              target="_blank"
                              rel="noreferrer"
                              className="text-slate-400 hover:text-[#22D3EE]"
                              title="Open website"
                            >
                              <ExternalLink className="w-3.5 h-3.5" />
                            </a>
                          )}
                        </div>
                        <p className="text-xs text-slate-400 truncate">
                          {item.data.username || item.data.email || 'No username'}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <Badge variant={str.score >= 3 ? 'success' : str.score === 2 ? 'warning' : 'danger'}>
                        {str.label}
                      </Badge>
                      <button
                        type="button"
                        onClick={() => handleToggleFavorite(item.raw.id)}
                        className="text-slate-500 hover:text-amber-400 cursor-pointer"
                      >
                        <Star
                          className={`w-4 h-4 ${item.raw.isFavorite ? 'fill-amber-400 text-amber-400' : ''}`}
                        />
                      </button>
                    </div>
                  </div>

                  <div className="mt-4 p-3 rounded-xl bg-[#0B1020]/80 border border-slate-800 space-y-2 text-xs">
                    {(item.data.username || item.data.email) && (
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-slate-400">Login:</span>
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="font-mono text-slate-200 truncate">
                            {item.data.username || item.data.email}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              copyWithAutoClear(item.data.username || item.data.email, 'Username', false)
                            }
                            className="text-slate-400 hover:text-white cursor-pointer"
                            title="Copy username"
                          >
                            <Copy className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    )}

                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-400">Password:</span>
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="font-mono text-slate-100 truncate">
                          {revealed ? item.data.password : '••••••••••••••••'}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setRevealedIds((prev) => {
                              const next = new Set(prev);
                              if (next.has(item.raw.id)) next.delete(item.raw.id);
                              else next.add(item.raw.id);
                              return next;
                            })
                          }
                          className="text-slate-400 hover:text-white cursor-pointer"
                          title={revealed ? 'Hide password' : 'Show password'}
                        >
                          {revealed ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                        </button>
                        <button
                          type="button"
                          onClick={() => copyWithAutoClear(item.data.password, 'Password', true)}
                          className="text-[#22D3EE] hover:text-cyan-300 cursor-pointer"
                          title="Copy password (auto-clears)"
                        >
                          <Copy className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-between pt-2 border-t border-slate-800/80">
                  <Badge>{item.data.category}</Badge>
                  <div className="flex items-center gap-1">
                    <Button size="sm" variant="ghost" onClick={() => openEditModal(item)}>
                      <Pencil className="w-3.5 h-3.5" /> Edit
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="text-rose-400 hover:text-rose-300"
                      onClick={() => setDeleteTarget(item)}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </Button>
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      {/* Add / Edit Password Modal */}
      <Modal
        open={modalOpen}
        onClose={closeModal}
        title={editingId ? 'Edit Credential' : 'Add New Credential'}
        description="Encrypted in your browser with AES-256-GCM."
        maxWidth="max-w-xl"
      >
        <form onSubmit={handleSave} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <Label htmlFor="credSite">Website / Service Name</Label>
              <Input
                id="credSite"
                required
                value={websiteName}
                onChange={(e) => setWebsiteName(e.target.value)}
                placeholder="e.g., GitHub"
              />
            </div>
            <div>
              <Label htmlFor="credCategory">Category</Label>
              <Select
                id="credCategory"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
              >
                {CREDENTIAL_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </Select>
            </div>
          </div>

          <div>
            <Label htmlFor="credUrl">Website URL</Label>
            <Input
              id="credUrl"
              value={websiteUrl}
              onChange={(e) => setWebsiteUrl(e.target.value)}
              placeholder="https://github.com/login"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <Label htmlFor="credUser">Username</Label>
              <Input
                id="credUser"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="alex_dev"
              />
            </div>
            <div>
              <Label htmlFor="credEmail">Email</Label>
              <Input
                id="credEmail"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="alex@example.com"
              />
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between mb-1.5">
              <Label htmlFor="credPass" className="mb-0">
                Password
              </Label>
              <button
                type="button"
                onClick={() =>
                  setPassword(
                    generateSecurePassword({
                      length: genLength,
                      uppercase: genUpper,
                      lowercase: genLower,
                      numbers: genNumbers,
                      symbols: genSymbols,
                    })
                  )
                }
                className="inline-flex items-center gap-1 text-xs font-medium text-[#22D3EE] hover:text-cyan-300 cursor-pointer"
              >
                <RefreshCw className="w-3 h-3" /> Generate Strong Password
              </button>
            </div>

            <div className="relative">
              <Input
                id="credPass"
                type={showFormPassword ? 'text' : 'password'}
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter or generate password"
                className="pr-10 font-mono"
              />
              <button
                type="button"
                onClick={() => setShowFormPassword((v) => !v)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white"
              >
                {showFormPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>

            {password && (
              <div className="mt-2">
                <div className="h-1.5 w-full bg-slate-800 rounded-full overflow-hidden">
                  <div
                    className={`h-full ${formStrength.colorClass} ${formStrength.barWidth} transition-all`}
                  />
                </div>
                <p className="text-[11px] text-slate-400 mt-1">
                  Strength: <span className="text-white font-medium">{formStrength.label}</span>
                </p>
              </div>
            )}

            {/* Embedded Password Generator Controls */}
            <div className="mt-3 p-3 rounded-xl bg-[#0B1020]/70 border border-slate-800 space-y-2.5">
              <div className="flex items-center justify-between text-xs">
                <span className="text-slate-300 font-medium">Generator Length: {genLength}</span>
                <input
                  type="range"
                  min={8}
                  max={64}
                  value={genLength}
                  onChange={(e) => setGenLength(Number(e.target.value))}
                  className="w-36 accent-[#6366F1]"
                />
              </div>
              <div className="flex flex-wrap gap-3 text-xs text-slate-300">
                {[
                  { label: 'Uppercase (A-Z)', val: genUpper, set: setGenUpper },
                  { label: 'Lowercase (a-z)', val: genLower, set: setGenLower },
                  { label: 'Numbers (0-9)', val: genNumbers, set: setGenNumbers },
                  { label: 'Symbols (!@#)', val: genSymbols, set: setGenSymbols },
                ].map((opt) => (
                  <label key={opt.label} className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={opt.val}
                      onChange={(e) => opt.set(e.target.checked)}
                      className="rounded border-slate-600 bg-[#0B1020] text-[#6366F1]"
                    />
                    <span>{opt.label}</span>
                  </label>
                ))}
              </div>
            </div>
          </div>

          <div>
            <Label htmlFor="credNotes">Notes</Label>
            <Textarea
              id="credNotes"
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Security questions, 2FA backup notes..."
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={closeModal}>
              Cancel
            </Button>
            <Button type="submit" loading={saving}>
              <Check className="w-4 h-4" />
              {editingId ? 'Save Changes' : 'Save Encrypted Password'}
            </Button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleDelete}
        title="Move Credential to Trash?"
        message={`"${deleteTarget?.data.websiteName}" will be moved to Trash.`}
        confirmLabel="Move to Trash"
      />
    </div>
  );
}
