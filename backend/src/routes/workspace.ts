import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db/prisma.js';
import { requireAuth } from '../middleware/auth.js';
import { HttpError } from '../middleware/errorHandler.js';
import { getStorageAdapter } from '../services/storage.js';
import { decrementUserStorageSafe, getStorageQuotaSnapshot } from '../services/quota.js';
import { logAuditEvent } from '../services/audit.js';

export const workspaceRouter = Router();
workspaceRouter.use(requireAuth);

const RESOURCE_TYPES = ['FOLDER', 'DOCUMENT', 'CREDENTIAL', 'NOTE', 'PERSONAL_INFO'] as const;

workspaceRouter.get('/overview', async (req, res, next) => {
  try {
    const userId = req.authUser!.id;
    const [
      totalDocuments,
      totalPasswords,
      totalNotes,
      totalFolders,
      totalPersonalInfo,
      recentDocuments,
      recentCredentials,
      recentNotes,
      recentPersonalInfo,
      activeSessionsCount,
      vault,
      user,
      quotaSnapshot,
    ] = await Promise.all([
      prisma.document.count({ where: { userId, isDeleted: false } }),
      prisma.credential.count({ where: { userId, isDeleted: false } }),
      prisma.secureNote.count({ where: { userId, isDeleted: false } }),
      prisma.folder.count({ where: { userId, isDeleted: false } }),
      prisma.personalInformation.count({ where: { userId, isDeleted: false } }),
      prisma.document.findMany({
        where: { userId, isDeleted: false },
        orderBy: { createdAt: 'desc' },
        take: 6,
      }),
      prisma.credential.findMany({
        where: { userId, isDeleted: false },
        orderBy: { updatedAt: 'desc' },
        take: 4,
      }),
      prisma.secureNote.findMany({
        where: { userId, isDeleted: false },
        orderBy: { updatedAt: 'desc' },
        take: 4,
      }),
      prisma.personalInformation.findMany({
        where: { userId, isDeleted: false },
        orderBy: { updatedAt: 'desc' },
        take: 4,
      }),
      prisma.session.count({ where: { userId, expiresAt: { gt: new Date() } } }),
      prisma.vault.findUnique({ where: { userId }, select: { keySetupComplete: true, encryptionVersion: true } }),
      prisma.user.findUnique({ where: { id: userId }, select: { storageUsedBytes: true, emailVerified: true } }),
      getStorageQuotaSnapshot(userId),
    ]);

    res.json({
      counts: {
        documents: totalDocuments,
        passwords: totalPasswords,
        notes: totalNotes,
        folders: totalFolders,
        personalInfo: totalPersonalInfo,
      },
      storage: {
        usedBytes: quotaSnapshot.userUsedBytes,
        quotaBytes: quotaSnapshot.userQuotaBytes,
        globalUsedBytes: quotaSnapshot.globalUsedBytes,
        globalBudgetBytes: quotaSnapshot.globalBudgetBytes,
        globalRemainingBytes: quotaSnapshot.globalRemainingBytes,
        billingProtectionActive: quotaSnapshot.billingProtectionActive,
        storageProvider: quotaSnapshot.storageProvider,
      },
      security: {
        emailVerified: user?.emailVerified ?? false,
        vaultKeySetupComplete: vault?.keySetupComplete ?? false,
        encryptionVersion: vault?.encryptionVersion ?? 1,
        activeSessionsCount,
      },
      recentDocuments,
      recentCredentials,
      recentNotes,
      recentPersonalInfo,
    });
  } catch (err) {
    next(err);
  }
});

// Privacy-preserving blind-index search: matches HMAC tokens without decrypting user data on server
workspaceRouter.post('/search', async (req, res, next) => {
  try {
    const userId = req.authUser!.id;
    const { queryText, tokens } = z
      .object({
        queryText: z.string().trim().max(120).optional().default(''),
        tokens: z.array(z.string().max(128)).max(25).optional().default([]),
      })
      .parse(req.body);

    const [folders, documents, credentials, notes, personalInfo] = await Promise.all([
      queryText
        ? prisma.folder.findMany({
            where: {
              userId,
              isDeleted: false,
              folderName: { contains: queryText, mode: 'insensitive' },
            },
            orderBy: { folderName: 'asc' },
          })
        : Promise.resolve([]),
      tokens.length > 0
        ? prisma.document.findMany({
            where: { userId, isDeleted: false, searchTokens: { hasSome: tokens } },
            orderBy: { createdAt: 'desc' },
          })
        : Promise.resolve([]),
      tokens.length > 0
        ? prisma.credential.findMany({
            where: { userId, isDeleted: false, searchTokens: { hasSome: tokens } },
            orderBy: { updatedAt: 'desc' },
          })
        : Promise.resolve([]),
      tokens.length > 0
        ? prisma.secureNote.findMany({
            where: { userId, isDeleted: false, searchTokens: { hasSome: tokens } },
            orderBy: { updatedAt: 'desc' },
          })
        : Promise.resolve([]),
      tokens.length > 0
        ? prisma.personalInformation.findMany({
            where: { userId, isDeleted: false, searchTokens: { hasSome: tokens } },
            orderBy: { updatedAt: 'desc' },
          })
        : Promise.resolve([]),
    ]);

    res.json({ folders, documents, credentials, notes, personalInfo });
  } catch (err) {
    next(err);
  }
});

workspaceRouter.get('/recent', async (req, res, next) => {
  try {
    const userId = req.authUser!.id;
    const [documents, credentials, notes, personalInfo, folders] = await Promise.all([
      prisma.document.findMany({ where: { userId, isDeleted: false }, orderBy: { createdAt: 'desc' }, take: 20 }),
      prisma.credential.findMany({ where: { userId, isDeleted: false }, orderBy: { createdAt: 'desc' }, take: 20 }),
      prisma.secureNote.findMany({ where: { userId, isDeleted: false }, orderBy: { createdAt: 'desc' }, take: 20 }),
      prisma.personalInformation.findMany({ where: { userId, isDeleted: false }, orderBy: { createdAt: 'desc' }, take: 20 }),
      prisma.folder.findMany({ where: { userId, isDeleted: false }, orderBy: { createdAt: 'desc' }, take: 20 }),
    ]);

    res.json({ documents, credentials, notes, personalInfo, folders });
  } catch (err) {
    next(err);
  }
});

workspaceRouter.get('/favorites', async (req, res, next) => {
  try {
    const userId = req.authUser!.id;
    const favs = await prisma.favorite.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
    });

    const folderIds = favs.filter((f) => f.resourceType === 'FOLDER').map((f) => f.resourceId);
    const docIds = favs.filter((f) => f.resourceType === 'DOCUMENT').map((f) => f.resourceId);
    const credIds = favs.filter((f) => f.resourceType === 'CREDENTIAL').map((f) => f.resourceId);
    const noteIds = favs.filter((f) => f.resourceType === 'NOTE').map((f) => f.resourceId);
    const infoIds = favs.filter((f) => f.resourceType === 'PERSONAL_INFO').map((f) => f.resourceId);

    const [folders, documents, credentials, notes, personalInfo] = await Promise.all([
      folderIds.length
        ? prisma.folder.findMany({ where: { userId, id: { in: folderIds }, isDeleted: false } })
        : Promise.resolve([]),
      docIds.length
        ? prisma.document.findMany({ where: { userId, id: { in: docIds }, isDeleted: false } })
        : Promise.resolve([]),
      credIds.length
        ? prisma.credential.findMany({ where: { userId, id: { in: credIds }, isDeleted: false } })
        : Promise.resolve([]),
      noteIds.length
        ? prisma.secureNote.findMany({ where: { userId, id: { in: noteIds }, isDeleted: false } })
        : Promise.resolve([]),
      infoIds.length
        ? prisma.personalInformation.findMany({ where: { userId, id: { in: infoIds }, isDeleted: false } })
        : Promise.resolve([]),
    ]);

    res.json({ folders, documents, credentials, notes, personalInfo });
  } catch (err) {
    next(err);
  }
});

workspaceRouter.post('/favorites/toggle', async (req, res, next) => {
  try {
    const userId = req.authUser!.id;
    const { resourceType, resourceId } = z
      .object({
        resourceType: z.enum(RESOURCE_TYPES),
        resourceId: z.string().uuid(),
      })
      .parse(req.body);

    // Verify ownership of the target resource
    let owned = false;
    if (resourceType === 'FOLDER') {
      owned = Boolean(await prisma.folder.findFirst({ where: { id: resourceId, userId }, select: { id: true } }));
    } else if (resourceType === 'DOCUMENT') {
      owned = Boolean(await prisma.document.findFirst({ where: { id: resourceId, userId }, select: { id: true } }));
    } else if (resourceType === 'CREDENTIAL') {
      owned = Boolean(await prisma.credential.findFirst({ where: { id: resourceId, userId }, select: { id: true } }));
    } else if (resourceType === 'NOTE') {
      owned = Boolean(await prisma.secureNote.findFirst({ where: { id: resourceId, userId }, select: { id: true } }));
    } else if (resourceType === 'PERSONAL_INFO') {
      owned = Boolean(
        await prisma.personalInformation.findFirst({ where: { id: resourceId, userId }, select: { id: true } })
      );
    }

    if (!owned) {
      throw new HttpError(404, 'Resource not found');
    }

    const existing = await prisma.favorite.findUnique({
      where: {
        userId_resourceType_resourceId: { userId, resourceType, resourceId },
      },
    });

    if (existing) {
      await prisma.favorite.delete({ where: { id: existing.id } });
      res.json({ isFavorite: false });
      return;
    }

    await prisma.favorite.create({
      data: { userId, resourceType, resourceId },
    });
    res.json({ isFavorite: true });
  } catch (err) {
    next(err);
  }
});

workspaceRouter.get('/trash', async (req, res, next) => {
  try {
    const userId = req.authUser!.id;
    const [folders, documents, credentials, notes, personalInfo, trashItems] = await Promise.all([
      prisma.folder.findMany({ where: { userId, isDeleted: true }, orderBy: { deletedAt: 'desc' } }),
      prisma.document.findMany({ where: { userId, isDeleted: true }, orderBy: { deletedAt: 'desc' } }),
      prisma.credential.findMany({ where: { userId, isDeleted: true }, orderBy: { deletedAt: 'desc' } }),
      prisma.secureNote.findMany({ where: { userId, isDeleted: true }, orderBy: { deletedAt: 'desc' } }),
      prisma.personalInformation.findMany({ where: { userId, isDeleted: true }, orderBy: { deletedAt: 'desc' } }),
      prisma.trashItem.findMany({ where: { userId }, orderBy: { deletedAt: 'desc' } }),
    ]);

    res.json({ folders, documents, credentials, notes, personalInfo, trashItems });
  } catch (err) {
    next(err);
  }
});

workspaceRouter.post('/trash/restore', async (req, res, next) => {
  try {
    const userId = req.authUser!.id;
    const { resourceType, resourceId } = z
      .object({
        resourceType: z.enum(RESOURCE_TYPES),
        resourceId: z.string().uuid(),
      })
      .parse(req.body);

    if (resourceType === 'FOLDER') {
      const folder = await prisma.folder.findFirst({ where: { id: resourceId, userId, isDeleted: true } });
      if (!folder) throw new HttpError(404, 'Trashed folder not found');
      await prisma.$transaction([
        prisma.folder.update({
          where: { id: folder.id },
          data: { isDeleted: false, deletedAt: null },
        }),
        prisma.document.updateMany({
          where: { userId, folderId: folder.id, isDeleted: true },
          data: { isDeleted: false, deletedAt: null },
        }),
        prisma.trashItem.deleteMany({ where: { userId, resourceType: 'FOLDER', resourceId: folder.id } }),
      ]);
    } else if (resourceType === 'DOCUMENT') {
      const doc = await prisma.document.findFirst({ where: { id: resourceId, userId, isDeleted: true } });
      if (!doc) throw new HttpError(404, 'Trashed document not found');
      // If parent folder was deleted, detach to root on individual restore
      let nextFolderId = doc.folderId;
      if (nextFolderId) {
        const parent = await prisma.folder.findFirst({
          where: { id: nextFolderId, userId, isDeleted: false },
          select: { id: true },
        });
        if (!parent) nextFolderId = null;
      }
      await prisma.$transaction([
        prisma.document.update({
          where: { id: doc.id },
          data: { isDeleted: false, deletedAt: null, folderId: nextFolderId },
        }),
        prisma.trashItem.deleteMany({ where: { userId, resourceType: 'DOCUMENT', resourceId: doc.id } }),
      ]);
    } else if (resourceType === 'CREDENTIAL') {
      const cred = await prisma.credential.findFirst({ where: { id: resourceId, userId, isDeleted: true } });
      if (!cred) throw new HttpError(404, 'Trashed credential not found');
      await prisma.$transaction([
        prisma.credential.update({ where: { id: cred.id }, data: { isDeleted: false, deletedAt: null } }),
        prisma.trashItem.deleteMany({ where: { userId, resourceType: 'CREDENTIAL', resourceId: cred.id } }),
      ]);
    } else if (resourceType === 'NOTE') {
      const note = await prisma.secureNote.findFirst({ where: { id: resourceId, userId, isDeleted: true } });
      if (!note) throw new HttpError(404, 'Trashed note not found');
      await prisma.$transaction([
        prisma.secureNote.update({ where: { id: note.id }, data: { isDeleted: false, deletedAt: null } }),
        prisma.trashItem.deleteMany({ where: { userId, resourceType: 'NOTE', resourceId: note.id } }),
      ]);
    } else if (resourceType === 'PERSONAL_INFO') {
      const info = await prisma.personalInformation.findFirst({
        where: { id: resourceId, userId, isDeleted: true },
      });
      if (!info) throw new HttpError(404, 'Trashed record not found');
      await prisma.$transaction([
        prisma.personalInformation.update({
          where: { id: info.id },
          data: { isDeleted: false, deletedAt: null },
        }),
        prisma.trashItem.deleteMany({ where: { userId, resourceType: 'PERSONAL_INFO', resourceId: info.id } }),
      ]);
    }

    await logAuditEvent({ userId, action: 'ITEM_RESTORED', resourceType, resourceId, req });
    res.json({ restored: true });
  } catch (err) {
    next(err);
  }
});

workspaceRouter.delete('/trash/empty', async (req, res, next) => {
  try {
    const userId = req.authUser!.id;
    const docs = await prisma.document.findMany({
      where: { userId, isDeleted: true },
      select: { id: true, storageKey: true, fileSize: true },
    });

    const storage = getStorageAdapter();
    for (const d of docs) {
      await storage.deleteObject(d.storageKey).catch(() => undefined);
    }

    const freedBytes = docs.reduce((sum, d) => sum + d.fileSize, 0);

    await prisma.$transaction([
      prisma.document.deleteMany({ where: { userId, isDeleted: true } }),
      prisma.folder.deleteMany({ where: { userId, isDeleted: true } }),
      prisma.credential.deleteMany({ where: { userId, isDeleted: true } }),
      prisma.secureNote.deleteMany({ where: { userId, isDeleted: true } }),
      prisma.personalInformation.deleteMany({ where: { userId, isDeleted: true } }),
      prisma.trashItem.deleteMany({ where: { userId } }),
    ]);
    await decrementUserStorageSafe(userId, freedBytes);

    await logAuditEvent({ userId, action: 'TRASH_EMPTIED', req });
    res.json({ emptied: true });
  } catch (err) {
    next(err);
  }
});
