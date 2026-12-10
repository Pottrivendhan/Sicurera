import fs from 'node:fs/promises';
import path from 'node:path';
import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import request from 'supertest';
import {
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
  HeadObjectCommand,
  type S3Client,
} from '@aws-sdk/client-s3';
import { createApp } from '../src/app.js';
import { initDatabase, resetTestDatabase } from '../src/db/prisma.js';
import { CloudflareR2Provider, setStorageProvider } from '../src/services/storage.js';

function createMockR2S3Client() {
  const objects = new Map<string, { body: Buffer; contentType?: string; metadata?: Record<string, string> }>();

  const mockClient = {
    async send(command: unknown) {
      if (command instanceof PutObjectCommand) {
        const input = command.input;
        objects.set(`${input.Bucket}/${input.Key}`, {
          body: Buffer.from(input.Body as Uint8Array),
          contentType: input.ContentType,
          metadata: input.Metadata,
        });
        return {};
      }
      if (command instanceof GetObjectCommand) {
        const input = command.input;
        const entry = objects.get(`${input.Bucket}/${input.Key}`);
        if (!entry) {
          throw new Error('NoSuchKey');
        }
        return {
          Body: {
            async transformToByteArray() {
              return new Uint8Array(entry.body);
            },
          },
        };
      }
      if (command instanceof DeleteObjectCommand) {
        const input = command.input;
        objects.delete(`${input.Bucket}/${input.Key}`);
        return {};
      }
      if (command instanceof HeadObjectCommand) {
        const input = command.input;
        if (!objects.has(`${input.Bucket}/${input.Key}`)) {
          throw new Error('NotFound');
        }
        return {};
      }
      throw new Error('Unsupported S3 command');
    },
  } as unknown as S3Client;

  return { mockClient, objects };
}

const app = createApp();

async function registerUser(user: {
  fullName: string;
  email: string;
  username: string;
  password: string;
}) {
  const agent = request.agent(app);
  const csrfRes = await agent.get('/api/auth/csrf');
  const csrfToken = csrfRes.body.csrfToken as string;

  const regRes = await agent
    .post('/api/auth/register')
    .set('X-CSRF-Token', csrfToken)
    .send({
      ...user,
      confirmPassword: user.password,
      acceptTerms: true,
    });
  expect(regRes.status).toBe(201);

  const csrfCookie = regRes.headers['set-cookie']
    ?.find((c: string) => c.startsWith('vaultx_csrf='))
    ?.split(';')[0]
    ?.split('=')[1];

  return { agent, csrf: csrfCookie || csrfToken, userId: regRes.body.user.id as string };
}

describe('Cloudflare R2 Storage, Quota & Billing Protection', () => {
  const originalEnv = {
    USER_STORAGE_QUOTA_BYTES: process.env.USER_STORAGE_QUOTA_BYTES,
    GLOBAL_STORAGE_BUDGET_BYTES: process.env.GLOBAL_STORAGE_BUDGET_BYTES,
    ALLOW_PAID_STORAGE: process.env.ALLOW_PAID_STORAGE,
  };

  beforeAll(async () => {
    await initDatabase();
    await resetTestDatabase();
  });

  afterEach(() => {
    setStorageProvider(null);
    process.env.USER_STORAGE_QUOTA_BYTES = originalEnv.USER_STORAGE_QUOTA_BYTES;
    process.env.GLOBAL_STORAGE_BUDGET_BYTES = originalEnv.GLOBAL_STORAGE_BUDGET_BYTES;
    process.env.ALLOW_PAID_STORAGE = originalEnv.ALLOW_PAID_STORAGE;
  });

  afterAll(async () => {
    await fs.rm(path.resolve(process.cwd(), 'data/test-storage'), { recursive: true, force: true });
  });

  it('rejects CloudflareR2Provider instantiation without required credentials', () => {
    expect(
      () =>
        new CloudflareR2Provider({
          endpoint: '',
          bucket: '',
          accessKeyId: '',
          secretAccessKey: '',
        })
    ).toThrow(/Cloudflare R2 is not configured/);
  });

  it('encrypts files with AES-256-GCM before R2 upload, enforces shared 10 GB billing protection, and isolates users', async () => {
    const { mockClient, objects } = createMockR2S3Client();
    const r2Provider = new CloudflareR2Provider(
      {
        endpoint: 'https://test-account.r2.cloudflarestorage.com',
        bucket: 'vaultx-private',
        accessKeyId: 'test_r2_key',
        secretAccessKey: 'test_r2_secret',
      },
      mockClient
    );
    setStorageProvider(r2Provider);

    // Configure strict test limits: 1000 bytes per user, 1200 bytes shared global budget
    process.env.USER_STORAGE_QUOTA_BYTES = '1000';
    process.env.GLOBAL_STORAGE_BUDGET_BYTES = '1200';
    process.env.ALLOW_PAID_STORAGE = 'false';

    const userA = await registerUser({
      fullName: 'R2 User A',
      email: 'r2a@vaultx.test',
      username: 'r2_user_a',
      password: 'Password123!',
    });

    const userB = await registerUser({
      fullName: 'R2 User B',
      email: 'r2b@vaultx.test',
      username: 'r2_user_b',
      password: 'Password456!',
    });

    // User A creates a folder and uploads an 800-byte PDF
    const folderRes = await userA.agent
      .post('/api/folders')
      .set('X-CSRF-Token', userA.csrf)
      .send({ folderName: 'Certificates' });
    expect(folderRes.status).toBe(201);
    const folderId = folderRes.body.folder.id as string;

    const secretMarker = 'CONFIDENTIAL_DEGREE_CERT_2026';
    const pdfPayloadA = Buffer.from(`%PDF-1.4\n${secretMarker}\n`.padEnd(800, 'X'));

    const uploadA = await userA.agent
      .post('/api/documents/upload')
      .set('X-CSRF-Token', userA.csrf)
      .field('folderId', folderId)
      .field('encryptedMetadata', 'cipher_meta_a_123456')
      .field('metadataNonce', 'nonce_meta_a_123456')
      .attach('files', pdfPayloadA, { filename: 'degree.pdf', contentType: 'application/pdf' });

    expect(uploadA.status).toBe(201);
    const docA = uploadA.body.documents[0];
    expect(docA.storageKey).toMatch(new RegExp(`^users/${userA.userId}/${folderId}/.*\\.pdf$`));

    // Verify stored R2 object is encrypted ciphertext (plaintext marker must NOT appear in R2)
    const r2Object = objects.get(`vaultx-private/${docA.storageKey}`);
    expect(r2Object).toBeDefined();
    expect(r2Object!.contentType).toBe('application/octet-stream');
    expect(r2Object!.metadata?.vaultx_encrypted).toBe('aes-256-gcm-v1');
    expect(r2Object!.body.toString('utf8')).not.toContain(secretMarker);

    // Verify overview reports R2 provider and global budget accurately
    const overviewA = await userA.agent.get('/api/workspace/overview');
    expect(overviewA.status).toBe(200);
    expect(overviewA.body.storage.storageProvider).toBe('r2');
    expect(overviewA.body.storage.usedBytes).toBe(800);
    expect(overviewA.body.storage.globalUsedBytes).toBe(800);
    expect(overviewA.body.storage.globalRemainingBytes).toBe(400);
    expect(overviewA.body.storage.billingProtectionActive).toBe(true);

    // User B tries to upload 600 bytes (fits User B's 1000-byte personal quota, but exceeds 400-byte global free budget!)
    const pdfPayloadB = Buffer.from('%PDF-1.4\nUSER_B_DOC\n'.padEnd(600, 'Y'));
    const blockedUploadB = await userB.agent
      .post('/api/documents/upload')
      .set('X-CSRF-Token', userB.csrf)
      .field('encryptedMetadata', 'cipher_meta_b_123456')
      .field('metadataNonce', 'nonce_meta_b_123456')
      .attach('files', pdfPayloadB, { filename: 'passport.pdf', contentType: 'application/pdf' });

    expect(blockedUploadB.status).toBe(413);
    expect(blockedUploadB.body.error).toMatch(/Global free-tier storage budget exceeded/i);
    expect(objects.size).toBe(1);

    // Cross-user isolation: User B cannot download User A's R2 file
    const forbiddenDownload = await userB.agent.get(`/api/documents/${docA.id}/download`);
    expect(forbiddenDownload.status).toBe(404);

    // User A can download and decrypt their R2 file
    const downloadA = await userA.agent.get(`/api/documents/${docA.id}/download`);
    expect(downloadA.status).toBe(200);
    expect(Buffer.from(downloadA.body).toString('utf8')).toContain(secretMarker);

    // User A permanently deletes their file -> frees R2 object & global budget
    const delA = await userA.agent
      .delete(`/api/documents/${docA.id}?permanent=true`)
      .set('X-CSRF-Token', userA.csrf);
    expect(delA.status).toBe(200);
    expect(objects.size).toBe(0);

    // Now User B's 600-byte upload succeeds!
    const successUploadB = await userB.agent
      .post('/api/documents/upload')
      .set('X-CSRF-Token', userB.csrf)
      .field('encryptedMetadata', 'cipher_meta_b_123456')
      .field('metadataNonce', 'nonce_meta_b_123456')
      .attach('files', pdfPayloadB, { filename: 'passport.pdf', contentType: 'application/pdf' });

    expect(successUploadB.status).toBe(201);
    expect(objects.size).toBe(1);
  });
});
