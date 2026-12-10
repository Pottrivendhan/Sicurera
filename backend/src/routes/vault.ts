import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db/prisma.js';
import { requireAuth } from '../middleware/auth.js';
import { logAuditEvent } from '../services/audit.js';
import { HttpError } from '../middleware/errorHandler.js';

export const vaultRouter = Router();
vaultRouter.use(requireAuth);

const keyPayloadSchema = z.object({
  wrappedVaultKey: z.string().min(16).max(512),
  keyWrapNonce: z.string().min(8).max(128),
  kdfSalt: z.string().min(8).max(128),
  kdfParams: z.object({
    algorithm: z.literal('argon2id'),
    memorySize: z.number().int().min(16384).max(262144),
    iterations: z.number().int().min(1).max(10),
    parallelism: z.number().int().min(1).max(4),
  }),
  recoveryWrappedKey: z.string().min(16).max(512),
  recoveryNonce: z.string().min(8).max(128),
  recoverySalt: z.string().min(8).max(128),
  keyCheckCipher: z.string().min(16).max(512),
  keyCheckNonce: z.string().min(8).max(128),
});

vaultRouter.get('/status', async (req, res, next) => {
  try {
    let vault = await prisma.vault.findUnique({
      where: { userId: req.authUser!.id },
    });

    if (!vault) {
      vault = await prisma.vault.create({
        data: { userId: req.authUser!.id, encryptionVersion: 1, keySetupComplete: false },
      });
    }

    res.json({
      id: vault.id,
      encryptionVersion: vault.encryptionVersion,
      keySetupComplete: vault.keySetupComplete,
      wrappedVaultKey: vault.wrappedVaultKey,
      keyWrapNonce: vault.keyWrapNonce,
      kdfSalt: vault.kdfSalt,
      kdfParams: vault.kdfParams,
      recoveryWrappedKey: vault.recoveryWrappedKey,
      recoveryNonce: vault.recoveryNonce,
      recoverySalt: vault.recoverySalt,
      keyCheckCipher: vault.keyCheckCipher,
      keyCheckNonce: vault.keyCheckNonce,
    });
  } catch (err) {
    next(err);
  }
});

vaultRouter.post('/initialize', async (req, res, next) => {
  try {
    const data = keyPayloadSchema.parse(req.body);
    const existing = await prisma.vault.findUnique({
      where: { userId: req.authUser!.id },
    });

    if (existing?.keySetupComplete) {
      throw new HttpError(409, 'Vault encryption key is already initialized');
    }

    const updated = await prisma.vault.upsert({
      where: { userId: req.authUser!.id },
      update: {
        ...data,
        keySetupComplete: true,
        encryptionVersion: 1,
      },
      create: {
        userId: req.authUser!.id,
        ...data,
        keySetupComplete: true,
        encryptionVersion: 1,
      },
    });

    await logAuditEvent({ userId: req.authUser!.id, action: 'VAULT_KEY_INITIALIZED', req });
    res.status(201).json({
      keySetupComplete: updated.keySetupComplete,
      encryptionVersion: updated.encryptionVersion,
    });
  } catch (err) {
    next(err);
  }
});

vaultRouter.post('/change-master-key', async (req, res, next) => {
  try {
    const data = keyPayloadSchema.parse(req.body);
    const existing = await prisma.vault.findUnique({
      where: { userId: req.authUser!.id },
    });

    if (!existing) {
      throw new HttpError(404, 'Vault not found');
    }

    const updated = await prisma.vault.update({
      where: { userId: req.authUser!.id },
      data: {
        ...data,
        keySetupComplete: true,
        encryptionVersion: existing.encryptionVersion + 1,
      },
    });

    await logAuditEvent({ userId: req.authUser!.id, action: 'VAULT_KEY_CHANGED', req });
    res.json({
      keySetupComplete: updated.keySetupComplete,
      encryptionVersion: updated.encryptionVersion,
    });
  } catch (err) {
    next(err);
  }
});
