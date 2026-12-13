import React, { useEffect, useMemo, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Folder,
  FolderPlus,
  Upload,
  FileText,
  Image as ImageIcon,
  FileCheck2,
  Star,
  Download,
  Eye,
  Pencil,
  Trash2,
  FolderInput,
  ChevronRight,
  Sparkles,
  Calendar,
  Search,
} from 'lucide-react';
import { ApiError, apiFetchBlob, apiRequest } from '../lib/api';
import { useAuth } from '../contexts/AuthContext';
import { useVault } from '../contexts/VaultContext';
import {
  buildBlindSearchTokens,
  decryptFilePayload,
  decryptJson,
  encryptFileChunked,
  encryptJson,
} from '../lib/crypto';
import { formatBytes } from '../lib/passwordUtils';
import type { ApiDocument, ApiFolder, DecryptedDocumentMetadata } from '../types/vault';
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

interface DecryptedDocView {
  raw: ApiDocument;
  meta: DecryptedDocumentMetadata;
}

const DEFAULT_CATEGORIES = [
  'Certificate',
  'Identity Document',
  'Education',
  'Employment',
  'Banking',
  'Personal',
  'Other',
];

export function DocumentsPage() {
  const { folderId } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const { notify } = useAuth();
  const { keys } = useVault();
  const queryClient = useQueryClient();

  const [folderSearch, setFolderSearch] = useState('');
  const [sortBy, setSortBy] = useState<'date' | 'name' | 'type' | 'size'>('date');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('desc');

  // Modals state
  const [newFolderOpen, setNewFolderOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [newFolderColor, setNewFolderColor] = useState('#6366F1');
  const [renameFolderTarget, setRenameFolderTarget] = useState<ApiFolder | null>(null);
  const [renameFolderName, setRenameFolderName] = useState('');

  const [uploadOpen, setUploadOpen] = useState(false);
  const [uploadFiles, setUploadFiles] = useState<File[]>([]);
  const [uploadTitle, setUploadTitle] = useState('');
  const [uploadDesc, setUploadDesc] = useState('');
  const [uploadCategory, setUploadCategory] = useState('Certificate');
  const [uploadFolderId, setUploadFolderId] = useState<string>(folderId || '');
  const [uploadExpiry, setUploadExpiry] = useState('');
  const [uploadTags, setUploadTags] = useState('');
  const [uploading, setUploading] = useState(false);

  const [previewDoc, setPreviewDoc] = useState<DecryptedDocView | null>(null);
  const [previewBlobUrl, setPreviewBlobUrl] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);

  const [editDoc, setEditDoc] = useState<DecryptedDocView | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editDesc, setEditDesc] = useState('');
  const [editCategory, setEditCategory] = useState('Certificate');
  const [editFolderId, setEditFolderId] = useState<string>('');
  const [editExpiry, setEditExpiry] = useState('');
  const [editTags, setEditTags] = useState('');

  const [deleteTarget, setDeleteTarget] = useState<{
    type: 'folder' | 'document';
    id: string;
    name: string;
  } | null>(null);

  const [selectedDocIds, setSelectedDocIds] = useState<Set<string>>(new Set());
  const [moveModalOpen, setMoveModalOpen] = useState(false);
  const [moveTargetIds, setMoveTargetIds] = useState<string[]>([]);
  const [moveDestinationFolderId, setMoveDestinationFolderId] = useState<string>('');
  const [movingDocs, setMovingDocs] = useState(false);

  function openUploadModal() {
    setUploadFolderId(folderId || '');
    setUploadOpen(true);
  }

  useEffect(() => {
    setUploadFolderId(folderId || '');
    setSelectedDocIds(new Set());
  }, [folderId]);

  useEffect(() => {
    const action = searchParams.get('action');
    if (action === 'upload') {
      openUploadModal();
      setSearchParams({}, { replace: true });
    } else if (action === 'new-folder') {
      setNewFolderOpen(true);
      setSearchParams({}, { replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams, setSearchParams, folderId]);

  // Fetch all folders (for move selectors & root listing)
  const allFoldersQuery = useQuery({
    queryKey: ['folders'],
    queryFn: () => apiRequest<{ folders: ApiFolder[] }>('/folders'),
  });

  const suggestionsQuery = useQuery({
    queryKey: ['folder-suggestions'],
    queryFn: () => apiRequest<{ suggestions: Array<{ name: string; color: string }> }>('/folders/suggestions'),
  });

  const folderDetailsQuery = useQuery({
    queryKey: ['folder-details', folderId],
    enabled: Boolean(folderId),
    queryFn: () =>
      apiRequest<{
        folder: ApiFolder;
        breadcrumbs: Array<{ id: string; folderName: string }>;
        subFolders: ApiFolder[];
        documents: ApiDocument[];
      }>(`/folders/${folderId}`),
  });

  const rootDocsQuery = useQuery({
    queryKey: ['documents', 'root'],
    enabled: !folderId,
    queryFn: () => apiRequest<{ documents: ApiDocument[] }>('/documents?folderId=root'),
  });

  const rawFolders = useMemo(() => {
    if (folderId) {
      return folderDetailsQuery.data?.subFolders ?? [];
    }
    return (allFoldersQuery.data?.folders ?? []).filter((f) => f.parentFolderId === null);
  }, [folderId, folderDetailsQuery.data, allFoldersQuery.data]);

  const rawDocuments = useMemo(() => {
    if (folderId) {
      return folderDetailsQuery.data?.documents ?? [];
    }
    // Root /documents displays ONLY documents where folder_id IS NULL
    return rootDocsQuery.data?.documents ?? [];
  }, [folderId, folderDetailsQuery.data, rootDocsQuery.data]);

  const [decryptedDocs, setDecryptedDocs] = useState<DecryptedDocView[]>([]);

  useEffect(() => {
    if (!keys) return;
    let cancelled = false;

    async function decryptAll() {
      const out: DecryptedDocView[] = [];
      for (const doc of rawDocuments) {
        try {
          const meta = await decryptJson<DecryptedDocumentMetadata>(
            keys!,
            doc.encryptedMetadata,
            doc.metadataNonce,
            'document-meta'
          );
          out.push({ raw: doc, meta });
        } catch {
          out.push({
            raw: doc,
            meta: {
              title: 'Encrypted Document',
              description: '',
              category: 'Document',
              tags: [],
              originalFilename: doc.title,
            },
          });
        }
      }
      if (!cancelled) {
        setDecryptedDocs(out);
      }
    }
    void decryptAll();
    return () => {
      cancelled = true;
    };
  }, [rawDocuments, keys]);

  // Cleanup blob URL when preview closes
  useEffect(() => {
    return () => {
      if (previewBlobUrl) URL.revokeObjectURL(previewBlobUrl);
    };
  }, [previewBlobUrl]);

  const filteredFolders = useMemo(() => {
    const q = folderSearch.trim().toLowerCase();
    const list = q
      ? rawFolders.filter((f) => f.folderName.toLowerCase().includes(q))
      : rawFolders;
    return [...list].sort((a, b) =>
      sortOrder === 'asc'
        ? a.folderName.localeCompare(b.folderName)
        : b.folderName.localeCompare(a.folderName)
    );
  }, [rawFolders, folderSearch, sortOrder]);

  const sortedDocs = useMemo(() => {
    const q = folderSearch.trim().toLowerCase();
    const filtered = q
      ? decryptedDocs.filter(
          (d) =>
            d.meta.title.toLowerCase().includes(q) ||
            d.meta.category.toLowerCase().includes(q) ||
            d.meta.originalFilename.toLowerCase().includes(q) ||
            d.meta.tags.some((t) => t.toLowerCase().includes(q))
        )
      : decryptedDocs;

    return [...filtered].sort((a, b) => {
      const mul = sortOrder === 'asc' ? 1 : -1;
      if (sortBy === 'name') return a.meta.title.localeCompare(b.meta.title) * mul;
      if (sortBy === 'type') return a.raw.mimeType.localeCompare(b.raw.mimeType) * mul;
      if (sortBy === 'size') return (a.raw.fileSize - b.raw.fileSize) * mul;
      return (new Date(a.raw.createdAt).getTime() - new Date(b.raw.createdAt).getTime()) * mul;
    });
  }, [decryptedDocs, folderSearch, sortBy, sortOrder]);

  function refreshAll() {
    void queryClient.invalidateQueries({ queryKey: ['folders'] });
    void queryClient.invalidateQueries({ queryKey: ['folder-details'] });
    void queryClient.invalidateQueries({ queryKey: ['documents'] });
    void queryClient.invalidateQueries({ queryKey: ['workspace-overview'] });
  }

  async function handleCreateFolder(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiRequest('/folders', {
        method: 'POST',
        body: JSON.stringify({
          folderName: newFolderName,
          parentFolderId: folderId || null,
          color: newFolderColor,
        }),
      });
      setNewFolderOpen(false);
      setNewFolderName('');
      refreshAll();
      notify('Folder created', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to create folder', 'error');
    }
  }

  async function handleSeedSuggested(names?: string[]) {
    try {
      const res = await apiRequest<{ createdCount: number }>('/folders/seed-defaults', {
        method: 'POST',
        body: JSON.stringify(names ? { names } : {}),
      });
      refreshAll();
      notify(
        res.createdCount > 0
          ? `Added ${res.createdCount} suggested folder(s).`
          : 'All suggested folders already exist.',
        'success'
      );
    } catch {
      notify('Could not initialize suggested folders', 'error');
    }
  }

  async function handleRenameFolder(e: React.FormEvent) {
    e.preventDefault();
    if (!renameFolderTarget) return;
    try {
      await apiRequest(`/folders/${renameFolderTarget.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ folderName: renameFolderName }),
      });
      setRenameFolderTarget(null);
      refreshAll();
      notify('Folder renamed', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Rename failed', 'error');
    }
  }

  async function handleUploadSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!keys || uploadFiles.length === 0) return;

    setUploading(true);
    try {
      const tags = uploadTags
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean);

      const prepared = [];
      for (let i = 0; i < uploadFiles.length; i++) {
        const file = uploadFiles[i];
        const docId = crypto.randomUUID();
        const docTitle =
          uploadFiles.length === 1 && uploadTitle.trim()
            ? uploadTitle.trim()
            : file.name.replace(/\.[^/.]+$/, '');

        const metadata: DecryptedDocumentMetadata = {
          title: docTitle,
          description: uploadDesc.trim(),
          category: uploadCategory,
          tags,
          originalFilename: file.name,
          expiryDate: uploadExpiry || undefined,
        };

        const encryptedMeta = await encryptJson(keys, metadata, 'document-meta', docId);
        const tokens = await buildBlindSearchTokens(keys.searchKey, [
          docTitle,
          uploadDesc,
          uploadCategory,
          file.name,
          ...tags,
        ]);

        prepared.push({
          docId,
          file,
          metadata,
          metaItem: {
            docId,
            title: 'Encrypted Document',
            encryptedMetadata: encryptedMeta.cipherText,
            metadataNonce: encryptedMeta.nonce,
            mimeType: file.type || 'application/octet-stream',
            encryptionVersion: 3 as const,
            searchTokens: tokens,
          },
        });
      }

      // Attempt direct-to-R2 presigned chunked zero-knowledge upload first
      let uploadedViaDirectR2 = false;
      try {
        const firstAuth = await apiRequest<{
          directUploadSupported: boolean;
          uploadUrl?: string;
          uploadToken?: string;
          docId?: string;
        }>('/documents/upload-url', {
          method: 'POST',
          body: JSON.stringify({
            filename: prepared[0].file.name,
            mimeType: prepared[0].file.type || 'application/octet-stream',
            fileSize: prepared[0].file.size,
            folderId: uploadFolderId || null,
          }),
        });

        if (firstAuth.directUploadSupported) {
          for (let i = 0; i < prepared.length; i++) {
            const item = prepared[i];
            const auth =
              i === 0
                ? firstAuth
                : await apiRequest<{
                    directUploadSupported: boolean;
                    uploadUrl?: string;
                    uploadToken?: string;
                    docId?: string;
                  }>('/documents/upload-url', {
                    method: 'POST',
                    body: JSON.stringify({
                      filename: item.file.name,
                      mimeType: item.file.type || 'application/octet-stream',
                      fileSize: item.file.size,
                      folderId: uploadFolderId || null,
                    }),
                  });

            if (!auth.uploadUrl || !auth.uploadToken || !auth.docId) {
              throw new Error('Missing R2 upload authorization');
            }

            // Re-encrypt metadata bound to server-issued docId & chunk-encrypt file locally
            const boundMeta = await encryptJson(keys, item.metadata, 'document-meta', auth.docId);
            const chunked = await encryptFileChunked(keys.filesKey, item.file, {
              docId: auth.docId,
              mimeType: item.file.type || 'application/octet-stream',
            });

            const putRes = await fetch(auth.uploadUrl, {
              method: 'PUT',
              headers: { 'Content-Type': 'application/octet-stream' },
              body: chunked.encryptedBlob,
            });
            if (!putRes.ok) {
              throw new Error(`Direct R2 upload failed (${putRes.status})`);
            }

            await apiRequest('/documents/confirm-upload', {
              method: 'POST',
              body: JSON.stringify({
                uploadToken: auth.uploadToken,
                encryptedMetadata: boundMeta.cipherText,
                metadataNonce: boundMeta.nonce,
                fileHash: chunked.ciphertextSha256,
                encryptionVersion: 3,
                searchTokens: item.metaItem.searchTokens,
              }),
            });
          }
          uploadedViaDirectR2 = true;
        }
      } catch (directErr) {
        if (directErr instanceof ApiError || (directErr instanceof Error && directErr.message.includes('quota'))) {
          throw directErr;
        }
      }

      if (!uploadedViaDirectR2) {
        // Mandatory client-side chunked encryption even when routing to local storage adapter
        const formData = new FormData();
        formData.append('clientEncrypted', 'true');
        if (uploadFolderId) {
          formData.append('folderId', uploadFolderId);
        }
        const localMetaItems = [];
        for (const item of prepared) {
          const chunked = await encryptFileChunked(keys.filesKey, item.file, {
            docId: item.docId,
            mimeType: item.file.type || 'application/octet-stream',
          });
          formData.append('files', chunked.encryptedBlob, item.file.name);
          localMetaItems.push({
            ...item.metaItem,
            fileHash: chunked.ciphertextSha256,
            encryptionVersion: 3,
          });
        }
        formData.append('metadataItems', JSON.stringify(localMetaItems));
        await apiRequest('/documents/upload', {
          method: 'POST',
          body: formData,
        });
      }

      setUploadOpen(false);
      setUploadFiles([]);
      setUploadTitle('');
      setUploadDesc('');
      setUploadExpiry('');
      setUploadTags('');
      refreshAll();
      notify(`Uploaded ${prepared.length} client-encrypted zero-knowledge document(s).`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Upload failed', 'error');
    } finally {
      setUploading(false);
    }
  }

  async function fetchDecryptedDocumentBlob(doc: DecryptedDocView, inline: boolean): Promise<Blob> {
    if (doc.raw.encryptionVersion >= 2 && keys) {
      const signed = await apiRequest<{ url: string; clientEncrypted?: boolean; mimeType?: string }>(
        `/documents/${doc.raw.id}/signed-url${inline ? '?inline=1' : ''}`
      );
      const res = await fetch(signed.url, {
        credentials: signed.url.startsWith('/') ? 'include' : 'omit',
      });
      if (!res.ok) throw new Error('Failed to fetch encrypted document');
      const encryptedBuf = await res.arrayBuffer();
      const { plainBuffer } = await decryptFilePayload(keys, encryptedBuf, doc.raw.id);
      return new Blob([plainBuffer], { type: doc.raw.mimeType });
    }
    return apiFetchBlob(`/documents/${doc.raw.id}/download${inline ? '?inline=1' : ''}`);
  }

  async function handleMigrateLegacyDoc(doc: DecryptedDocView) {
    if (!keys) return;
    try {
      const legacyBlob = await apiFetchBlob(`/documents/${doc.raw.id}/download`);
      const chunked = await encryptFileChunked(keys.filesKey, legacyBlob, {
        docId: doc.raw.id,
        mimeType: doc.raw.mimeType,
      });
      const encryptedMeta = await encryptJson(keys, doc.meta, 'document-meta', doc.raw.id);
      const tokens = await buildBlindSearchTokens(keys.searchKey, [
        doc.meta.title,
        doc.meta.description,
        doc.meta.category,
        doc.meta.originalFilename,
        ...doc.meta.tags,
      ]);

      const fd = new FormData();
      fd.append('file', chunked.encryptedBlob, doc.meta.originalFilename || 'migrated.bin');
      fd.append('encryptedMetadata', encryptedMeta.cipherText);
      fd.append('metadataNonce', encryptedMeta.nonce);
      fd.append('fileHash', chunked.ciphertextSha256);
      fd.append('searchTokens', JSON.stringify(tokens));

      await apiRequest(`/documents/${doc.raw.id}/migrate-zk`, {
        method: 'POST',
        body: fd,
      });
      refreshAll();
      notify(`"${doc.meta.title}" upgraded to Zero-Knowledge v3 encryption.`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Migration failed', 'error');
    }
  }

  async function openPreview(doc: DecryptedDocView) {
    setPreviewDoc(doc);
    setPreviewLoading(true);
    if (previewBlobUrl) {
      URL.revokeObjectURL(previewBlobUrl);
      setPreviewBlobUrl(null);
    }
    try {
      const blob = await fetchDecryptedDocumentBlob(doc, true);
      const url = URL.createObjectURL(blob);
      setPreviewBlobUrl(url);
    } catch {
      notify('Could not load document preview', 'error');
    } finally {
      setPreviewLoading(false);
    }
  }

  async function handleDownload(doc: DecryptedDocView) {
    try {
      const blob = await fetchDecryptedDocumentBlob(doc, false);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = doc.meta.originalFilename || `${doc.meta.title}`;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      notify('Download failed', 'error');
    }
  }

  async function handleToggleFavorite(resourceType: 'FOLDER' | 'DOCUMENT', resourceId: string) {
    try {
      await apiRequest('/workspace/favorites/toggle', {
        method: 'POST',
        body: JSON.stringify({ resourceType, resourceId }),
      });
      refreshAll();
    } catch {
      notify('Could not update favorite status', 'error');
    }
  }

  async function handleSaveDocEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!editDoc || !keys) return;
    try {
      const tags = editTags
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean);
      const metadata: DecryptedDocumentMetadata = {
        ...editDoc.meta,
        title: editTitle.trim(),
        description: editDesc.trim(),
        category: editCategory,
        tags,
        expiryDate: editExpiry || undefined,
      };
      const encrypted = await encryptJson(keys, metadata, 'document-meta', editDoc.raw.id);
      const tokens = await buildBlindSearchTokens(keys.searchKey, [
        metadata.title,
        metadata.description,
        metadata.category,
        metadata.originalFilename,
        ...tags,
      ]);

      await apiRequest(`/documents/${editDoc.raw.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          folderId: editFolderId || null,
          encryptedMetadata: encrypted.cipherText,
          metadataNonce: encrypted.nonce,
          searchTokens: tokens,
        }),
      });
      setEditDoc(null);
      refreshAll();
      notify('Document metadata updated', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Update failed', 'error');
    }
  }

  async function handleConfirmDelete() {
    if (!deleteTarget) return;
    try {
      const endpoint =
        deleteTarget.type === 'folder'
          ? `/folders/${deleteTarget.id}`
          : `/documents/${deleteTarget.id}`;
      await apiRequest(endpoint, { method: 'DELETE' });
      setDeleteTarget(null);
      refreshAll();
      notify('Moved to Trash', 'info');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Delete failed', 'error');
    }
  }

  const allFoldersList = allFoldersQuery.data?.folders ?? [];

  const folderOptions = useMemo(() => {
    const byId = new Map(allFoldersList.map((f) => [f.id, f]));
    const getPathLabel = (folder: ApiFolder) => {
      const parts = [folder.folderName];
      let curParentId = folder.parentFolderId;
      let guard = 0;
      while (curParentId && guard < 15) {
        const parent = byId.get(curParentId);
        if (!parent) break;
        parts.unshift(parent.folderName);
        curParentId = parent.parentFolderId;
        guard++;
      }
      return parts.join(' / ');
    };
    return allFoldersList
      .map((f) => ({ id: f.id, label: getPathLabel(f) }))
      .sort((a, b) => a.label.localeCompare(b.label));
  }, [allFoldersList]);

  async function handleBulkMove(e: React.FormEvent) {
    e.preventDefault();
    if (moveTargetIds.length === 0) return;
    setMovingDocs(true);
    try {
      const targetFolderId = moveDestinationFolderId || null;
      await apiRequest('/documents/move-bulk', {
        method: 'POST',
        body: JSON.stringify({
          documentIds: moveTargetIds,
          targetFolderId,
        }),
      });
      setMoveModalOpen(false);
      setMoveTargetIds([]);
      setSelectedDocIds(new Set());
      refreshAll();
      notify(`Moved ${moveTargetIds.length} document(s) successfully.`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Move failed', 'error');
    } finally {
      setMovingDocs(false);
    }
  }
  const existingRootNames = new Set(
    allFoldersList.filter((f) => f.parentFolderId === null).map((f) => f.folderName.toLowerCase())
  );
  const missingSuggestions = (suggestionsQuery.data?.suggestions ?? []).filter(
    (s) => !existingRootNames.has(s.name.toLowerCase())
  );

  return (
    <div className="space-y-6">
      {/* Header + Breadcrumbs */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <nav className="flex items-center flex-wrap gap-1.5 text-sm text-slate-400 mb-1">
            <Link to="/documents" className="hover:text-white font-medium transition">
              My Documents
            </Link>
            {folderDetailsQuery.data?.breadcrumbs.map((crumb) => (
              <React.Fragment key={crumb.id}>
                <ChevronRight className="w-4 h-4 text-slate-600" />
                <Link to={`/folders/${crumb.id}`} className="hover:text-white text-slate-200 font-medium">
                  {crumb.folderName}
                </Link>
              </React.Fragment>
            ))}
          </nav>
          <h1 className="font-display text-2xl font-bold text-white">
            {folderId ? folderDetailsQuery.data?.folder.folderName || 'Folder' : 'Document & Certificate Vault'}
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <Button variant="secondary" onClick={() => setNewFolderOpen(true)}>
            <FolderPlus className="w-4 h-4 text-[#22D3EE]" />
            New Folder
          </Button>
          <Button onClick={openUploadModal}>
            <Upload className="w-4 h-4" />
            Upload Document
          </Button>
        </div>
      </div>

      {/* Default Folder Suggestions on Root */}
      {!folderId && missingSuggestions.length > 0 && (
        <Card className="p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <div className="flex items-center gap-2 text-xs font-medium text-slate-300">
              <Sparkles className="w-4 h-4 text-[#22D3EE]" />
              <span>Suggested Vault Folders (click to add)</span>
            </div>
            <Button size="sm" variant="outline" onClick={() => handleSeedSuggested()}>
              Create All Suggested
            </Button>
          </div>
          <div className="flex flex-wrap gap-2">
            {missingSuggestions.map((s) => (
              <button
                key={s.name}
                type="button"
                onClick={() => handleSeedSuggested([s.name])}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium bg-[#0B1020] hover:bg-slate-800 border border-slate-700/80 text-slate-200 transition cursor-pointer"
              >
                <span className="w-2 h-2 rounded-full" style={{ backgroundColor: s.color }} />
                + {s.name}
              </button>
            ))}
          </div>
        </Card>
      )}

      {/* Search & Sort Controls */}
      <div className="flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <Input
            value={folderSearch}
            onChange={(e) => setFolderSearch(e.target.value)}
            placeholder="Filter folders, certificates, tags, or filenames..."
            className="pl-10"
          />
        </div>
        <div className="flex gap-2">
          <Select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
            className="w-36"
          >
            <option value="date">Sort: Date</option>
            <option value="name">Sort: Name</option>
            <option value="type">Sort: Type</option>
            <option value="size">Sort: Size</option>
          </Select>
          <Button
            variant="outline"
            onClick={() => setSortOrder((o) => (o === 'asc' ? 'desc' : 'asc'))}
          >
            {sortOrder === 'asc' ? 'Asc ↑' : 'Desc ↓'}
          </Button>
        </div>
      </div>

      {/* Folders Grid */}
      {allFoldersQuery.isLoading || (folderId && folderDetailsQuery.isLoading) ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <Skeleton key={i} className="h-24" />
          ))}
        </div>
      ) : (
        filteredFolders.length > 0 && (
          <div>
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400 mb-3">
              Folders ({filteredFolders.length})
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {filteredFolders.map((folder) => (
                <div
                  key={folder.id}
                  className="glass-card rounded-2xl p-4 hover:border-slate-600/80 transition group flex flex-col justify-between"
                >
                  <div className="flex items-start justify-between gap-2">
                    <Link to={`/folders/${folder.id}`} className="flex items-center gap-3 min-w-0 flex-1">
                      <div
                        className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0"
                        style={{ backgroundColor: `${folder.color}20`, border: `1px solid ${folder.color}40` }}
                      >
                        <Folder className="w-5 h-5" style={{ color: folder.color }} />
                      </div>
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-white truncate group-hover:text-[#A5B4FC] transition">
                          {folder.folderName}
                        </p>
                        <p className="text-xs text-slate-400">
                          {folder.documentCount ?? 0} file(s) · {folder.subFolderCount ?? 0} subfolder(s)
                        </p>
                      </div>
                    </Link>

                    <button
                      type="button"
                      onClick={() => handleToggleFavorite('FOLDER', folder.id)}
                      className="text-slate-500 hover:text-amber-400 transition cursor-pointer"
                      aria-label="Favorite folder"
                    >
                      <Star
                        className={`w-4 h-4 ${folder.isFavorite ? 'fill-amber-400 text-amber-400' : ''}`}
                      />
                    </button>
                  </div>

                  <div className="flex items-center justify-end gap-1 mt-3 pt-2.5 border-t border-slate-800/80">
                    <button
                      type="button"
                      onClick={() => {
                        setRenameFolderTarget(folder);
                        setRenameFolderName(folder.folderName);
                      }}
                      className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
                      title="Rename folder"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setDeleteTarget({ type: 'folder', id: folder.id, name: folder.folderName })
                      }
                      className="p-1.5 rounded-lg text-slate-400 hover:text-rose-400 hover:bg-slate-800 cursor-pointer"
                      title="Move folder to Trash"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )
      )}

      {/* Documents List */}
      <div>
        <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
            {folderId ? `Documents (${sortedDocs.length})` : `Root-Level Documents (${sortedDocs.length})`}
          </h2>
          {selectedDocIds.size > 0 && (
            <div className="flex items-center gap-2 px-3 py-1.5 rounded-xl bg-[var(--accent-primary)]/15 border border-[var(--accent-primary)]/40 text-xs">
              <span className="text-white font-medium">{selectedDocIds.size} selected</span>
              <Button
                size="sm"
                variant="primary"
                onClick={() => {
                  setMoveTargetIds(Array.from(selectedDocIds));
                  setMoveDestinationFolderId(folderId || '');
                  setMoveModalOpen(true);
                }}
              >
                <FolderInput className="w-3.5 h-3.5" /> Move to Folder
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setSelectedDocIds(new Set())}>
                Clear
              </Button>
            </div>
          )}
        </div>

        {sortedDocs.length === 0 ? (
          <EmptyState
            icon={<FileCheck2 className="w-6 h-6" />}
            title={folderId ? 'No documents in this folder yet' : 'No root-level documents'}
            description={
              folderId
                ? 'Upload certificates, PDFs, or images directly into this folder, or move documents here.'
                : 'Documents stored inside folders appear only inside their respective folders and never at root level.'
            }
            action={
              <Button onClick={openUploadModal}>
                <Upload className="w-4 h-4" />
                {folderId ? 'Upload to This Folder' : 'Upload Root Document'}
              </Button>
            }
          />
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {sortedDocs.map((doc) => {
              const isImage = doc.raw.mimeType.startsWith('image/');
              const isPdf = doc.raw.mimeType === 'application/pdf';
              const isSelected = selectedDocIds.has(doc.raw.id);
              return (
                <Card
                  key={doc.raw.id}
                  className={`p-4 transition ${
                    isSelected
                      ? 'border-[var(--accent-primary)] ring-1 ring-[var(--accent-primary)]/40'
                      : 'hover:border-slate-600/80'
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-start gap-3 min-w-0">
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() =>
                          setSelectedDocIds((prev) => {
                            const next = new Set(prev);
                            if (next.has(doc.raw.id)) next.delete(doc.raw.id);
                            else next.add(doc.raw.id);
                            return next;
                          })
                        }
                        aria-label={`Select ${doc.meta.title}`}
                        className="mt-3 rounded border-slate-600 bg-black/40 text-[var(--accent-primary)] cursor-pointer"
                      />
                      <div className="w-10 h-10 rounded-xl bg-[#0B1020] border border-slate-800 flex items-center justify-center shrink-0">
                        {isImage ? (
                          <ImageIcon className="w-5 h-5 text-[#22D3EE]" />
                        ) : isPdf ? (
                          <FileCheck2 className="w-5 h-5 text-[#6366F1]" />
                        ) : (
                          <FileText className="w-5 h-5 text-slate-300" />
                        )}
                      </div>
                      <div className="min-w-0">
                        <h3 className="text-sm font-semibold text-white truncate">{doc.meta.title}</h3>
                        <p className="text-xs text-slate-400 truncate">
                          {doc.meta.originalFilename} · {formatBytes(doc.raw.fileSize)}
                        </p>
                        {doc.meta.description && (
                          <p className="text-xs text-slate-300 mt-1 line-clamp-2">{doc.meta.description}</p>
                        )}
                        <div className="flex flex-wrap items-center gap-1.5 mt-2">
                          <Badge variant="accent">{doc.meta.category}</Badge>
                          {doc.raw.encryptionVersion === 1 ? (
                            <Badge variant="warning">Legacy v1</Badge>
                          ) : (
                            <Badge variant="success">ZK v{doc.raw.encryptionVersion}</Badge>
                          )}
                          {doc.meta.expiryDate && (
                            <Badge variant="warning">
                              <Calendar className="w-3 h-3" /> Exp: {doc.meta.expiryDate}
                            </Badge>
                          )}
                          {doc.meta.tags.slice(0, 3).map((tag) => (
                            <Badge key={tag}>{tag}</Badge>
                          ))}
                        </div>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => handleToggleFavorite('DOCUMENT', doc.raw.id)}
                      className="text-slate-500 hover:text-amber-400 transition cursor-pointer"
                      aria-label="Favorite document"
                    >
                      <Star
                        className={`w-4 h-4 ${doc.raw.isFavorite ? 'fill-amber-400 text-amber-400' : ''}`}
                      />
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center justify-end gap-1.5 mt-4 pt-3 border-t border-slate-800/80">
                    {doc.raw.encryptionVersion === 1 && (
                      <Button size="sm" variant="secondary" onClick={() => handleMigrateLegacyDoc(doc)}>
                        Upgrade to ZK
                      </Button>
                    )}
                    {(isPdf || isImage) && (
                      <Button size="sm" variant="ghost" onClick={() => openPreview(doc)}>
                        <Eye className="w-3.5 h-3.5" /> Preview
                      </Button>
                    )}
                    <Button size="sm" variant="ghost" onClick={() => handleDownload(doc)}>
                      <Download className="w-3.5 h-3.5" /> Download
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        setEditDoc(doc);
                        setEditTitle(doc.meta.title);
                        setEditDesc(doc.meta.description);
                        setEditCategory(doc.meta.category);
                        setEditFolderId(doc.raw.folderId || '');
                        setEditExpiry(doc.meta.expiryDate || '');
                        setEditTags(doc.meta.tags.join(', '));
                      }}
                    >
                      <FolderInput className="w-3.5 h-3.5" /> Edit / Move
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="text-rose-400 hover:text-rose-300"
                      onClick={() =>
                        setDeleteTarget({ type: 'document', id: doc.raw.id, name: doc.meta.title })
                      }
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </Button>
                  </div>
                </Card>
              );
            })}
          </div>
        )}
      </div>

      {/* New Folder Modal */}
      <Modal open={newFolderOpen} onClose={() => setNewFolderOpen(false)} title="Create New Folder">
        <form onSubmit={handleCreateFolder} className="space-y-4">
          <div>
            <Label htmlFor="folderName">Folder Name</Label>
            <Input
              id="folderName"
              required
              value={newFolderName}
              onChange={(e) => setNewFolderName(e.target.value)}
              placeholder="e.g., Semester 1 Transcripts"
            />
          </div>
          <div>
            <Label>Accent Color</Label>
            <div className="flex gap-2">
              {['#6366F1', '#22D3EE', '#22C55E', '#F59E0B', '#EC4899', '#8B5CF6'].map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setNewFolderColor(c)}
                  className={`w-7 h-7 rounded-full border-2 cursor-pointer ${
                    newFolderColor === c ? 'border-white scale-110' : 'border-transparent'
                  }`}
                  style={{ backgroundColor: c }}
                />
              ))}
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setNewFolderOpen(false)}>
              Cancel
            </Button>
            <Button type="submit">Create Folder</Button>
          </div>
        </form>
      </Modal>

      {/* Rename Folder Modal */}
      <Modal
        open={Boolean(renameFolderTarget)}
        onClose={() => setRenameFolderTarget(null)}
        title="Rename Folder"
      >
        <form onSubmit={handleRenameFolder} className="space-y-4">
          <div>
            <Label htmlFor="renameFolderInput">Folder Name</Label>
            <Input
              id="renameFolderInput"
              required
              value={renameFolderName}
              onChange={(e) => setRenameFolderName(e.target.value)}
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setRenameFolderTarget(null)}>
              Cancel
            </Button>
            <Button type="submit">Save Name</Button>
          </div>
        </form>
      </Modal>

      {/* Upload Document Modal */}
      <Modal
        open={uploadOpen}
        onClose={() => setUploadOpen(false)}
        title="Upload Encrypted Document(s)"
        description="Supported: PDF, PNG, JPG, JPEG, WEBP, DOCX, TXT, MD, CSV (max 25 MB each)."
        maxWidth="max-w-xl"
      >
        <form onSubmit={handleUploadSubmit} className="space-y-4">
          <div>
            <Label htmlFor="docFiles">Select File(s)</Label>
            <input
              id="docFiles"
              type="file"
              multiple
              required
              accept=".pdf,.png,.jpg,.jpeg,.webp,.docx,.txt,.md,.csv"
              onChange={(e) => setUploadFiles(Array.from(e.target.files ?? []))}
              className="w-full text-sm text-slate-300 file:mr-4 file:py-2 file:px-4 file:rounded-xl file:border-0 file:text-xs file:font-semibold file:bg-[#6366F1] file:text-white hover:file:bg-[#4F46E5] cursor-pointer"
            />
            {uploadFiles.length > 0 && (
              <p className="text-xs text-[#22D3EE] mt-1.5">
                {uploadFiles.length} file(s) selected ({formatBytes(uploadFiles.reduce((s, f) => s + f.size, 0))})
              </p>
            )}
          </div>

          {uploadFiles.length <= 1 && (
            <div>
              <Label htmlFor="docTitle">Document Title</Label>
              <Input
                id="docTitle"
                value={uploadTitle}
                onChange={(e) => setUploadTitle(e.target.value)}
                placeholder="e.g., Bachelor Degree Certificate"
              />
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <Label htmlFor="docCategory">Category</Label>
              <Select
                id="docCategory"
                value={uploadCategory}
                onChange={(e) => setUploadCategory(e.target.value)}
              >
                {DEFAULT_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <Label htmlFor="docFolder">Target Folder</Label>
              <Select
                id="docFolder"
                value={uploadFolderId}
                onChange={(e) => setUploadFolderId(e.target.value)}
              >
                <option value="">My Documents (Root)</option>
                {folderOptions.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.label}
                  </option>
                ))}
              </Select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <Label htmlFor="docExpiry">Expiry Date (Optional)</Label>
              <Input
                id="docExpiry"
                type="date"
                value={uploadExpiry}
                onChange={(e) => setUploadExpiry(e.target.value)}
              />
            </div>
            <div>
              <Label htmlFor="docTags">Tags (Comma-separated)</Label>
              <Input
                id="docTags"
                value={uploadTags}
                onChange={(e) => setUploadTags(e.target.value)}
                placeholder="university, official, 2026"
              />
            </div>
          </div>

          <div>
            <Label htmlFor="docDesc">Description (Encrypted)</Label>
            <Textarea
              id="docDesc"
              rows={2}
              value={uploadDesc}
              onChange={(e) => setUploadDesc(e.target.value)}
              placeholder="Optional notes about this document or certificate..."
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setUploadOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={uploading}>
              <Upload className="w-4 h-4" />
              Encrypt & Upload
            </Button>
          </div>
        </form>
      </Modal>

      {/* Edit / Move Document Modal */}
      <Modal
        open={Boolean(editDoc)}
        onClose={() => setEditDoc(null)}
        title="Edit Document Metadata & Folder"
      >
        <form onSubmit={handleSaveDocEdit} className="space-y-4">
          <div>
            <Label htmlFor="editDocTitle">Title</Label>
            <Input
              id="editDocTitle"
              required
              value={editTitle}
              onChange={(e) => setEditTitle(e.target.value)}
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <Label htmlFor="editDocCategory">Category</Label>
              <Select
                id="editDocCategory"
                value={editCategory}
                onChange={(e) => setEditCategory(e.target.value)}
              >
                {DEFAULT_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <Label htmlFor="editDocFolder">Move to Folder</Label>
              <Select
                id="editDocFolder"
                value={editFolderId}
                onChange={(e) => setEditFolderId(e.target.value)}
              >
                <option value="">My Documents (Root)</option>
                {folderOptions.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.label}
                  </option>
                ))}
              </Select>
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <Label htmlFor="editDocExpiry">Expiry Date</Label>
              <Input
                id="editDocExpiry"
                type="date"
                value={editExpiry}
                onChange={(e) => setEditExpiry(e.target.value)}
              />
            </div>
            <div>
              <Label htmlFor="editDocTags">Tags</Label>
              <Input value={editTags} onChange={(e) => setEditTags(e.target.value)} />
            </div>
          </div>
          <div>
            <Label htmlFor="editDocDesc">Description</Label>
            <Textarea
              id="editDocDesc"
              rows={2}
              value={editDesc}
              onChange={(e) => setEditDesc(e.target.value)}
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setEditDoc(null)}>
              Cancel
            </Button>
            <Button type="submit">Save Changes</Button>
          </div>
        </form>
      </Modal>

      {/* Document Preview Modal */}
      <Modal
        open={Boolean(previewDoc)}
        onClose={() => {
          setPreviewDoc(null);
          if (previewBlobUrl) {
            URL.revokeObjectURL(previewBlobUrl);
            setPreviewBlobUrl(null);
          }
        }}
        title={previewDoc?.meta.title || 'Document Preview'}
        description={previewDoc?.meta.originalFilename}
        maxWidth="max-w-4xl"
      >
        {previewLoading ? (
          <Skeleton className="h-96 w-full" />
        ) : previewBlobUrl ? (
          previewDoc?.raw.mimeType === 'application/pdf' ? (
            <iframe
              src={previewBlobUrl}
              title={previewDoc.meta.title}
              className="w-full h-[70vh] rounded-xl border border-slate-800 bg-white"
            />
          ) : (
            <div className="flex justify-center bg-[#0B1020] rounded-xl p-4 border border-slate-800">
              <img
                src={previewBlobUrl}
                alt={previewDoc?.meta.title}
                className="max-h-[70vh] object-contain rounded-lg"
              />
            </div>
          )
        ) : (
          <p className="text-sm text-slate-400 py-8 text-center">Preview unavailable.</p>
        )}
      </Modal>

      {/* Bulk / Direct Move to Folder Modal */}
      <Modal
        open={moveModalOpen}
        onClose={() => setMoveModalOpen(false)}
        title={`Move ${moveTargetIds.length} Document(s)`}
        description="Choose a destination folder or move back to root level."
      >
        <form onSubmit={handleBulkMove} className="space-y-4">
          <div>
            <Label htmlFor="bulkMoveDest">Destination Folder</Label>
            <Select
              id="bulkMoveDest"
              value={moveDestinationFolderId}
              onChange={(e) => setMoveDestinationFolderId(e.target.value)}
            >
              <option value="">My Documents (Root)</option>
              {folderOptions.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.label}
                </option>
              ))}
            </Select>
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setMoveModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={movingDocs}>
              <FolderInput className="w-4 h-4" />
              Move Document(s)
            </Button>
          </div>
        </form>
      </Modal>

      {/* Delete Confirmation */}
      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleConfirmDelete}
        title={`Move ${deleteTarget?.type === 'folder' ? 'Folder' : 'Document'} to Trash?`}
        message={`"${deleteTarget?.name}" will be moved to Trash. You can restore it later or delete it permanently.`}
        confirmLabel="Move to Trash"
      />
    </div>
  );
}
