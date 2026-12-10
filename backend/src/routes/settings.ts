import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db/prisma.js';
import { requireAuth, SESSION_COOKIE_NAME } from '../middleware/auth.js';
import { HttpError } from '../middleware/errorHandler.js';
import { hashAccountPassword, verifyAccountPassword } from '../utils/crypto.js';
import { getStorageAdapter } from '../services/storage.js';
import { getStorageQuotaSnapshot } from '../services/quota.js';
import { logAuditEvent } from '../services/audit.js';

export const settingsRouter = Router();
settingsRouter.use(requireAuth);

settingsRouter.get('/', async (req, res, next) => {
  try {
    const userId = req.authUser!.id;
    const [user, sessions, auditLogs, vault, quotaSnapshot] = await Promise.all([
      prisma.user.findUniqueOrThrow({
        where: { id: userId },
        select: {
          id: true,
          fullName: true,
          email: true,
          phoneNumber: true,
          username: true,
          emailVerified: true,
          storageUsedBytes: true,
          autoLockMinutes: true,
          themePreference: true,
          createdAt: true,
        },
      }),
      prisma.session.findMany({
        where: { userId, expiresAt: { gt: new Date() } },
        orderBy: { lastActiveAt: 'desc' },
        select: {
          id: true,
          deviceName: true,
          ipAddress: true,
          rememberMe: true,
          lastActiveAt: true,
          createdAt: true,
          expiresAt: true,
        },
      }),
      prisma.auditLog.findMany({
        where: { userId },
        orderBy: { timestamp: 'desc' },
        take: 30,
      }),
      prisma.vault.findUnique({
        where: { userId },
        select: { keySetupComplete: true, encryptionVersion: true, updatedAt: true },
      }),
      getStorageQuotaSnapshot(userId),
    ]);

    res.json({
      profile: {
        ...user,
        storageUsedBytes: quotaSnapshot.userUsedBytes,
        quotaBytes: quotaSnapshot.userQuotaBytes,
        globalUsedBytes: quotaSnapshot.globalUsedBytes,
        globalBudgetBytes: quotaSnapshot.globalBudgetBytes,
        globalRemainingBytes: quotaSnapshot.globalRemainingBytes,
        billingProtectionActive: quotaSnapshot.billingProtectionActive,
        storageProvider: quotaSnapshot.storageProvider,
      },
      vault,
      sessions: sessions.map((s) => ({
        ...s,
        isCurrent: s.id === req.sessionId,
      })),
      auditLogs,
    });
  } catch (err) {
    next(err);
  }
});

settingsRouter.patch('/profile', async (req, res, next) => {
  try {
    const userId = req.authUser!.id;
    const data = z
      .object({
        fullName: z.string().trim().min(2).max(120).optional(),
        phoneNumber: z.string().trim().max(30).nullable().optional(),
        autoLockMinutes: z.number().int().min(1).max(240).optional(),
        themePreference: z
          .enum(['cyber-amber', 'deep-navy', 'emerald-shield', 'titanium-cyan', 'dark', 'midnight'])
          .optional(),
      })
      .parse(req.body);

    const updated = await prisma.user.update({
      where: { id: userId },
      data: {
        ...(data.fullName !== undefined ? { fullName: data.fullName } : {}),
        ...(data.phoneNumber !== undefined ? { phoneNumber: data.phoneNumber || null } : {}),
        ...(data.autoLockMinutes !== undefined ? { autoLockMinutes: data.autoLockMinutes } : {}),
        ...(data.themePreference !== undefined ? { themePreference: data.themePreference } : {}),
      },
      select: {
        id: true,
        fullName: true,
        email: true,
        phoneNumber: true,
        username: true,
        emailVerified: true,
        storageUsedBytes: true,
        autoLockMinutes: true,
        themePreference: true,
      },
    });

    await logAuditEvent({ userId, action: 'PROFILE_UPDATED', req });
    res.json({
      user: { ...updated, storageUsedBytes: Number(updated.storageUsedBytes) },
    });
  } catch (err) {
    next(err);
  }
});

settingsRouter.post('/change-password', async (req, res, next) => {
  try {
    const userId = req.authUser!.id;
    const data = z
      .object({
        currentPassword: z.string().min(1),
        newPassword: z
          .string()
          .min(10)
          .max(128)
          .regex(/[A-Z]/, 'Password must contain an uppercase letter')
          .regex(/[a-z]/, 'Password must contain a lowercase letter')
          .regex(/[0-9]/, 'Password must contain a number'),
        confirmPassword: z.string(),
      })
      .refine((d) => d.newPassword === d.confirmPassword, {
        message: 'Passwords do not match',
        path: ['confirmPassword'],
      })
      .parse(req.body);

    const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
    const valid = await verifyAccountPassword(user.passwordHash, data.currentPassword);
    if (!valid) {
      throw new HttpError(401, 'Current password is incorrect');
    }

    const newHash = await hashAccountPassword(data.newPassword);
    await prisma.$transaction([
      prisma.user.update({
        where: { id: userId },
        data: { passwordHash: newHash },
      }),
      // Revoke other sessions when account password changes
      prisma.session.deleteMany({
        where: { userId, id: { not: req.sessionId } },
      }),
    ]);

    await logAuditEvent({ userId, action: 'PASSWORD_CHANGED', req });
    res.json({ updated: true });
  } catch (err) {
    next(err);
  }
});

settingsRouter.delete('/sessions/:sessionId', async (req, res, next) => {
  try {
    const userId = req.authUser!.id;
    const targetId = req.params.sessionId;
    const session = await prisma.session.findFirst({ where: { id: targetId, userId } });
    if (!session) {
      throw new HttpError(404, 'Session not found');
    }
    await prisma.session.delete({ where: { id: session.id } });
    await logAuditEvent({ userId, action: 'SESSION_REVOKED', resourceId: session.id, req });
    res.json({ revoked: true });
  } catch (err) {
    next(err);
  }
});

settingsRouter.post('/sessions/revoke-others', async (req, res, next) => {
  try {
    const userId = req.authUser!.id;
    const result = await prisma.session.deleteMany({
      where: { userId, id: { not: req.sessionId } },
    });
    await logAuditEvent({ userId, action: 'OTHER_SESSIONS_REVOKED', req });
    res.json({ revokedCount: result.count });
  } catch (err) {
    next(err);
  }
});

settingsRouter.get('/export', async (req, res, next) => {
  try {
    const userId = req.authUser!.id;
    const [user, folders, documents, credentials, notes, personalInfo] = await Promise.all([
      prisma.user.findUniqueOrThrow({
        where: { id: userId },
        select: {
          id: true,
          fullName: true,
          email: true,
          phoneNumber: true,
          username: true,
          createdAt: true,
        },
      }),
      prisma.folder.findMany({ where: { userId, isDeleted: false } }),
      prisma.document.findMany({ where: { userId, isDeleted: false } }),
      prisma.credential.findMany({ where: { userId, isDeleted: false } }),
      prisma.secureNote.findMany({ where: { userId, isDeleted: false } }),
      prisma.personalInformation.findMany({ where: { userId, isDeleted: false } }),
    ]);

    await logAuditEvent({ userId, action: 'DATA_EXPORTED', req });
    res.json({
      exportedAt: new Date().toISOString(),
      user,
      folders,
      documents,
      credentials,
      notes,
      personalInfo,
    });
  } catch (err) {
    next(err);
  }
});

settingsRouter.delete('/account', async (req, res, next) => {
  try {
    const userId = req.authUser!.id;
    const { password } = z.object({ password: z.string().min(1) }).parse(req.body);

    const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
    const valid = await verifyAccountPassword(user.passwordHash, password);
    if (!valid) {
      throw new HttpError(401, 'Password verification failed');
    }

    const docs = await prisma.document.findMany({
      where: { userId },
      select: { storageKey: true },
    });
    const storage = getStorageAdapter();
    for (const d of docs) {
      await storage.deleteObject(d.storageKey).catch(() => undefined);
    }

    await prisma.user.delete({ where: { id: userId } });
    res.clearCookie(SESSION_COOKIE_NAME, { path: '/' });
    res.json({ deleted: true });
  } catch (err) {
    next(err);
  }
});
