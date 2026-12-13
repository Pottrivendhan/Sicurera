import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Clock, Folder, FileCheck2, KeyRound, FileText, UserSquare2 } from 'lucide-react';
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

interface RecentItem {
  id: string;
  type: string;
  title: string;
  subtitle: string;
  createdAt: string;
  to: string;
}

export function RecentPage() {
  const { keys } = useVault();

  const query = useQuery({
    queryKey: ['recent-items'],
    queryFn: () =>
      apiRequest<{
        folders: ApiFolder[];
        documents: ApiDocument[];
        credentials: ApiCredential[];
        notes: ApiSecureNote[];
        personalInfo: ApiPersonalInfo[];
      }>('/workspace/recent'),
  });

  const [items, setItems] = useState<RecentItem[]>([]);

  useEffect(() => {
    if (!query.data || !keys) return;
    let cancelled = false;
    async function build() {
      const out: RecentItem[] = [];
      for (const f of query.data!.folders) {
        out.push({
          id: f.id,
          type: 'Folder',
          title: f.folderName,
          subtitle: 'Vault Folder',
          createdAt: f.createdAt,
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
            type: 'Document',
            title: meta.title,
            subtitle: meta.category || meta.originalFilename,
            createdAt: d.createdAt,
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
            type: 'Password',
            title: p.websiteName,
            subtitle: p.username || p.email || p.category,
            createdAt: c.createdAt,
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
            type: 'Note',
            title: p.title,
            subtitle: p.category,
            createdAt: n.createdAt,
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
            type: 'Personal Info',
            title: payload.label,
            subtitle: p.category,
            createdAt: p.createdAt,
            to: '/personal-info',
          });
        } catch {
          // skip
        }
      }

      out.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
      if (!cancelled) setItems(out);
    }
    void build();
    return () => {
      cancelled = true;
    };
  }, [query.data, keys]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-white">Recently Added</h1>
        <p className="text-sm text-[#94A3B8]">
          Chronological activity across all modules in your personal vault.
        </p>
      </div>

      {query.isLoading ? (
        <div className="space-y-3">
          {[1, 2, 3, 4].map((i) => (
            <Skeleton key={i} className="h-16" />
          ))}
        </div>
      ) : items.length === 0 ? (
        <EmptyState
          icon={<Clock className="w-6 h-6" />}
          title="No recent items yet"
          description="Items you upload or save across VaultX will appear here."
        />
      ) : (
        <Card className="p-2 divide-y divide-slate-800/70">
          {items.map((item) => (
            <Link
              key={`${item.type}-${item.id}`}
              to={item.to}
              className="flex items-center justify-between gap-4 px-4 py-3.5 hover:bg-slate-800/40 rounded-xl transition"
            >
              <div className="flex items-center gap-3 min-w-0">
                {item.type === 'Folder' && <Folder className="w-4 h-4 text-[#6366F1] shrink-0" />}
                {item.type === 'Document' && <FileCheck2 className="w-4 h-4 text-[#22D3EE] shrink-0" />}
                {item.type === 'Password' && <KeyRound className="w-4 h-4 text-[#22C55E] shrink-0" />}
                {item.type === 'Note' && <FileText className="w-4 h-4 text-amber-400 shrink-0" />}
                {item.type === 'Personal Info' && <UserSquare2 className="w-4 h-4 text-pink-400 shrink-0" />}
                <div className="min-w-0">
                  <p className="text-sm font-medium text-white truncate">{item.title}</p>
                  <p className="text-xs text-slate-400 truncate">{item.subtitle}</p>
                </div>
              </div>
              <div className="flex items-center gap-3 shrink-0">
                <Badge>{item.type}</Badge>
                <span className="text-xs text-slate-500 hidden sm:inline">
                  {new Date(item.createdAt).toLocaleString()}
                </span>
              </div>
            </Link>
          ))}
        </Card>
      )}
    </div>
  );
}
