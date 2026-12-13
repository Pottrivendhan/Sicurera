import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db/prisma.js';
import { requireAuth } from '../middleware/auth.js';
import { HttpError } from '../middleware/errorHandler.js';
import { logAuditEvent } from '../services/audit.js';
import { assertZeroKnowledgeCipherPayload } from '../utils/crypto.js';

export const personalInfoRouter = Router();
personalInfoRouter.use(requireAuth);

const VALID_CATEGORIES = [
  'Encrypted',
  'Personal Details',
  'Address Information',
  'Educational Details',
  'Employment Details',
  'Banking Reference Information',
  'Emergency Contacts',
  'Other Information',
] as const;

const createSchema = z.object({
  category: z.enum(VALID_CATEGORIES),
  encryptedPayload: z.string().min(12).max(80000),
  nonce: z.string().min(8).max(128),
  searchTokens: z.array(z.string().max(128)).max(120).optional().default([]),
});

const updateSchema = z.object({
  category: z.enum(VALID_CATEGORIES).optional(),
  encryptedPayload: z.string().min(12).max(64000).optional(),
  nonce: z.string().min(8).max(128).optional(),
  searchTokens: z.array(z.string().max(128)).max(120).optional(),
});

personalInfoRouter.get('/', async (req, res, next) => {
  try {
    const userId = req.authUser!.id;
    const category = typeof req.query.category === 'string' ? req.query.category : undefined;

    const [records, favorites] = await Promise.all([
      prisma.personalInformation.findMany({
        where: {
          userId,
          isDeleted: false,
          ...(category ? { category } : {}),
        },
        orderBy: { updatedAt: 'desc' },
      }),
      prisma.favorite.findMany({
        where: { userId, resourceType: 'PERSONAL_INFO' },
        select: { resourceId: true },
      }),
    ]);

    const favSet = new Set(favorites.map((f) => f.resourceId));
    res.json({
      records: records.map((r) => ({
        ...r,
        isFavorite: favSet.has(r.id),
      })),
    });
  } catch (err) {
    next(err);
  }
});

personalInfoRouter.post('/', async (req, res, next) => {
  try {
    const userId = req.authUser!.id;
    const data = createSchema.parse(req.body);
    let encryptionVersion = 1;
    try {
      encryptionVersion = assertZeroKnowledgeCipherPayload(data.encryptedPayload).encryptionVersion;
    } catch (err) {
      throw new HttpError(400, err instanceof Error ? err.message : 'Invalid encrypted payload');
    }

    const record = await prisma.personalInformation.create({
      data: {
        userId,
        category: data.category,
        encryptedPayload: data.encryptedPayload,
        nonce: data.nonce,
        encryptionVersion,
        searchTokens: data.searchTokens,
      },
    });

    await logAuditEvent({
      userId,
      action: 'PERSONAL_INFO_CREATED',
      resourceType: 'PERSONAL_INFO',
      resourceId: record.id,
      req,
    });

    res.status(201).json({ record: { ...record, isFavorite: false } });
  } catch (err) {
    next(err);
  }
});

personalInfoRouter.patch('/:id', async (req, res, next) => {
  try {
    const userId = req.authUser!.id;
    const data = updateSchema.parse(req.body);

    const existing = await prisma.personalInformation.findFirst({
      where: { id: req.params.id, userId, isDeleted: false },
    });
    if (!existing) {
      throw new HttpError(404, 'Personal information record not found');
    }

    const updated = await prisma.personalInformation.update({
      where: { id: existing.id },
      data: {
        ...(data.category !== undefined ? { category: data.category } : {}),
        ...(data.encryptedPayload !== undefined ? { encryptedPayload: data.encryptedPayload } : {}),
        ...(data.nonce !== undefined ? { nonce: data.nonce } : {}),
        ...(data.searchTokens !== undefined ? { searchTokens: data.searchTokens } : {}),
        lastAccessedAt: new Date(),
      },
    });

    res.json({ record: updated });
  } catch (err) {
    next(err);
  }
});

personalInfoRouter.delete('/:id', async (req, res, next) => {
  try {
    const userId = req.authUser!.id;
    const permanent = req.query.permanent === 'true';

    const existing = await prisma.personalInformation.findFirst({
      where: { id: req.params.id, userId },
    });
    if (!existing) {
      throw new HttpError(404, 'Personal information record not found');
    }

    if (permanent) {
      await prisma.$transaction([
        prisma.trashItem.deleteMany({
          where: { userId, resourceType: 'PERSONAL_INFO', resourceId: existing.id },
        }),
        prisma.favorite.deleteMany({
          where: { userId, resourceType: 'PERSONAL_INFO', resourceId: existing.id },
        }),
        prisma.personalInformation.delete({ where: { id: existing.id } }),
      ]);
      res.json({ deleted: true, permanent: true });
      return;
    }

    const now = new Date();
    await prisma.$transaction([
      prisma.personalInformation.update({
        where: { id: existing.id },
        data: { isDeleted: true, deletedAt: now },
      }),
      prisma.trashItem.upsert({
        where: {
          userId_resourceType_resourceId: {
            userId,
            resourceType: 'PERSONAL_INFO',
            resourceId: existing.id,
          },
        },
        update: { deletedAt: now },
        create: {
          userId,
          resourceType: 'PERSONAL_INFO',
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
