import type { Request, Response, NextFunction } from 'express';
import { prisma } from '../db/prisma.js';
import { sha256Hex } from '../utils/crypto.js';

export const SESSION_COOKIE_NAME = 'vaultx_session';

export interface AuthenticatedUser {
  id: string;
  email: string;
  username: string;
  fullName: string;
  phoneNumber: string | null;
  emailVerified: boolean;
  storageUsedBytes: number;
  autoLockMinutes: number;
  themePreference: string;
}

declare global {
  namespace Express {
    interface Request {
      authUser?: AuthenticatedUser;
      sessionId?: string;
    }
  }
}

export async function requireAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const rawToken = req.cookies?.[SESSION_COOKIE_NAME];
    if (!rawToken || typeof rawToken !== 'string') {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }

    const tokenHash = sha256Hex(rawToken);
    const session = await prisma.session.findUnique({
      where: { tokenHash },
      include: { user: true },
    });

    if (!session || session.expiresAt.getTime() <= Date.now()) {
      if (session) {
        await prisma.session.delete({ where: { id: session.id } }).catch(() => undefined);
      }
      res.clearCookie(SESSION_COOKIE_NAME, { path: '/' });
      res.status(401).json({ error: 'Session expired or invalid' });
      return;
    }

    // Throttle lastActiveAt updates to once per 60 seconds
    if (Date.now() - session.lastActiveAt.getTime() > 60_000) {
      await prisma.session
        .update({
          where: { id: session.id },
          data: { lastActiveAt: new Date() },
        })
        .catch(() => undefined);
    }

    req.sessionId = session.id;
    req.authUser = {
      id: session.user.id,
      email: session.user.email,
      username: session.user.username,
      fullName: session.user.fullName,
      phoneNumber: session.user.phoneNumber,
      emailVerified: session.user.emailVerified,
      storageUsedBytes: Number(session.user.storageUsedBytes),
      autoLockMinutes: session.user.autoLockMinutes,
      themePreference: session.user.themePreference,
    };

    next();
  } catch (err) {
    next(err);
  }
}
