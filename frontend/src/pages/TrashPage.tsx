import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Trash2, RotateCcw } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { useAuth } from '../contexts/AuthContext';
import { useVault } from '../contexts/VaultContext';
import { decryptJson } from '../lib/crypto';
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
import { Badge, Button, Card, ConfirmDialog, EmptyState, Skeleton } from '../components/ui';

interface TrashedRow {
  id: string;
  resourceType: 'FOLDER' | 'DOCUMENT' | 'CREDENTIAL' | 'NOTE' | 'PERSONAL_INFO';
  title: string;
  deletedAt: string | null;
}

export function TrashPage() {
  const { notify } = useAuth();
  const { keys } = useVault();
  const queryClient = useQueryClient();

  const [emptyConfirm, setEmptyConfirm] = useState(false);
  const [permDeleteTarget, setPermDeleteTarget] = useState<TrashedRow | null>(null);

  const query = useQuery({
    queryKey: ['trash'],
    queryFn: () =>
      apiRequest<{
        folders: ApiFolder[];
        documents: ApiDocument[];
        credentials: ApiCredential[];
        notes: ApiSecureNote[];
        personalInfo: ApiPersonalInfo[];
      }>('/workspace/trash'),
  });

  const [rows, setRows] = useState<TrashedRow[]>([]);

  useEffect(() => {
    if (!query.data || !keys) return;
    let cancelled = false;
    async function decryptTrash() {
      const out: TrashedRow[] = [];
      for (const f of query.data!.folders) {
        out.push({ id: f.id, resourceType: 'FOLDER', title: f.folderName, deletedAt: f.deletedAt });
      }
      for (const d of query.data!.documents) {
        let title = 'Encrypted Document';
        try {
          const meta = await decryptJson<DecryptedDocumentMetadata>(
            keys!,
            d.encryptedMetadata,
            d.metadataNonce,
            'document-meta'
          );
          title = meta.title;
        } catch {
          // fallback
        }
        out.push({ id: d.id, resourceType: 'DOCUMENT', title, deletedAt: d.deletedAt });
      }
      for (const c of query.data!.credentials) {
        let title = 'Encrypted Credential';
        try {
          const p = await decryptJson<DecryptedCredentialPayload>(keys!, c.encryptedPayload, c.nonce, 'credential');
          title = p.websiteName;
        } catch {
          // fallback
        }
        out.push({ id: c.id, resourceType: 'CREDENTIAL', title, deletedAt: c.deletedAt });
      }
      for (const n of query.data!.notes) {
        let title = 'Encrypted Note';
        try {
          const p = await decryptJson<DecryptedNotePayload>(keys!, n.encryptedPayload, n.nonce, 'note');
          title = p.title;
        } catch {
          // fallback
        }
        out.push({ id: n.id, resourceType: 'NOTE', title, deletedAt: n.deletedAt });
      }
      for (const p of query.data!.personalInfo) {
        let title = 'Encrypted Personal Info';
        try {
          const payload = await decryptJson<DecryptedPersonalInfoPayload>(
            keys!,
            p.encryptedPayload,
            p.nonce,
            'personal-info'
          );
          title = payload.label;
        } catch {
          // fallback
        }
        out.push({ id: p.id, resourceType: 'PERSONAL_INFO', title, deletedAt: p.deletedAt });
      }
      if (!cancelled) setRows(out);
    }
    void decryptTrash();
    return () => {
      cancelled = true;
    };
  }, [query.data, keys]);

  function invalidate() {
    void queryClient.invalidateQueries({ queryKey: ['trash'] });
    void queryClient.invalidateQueries({ queryKey: ['folders'] });
    void queryClient.invalidateQueries({ queryKey: ['documents'] });
    void queryClient.invalidateQueries({ queryKey: ['credentials'] });
    void queryClient.invalidateQueries({ queryKey: ['notes'] });
    void queryClient.invalidateQueries({ queryKey: ['personal-info'] });
    void queryClient.invalidateQueries({ queryKey: ['workspace-overview'] });
  }

  async function handleRestore(row: TrashedRow) {
    try {
      await apiRequest('/workspace/trash/restore', {
        method: 'POST',
        body: JSON.stringify({ resourceType: row.resourceType, resourceId: row.id }),
      });
      invalidate();
      notify(`Restored "${row.title}"`, 'success');
    } catch {
      notify('Restore failed', 'error');
    }
  }

  async function handlePermanentDelete() {
    if (!permDeleteTarget) return;
    const map: Record<TrashedRow['resourceType'], string> = {
      FOLDER: `/folders/${permDeleteTarget.id}?permanent=true`,
      DOCUMENT: `/documents/${permDeleteTarget.id}?permanent=true`,
      CREDENTIAL: `/credentials/${permDeleteTarget.id}?permanent=true`,
      NOTE: `/notes/${permDeleteTarget.id}?permanent=true`,
      PERSONAL_INFO: `/personal-info/${permDeleteTarget.id}?permanent=true`,
    };
    await apiRequest(map[permDeleteTarget.resourceType], { method: 'DELETE' });
    setPermDeleteTarget(null);
    invalidate();
    notify('Permanently deleted', 'info');
  }

  async function handleEmptyTrash() {
    await apiRequest('/workspace/trash/empty', { method: 'DELETE' });
    setEmptyConfirm(false);
    invalidate();
    notify('Trash emptied permanently', 'info');
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-white">Trash</h1>
          <p className="text-sm text-[#94A3B8]">
            Restore deleted items or permanently purge them from your private vault.
          </p>
        </div>
        {rows.length > 0 && (
          <Button variant="danger" onClick={() => setEmptyConfirm(true)}>
            <Trash2 className="w-4 h-4" />
            Empty Trash
          </Button>
        )}
      </div>

      {query.isLoading ? (
        <Skeleton className="h-44" />
      ) : rows.length === 0 ? (
        <EmptyState
          icon={<Trash2 className="w-6 h-6" />}
          title="Trash is empty"
          description="Deleted documents, folders, passwords, notes, and personal records appear here before permanent deletion."
        />
      ) : (
        <Card className="p-2 divide-y divide-slate-800/70">
          {rows.map((row) => (
            <div
              key={`${row.resourceType}-${row.id}`}
              className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <p className="text-sm font-medium text-white truncate">{row.title}</p>
                  <Badge>{row.resourceType.replace('_', ' ')}</Badge>
                </div>
                {row.deletedAt && (
                  <p className="text-xs text-slate-500 mt-0.5">
                    Deleted {new Date(row.deletedAt).toLocaleString()}
                  </p>
                )}
              </div>

              <div className="flex items-center gap-2">
                <Button size="sm" variant="secondary" onClick={() => handleRestore(row)}>
                  <RotateCcw className="w-3.5 h-3.5" /> Restore
                </Button>
                <Button
                  size="sm"
                  variant="danger"
                  onClick={() => setPermDeleteTarget(row)}
                >
                  Delete Forever
                </Button>
              </div>
            </div>
          ))}
        </Card>
      )}

      <ConfirmDialog
        open={emptyConfirm}
        onClose={() => setEmptyConfirm(false)}
        onConfirm={handleEmptyTrash}
        title="Empty Trash Permanently?"
        message="All items in Trash and their stored encrypted files will be permanently erased. This cannot be undone."
        confirmLabel="Empty Trash"
      />

      <ConfirmDialog
        open={Boolean(permDeleteTarget)}
        onClose={() => setPermDeleteTarget(null)}
        onConfirm={handlePermanentDelete}
        title="Permanently Delete Item?"
        message={`"${permDeleteTarget?.title}" will be permanently erased and cannot be recovered.`}
        confirmLabel="Delete Forever"
      />
    </div>
  );
}
