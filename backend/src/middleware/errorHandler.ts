import type { Request, Response, NextFunction } from 'express';
import { ZodError } from 'zod';
import { env } from '../config/env.js';

export class HttpError extends Error {
  statusCode: number;

  constructor(statusCode: number, message: string) {
    super(message);
    this.statusCode = statusCode;
  }
}

export function errorHandler(err: unknown, _req: Request, res: Response, _next: NextFunction): void {
  if (err instanceof ZodError) {
    res.status(400).json({
      error: 'Validation failed',
      details: err.errors.map((e) => ({
        field: e.path.join('.'),
        message: e.message,
      })),
    });
    return;
  }

  if (err instanceof HttpError) {
    res.status(err.statusCode).json({ error: err.message });
    return;
  }

  if ((err as { code?: string })?.code === 'LIMIT_FILE_SIZE') {
    res.status(413).json({ error: 'Uploaded file exceeds the maximum allowed size' });
    return;
  }

  const message =
    !env.isProd && err instanceof Error ? err.message : 'An unexpected internal error occurred';

  if (!env.isProd) {
    console.error('[VaultX API Error]', err);
  }

  res.status(500).json({ error: message });
}
