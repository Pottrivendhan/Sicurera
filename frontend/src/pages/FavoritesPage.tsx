import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Star, Folder, FileCheck2, KeyRound, FileText, UserSquare2 } from 'lucide-react';
import { apiRequest } from '../lib/api';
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
import { Badge, Card, EmptyState, Skeleton } from '../components/ui';

interface FavItem {
  id: string;
  resourceType: 'FOLDER' | 'DOCUMENT' | 'CREDENTIAL' | 'NOTE' | 'PERSONAL_INFO';
  title: string;
  subtitle: string;
  to: string;
}

export function FavoritesPage() {
  const { keys } = useVault();
  const queryClient = useQueryClient();

  const query = useQuery({
    queryKey: ['favorites'],
    queryFn: () =>
      apiRequest<{
        folders: ApiFolder[];
        documents: ApiDocument[];
        credentials: ApiCredential[];
        notes: ApiSecureNote[];
        personalInfo: ApiPersonalInfo[];
      }>('/workspace/favorites'),
  });

  const [items, setItems] = useState<FavItem[]>([]);

  useEffect(() => {
    if (!query.data || !keys) return;
    let cancelled = false;
    async function build() {
      const out: FavItem[] = [];
      for (const f of query.data!.folders) {
        out.push({
          id: f.id,
          resourceType: 'FOLDER',
          title: f.folderName,
          subtitle: 'Folder',
          to: `/folders/${f.id}`,
        });
      }
      for (const d of query.data!.documents) {
        try {
          const meta = await decryptJson<DecryptedDocumentMetadata>(
            keys!,
            d.encryptedMetadata,
            d.metadataNonce,
            'document-meta'
          );
          out.push({
            id: d.id,
            resourceType: 'DOCUMENT',
            title: meta.title,
            subtitle: `Document · ${meta.category}`,
            to: d.folderId ? `/folders/${d.folderId}` : '/documents',
          });
        } catch {
          // skip
        }
      }
      for (const c of query.data!.credentials) {
        try {
          const p = await decryptJson<DecryptedCredentialPayload>(keys!, c.encryptedPayload, c.nonce, 'credential');
          out.push({
            id: c.id,
            resourceType: 'CREDENTIAL',
            title: p.websiteName,
            subtitle: `Password · ${p.username || p.email || p.category}`,
            to: '/passwords',
          });
        } catch {
          // skip
        }
      }
      for (const n of query.data!.notes) {
        try {
          const p = await decryptJson<DecryptedNotePayload>(keys!, n.encryptedPayload, n.nonce, 'note');
          out.push({
            id: n.id,
            resourceType: 'NOTE',
            title: p.title,
            subtitle: `Secure Note · ${p.category}`,
            to: '/notes',
          });
        } catch {
          // skip
        }
      }
      for (const p of query.data!.personalInfo) {
        try {
          const payload = await decryptJson<DecryptedPersonalInfoPayload>(
            keys!,
            p.encryptedPayload,
            p.nonce,
            'personal-info'
          );
          out.push({
            id: p.id,
            resourceType: 'PERSONAL_INFO',
            title: payload.label,
            subtitle: `Personal Info · ${p.category}`,
            to: '/personal-info',
          });
        } catch {
          // skip
        }
      }
      if (!cancelled) setItems(out);
    }
    void build();
    return () => {
      cancelled = true;
    };
  }, [query.data, keys]);

  async function removeFav(resourceType: FavItem['resourceType'], resourceId: string) {
    await apiRequest('/workspace/favorites/toggle', {
      method: 'POST',
      body: JSON.stringify({ resourceType, resourceId }),
    });
    void queryClient.invalidateQueries({ queryKey: ['favorites'] });
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-white">Favorites</h1>
        <p className="text-sm text-[#94A3B8]">
          Quick access to your starred folders, certificates, credentials, notes, and personal records.
        </p>
      </div>

      {query.isLoading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <Skeleton key={i} className="h-24" />
          ))}
        </div>
      ) : items.length === 0 ? (
        <EmptyState
          icon={<Star className="w-6 h-6" />}
          title="No favorites yet"
          description="Star important folders, certificates, passwords, or notes to pin them here."
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {items.map((item) => (
            <Card key={`${item.resourceType}-${item.id}`} className="p-4 flex items-center justify-between gap-3">
              <Link to={item.to} className="flex items-center gap-3 min-w-0 flex-1">
                <div className="w-10 h-10 rounded-xl bg-[#0B1020] border border-slate-800 flex items-center justify-center shrink-0">
                  {item.resourceType === 'FOLDER' && <Folder className="w-5 h-5 text-[#6366F1]" />}
                  {item.resourceType === 'DOCUMENT' && <FileCheck2 className="w-5 h-5 text-[#22D3EE]" />}
                  {item.resourceType === 'CREDENTIAL' && <KeyRound className="w-5 h-5 text-[#22C55E]" />}
                  {item.resourceType === 'NOTE' && <FileText className="w-5 h-5 text-amber-400" />}
                  {item.resourceType === 'PERSONAL_INFO' && <UserSquare2 className="w-5 h-5 text-pink-400" />}
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-white truncate">{item.title}</p>
                  <p className="text-xs text-slate-400 truncate">{item.subtitle}</p>
                </div>
              </Link>
              <div className="flex items-center gap-2">
                <Badge>{item.resourceType.replace('_', ' ')}</Badge>
                <button
                  type="button"
                  onClick={() => removeFav(item.resourceType, item.id)}
                  className="text-amber-400 hover:text-slate-400 cursor-pointer"
                  title="Remove from favorites"
                >
                  <Star className="w-4 h-4 fill-amber-400" />
                </button>
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
