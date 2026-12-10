import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db/prisma.js';
import { env } from '../config/env.js';
import {
  generateRandomToken,
  hashAccountPassword,
  sha256Hex,
  verifyAccountPassword,
} from '../utils/crypto.js';
import { requireAuth, SESSION_COOKIE_NAME } from '../middleware/auth.js';
import { issueCsrfToken } from '../middleware/csrf.js';
import { authRateLimiter } from '../middleware/rateLimit.js';
import { logAuditEvent } from '../services/audit.js';
import { HttpError } from '../middleware/errorHandler.js';

export const authRouter = Router();

const registerSchema = z
  .object({
    fullName: z.string().trim().min(2, 'Full name must be at least 2 characters').max(120),
    email: z.string().trim().email('Valid email is required').max(160),
    phoneNumber: z.string().trim().max(30).optional().or(z.literal('')),
    username: z
      .string()
      .trim()
      .min(3, 'Username must be at least 3 characters')
      .max(40)
      .regex(/^[a-zA-Z0-9._-]+$/, 'Username can only contain letters, numbers, dots, underscores, and hyphens'),
    password: z
      .string()
      .min(10, 'Password must be at least 10 characters')
      .max(128)
      .regex(/[A-Z]/, 'Password must contain an uppercase letter')
      .regex(/[a-z]/, 'Password must contain a lowercase letter')
      .regex(/[0-9]/, 'Password must contain a number'),
    confirmPassword: z.string(),
    acceptTerms: z.literal(true, {
      errorMap: () => ({ message: 'You must accept the Terms and Privacy Policy' }),
    }),
  })
  .refine((d) => d.password === d.confirmPassword, {
    message: 'Passwords do not match',
    path: ['confirmPassword'],
  });

const loginSchema = z.object({
  identifier: z.string().trim().min(1, 'Email or username is required').max(160),
  password: z.string().min(1, 'Password is required').max(128),
  rememberMe: z.boolean().optional().default(false),
});

function parseDeviceName(userAgent: string): string {
  const ua = userAgent.toLowerCase();
  const browser = ua.includes('edg/')
    ? 'Edge'
    : ua.includes('chrome/')
      ? 'Chrome'
      : ua.includes('firefox/')
        ? 'Firefox'
        : ua.includes('safari/')
          ? 'Safari'
          : 'Browser';
  const os = ua.includes('windows')
    ? 'Windows'
    : ua.includes('mac os')
      ? 'macOS'
      : ua.includes('linux')
        ? 'Linux'
        : ua.includes('android')
          ? 'Android'
          : ua.includes('iphone') || ua.includes('ipad')
            ? 'iOS'
            : 'Unknown OS';
  return `${browser} on ${os}`;
}

async function createUserSession(
  userId: string,
  rememberMe: boolean,
  req: import('express').Request,
  res: import('express').Response
) {
  const rawToken = generateRandomToken(32);
  const tokenHash = sha256Hex(rawToken);
  const ttlMs = rememberMe ? 30 * 24 * 60 * 60 * 1000 : 24 * 60 * 60 * 1000;
  const expiresAt = new Date(Date.now() + ttlMs);
  const userAgent = (req.headers['user-agent'] || 'Unknown').slice(0, 250);
  const ipAddress =
    req.headers['x-forwarded-for']?.toString().split(',')[0]?.trim() || req.ip || 'unknown';

  const session = await prisma.session.create({
    data: {
      userId,
      tokenHash,
      deviceName: parseDeviceName(userAgent),
      ipAddress,
      userAgent,
      rememberMe,
      expiresAt,
    },
  });

  res.cookie(SESSION_COOKIE_NAME, rawToken, {
    httpOnly: true,
    sameSite: 'lax',
    secure: env.isProd,
    path: '/',
    maxAge: ttlMs,
  });

  return session;
}

authRouter.get('/csrf', (req, res) => {
  const csrfToken = issueCsrfToken(req, res);
  res.json({ csrfToken });
});

authRouter.post('/register', authRateLimiter, async (req, res, next) => {
  try {
    const data = registerSchema.parse(req.body);
    const normalizedEmail = data.email.toLowerCase();
    const normalizedUsername = data.username.toLowerCase();

    const existing = await prisma.user.findFirst({
      where: {
        OR: [{ email: normalizedEmail }, { username: normalizedUsername }],
      },
      select: { email: true, username: true },
    });

    if (existing) {
      throw new HttpError(
        409,
        existing.email === normalizedEmail
          ? 'An account with this email already exists'
          : 'This username is already taken'
      );
    }

    const passwordHash = await hashAccountPassword(data.password);
    const rawVerifyToken = generateRandomToken(24);
    const hashedVerifyToken = sha256Hex(rawVerifyToken);

    const user = await prisma.user.create({
      data: {
        fullName: data.fullName,
        email: normalizedEmail,
        phoneNumber: data.phoneNumber || null,
        username: normalizedUsername,
        passwordHash,
        emailVerified: false,
        emailVerificationToken: hashedVerifyToken,
        emailVerificationExpires: new Date(Date.now() + 24 * 60 * 60 * 1000),
        vault: {
          create: {
            encryptionVersion: 1,
            keySetupComplete: false,
          },
        },
      },
      include: { vault: true },
    });

    await createUserSession(user.id, false, req, res);
    issueCsrfToken(req, res);
    await logAuditEvent({ userId: user.id, action: 'REGISTER', req });

    res.status(201).json({
      user: {
        id: user.id,
        fullName: user.fullName,
        email: user.email,
        username: user.username,
        phoneNumber: user.phoneNumber,
        emailVerified: user.emailVerified,
        storageUsedBytes: Number(user.storageUsedBytes),
        autoLockMinutes: user.autoLockMinutes,
        themePreference: user.themePreference,
      },
      vaultKeySetupComplete: user.vault?.keySetupComplete ?? false,
      ...(env.nodeEnv !== 'production' ? { devVerificationToken: rawVerifyToken } : {}),
    });
  } catch (err) {
    next(err);
  }
});

authRouter.post('/login', authRateLimiter, async (req, res, next) => {
  try {
    const data = loginSchema.parse(req.body);
    const identifier = data.identifier.toLowerCase();

    const user = await prisma.user.findFirst({
      where: {
        OR: [{ email: identifier }, { username: identifier }],
      },
      include: { vault: true },
    });

    if (!user) {
      throw new HttpError(401, 'Invalid credentials');
    }

    if (user.lockedUntil && user.lockedUntil.getTime() > Date.now()) {
      const waitSeconds = Math.ceil((user.lockedUntil.getTime() - Date.now()) / 1000);
      throw new HttpError(423, `Account temporarily locked due to failed attempts. Try again in ${waitSeconds}s.`);
    }

    const valid = await verifyAccountPassword(user.passwordHash, data.password);
    if (!valid) {
      const attempts = user.failedLoginAttempts + 1;
      const shouldLock = attempts >= 5;
      const lockMinutes = shouldLock ? Math.min(5 * Math.pow(2, attempts - 5), 60) : 0;
      const lockedUntil = shouldLock ? new Date(Date.now() + lockMinutes * 60 * 1000) : null;

      await prisma.user.update({
        where: { id: user.id },
        data: {
          failedLoginAttempts: attempts,
          lockedUntil,
        },
      });
      await logAuditEvent({
        userId: user.id,
        action: 'LOGIN_FAILED',
        metadata: { attempts },
        req,
      });
      throw new HttpError(401, 'Invalid credentials');
    }

    await prisma.user.update({
      where: { id: user.id },
      data: {
        failedLoginAttempts: 0,
        lockedUntil: null,
      },
    });

    await createUserSession(user.id, data.rememberMe, req, res);
    issueCsrfToken(req, res);
    await logAuditEvent({ userId: user.id, action: 'LOGIN_SUCCESS', req });

    res.json({
      user: {
        id: user.id,
        fullName: user.fullName,
        email: user.email,
        username: user.username,
        phoneNumber: user.phoneNumber,
        emailVerified: user.emailVerified,
        storageUsedBytes: Number(user.storageUsedBytes),
        autoLockMinutes: user.autoLockMinutes,
        themePreference: user.themePreference,
      },
      vaultKeySetupComplete: user.vault?.keySetupComplete ?? false,
    });
  } catch (err) {
    next(err);
  }
});

authRouter.post('/logout', requireAuth, async (req, res, next) => {
  try {
    if (req.sessionId) {
      await prisma.session.delete({ where: { id: req.sessionId } }).catch(() => undefined);
    }
    if (req.authUser) {
      await logAuditEvent({ userId: req.authUser.id, action: 'LOGOUT', req });
    }
    res.clearCookie(SESSION_COOKIE_NAME, { path: '/' });
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});

authRouter.get('/me', requireAuth, async (req, res, next) => {
  try {
    const vault = await prisma.vault.findUnique({
      where: { userId: req.authUser!.id },
      select: {
        id: true,
        encryptionVersion: true,
        keySetupComplete: true,
      },
    });

    res.json({
      user: req.authUser,
      vault: vault ?? { encryptionVersion: 1, keySetupComplete: false },
    });
  } catch (err) {
    next(err);
  }
});

authRouter.post('/verify-email', async (req, res, next) => {
  try {
    const { token } = z.object({ token: z.string().min(10) }).parse(req.body);
    const hashed = sha256Hex(token);

    const user = await prisma.user.findFirst({
      where: {
        emailVerificationToken: hashed,
        emailVerificationExpires: { gt: new Date() },
      },
    });

    if (!user) {
      throw new HttpError(400, 'Invalid or expired verification token');
    }

    await prisma.user.update({
      where: { id: user.id },
      data: {
        emailVerified: true,
        emailVerificationToken: null,
        emailVerificationExpires: null,
      },
    });

    await logAuditEvent({ userId: user.id, action: 'EMAIL_VERIFIED', req });
    res.json({ verified: true });
  } catch (err) {
    next(err);
  }
});

authRouter.post('/resend-verification', requireAuth, async (req, res, next) => {
  try {
    const rawVerifyToken = generateRandomToken(24);
    await prisma.user.update({
      where: { id: req.authUser!.id },
      data: {
        emailVerificationToken: sha256Hex(rawVerifyToken),
        emailVerificationExpires: new Date(Date.now() + 24 * 60 * 60 * 1000),
      },
    });
    res.json({
      sent: true,
      ...(env.nodeEnv !== 'production' ? { devVerificationToken: rawVerifyToken } : {}),
    });
  } catch (err) {
    next(err);
  }
});

authRouter.post('/forgot-password', authRateLimiter, async (req, res, next) => {
  try {
    const { email } = z.object({ email: z.string().trim().email() }).parse(req.body);
    const user = await prisma.user.findUnique({ where: { email: email.toLowerCase() } });

    let devResetToken: string | undefined;
    if (user) {
      const rawToken = generateRandomToken(24);
      await prisma.user.update({
        where: { id: user.id },
        data: {
          passwordResetToken: sha256Hex(rawToken),
          passwordResetExpires: new Date(Date.now() + 30 * 60 * 1000),
        },
      });
      await logAuditEvent({ userId: user.id, action: 'PASSWORD_RESET_REQUESTED', req });
      if (env.nodeEnv !== 'production') {
        devResetToken = rawToken;
      }
    }

    res.json({
      message: 'If an account matches that email, password reset instructions have been issued.',
      ...(devResetToken ? { devResetToken } : {}),
    });
  } catch (err) {
    next(err);
  }
});

authRouter.post('/reset-password', authRateLimiter, async (req, res, next) => {
  try {
    const data = z
      .object({
        token: z.string().min(10),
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

    const hashed = sha256Hex(data.token);
    const user = await prisma.user.findFirst({
      where: {
        passwordResetToken: hashed,
        passwordResetExpires: { gt: new Date() },
      },
    });

    if (!user) {
      throw new HttpError(400, 'Invalid or expired reset token');
    }

    const passwordHash = await hashAccountPassword(data.newPassword);
    await prisma.$transaction([
      prisma.user.update({
        where: { id: user.id },
        data: {
          passwordHash,
          passwordResetToken: null,
          passwordResetExpires: null,
          failedLoginAttempts: 0,
          lockedUntil: null,
        },
      }),
      prisma.session.deleteMany({ where: { userId: user.id } }),
    ]);

    await logAuditEvent({ userId: user.id, action: 'PASSWORD_RESET_COMPLETED', req });
    res.json({ reset: true });
  } catch (err) {
    next(err);
  }
});
