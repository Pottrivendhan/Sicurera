import React, { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { FileText, Plus, Search, Pin, Star, Pencil, Trash2 } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { useAuth } from '../contexts/AuthContext';
import { useVault } from '../contexts/VaultContext';
import { buildBlindSearchTokens, decryptJson, encryptJson } from '../lib/crypto';
import type { ApiSecureNote, DecryptedNotePayload } from '../types/vault';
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

interface DecryptedNoteView {
  raw: ApiSecureNote;
  data: DecryptedNotePayload;
}

const NOTE_CATEGORIES = ['Confidential', 'Recovery Keys', 'Financial', 'Personal', 'Work', 'General'];

export function SecureNotesPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const { notify } = useAuth();
  const { keys } = useVault();
  const queryClient = useQueryClient();

  const [search, setSearch] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState('Confidential');
  const [tagsText, setTagsText] = useState('');
  const [content, setContent] = useState('');
  const [isPinned, setIsPinned] = useState(false);
  const [previewTab, setPreviewTab] = useState<'write' | 'preview'>('write');
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<DecryptedNoteView | null>(null);

  useEffect(() => {
    if (searchParams.get('action') === 'new') {
      openCreateModal();
      setSearchParams({}, { replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  const query = useQuery({
    queryKey: ['notes'],
    queryFn: () => apiRequest<{ notes: ApiSecureNote[] }>('/notes'),
  });

  const [notes, setNotes] = useState<DecryptedNoteView[]>([]);

  useEffect(() => {
    if (!query.data || !keys) return;
    let cancelled = false;
    async function decryptAll() {
      const out: DecryptedNoteView[] = [];
      for (const raw of query.data!.notes) {
        try {
          const data = await decryptJson<DecryptedNotePayload>(keys!, raw.encryptedPayload, raw.nonce, 'note');
          out.push({ raw, data });
        } catch {
          // skip
        }
      }
      if (!cancelled) setNotes(out);
    }
    void decryptAll();
    return () => {
      cancelled = true;
    };
  }, [query.data, keys]);

  function openCreateModal() {
    setEditingId(null);
    setTitle('');
    setCategory('Confidential');
    setTagsText('');
    setContent('');
    setIsPinned(false);
    setPreviewTab('write');
    setModalOpen(true);
  }

  function openEditModal(note: DecryptedNoteView) {
    setEditingId(note.raw.id);
    setTitle(note.data.title);
    setCategory(note.data.category || 'General');
    setTagsText(note.data.tags.join(', '));
    setContent(note.data.content);
    setIsPinned(note.raw.isPinned);
    setPreviewTab('write');
    setModalOpen(true);
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!keys) return;
    setSaving(true);
    try {
      const tags = tagsText
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean);
      const payload: DecryptedNotePayload = {
        title: title.trim(),
        category,
        tags,
        content,
      };
      const encrypted = await encryptJson(keys, payload, 'note', editingId || undefined);
      const searchTokens = await buildBlindSearchTokens(keys.searchKey, [
        payload.title,
        payload.category,
        payload.content,
        ...tags,
      ]);

      if (editingId) {
        await apiRequest(`/notes/${editingId}`, {
          method: 'PATCH',
          body: JSON.stringify({
            encryptedPayload: encrypted.cipherText,
            nonce: encrypted.nonce,
            isPinned,
            searchTokens,
          }),
        });
        notify('Secure note updated', 'success');
      } else {
        await apiRequest('/notes', {
          method: 'POST',
          body: JSON.stringify({
            encryptedPayload: encrypted.cipherText,
            nonce: encrypted.nonce,
            isPinned,
            searchTokens,
          }),
        });
        notify('Secure note encrypted and saved', 'success');
      }

      setModalOpen(false);
      void queryClient.invalidateQueries({ queryKey: ['notes'] });
      void queryClient.invalidateQueries({ queryKey: ['workspace-overview'] });
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Save failed', 'error');
    } finally {
      setSaving(false);
    }
  }

  async function handleTogglePin(note: DecryptedNoteView) {
    await apiRequest(`/notes/${note.raw.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ isPinned: !note.raw.isPinned }),
    });
    void queryClient.invalidateQueries({ queryKey: ['notes'] });
  }

  async function handleToggleFavorite(id: string) {
    await apiRequest('/workspace/favorites/toggle', {
      method: 'POST',
      body: JSON.stringify({ resourceType: 'NOTE', resourceId: id }),
    });
    void queryClient.invalidateQueries({ queryKey: ['notes'] });
  }

  async function handleDelete() {
    if (!deleteTarget) return;
    await apiRequest(`/notes/${deleteTarget.raw.id}`, { method: 'DELETE' });
    setDeleteTarget(null);
    void queryClient.invalidateQueries({ queryKey: ['notes'] });
    notify('Note moved to Trash', 'info');
  }

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return notes;
    return notes.filter(
      (n) =>
        n.data.title.toLowerCase().includes(q) ||
        n.data.content.toLowerCase().includes(q) ||
        n.data.category.toLowerCase().includes(q) ||
        n.data.tags.some((t) => t.toLowerCase().includes(q))
    );
  }, [notes, search]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-white">Secure Notes</h1>
          <p className="text-sm text-[#94A3B8]">
            Encrypted Markdown notes for recovery codes, confidential memos, and private records.
          </p>
        </div>
        <Button onClick={openCreateModal}>
          <Plus className="w-4 h-4" />
          New Secure Note
        </Button>
      </div>

      <div className="relative">
        <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
        <Input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search encrypted notes, categories, or tags..."
          className="pl-10"
        />
      </div>

      {query.isLoading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {[1, 2].map((i) => (
            <Skeleton key={i} className="h-44" />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={<FileText className="w-6 h-6" />}
          title="No secure notes yet"
          description="Write Markdown notes encrypted locally before saving."
          action={
            <Button onClick={openCreateModal}>
              <Plus className="w-4 h-4" />
              Create Secure Note
            </Button>
          }
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filtered.map((note) => (
            <Card key={note.raw.id} className="p-5 flex flex-col justify-between gap-4">
              <div>
                <div className="flex items-start justify-between gap-2 mb-3">
                  <div>
                    <div className="flex items-center gap-2 mb-1">
                      <Badge variant="accent">{note.data.category}</Badge>
                      {note.raw.isPinned && <Badge variant="warning">Pinned</Badge>}
                    </div>
                    <h3 className="text-base font-semibold text-white">{note.data.title}</h3>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => handleTogglePin(note)}
                      className={`p-1 rounded-lg cursor-pointer ${
                        note.raw.isPinned ? 'text-amber-400' : 'text-slate-500 hover:text-white'
                      }`}
                      title="Pin note"
                    >
                      <Pin className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleToggleFavorite(note.raw.id)}
                      className="p-1 rounded-lg text-slate-500 hover:text-amber-400 cursor-pointer"
                    >
                      <Star
                        className={`w-4 h-4 ${note.raw.isFavorite ? 'fill-amber-400 text-amber-400' : ''}`}
                      />
                    </button>
                  </div>
                </div>

                <div className="prose prose-invert prose-sm max-w-none text-slate-300 bg-[#0B1020]/60 border border-slate-800 rounded-xl p-3.5 max-h-48 overflow-y-auto">
                  <ReactMarkdown remarkPlugins={[remarkGfm]}>{note.data.content}</ReactMarkdown>
                </div>

                {note.data.tags.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 mt-3">
                    {note.data.tags.map((t) => (
                      <Badge key={t}>#{t}</Badge>
                    ))}
                  </div>
                )}
              </div>

              <div className="flex items-center justify-between pt-2 border-t border-slate-800/80 text-xs text-slate-500">
                <span>Updated {new Date(note.raw.updatedAt).toLocaleDateString()}</span>
                <div className="flex gap-1">
                  <Button size="sm" variant="ghost" onClick={() => openEditModal(note)}>
                    <Pencil className="w-3.5 h-3.5" /> Edit
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="text-rose-400 hover:text-rose-300"
                    onClick={() => setDeleteTarget(note)}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </Button>
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}

      {/* Editor Modal */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editingId ? 'Edit Secure Note' : 'Create Secure Note'}
        maxWidth="max-w-2xl"
      >
        <form onSubmit={handleSave} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <Label htmlFor="noteTitle">Title</Label>
              <Input
                id="noteTitle"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g., Crypto & SSH Recovery Notes"
              />
            </div>
            <div>
              <Label htmlFor="noteCat">Category</Label>
              <Select
                id="noteCat"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
              >
                {NOTE_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </Select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-end">
            <div>
              <Label htmlFor="noteTags">Tags (comma-separated)</Label>
              <Input
                id="noteTags"
                value={tagsText}
                onChange={(e) => setTagsText(e.target.value)}
                placeholder="backup, recovery, important"
              />
            </div>
            <label className="flex items-center gap-2 text-xs text-slate-300 h-10 cursor-pointer">
              <input
                type="checkbox"
                checked={isPinned}
                onChange={(e) => setIsPinned(e.target.checked)}
                className="rounded border-slate-600 bg-[#0B1020] text-[#6366F1]"
              />
              <span>Pin this note to the top</span>
            </label>
          </div>

          <div>
            <div className="flex items-center justify-between mb-1.5">
              <Label className="mb-0">Content (Markdown supported)</Label>
              <div className="flex rounded-lg bg-[#0B1020] p-0.5 border border-slate-800 text-xs">
                <button
                  type="button"
                  onClick={() => setPreviewTab('write')}
                  className={`px-2.5 py-1 rounded-md cursor-pointer ${
                    previewTab === 'write' ? 'bg-[#6366F1] text-white' : 'text-slate-400'
                  }`}
                >
                  Write
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewTab('preview')}
                  className={`px-2.5 py-1 rounded-md cursor-pointer ${
                    previewTab === 'preview' ? 'bg-[#6366F1] text-white' : 'text-slate-400'
                  }`}
                >
                  Preview
                </button>
              </div>
            </div>

            {previewTab === 'write' ? (
              <Textarea
                required
                rows={7}
                value={content}
                onChange={(e) => setContent(e.target.value)}
                placeholder="Write your confidential Markdown note..."
                className="font-mono text-xs"
              />
            ) : (
              <div className="prose prose-invert prose-sm max-w-none p-4 rounded-xl bg-[#0B1020] border border-slate-800 min-h-[168px]">
                <ReactMarkdown remarkPlugins={[remarkGfm]}>
                  {content || '*Nothing to preview yet.*'}
                </ReactMarkdown>
              </div>
            )}
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={saving}>
              Save Encrypted Note
            </Button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleDelete}
        title="Move Secure Note to Trash?"
        message={`"${deleteTarget?.data.title}" will be moved to Trash.`}
        confirmLabel="Move to Trash"
      />
    </div>
  );
}
