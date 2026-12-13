import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { EventEmitter } from 'node:events';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import pg from 'pg';
import type { PGlite as PGliteType } from '@electric-sql/pglite';
import { env } from '../config/env.js';

function resolveModuleDir(): string {
  if (typeof import.meta !== 'undefined' && typeof import.meta.url === 'string' && import.meta.url.length > 0) {
    return path.dirname(fileURLToPath(import.meta.url));
  }
  return path.resolve(process.cwd(), 'backend/src/db');
}

const moduleDir = resolveModuleDir();

function normalizePgliteRowValues(
  rows: unknown[][],
  fields: Array<{ name: string; dataTypeID: number }>
): unknown[][] {
  return rows.map((row) =>
    row.map((val, idx) => {
      if (val === null || val === undefined) return val;
      const oid = fields[idx]?.dataTypeID;
      if (val instanceof Date) {
        if (oid === 1114) {
          return new Date(
            Date.UTC(
              val.getFullYear(),
              val.getMonth(),
              val.getDate(),
              val.getHours(),
              val.getMinutes(),
              val.getSeconds(),
              val.getMilliseconds()
            )
          ).toISOString();
        }
        return val.toISOString();
      }
      if (typeof val === 'bigint') {
        return val.toString();
      }
      if (typeof val === 'object' && !Array.isArray(val) && (oid === 114 || oid === 3802)) {
        return JSON.stringify(val);
      }
      if (Array.isArray(val) && (oid === 114 || oid === 3802)) {
        return JSON.stringify(val);
      }
      return val;
    })
  );
}

class PGliteClientShim extends EventEmitter {
  private db: PGliteType;

  constructor(db: PGliteType) {
    super();
    this.db = db;
  }

  async query(queryConfig: string | { text: string; values?: unknown[]; rowMode?: string }, valuesArg?: unknown[]) {
    const text = typeof queryConfig === 'string' ? queryConfig : queryConfig.text;
    const values =
      typeof queryConfig === 'string'
        ? valuesArg ?? []
        : queryConfig.values ?? valuesArg ?? [];
    const rowMode = typeof queryConfig === 'string' ? undefined : queryConfig.rowMode;

    const mappedValues = values.map((v) => {
      if (v instanceof Date) return v.toISOString();
      return v;
    });

    const result = await this.db.query(text, mappedValues, {
      rowMode: rowMode === 'array' ? 'array' : 'object',
    });

    const fields = result.fields.map((f) => ({
      name: f.name,
      dataTypeID: f.dataTypeID,
    }));

    const rows =
      rowMode === 'array'
        ? normalizePgliteRowValues(result.rows as unknown[][], fields)
        : result.rows;

    return {
      fields,
      rows,
      rowCount: result.affectedRows ?? result.rows.length,
    };
  }

  release(_err?: unknown): void {
    // No-op for single-process PGlite client
  }
}

class PGlitePoolShim extends pg.Pool {
  private pglite: PGliteType;
  private clientShim: PGliteClientShim;
  private txChain: Promise<void> = Promise.resolve();

  constructor(pglite: PGliteType) {
    super({ max: 1 });
    this.pglite = pglite;
    this.clientShim = new PGliteClientShim(pglite);
  }

  // @ts-expect-error compatible query overload for PrismaPg
  async query(queryConfig: string | { text: string; values?: unknown[]; rowMode?: string }, valuesArg?: unknown[]) {
    return this.clientShim.query(queryConfig, valuesArg);
  }

  // @ts-expect-error compatible connect overload for PrismaPg
  async connect() {
    let releaseLock!: () => void;
    const prev = this.txChain;
    this.txChain = new Promise<void>((resolve) => {
      releaseLock = resolve;
    });
    await prev;

    const txClient = new PGliteClientShim(this.pglite);
    txClient.release = () => {
      releaseLock();
    };
    return txClient;
  }

  async end() {
    await this.pglite.close();
  }
}

let prismaInstance: PrismaClient | null = null;
let pgliteInstance: PGliteType | null = null;
let initPromise: Promise<void> | null = null;

function createPostgresPrismaClient(): PrismaClient {
  return new PrismaClient();
}

export const prisma = new Proxy({} as PrismaClient, {
  get(_target, prop) {
    if (!prismaInstance && !env.usePglite) {
      prismaInstance = createPostgresPrismaClient();
    }
    if (!prismaInstance) {
      throw new Error('Database not initialized. Call initDatabase() before querying in PGlite mode.');
    }
    const value = (prismaInstance as unknown as Record<string | symbol, unknown>)[prop];
    return typeof value === 'function' ? value.bind(prismaInstance) : value;
  },
});

export async function initDatabase(): Promise<void> {
  if (!env.usePglite) {
    if (!prismaInstance) {
      prismaInstance = createPostgresPrismaClient();
    }
    if (!initPromise) {
      initPromise = prismaInstance.$connect().catch((err) => {
        initPromise = null;
        throw err;
      });
    }
    await initPromise;
    return;
  }

  if (!initPromise) {
    initPromise = (async () => {
      const { PGlite } = await import('@electric-sql/pglite');
      const dataDir = process.env.PGLITE_MEMORY === 'true' ? undefined : env.pgliteDataDir;
      if (dataDir) {
        fsSync.mkdirSync(dataDir, { recursive: true });
      }
      pgliteInstance = new PGlite(dataDir);
      const pool = new PGlitePoolShim(pgliteInstance);
      const adapter = new PrismaPg(pool as unknown as pg.Pool);
      prismaInstance = new PrismaClient({ adapter });

      await pgliteInstance.waitReady;
      const check = await pgliteInstance.query<{ exists: boolean }>(
        `SELECT EXISTS (SELECT FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'users') AS exists;`
      );
      if (!check.rows[0]?.exists) {
        const sqlPath = path.resolve(moduleDir, '../../prisma/init.sql');
        const initSql = await fs.readFile(sqlPath, 'utf8');
        await pgliteInstance.exec(initSql);
      }
    })();
  }
  await initPromise;
}

export async function resetTestDatabase(): Promise<void> {
  if (pgliteInstance) {
    await pgliteInstance.exec(`
      TRUNCATE TABLE "audit_logs", "trash", "favorites", "personal_information", "secure_notes", "credentials", "documents", "folders", "vaults", "sessions", "users" CASCADE;
    `);
  }
}
