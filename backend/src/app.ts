import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import { env } from './config/env.js';
import { apiRateLimiter } from './middleware/rateLimit.js';
import { requireCsrf } from './middleware/csrf.js';
import { errorHandler } from './middleware/errorHandler.js';
import { authRouter } from './routes/auth.js';
import { vaultRouter } from './routes/vault.js';
import { foldersRouter } from './routes/folders.js';
import { documentsRouter } from './routes/documents.js';
import { credentialsRouter } from './routes/credentials.js';
import { notesRouter } from './routes/notes.js';
import { personalInfoRouter } from './routes/personalInfo.js';
import { workspaceRouter } from './routes/workspace.js';
import { settingsRouter } from './routes/settings.js';

export function createApp() {
  const app = express();

  app.set('trust proxy', 1);
  // Disable ETag so /api/auth/me and /api/auth/csrf never return stale 304 responses
  app.set('etag', false);

  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    })
  );

  app.use(
    cors({
      origin(origin, callback) {
        if (!origin) {
          callback(null, true);
          return;
        }
        if (env.corsOrigins.includes(origin) || origin.endsWith('.netlify.app')) {
          callback(null, true);
          return;
        }
        callback(null, false);
      },
      credentials: true,
    })
  );

  app.use(express.json({ limit: '2mb' }));
  app.use(cookieParser());

  // Prevent browser/CDN caching across all API & auth endpoints
  app.use('/api', (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    next();
  });

  app.use('/api', apiRateLimiter);
  app.use('/api', requireCsrf);

  app.get('/api/health', (_req, res) => {
    res.json({
      success: true,
      service: 'SICURERA API',
      status: 'online',
      timestamp: new Date().toISOString(),
    });
  });

  app.use('/api/auth', authRouter);
  app.use('/api/vault', vaultRouter);
  app.use('/api/folders', foldersRouter);
  app.use('/api/documents', documentsRouter);
  app.use('/api/credentials', credentialsRouter);
  app.use('/api/notes', notesRouter);
  app.use('/api/personal-info', personalInfoRouter);
  app.use('/api/workspace', workspaceRouter);
  app.use('/api/settings', settingsRouter);

  app.use((_req, res) => {
    res.status(404).json({ success: false, error: 'API endpoint not found' });
  });

  app.use(errorHandler);
  return app;
}
