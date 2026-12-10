import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import { env } from '../config/env.js';
import { generateRandomToken } from '../utils/crypto.js';

export const CSRF_COOKIE_NAME = 'vaultx_csrf';

export function issueCsrfToken(_req: Request, res: Response): string {
  const token = generateRandomToken(24);
  res.cookie(CSRF_COOKIE_NAME, token, {
    httpOnly: false,
    sameSite: 'lax',
    secure: env.isProd,
    path: '/',
    maxAge: 7 * 24 * 60 * 60 * 1000,
  });
  return token;
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export function requireCsrf(req: Request, res: Response, next: NextFunction): void {
  if (SAFE_METHODS.has(req.method)) {
    next();
    return;
  }

  // Allow initial unauthenticated auth bootstrap if desired? No — frontend fetches /api/auth/csrf first,
  // or if cookie is already issued, verify double-submit token!
  const cookieToken = req.cookies?.[CSRF_COOKIE_NAME];
  const headerToken = req.headers['x-csrf-token'];

  if (
    !cookieToken ||
    typeof cookieToken !== 'string' ||
    !headerToken ||
    typeof headerToken !== 'string'
  ) {
    res.status(403).json({ error: 'Invalid or missing CSRF token' });
    return;
  }

  const cookieBuf = Buffer.from(cookieToken);
  const headerBuf = Buffer.from(headerToken);
  if (cookieBuf.length !== headerBuf.length || !crypto.timingSafeEqual(cookieBuf, headerBuf)) {
    res.status(403).json({ error: 'CSRF token mismatch' });
    return;
  }

  next();
}
