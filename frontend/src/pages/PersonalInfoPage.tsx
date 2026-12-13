import React, { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  UserSquare2,
  Plus,
  Search,
  Eye,
  EyeOff,
  Copy,
  Star,
  Pencil,
  Trash2,
  X,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { useAuth } from '../contexts/AuthContext';
import { useVault } from '../contexts/VaultContext';
import { buildBlindSearchTokens, decryptJson, encryptJson } from '../lib/crypto';
import type {
  ApiPersonalInfo,
  DecryptedPersonalInfoPayload,
  PersonalInfoField,
} from '../types/vault';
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
} from '../components/ui';

const CATEGORIES = [
  'Personal Details',
  'Address Information',
  'Educational Details',
  'Employment Details',
  'Banking Reference Information',
  'Emergency Contacts',
  'Other Information',
] as const;

interface DecryptedInfoView {
  raw: ApiPersonalInfo;
  data: DecryptedPersonalInfoPayload;
}

export function PersonalInfoPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const { notify } = useAuth();
  const { keys } = useVault();
  const queryClient = useQueryClient();

  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('All');
  const [revealedFields, setRevealedFields] = useState<Set<string>>(new Set());

  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [category, setCategory] = useState<(typeof CATEGORIES)[number]>('Personal Details');
  const [recordLabel, setRecordLabel] = useState('');
  const [fields, setFields] = useState<PersonalInfoField[]>([
    { id: crypto.randomUUID(), label: 'Identifier / Title', value: '', sensitive: false },
  ]);
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<DecryptedInfoView | null>(null);

  useEffect(() => {
    if (searchParams.get('action') === 'new') {
      openCreateModal();
      setSearchParams({}, { replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  const query = useQuery({
    queryKey: ['personal-info'],
    queryFn: () => apiRequest<{ records: ApiPersonalInfo[] }>('/personal-info'),
  });

  const [records, setRecords] = useState<DecryptedInfoView[]>([]);

  useEffect(() => {
    if (!query.data || !keys) return;
    let cancelled = false;
    async function decryptAll() {
      const out: DecryptedInfoView[] = [];
      for (const raw of query.data!.records) {
        try {
          const data = await decryptJson<DecryptedPersonalInfoPayload>(
            keys!,
            raw.encryptedPayload,
            raw.nonce,
            'personal-info'
          );
          out.push({ raw, data });
        } catch {
          // skip
        }
      }
      if (!cancelled) setRecords(out);
    }
    void decryptAll();
    return () => {
      cancelled = true;
    };
  }, [query.data, keys]);

  function openCreateModal() {
    setEditingId(null);
    setCategory('Personal Details');
    setRecordLabel('');
    setFields([
      { id: crypto.randomUUID(), label: 'Field Name', value: '', sensitive: false },
    ]);
    setModalOpen(true);
  }

  function openEditModal(item: DecryptedInfoView) {
    setEditingId(item.raw.id);
    setCategory(item.raw.category as (typeof CATEGORIES)[number]);
    setRecordLabel(item.data.label);
    setFields(
      item.data.fields.length > 0
        ? item.data.fields
        : [{ id: crypto.randomUUID(), label: '', value: '', sensitive: false }]
    );
    setModalOpen(true);
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!keys) return;

    const validFields = fields.filter((f) => f.label.trim() && f.value.trim());
    if (validFields.length === 0) {
      notify('Add at least one populated field.', 'error');
      return;
    }

    setSaving(true);
    try {
      const payload: DecryptedPersonalInfoPayload = {
        label: recordLabel.trim(),
        fields: validFields,
      };
      const encrypted = await encryptJson(keys, payload, 'personal-info', editingId || undefined);
      const searchTokens = await buildBlindSearchTokens(keys.searchKey, [
        category,
        payload.label,
        ...validFields.flatMap((f) => [f.label, f.sensitive ? '' : f.value]),
      ]);

      if (editingId) {
        await apiRequest(`/personal-info/${editingId}`, {
          method: 'PATCH',
          body: JSON.stringify({
            category,
            encryptedPayload: encrypted.cipherText,
            nonce: encrypted.nonce,
            searchTokens,
          }),
        });
        notify('Record updated', 'success');
      } else {
        await apiRequest('/personal-info', {
          method: 'POST',
          body: JSON.stringify({
            category,
            encryptedPayload: encrypted.cipherText,
            nonce: encrypted.nonce,
            searchTokens,
          }),
        });
        notify('Personal information encrypted and saved', 'success');
      }

      setModalOpen(false);
      void queryClient.invalidateQueries({ queryKey: ['personal-info'] });
      void queryClient.invalidateQueries({ queryKey: ['workspace-overview'] });
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Save failed', 'error');
    } finally {
      setSaving(false);
    }
  }

  async function handleToggleFavorite(id: string) {
    await apiRequest('/workspace/favorites/toggle', {
      method: 'POST',
      body: JSON.stringify({ resourceType: 'PERSONAL_INFO', resourceId: id }),
    });
    void queryClient.invalidateQueries({ queryKey: ['personal-info'] });
  }

  async function handleDelete() {
    if (!deleteTarget) return;
    await apiRequest(`/personal-info/${deleteTarget.raw.id}`, { method: 'DELETE' });
    setDeleteTarget(null);
    void queryClient.invalidateQueries({ queryKey: ['personal-info'] });
    notify('Moved to Trash', 'info');
  }

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return records.filter((r) => {
      if (categoryFilter !== 'All' && r.raw.category !== categoryFilter) return false;
      if (!q) return true;
      return (
        r.data.label.toLowerCase().includes(q) ||
        r.raw.category.toLowerCase().includes(q) ||
        r.data.fields.some(
          (f) => f.label.toLowerCase().includes(q) || f.value.toLowerCase().includes(q)
        )
      );
    });
  }, [records, search, categoryFilter]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-white">Personal Information Vault</h1>
          <p className="text-sm text-[#94A3B8]">
            Structured encrypted records for identity, banking references, education, and contacts.
          </p>
        </div>
        <Button onClick={openCreateModal}>
          <Plus className="w-4 h-4" />
          Add Record
        </Button>
      </div>

      <div className="flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search personal records or fields..."
            className="pl-10"
          />
        </div>
        <Select
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
          className="sm:w-64"
        >
          <option value="All">All Categories</option>
          {CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </Select>
      </div>

      {query.isLoading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {[1, 2].map((i) => (
            <Skeleton key={i} className="h-44" />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={<UserSquare2 className="w-6 h-6" />}
          title="No personal information records yet"
          description="Save structured records such as passport details, bank account references, university IDs, and emergency contacts."
          action={
            <Button onClick={openCreateModal}>
              <Plus className="w-4 h-4" />
              Add First Record
            </Button>
          }
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filtered.map((item) => (
            <Card key={item.raw.id} className="p-5 flex flex-col justify-between gap-4">
              <div>
                <div className="flex items-start justify-between gap-3 mb-4">
                  <div>
                    <Badge variant="cyan" className="mb-1.5">
                      {item.raw.category}
                    </Badge>
                    <h3 className="text-base font-semibold text-white">{item.data.label}</h3>
                  </div>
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

                <div className="space-y-2">
                  {item.data.fields.map((field) => {
                    const key = `${item.raw.id}-${field.id}`;
                    const visible = !field.sensitive || revealedFields.has(key);
                    return (
                      <div
                        key={field.id}
                        className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-[#0B1020]/70 border border-slate-800 text-xs"
                      >
                        <span className="text-slate-400 shrink-0">{field.label}</span>
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="font-mono text-slate-100 truncate">
                            {visible ? field.value : '••••••••••••'}
                          </span>
                          {field.sensitive && (
                            <button
                              type="button"
                              onClick={() =>
                                setRevealedFields((prev) => {
                                  const next = new Set(prev);
                                  if (next.has(key)) next.delete(key);
                                  else next.add(key);
                                  return next;
                                })
                              }
                              className="text-slate-400 hover:text-white cursor-pointer"
                            >
                              {visible ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              void navigator.clipboard.writeText(field.value);
                              notify(`${field.label} copied`, 'info');
                            }}
                            className="text-slate-400 hover:text-[#22D3EE] cursor-pointer"
                          >
                            <Copy className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="flex justify-end gap-1 pt-2 border-t border-slate-800/80">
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
            </Card>
          ))}
        </div>
      )}

      {/* Add / Edit Modal */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editingId ? 'Edit Personal Information' : 'New Personal Information Record'}
        maxWidth="max-w-xl"
      >
        <form onSubmit={handleSave} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <Label htmlFor="piCategory">Category</Label>
              <Select
                id="piCategory"
                value={category}
                onChange={(e) => setCategory(e.target.value as (typeof CATEGORIES)[number])}
              >
                {CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <Label htmlFor="piLabel">Record Title</Label>
              <Input
                id="piLabel"
                required
                value={recordLabel}
                onChange={(e) => setRecordLabel(e.target.value)}
                placeholder="e.g., Primary Bank Reference"
              />
            </div>
          </div>

          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <Label className="mb-0">Custom Fields</Label>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() =>
                  setFields((prev) => [
                    ...prev,
                    { id: crypto.randomUUID(), label: '', value: '', sensitive: false },
                  ])
                }
              >
                <Plus className="w-3.5 h-3.5" /> Add Field
              </Button>
            </div>

            {fields.map((field, idx) => (
              <div key={field.id} className="flex flex-wrap sm:flex-nowrap items-center gap-2">
                <Input
                  placeholder="Field label"
                  value={field.label}
                  onChange={(e) =>
                    setFields((prev) =>
                      prev.map((f, i) => (i === idx ? { ...f, label: e.target.value } : f))
                    )
                  }
                  className="sm:w-40"
                />
                <Input
                  placeholder="Value"
                  value={field.value}
                  onChange={(e) =>
                    setFields((prev) =>
                      prev.map((f, i) => (i === idx ? { ...f, value: e.target.value } : f))
                    )
                  }
                  className="flex-1"
                />
                <label className="inline-flex items-center gap-1 text-xs text-slate-300 shrink-0 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={field.sensitive}
                    onChange={(e) =>
                      setFields((prev) =>
                        prev.map((f, i) => (i === idx ? { ...f, sensitive: e.target.checked } : f))
                      )
                    }
                    className="rounded border-slate-600 bg-[#0B1020]"
                  />
                  Mask
                </label>
                {fields.length > 1 && (
                  <button
                    type="button"
                    onClick={() => setFields((prev) => prev.filter((_, i) => i !== idx))}
                    className="p-2 text-slate-400 hover:text-rose-400 cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>
            ))}
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={saving}>
              Save Encrypted Record
            </Button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleDelete}
        title="Move Record to Trash?"
        message={`"${deleteTarget?.data.label}" will be moved to Trash.`}
        confirmLabel="Move to Trash"
      />
    </div>
  );
}
