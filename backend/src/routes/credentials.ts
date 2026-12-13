import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db/prisma.js';
import { requireAuth } from '../middleware/auth.js';
import { HttpError } from '../middleware/errorHandler.js';
import { logAuditEvent } from '../services/audit.js';
import { assertZeroKnowledgeCipherPayload } from '../utils/crypto.js';

export const credentialsRouter = Router();
credentialsRouter.use(requireAuth);

const payloadSchema = z.object({
  encryptedPayload: z.string().min(12).max(48000),
  nonce: z.string().min(8).max(128),
  searchTokens: z.array(z.string().max(128)).max(100).optional().default([]),
});

credentialsRouter.get('/', async (req, res, next) => {
  try {
    const userId = req.authUser!.id;
    const [credentials, favorites] = await Promise.all([
      prisma.credential.findMany({
        where: { userId, isDeleted: false },
        orderBy: { updatedAt: 'desc' },
      }),
      prisma.favorite.findMany({
        where: { userId, resourceType: 'CREDENTIAL' },
        select: { resourceId: true },
      }),
    ]);

    const favSet = new Set(favorites.map((f) => f.resourceId));
    res.json({
      credentials: credentials.map((c) => ({
        ...c,
        isFavorite: favSet.has(c.id),
      })),
    });
  } catch (err) {
    next(err);
  }
});

credentialsRouter.get('/:id', async (req, res, next) => {
  try {
    const userId = req.authUser!.id;
    const cred = await prisma.credential.findFirst({
      where: { id: req.params.id, userId, isDeleted: false },
    });
    if (!cred) {
      throw new HttpError(404, 'Credential not found');
    }

    await prisma.credential.update({
      where: { id: cred.id },
      data: { lastAccessedAt: new Date() },
    });

    const fav = await prisma.favorite.findUnique({
      where: {
        userId_resourceType_resourceId: {
          userId,
          resourceType: 'CREDENTIAL',
          resourceId: cred.id,
        },
      },
    });

    res.json({ credential: { ...cred, isFavorite: Boolean(fav) } });
  } catch (err) {
    next(err);
  }
});

credentialsRouter.post('/', async (req, res, next) => {
  try {
    const userId = req.authUser!.id;
    const data = payloadSchema.parse(req.body);
    let encryptionVersion = 1;
    try {
      encryptionVersion = assertZeroKnowledgeCipherPayload(data.encryptedPayload).encryptionVersion;
    } catch (err) {
      throw new HttpError(400, err instanceof Error ? err.message : 'Invalid encrypted payload');
    }

    const cred = await prisma.credential.create({
      data: {
        userId,
        encryptedPayload: data.encryptedPayload,
        nonce: data.nonce,
        encryptionVersion,
        searchTokens: data.searchTokens,
      },
    });

    await logAuditEvent({
      userId,
      action: 'CREDENTIAL_CREATED',
      resourceType: 'CREDENTIAL',
      resourceId: cred.id,
      req,
    });

    res.status(201).json({ credential: { ...cred, isFavorite: false } });
  } catch (err) {
    next(err);
  }
});

credentialsRouter.patch('/:id', async (req, res, next) => {
  try {
    const userId = req.authUser!.id;
    const data = payloadSchema.parse(req.body);
    let encryptionVersion = 1;
    try {
      encryptionVersion = assertZeroKnowledgeCipherPayload(data.encryptedPayload).encryptionVersion;
    } catch (err) {
      throw new HttpError(400, err instanceof Error ? err.message : 'Invalid encrypted payload');
    }

    const existing = await prisma.credential.findFirst({
      where: { id: req.params.id, userId, isDeleted: false },
    });
    if (!existing) {
      throw new HttpError(404, 'Credential not found');
    }

    const updated = await prisma.credential.update({
      where: { id: existing.id },
      data: {
        encryptedPayload: data.encryptedPayload,
        nonce: data.nonce,
        encryptionVersion,
        searchTokens: data.searchTokens,
      },
    });

    await logAuditEvent({
      userId,
      action: 'CREDENTIAL_UPDATED',
      resourceType: 'CREDENTIAL',
      resourceId: updated.id,
      req,
    });

    res.json({ credential: updated });
  } catch (err) {
    next(err);
  }
});

credentialsRouter.delete('/:id', async (req, res, next) => {
  try {
    const userId = req.authUser!.id;
    const permanent = req.query.permanent === 'true';

    const existing = await prisma.credential.findFirst({
      where: { id: req.params.id, userId },
    });
    if (!existing) {
      throw new HttpError(404, 'Credential not found');
    }

    if (permanent) {
      await prisma.$transaction([
        prisma.trashItem.deleteMany({
          where: { userId, resourceType: 'CREDENTIAL', resourceId: existing.id },
        }),
        prisma.favorite.deleteMany({
          where: { userId, resourceType: 'CREDENTIAL', resourceId: existing.id },
        }),
        prisma.credential.delete({ where: { id: existing.id } }),
      ]);
      await logAuditEvent({
        userId,
        action: 'CREDENTIAL_DELETED_PERMANENT',
        resourceType: 'CREDENTIAL',
        resourceId: existing.id,
        req,
      });
      res.json({ deleted: true, permanent: true });
      return;
    }

    const now = new Date();
    await prisma.$transaction([
      prisma.credential.update({
        where: { id: existing.id },
        data: { isDeleted: true, deletedAt: now },
      }),
      prisma.trashItem.upsert({
        where: {
          userId_resourceType_resourceId: {
            userId,
            resourceType: 'CREDENTIAL',
            resourceId: existing.id,
          },
        },
        update: { deletedAt: now },
        create: {
          userId,
          resourceType: 'CREDENTIAL',
          resourceId: existing.id,
          encryptedLabel: existing.encryptedPayload,
          labelNonce: existing.nonce,
          deletedAt: now,
        },
      }),
    ]);

    await logAuditEvent({
      userId,
      action: 'CREDENTIAL_TRASHED',
      resourceType: 'CREDENTIAL',
      resourceId: existing.id,
      req,
    });

    res.json({ deleted: true, permanent: false });
  } catch (err) {
    next(err);
  }
});
