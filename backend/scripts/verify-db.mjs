import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { PrismaClient } from '@prisma/client';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootEnvPath = path.resolve(__dirname, '../../.env');
const backendEnvPath = path.resolve(__dirname, '../.env');

if (fs.existsSync(rootEnvPath)) {
  dotenv.config({ path: rootEnvPath });
}
if (fs.existsSync(backendEnvPath)) {
  dotenv.config({ path: backendEnvPath });
}

const EXPECTED_TABLES = [
  'users',
  'sessions',
  'vaults',
  'folders',
  'documents',
  'credentials',
  'secure_notes',
  'personal_information',
  'favorites',
  'trash',
  'audit_logs',
];

function redactConnectionError(message) {
  return String(message || 'Unknown database error').replace(
    /postgres(?:ql)?:\/\/[^\s'"]+/gi,
    'postgresql://[REDACTED]'
  );
}

async function main() {
  const rawUrl = process.env.DATABASE_URL?.trim();

  if (!rawUrl) {
    console.error('CHECK_FAILED: DATABASE_URL is not set in local .env or environment.');
    console.error(`Expected local .env path: ${rootEnvPath}`);
    process.exit(1);
  }

  if (
    rawUrl.includes('YOUR_PROJECT_REF') ||
    rawUrl.includes('YOUR_PASSWORD') ||
    rawUrl.includes('PROJECT_REF:')
  ) {
    console.error('CHECK_FAILED: DATABASE_URL still contains placeholder values.');
    process.exit(1);
  }

  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    console.error('CHECK_FAILED: DATABASE_URL is not a valid URI (check URL-encoding of special password characters).');
    process.exit(1);
  }

  const port = parsed.port || '5432';
  const sslMode = parsed.searchParams.get('sslmode') || '(not set)';
  const pgbouncer = parsed.searchParams.get('pgbouncer') || '(not set)';
  const connectionLimit = parsed.searchParams.get('connection_limit') || '(prisma default)';
  const hasPassword = Boolean(parsed.password);
  const usePgliteEnv = process.env.USE_PGLITE ?? '(unset)';

  console.log('Configuration summary (secrets redacted):');
  console.log(`- Host: ${parsed.hostname}`);
  console.log(`- Port: ${port}`);
  console.log(`- Database: ${parsed.pathname.replace(/^\//, '') || 'postgres'}`);
  console.log(`- Password present: ${hasPassword ? 'yes' : 'no'}`);
  console.log(`- sslmode: ${sslMode}`);
  console.log(`- pgbouncer: ${pgbouncer}`);
  console.log(`- connection_limit: ${connectionLimit}`);
  console.log(`- Local USE_PGLITE setting: ${usePgliteEnv}`);

  if (!hasPassword) {
    console.error('CHECK_FAILED: DATABASE_URL has no password segment (:PASSWORD@).');
    process.exit(1);
  }

  if (port !== '5432' || sslMode !== 'require') {
    console.warn('WARNING: Option B expects port 5432 with sslmode=require.');
  }

  const prisma = new PrismaClient();
  try {
    const [info] = await prisma.$queryRawUnsafe(
      `SELECT current_database() AS db_name, version() AS pg_version;`
    );
    const tableRows = await prisma.$queryRawUnsafe(
      `SELECT tablename, rowsecurity
       FROM pg_tables
       WHERE schemaname = 'public'
       ORDER BY tablename ASC;`
    );

    const detectedMap = new Map(
      tableRows.map((row) => [String(row.tablename), Boolean(row.rowsecurity)])
    );
    const detectedExpected = EXPECTED_TABLES.filter((t) => detectedMap.has(t));
    const missingTables = EXPECTED_TABLES.filter((t) => !detectedMap.has(t));
    const rlsMissing = EXPECTED_TABLES.filter((t) => detectedMap.has(t) && !detectedMap.get(t));

    console.log('CONNECTION_OK: Successfully connected to PostgreSQL via Prisma (read-only check).');
    console.log(`- Connected database: ${info?.db_name}`);
    console.log(`- Server version: ${String(info?.pg_version || '').split(',')[0]}`);
    console.log(`- Detected SICURERA tables (${detectedExpected.length}/${EXPECTED_TABLES.length}): ${detectedExpected.join(', ')}`);

    if (missingTables.length > 0) {
      console.error(`MISSING_TABLES: ${missingTables.join(', ')}`);
      process.exitCode = 1;
    }
    if (rlsMissing.length > 0) {
      console.warn(`WARNING_RLS_DISABLED: ${rlsMissing.join(', ')}`);
    } else if (missingTables.length === 0) {
      console.log(`- RLS enabled on all ${EXPECTED_TABLES.length} tables: yes`);
    }
  } catch (err) {
    console.error(`CONNECTION_FAILED: ${redactConnectionError(err?.message)}`);
    process.exitCode = 1;
  } finally {
    await prisma.$disconnect();
  }
}

main();
