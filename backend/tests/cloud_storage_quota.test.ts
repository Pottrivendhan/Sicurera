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
    const zkCipherA = Buffer.concat([
      Buffer.from([0x56, 0x58, 0x33, 0x01]),
      Buffer.from('CLIENT_ENCRYPTED_AES_256_GCM_CIPHER_A'.padEnd(796, 'C')),
    ]);

    const uploadA = await userA.agent
      .post('/api/documents/upload')
      .set('X-CSRF-Token', userA.csrf)
      .field('clientEncrypted', 'true')
      .field('encryptionVersion', '3')
      .field('folderId', folderId)
      .field('encryptedMetadata', 'cipher_meta_a_123456')
      .field('metadataNonce', 'nonce_meta_a_123456')
      .attach('files', zkCipherA, { filename: 'degree.pdf', contentType: 'application/octet-stream' });

    expect(uploadA.status).toBe(201);
    const docA = uploadA.body.documents[0];
    expect(docA.storageKey).toMatch(new RegExp(`^users/${userA.userId}/${folderId}/.*\\.pdf$`));
    expect(docA.encryptionVersion).toBe(3);

    // Verify stored R2 object is zero-knowledge client ciphertext (no plaintext marker in R2)
    const r2Object = objects.get(`vaultx-private/${docA.storageKey}`);
    expect(r2Object).toBeDefined();
    expect(r2Object!.contentType).toBe('application/octet-stream');
    expect(r2Object!.metadata?.vaultx_encrypted).toBe('client-aes-256-gcm-zk');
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
    const zkCipherB = Buffer.concat([
      Buffer.from([0x56, 0x58, 0x33, 0x01]),
      Buffer.from('CLIENT_ENCRYPTED_AES_256_GCM_CIPHER_B'.padEnd(596, 'D')),
    ]);
    const blockedUploadB = await userB.agent
      .post('/api/documents/upload')
      .set('X-CSRF-Token', userB.csrf)
      .field('clientEncrypted', 'true')
      .field('encryptionVersion', '3')
      .field('encryptedMetadata', 'cipher_meta_b_123456')
      .field('metadataNonce', 'nonce_meta_b_123456')
      .attach('files', zkCipherB, { filename: 'passport.pdf', contentType: 'application/octet-stream' });

    expect(blockedUploadB.status).toBe(413);
    expect(blockedUploadB.body.error).toMatch(/Global free-tier storage budget exceeded/i);
    expect(objects.size).toBe(1);

    // Cross-user isolation: User B cannot download User A's R2 file
    const forbiddenDownload = await userB.agent.get(`/api/documents/${docA.id}/download`);
    expect(forbiddenDownload.status).toBe(404);

    // User A downloads their raw zero-knowledge ciphertext intact for local decryption
    const downloadA = await userA.agent.get(`/api/documents/${docA.id}/download`);
    expect(downloadA.status).toBe(200);
    expect(downloadA.headers['x-vault-client-encrypted']).toBe('1');
    expect(Buffer.from(downloadA.body)).toEqual(zkCipherA);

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
      .field('clientEncrypted', 'true')
      .field('encryptionVersion', '3')
      .field('encryptedMetadata', 'cipher_meta_b_123456')
      .field('metadataNonce', 'nonce_meta_b_123456')
      .attach('files', zkCipherB, { filename: 'passport.pdf', contentType: 'application/octet-stream' });

    expect(successUploadB.status).toBe(201);
    expect(objects.size).toBe(1);
  });
});
