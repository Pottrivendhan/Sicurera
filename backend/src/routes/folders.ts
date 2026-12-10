import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db/prisma.js';
import { requireAuth } from '../middleware/auth.js';
import { HttpError } from '../middleware/errorHandler.js';
import { logAuditEvent } from '../services/audit.js';
import { getStorageAdapter } from '../services/storage.js';
import { decrementUserStorageSafe } from '../services/quota.js';

export const foldersRouter = Router();
foldersRouter.use(requireAuth);

export const DEFAULT_FOLDER_SUGGESTIONS = [
  { name: 'Education', color: '#6366F1' },
  { name: 'Certifications', color: '#22D3EE' },
  { name: 'Government Documents', color: '#22C55E' },
  { name: 'Banking', color: '#F59E0B' },
  { name: 'Employment', color: '#8B5CF6' },
  { name: 'Personal', color: '#EC4899' },
  { name: 'Projects', color: '#3B82F6' },
  { name: 'Others', color: '#64748B' },
];

const createFolderSchema = z.object({
  folderName: z.string().trim().min(1, 'Folder name is required').max(80),
  parentFolderId: z.string().uuid().nullable().optional(),
  color: z.string().regex(/^#[0-9A-Fa-f]{6}$/).optional(),
});

const updateFolderSchema = z.object({
  folderName: z.string().trim().min(1).max(80).optional(),
  parentFolderId: z.string().uuid().nullable().optional(),
  color: z.string().regex(/^#[0-9A-Fa-f]{6}$/).optional(),
});

foldersRouter.get('/suggestions', (_req, res) => {
  res.json({ suggestions: DEFAULT_FOLDER_SUGGESTIONS });
});

foldersRouter.post('/seed-defaults', async (req, res, next) => {
  try {
    const userId = req.authUser!.id;
    const { names } = z
      .object({
        names: z.array(z.string().trim().min(1).max(80)).optional(),
      })
      .parse(req.body ?? {});

    const targets = names?.length
      ? DEFAULT_FOLDER_SUGGESTIONS.filter((s) => names.includes(s.name))
      : DEFAULT_FOLDER_SUGGESTIONS;

    const existingRoot = await prisma.folder.findMany({
      where: { userId, parentFolderId: null, isDeleted: false },
      select: { folderName: true },
    });
    const existingNames = new Set(existingRoot.map((f) => f.folderName.toLowerCase()));

    const toCreate = targets.filter((t) => !existingNames.has(t.name.toLowerCase()));
    if (toCreate.length > 0) {
      await prisma.folder.createMany({
        data: toCreate.map((item) => ({
          userId,
          folderName: item.name,
          color: item.color,
          parentFolderId: null,
        })),
      });
    }

    const folders = await prisma.folder.findMany({
      where: { userId, isDeleted: false },
      orderBy: { folderName: 'asc' },
    });
    res.status(201).json({ createdCount: toCreate.length, folders });
  } catch (err) {
    next(err);
  }
});

foldersRouter.get('/', async (req, res, next) => {
  try {
    const userId = req.authUser!.id;
    const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';

    const [folders, favorites] = await Promise.all([
      prisma.folder.findMany({
        where: {
          userId,
          isDeleted: false,
          ...(search ? { folderName: { contains: search, mode: 'insensitive' } } : {}),
        },
        include: {
          _count: {
            select: {
              documents: { where: { isDeleted: false } },
              subFolders: { where: { isDeleted: false } },
            },
          },
        },
        orderBy: { folderName: 'asc' },
      }),
      prisma.favorite.findMany({
        where: { userId, resourceType: 'FOLDER' },
        select: { resourceId: true },
      }),
    ]);

    const favSet = new Set(favorites.map((f) => f.resourceId));
    res.json({
      folders: folders.map((f) => ({
        id: f.id,
        folderName: f.folderName,
        parentFolderId: f.parentFolderId,
        color: f.color,
        createdAt: f.createdAt,
        updatedAt: f.updatedAt,
        documentCount: f._count.documents,
        subFolderCount: f._count.subFolders,
        isFavorite: favSet.has(f.id),
      })),
    });
  } catch (err) {
    next(err);
  }
});

foldersRouter.post('/', async (req, res, next) => {
  try {
    const userId = req.authUser!.id;
    const data = createFolderSchema.parse(req.body);

    if (data.parentFolderId) {
      const parent = await prisma.folder.findFirst({
        where: { id: data.parentFolderId, userId, isDeleted: false },
      });
      if (!parent) {
        throw new HttpError(404, 'Parent folder not found');
      }
    }

    const folder = await prisma.folder.create({
      data: {
        userId,
        folderName: data.folderName,
        parentFolderId: data.parentFolderId ?? null,
        color: data.color ?? '#6366F1',
      },
    });

    await logAuditEvent({
      userId,
      action: 'FOLDER_CREATED',
      resourceType: 'FOLDER',
      resourceId: folder.id,
      req,
    });

    res.status(201).json({ folder: { ...folder, documentCount: 0, subFolderCount: 0, isFavorite: false } });
  } catch (err) {
    next(err);
  }
});

foldersRouter.get('/:id', async (req, res, next) => {
  try {
    const userId = req.authUser!.id;
    const folderId = req.params.id;

    const folder = await prisma.folder.findFirst({
      where: { id: folderId, userId, isDeleted: false },
    });
    if (!folder) {
      throw new HttpError(404, 'Folder not found');
    }

    // Build breadcrumb chain up to root (bounded to depth 20 to guard against anomalies)
    const breadcrumbs: Array<{ id: string; folderName: string }> = [];
    let current: { id: string; folderName: string; parentFolderId: string | null } | null = folder;
    let depth = 0;
    while (current && depth < 20) {
      breadcrumbs.unshift({ id: current.id, folderName: current.folderName });
      if (!current.parentFolderId) break;
      current = await prisma.folder.findFirst({
        where: { id: current.parentFolderId, userId, isDeleted: false },
        select: { id: true, folderName: true, parentFolderId: true },
      });
      depth++;
    }

    const [subFolders, documents, favorites] = await Promise.all([
      prisma.folder.findMany({
        where: { userId, parentFolderId: folder.id, isDeleted: false },
        include: {
          _count: {
            select: {
              documents: { where: { isDeleted: false } },
              subFolders: { where: { isDeleted: false } },
            },
          },
        },
        orderBy: { folderName: 'asc' },
      }),
      prisma.document.findMany({
        where: { userId, folderId: folder.id, isDeleted: false },
        orderBy: { createdAt: 'desc' },
      }),
      prisma.favorite.findMany({
        where: { userId, resourceType: { in: ['FOLDER', 'DOCUMENT'] } },
      }),
    ]);

    const favFolderSet = new Set(favorites.filter((f) => f.resourceType === 'FOLDER').map((f) => f.resourceId));
    const favDocSet = new Set(favorites.filter((f) => f.resourceType === 'DOCUMENT').map((f) => f.resourceId));

    res.json({
      folder: {
        ...folder,
        isFavorite: favFolderSet.has(folder.id),
      },
      breadcrumbs,
      subFolders: subFolders.map((f) => ({
        ...f,
        documentCount: f._count.documents,
        subFolderCount: f._count.subFolders,
        isFavorite: favFolderSet.has(f.id),
      })),
      documents: documents.map((d) => ({
        ...d,
        isFavorite: favDocSet.has(d.id),
      })),
    });
  } catch (err) {
    next(err);
  }
});

foldersRouter.patch('/:id', async (req, res, next) => {
  try {
    const userId = req.authUser!.id;
    const folderId = req.params.id;
    const data = updateFolderSchema.parse(req.body);

    const existing = await prisma.folder.findFirst({
      where: { id: folderId, userId, isDeleted: false },
    });
    if (!existing) {
      throw new HttpError(404, 'Folder not found');
    }

    if (data.parentFolderId !== undefined && data.parentFolderId !== null) {
      if (data.parentFolderId === folderId) {
        throw new HttpError(400, 'A folder cannot be moved into itself');
      }
      // Verify target parent exists, belongs to user, and is not a descendant
      let checkId: string | null = data.parentFolderId;
      let steps = 0;
      while (checkId && steps < 30) {
        if (checkId === folderId) {
          throw new HttpError(400, 'Cannot move a folder inside one of its subfolders');
        }
        const ancestor: { parentFolderId: string | null } | null = await prisma.folder.findFirst({
          where: { id: checkId, userId, isDeleted: false },
          select: { parentFolderId: true },
        });
        if (!ancestor) {
          throw new HttpError(404, 'Target parent folder not found');
        }
        checkId = ancestor.parentFolderId;
        steps++;
      }
    }

    const updated = await prisma.folder.update({
      where: { id: folderId },
      data: {
        ...(data.folderName !== undefined ? { folderName: data.folderName } : {}),
        ...(data.parentFolderId !== undefined ? { parentFolderId: data.parentFolderId } : {}),
        ...(data.color !== undefined ? { color: data.color } : {}),
      },
    });

    res.json({ folder: updated });
  } catch (err) {
    next(err);
  }
});

async function collectDescendantFolderIds(userId: string, rootId: string): Promise<string[]> {
  const allFolders = await prisma.folder.findMany({
    where: { userId },
    select: { id: true, parentFolderId: true },
  });
  const childrenMap = new Map<string, string[]>();
  for (const f of allFolders) {
    if (f.parentFolderId) {
      const list = childrenMap.get(f.parentFolderId) ?? [];
      list.push(f.id);
      childrenMap.set(f.parentFolderId, list);
    }
  }
  const result: string[] = [];
  const queue = [rootId];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    result.push(cur);
    for (const child of childrenMap.get(cur) ?? []) {
      queue.push(child);
    }
  }
  return result;
}

foldersRouter.delete('/:id', async (req, res, next) => {
  try {
    const userId = req.authUser!.id;
    const folderId = req.params.id;
    const permanent = req.query.permanent === 'true';

    const existing = await prisma.folder.findFirst({
      where: { id: folderId, userId },
    });
    if (!existing) {
      throw new HttpError(404, 'Folder not found');
    }

    const folderIds = await collectDescendantFolderIds(userId, folderId);

    if (permanent) {
      const docs = await prisma.document.findMany({
        where: { userId, folderId: { in: folderIds } },
        select: { id: true, storageKey: true, fileSize: true },
      });
      const totalFreed = docs.reduce((acc, d) => acc + d.fileSize, 0);
      const storage = getStorageAdapter();
      for (const d of docs) {
        await storage.deleteObject(d.storageKey).catch(() => undefined);
      }

      await prisma.$transaction([
        prisma.trashItem.deleteMany({
          where: {
            userId,
            OR: [
              { resourceType: 'FOLDER', resourceId: { in: folderIds } },
              { resourceType: 'DOCUMENT', resourceId: { in: docs.map((d) => d.id) } },
            ],
          },
        }),
        prisma.favorite.deleteMany({
          where: {
            userId,
            OR: [
              { resourceType: 'FOLDER', resourceId: { in: folderIds } },
              { resourceType: 'DOCUMENT', resourceId: { in: docs.map((d) => d.id) } },
            ],
          },
        }),
        prisma.document.deleteMany({ where: { userId, folderId: { in: folderIds } } }),
        prisma.folder.delete({ where: { id: folderId } }),
      ]);
      await decrementUserStorageSafe(userId, totalFreed);

      await logAuditEvent({
        userId,
        action: 'FOLDER_DELETED_PERMANENT',
        resourceType: 'FOLDER',
        resourceId: folderId,
        req,
      });

      res.json({ deleted: true, permanent: true });
      return;
    }

    const now = new Date();
    await prisma.$transaction([
      prisma.folder.updateMany({
        where: { userId, id: { in: folderIds } },
        data: { isDeleted: true, deletedAt: now },
      }),
      prisma.document.updateMany({
        where: { userId, folderId: { in: folderIds }, isDeleted: false },
        data: { isDeleted: true, deletedAt: now },
      }),
      prisma.trashItem.upsert({
        where: {
          userId_resourceType_resourceId: {
            userId,
            resourceType: 'FOLDER',
            resourceId: folderId,
          },
        },
        update: { deletedAt: now },
        create: {
          userId,
          resourceType: 'FOLDER',
          resourceId: folderId,
          deletedAt: now,
        },
      }),
    ]);

    await logAuditEvent({
      userId,
      action: 'FOLDER_TRASHED',
      resourceType: 'FOLDER',
      resourceId: folderId,
      req,
    });

    res.json({ deleted: true, permanent: false });
  } catch (err) {
    next(err);
  }
});
