import crypto from 'node:crypto';
import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

function resolveModuleDir(): string {
  if (typeof import.meta !== 'undefined' && typeof import.meta.url === 'string' && import.meta.url.length > 0) {
    return path.dirname(fileURLToPath(import.meta.url));
  }
  return path.resolve(process.cwd(), 'backend/src/config');
}

const moduleDir = resolveModuleDir();
dotenv.config({ path: path.resolve(moduleDir, '../../../.env') });
dotenv.config();

const isProd =
  process.env.NODE_ENV === 'production' || process.env.CONTEXT === 'production';

function requireSecret(name: string, devFallback: string): string {
  const val = process.env[name];
  if (val && val.length >= 32) return val;
  if (isProd) {
    throw new Error(`Missing or weak required secret environment variable: ${name}`);
  }
  return devFallback;
}

const GB_BYTES = 1024 * 1024 * 1024;
const MB_BYTES = 1024 * 1024;

function resolveStorageDriver(): 'local' | 'r2' | 's3' {
  const raw = (process.env.STORAGE_DRIVER || '').toLowerCase().trim();
  if (raw === 'r2') return 'r2';
  if (raw === 's3') return 's3';
  if (raw === 'local') return 'local';
  if (process.env.R2_BUCKET_NAME && process.env.R2_ACCESS_KEY_ID && process.env.R2_SECRET_ACCESS_KEY) {
    return 'r2';
  }
  return 'local';
}

function resolveUsePglite(): boolean {
  if (process.env.USE_PGLITE === 'true') return true;
  if (process.env.USE_PGLITE === 'false') return false;
  if (process.env.NETLIFY === 'true' || process.env.AWS_LAMBDA_FUNCTION_NAME) {
    return false;
  }
  if (process.env.DATABASE_URL && !process.env.DATABASE_URL.includes('vaultx_secret@localhost')) {
    return false;
  }
  return true;
}

const r2AccountId = process.env.R2_ACCOUNT_ID || '';
const r2Endpoint =
  process.env.R2_ENDPOINT ||
  (r2AccountId ? `https://${r2AccountId}.r2.cloudflarestorage.com` : '');

const userQuotaBytes = process.env.USER_STORAGE_QUOTA_BYTES
  ? Number(process.env.USER_STORAGE_QUOTA_BYTES)
  : process.env.USER_STORAGE_QUOTA_MB
    ? Number(process.env.USER_STORAGE_QUOTA_MB) * MB_BYTES
    : Number(process.env.USER_STORAGE_QUOTA_GB || 10) * GB_BYTES;

const globalFreeBudgetBytes = process.env.GLOBAL_STORAGE_BUDGET_BYTES
  ? Number(process.env.GLOBAL_STORAGE_BUDGET_BYTES)
  : Number(process.env.GLOBAL_STORAGE_BUDGET_GB || 10) * GB_BYTES;

const defaultOrigins = [
  'http://localhost:5173',
  'https://sicurera.netlify.app',
  process.env.URL,
  process.env.DEPLOY_PRIME_URL,
  process.env.APP_URL,
].filter((v): v is string => Boolean(v));

const configuredOrigins = (process.env.CORS_ORIGIN || '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

function deriveSubSecret(master: string, label: string): string {
  return crypto.createHmac('sha256', master).update(label).digest('hex');
}

const sessionSecret = requireSecret(
  'SESSION_SECRET',
  'vaultx_dev_session_secret_do_not_use_in_production_64chars_minimum_01'
);

export const env = {
  nodeEnv: isProd ? 'production' : process.env.NODE_ENV || 'development',
  isProd,
  port: Number(process.env.PORT || 4000),
  appUrl: process.env.APP_URL || process.env.URL || 'http://localhost:5173',
  corsOrigins: Array.from(new Set([...defaultOrigins, ...configuredOrigins])),
  corsOrigin: process.env.CORS_ORIGIN || 'http://localhost:5173',
  usePglite: resolveUsePglite(),
  pgliteDataDir: path.resolve(process.cwd(), process.env.PGLITE_DATA_DIR || './data/pgdata'),
  databaseUrl: process.env.DATABASE_URL || 'postgresql://vaultx:vaultx_secret@localhost:5432/vaultx?schema=public',
  supabase: {
    url: process.env.SUPABASE_URL || '',
    anonKey: process.env.SUPABASE_ANON_KEY || '',
    serviceRoleKey: process.env.SUPABASE_SERVICE_ROLE_KEY || '',
  },
  sessionSecret,
  csrfSecret: process.env.CSRF_SECRET || deriveSubSecret(sessionSecret, 'sicurera-csrf'),
  fileEncryptionKeyHex:
    process.env.FILE_ENCRYPTION_KEY ||
    (isProd ? '' : '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'),
  signedUrlSecret: process.env.SIGNED_URL_SECRET || deriveSubSecret(sessionSecret, 'sicurera-signed-url'),
  blindIndexPepper: process.env.BLIND_INDEX_PEPPER || deriveSubSecret(sessionSecret, 'sicurera-blind-index'),
  storageDriver: resolveStorageDriver(),
  localStorageDir: path.resolve(process.cwd(), process.env.LOCAL_STORAGE_DIR || './data/storage'),
  r2: {
    accountId: r2AccountId,
    endpoint: r2Endpoint,
    bucket: process.env.R2_BUCKET_NAME || '',
    accessKeyId: process.env.R2_ACCESS_KEY_ID || '',
    secretAccessKey: process.env.R2_SECRET_ACCESS_KEY || '',
  },
  s3: {
    endpoint: process.env.S3_ENDPOINT || 'http://localhost:9000',
    region: process.env.S3_REGION || 'us-east-1',
    bucket: process.env.S3_BUCKET || 'vaultx-private',
    accessKey: process.env.S3_ACCESS_KEY || 'vaultx_minio',
    secretKey: process.env.S3_SECRET_KEY || 'vaultx_minio_secret',
    forcePathStyle: process.env.S3_FORCE_PATH_STYLE !== 'false',
  },
  maxFileSizeBytes: Number(process.env.MAX_FILE_SIZE_MB || 25) * MB_BYTES,
  userStorageQuotaBytes: userQuotaBytes,
  globalFreeBudgetBytes,
  allowPaidStorage: process.env.ALLOW_PAID_STORAGE === 'true',
};
