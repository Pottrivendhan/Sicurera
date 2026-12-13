import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db/prisma.js';
import { requireAuth } from '../middleware/auth.js';
import { HttpError } from '../middleware/errorHandler.js';
import { logAuditEvent } from '../services/audit.js';
import { assertZeroKnowledgeCipherPayload } from '../utils/crypto.js';

export const notesRouter = Router();
notesRouter.use(requireAuth);

const createNoteSchema = z.object({
  encryptedPayload: z.string().min(12).max(120000),
  nonce: z.string().min(8).max(128),
  isPinned: z.boolean().optional().default(false),
  searchTokens: z.array(z.string().max(128)).max(120).optional().default([]),
});

const updateNoteSchema = z.object({
  encryptedPayload: z.string().min(12).max(100000).optional(),
  nonce: z.string().min(8).max(128).optional(),
  isPinned: z.boolean().optional(),
  searchTokens: z.array(z.string().max(128)).max(120).optional(),
});

notesRouter.get('/', async (req, res, next) => {
  try {
    const userId = req.authUser!.id;
    const [notes, favorites] = await Promise.all([
      prisma.secureNote.findMany({
        where: { userId, isDeleted: false },
        orderBy: [{ isPinned: 'desc' }, { updatedAt: 'desc' }],
      }),
      prisma.favorite.findMany({
        where: { userId, resourceType: 'NOTE' },
        select: { resourceId: true },
      }),
    ]);

    const favSet = new Set(favorites.map((f) => f.resourceId));
    res.json({
      notes: notes.map((n) => ({
        ...n,
        isFavorite: favSet.has(n.id),
      })),
    });
  } catch (err) {
    next(err);
  }
});

notesRouter.post('/', async (req, res, next) => {
  try {
    const userId = req.authUser!.id;
    const data = createNoteSchema.parse(req.body);
    let encryptionVersion = 1;
    try {
      encryptionVersion = assertZeroKnowledgeCipherPayload(data.encryptedPayload).encryptionVersion;
    } catch (err) {
      throw new HttpError(400, err instanceof Error ? err.message : 'Invalid encrypted payload');
    }

    const note = await prisma.secureNote.create({
      data: {
        userId,
        encryptedPayload: data.encryptedPayload,
        nonce: data.nonce,
        isPinned: data.isPinned,
        encryptionVersion,
        searchTokens: data.searchTokens,
      },
    });

    await logAuditEvent({
      userId,
      action: 'NOTE_CREATED',
      resourceType: 'NOTE',
      resourceId: note.id,
      req,
    });

    res.status(201).json({ note: { ...note, isFavorite: false } });
  } catch (err) {
    next(err);
  }
});

notesRouter.patch('/:id', async (req, res, next) => {
  try {
    const userId = req.authUser!.id;
    const data = updateNoteSchema.parse(req.body);

    const existing = await prisma.secureNote.findFirst({
      where: { id: req.params.id, userId, isDeleted: false },
    });
    if (!existing) {
      throw new HttpError(404, 'Secure note not found');
    }

    const updated = await prisma.secureNote.update({
      where: { id: existing.id },
      data: {
        ...(data.encryptedPayload !== undefined ? { encryptedPayload: data.encryptedPayload } : {}),
        ...(data.nonce !== undefined ? { nonce: data.nonce } : {}),
        ...(data.isPinned !== undefined ? { isPinned: data.isPinned } : {}),
        ...(data.searchTokens !== undefined ? { searchTokens: data.searchTokens } : {}),
        lastAccessedAt: new Date(),
      },
    });

    res.json({ note: updated });
  } catch (err) {
    next(err);
  }
});

notesRouter.delete('/:id', async (req, res, next) => {
  try {
    const userId = req.authUser!.id;
    const permanent = req.query.permanent === 'true';

    const existing = await prisma.secureNote.findFirst({
      where: { id: req.params.id, userId },
    });
    if (!existing) {
      throw new HttpError(404, 'Secure note not found');
    }

    if (permanent) {
      await prisma.$transaction([
        prisma.trashItem.deleteMany({
          where: { userId, resourceType: 'NOTE', resourceId: existing.id },
        }),
        prisma.favorite.deleteMany({
          where: { userId, resourceType: 'NOTE', resourceId: existing.id },
        }),
        prisma.secureNote.delete({ where: { id: existing.id } }),
      ]);
      res.json({ deleted: true, permanent: true });
      return;
    }

    const now = new Date();
    await prisma.$transaction([
      prisma.secureNote.update({
        where: { id: existing.id },
        data: { isDeleted: true, deletedAt: now },
      }),
      prisma.trashItem.upsert({
        where: {
          userId_resourceType_resourceId: {
            userId,
            resourceType: 'NOTE',
            resourceId: existing.id,
          },
        },
        update: { deletedAt: now },
        create: {
          userId,
          resourceType: 'NOTE',
          resourceId: existing.id,
          encryptedLabel: existing.encryptedPayload,
          labelNonce: existing.nonce,
          deletedAt: now,
        },
      }),
    ]);

    res.json({ deleted: true, permanent: false });
  } catch (err) {
    next(err);
  }
});
