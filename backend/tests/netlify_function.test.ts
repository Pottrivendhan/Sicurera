import fs from 'node:fs/promises';
import path from 'node:path';
import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import type { Context } from '@netlify/functions';
import {
  PutObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  DeleteObjectCommand,
  type S3Client,
} from '@aws-sdk/client-s3';
import handler, { config as fnConfig } from '../../netlify/functions/api.js';
import { initDatabase, resetTestDatabase } from '../src/db/prisma.js';
import { CloudflareR2Provider, setStorageProvider } from '../src/services/storage.js';

const mockContext = { ip: '203.0.113.42' } as unknown as Context;

function extractCookies(res: Response): Record<string, string> {
  const map: Record<string, string> = {};
  const setCookies = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
  for (const raw of setCookies) {
    const [kv] = raw.split(';');
    const eqIdx = kv.indexOf('=');
    if (eqIdx > 0) {
      map[kv.slice(0, eqIdx).trim()] = kv.slice(eqIdx + 1).trim();
    }
  }
  return map;
}

function cookieHeader(cookies: Record<string, string>): string {
  return Object.entries(cookies)
    .filter(([, v]) => Boolean(v))
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');
}

describe('Netlify Functions /api/* Handler & Direct R2 Upload', () => {
  beforeAll(async () => {
    await initDatabase();
    await resetTestDatabase();
  });

  afterEach(() => {
    setStorageProvider(null);
  });

  afterAll(async () => {
    await fs.rm(path.resolve(process.cwd(), 'data/test-storage'), { recursive: true, force: true });
  });

  it('registers /api/* path and returns strict JSON with no-store headers on all endpoints', async () => {
    expect(fnConfig.path).toBe('/api/*');

    // 1. GET /api/health
    const healthRes = await handler(new Request('https://sicurera.netlify.app/api/health'), mockContext);
    expect(healthRes.status).toBe(200);
    expect(healthRes.headers.get('content-type')).toContain('application/json');
    expect(healthRes.headers.get('cache-control')).toContain('no-store');
    const healthJson = await healthRes.json();
    expect(healthJson).toMatchObject({
      success: true,
      service: 'SICURERA API',
      status: 'online',
    });

    // 2. GET /api/auth/me unauthenticated -> JSON 401 (never index.html)
    const unauthMe = await handler(new Request('https://sicurera.netlify.app/api/auth/me'), mockContext);
    expect(unauthMe.status).toBe(401);
    expect(unauthMe.headers.get('content-type')).toContain('application/json');
    expect(unauthMe.headers.get('cache-control')).toContain('no-store');
    const unauthBody = await unauthMe.json();
    expect(unauthBody.error).toBe('Authentication required');

    // 3. Unknown API route -> JSON 404 (never index.html)
    const notFoundRes = await handler(new Request('https://sicurera.netlify.app/api/unknown-route'), mockContext);
    expect(notFoundRes.status).toBe(404);
    expect(notFoundRes.headers.get('content-type')).toContain('application/json');

    // 4. GET /api/auth/csrf
    const csrfRes = await handler(new Request('https://sicurera.netlify.app/api/auth/csrf'), mockContext);
    expect(csrfRes.status).toBe(200);
    expect(csrfRes.headers.get('cache-control')).toContain('no-store');
    const csrfData = await csrfRes.json();
    const cookies = extractCookies(csrfRes);
    expect(cookies.vaultx_csrf).toBe(csrfData.csrfToken);

    // 5. POST /api/auth/register
    const regRes = await handler(
      new Request('https://sicurera.netlify.app/api/auth/register', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: cookieHeader(cookies),
          'X-CSRF-Token': cookies.vaultx_csrf,
        },
        body: JSON.stringify({
          fullName: 'Netlify User',
          email: 'netlify@sicurera.app',
          username: 'netlify_user',
          password: 'StrongPassword123!',
          confirmPassword: 'StrongPassword123!',
          acceptTerms: true,
        }),
      }),
      mockContext
    );
    expect(regRes.status).toBe(201);
    Object.assign(cookies, extractCookies(regRes));
    expect(cookies.vaultx_session).toBeTruthy();

    // 6. GET /api/auth/me authenticated -> JSON 200
    const authMe = await handler(
      new Request('https://sicurera.netlify.app/api/auth/me', {
        headers: { Cookie: cookieHeader(cookies) },
      }),
      mockContext
    );
    expect(authMe.status).toBe(200);
    const meJson = await authMe.json();
    expect(meJson.user.username).toBe('netlify_user');

    // 7. POST /api/auth/logout -> clears session
    const logoutRes = await handler(
      new Request('https://sicurera.netlify.app/api/auth/logout', {
        method: 'POST',
        headers: {
          Cookie: cookieHeader(cookies),
          'X-CSRF-Token': cookies.vaultx_csrf,
        },
      }),
      mockContext
    );
    expect(logoutRes.status).toBe(200);

    // Old session cookie should now be rejected
    const afterLogoutMe = await handler(
      new Request('https://sicurera.netlify.app/api/auth/me', {
        headers: { Cookie: cookieHeader(cookies) },
      }),
      mockContext
    );
    expect(afterLogoutMe.status).toBe(401);

    // 8. POST /api/auth/login with valid credentials & rememberMe
    const loginRes = await handler(
      new Request('https://sicurera.netlify.app/api/auth/login', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: `vaultx_csrf=${cookies.vaultx_csrf}`,
          'X-CSRF-Token': cookies.vaultx_csrf,
        },
        body: JSON.stringify({
          identifier: 'netlify_user',
          password: 'StrongPassword123!',
          rememberMe: true,
        }),
      }),
      mockContext
    );
    expect(loginRes.status).toBe(200);
    Object.assign(cookies, extractCookies(loginRes));

    // 9. POST /api/auth/forgot-password
    const forgotRes = await handler(
      new Request('https://sicurera.netlify.app/api/auth/forgot-password', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: cookieHeader(cookies),
          'X-CSRF-Token': cookies.vaultx_csrf,
        },
        body: JSON.stringify({ email: 'netlify@sicurera.app' }),
      }),
      mockContext
    );
    expect(forgotRes.status).toBe(200);
  });

  it('authorizes direct-to-R2 presigned upload and confirms metadata without sending binary through Netlify Function', async () => {
    const objects = new Map<string, Buffer>();
    const mockClient = {
      async send(cmd: unknown) {
        if (cmd instanceof PutObjectCommand) {
          objects.set(`${cmd.input.Bucket}/${cmd.input.Key}`, Buffer.from(cmd.input.Body as Uint8Array));
          return {};
        }
        if (cmd instanceof HeadObjectCommand) {
          if (!objects.has(`${cmd.input.Bucket}/${cmd.input.Key}`)) throw new Error('NotFound');
          return {};
        }
        if (cmd instanceof GetObjectCommand) {
          const data = objects.get(`${cmd.input.Bucket}/${cmd.input.Key}`);
          if (!data) throw new Error('NoSuchKey');
          return { Body: { async transformToByteArray() { return new Uint8Array(data); } } };
        }
        if (cmd instanceof DeleteObjectCommand) {
          objects.delete(`${cmd.input.Bucket}/${cmd.input.Key}`);
          return {};
        }
        return {};
      },
    } as unknown as S3Client;

    const r2 = new CloudflareR2Provider(
      {
        endpoint: 'https://test-acct.r2.cloudflarestorage.com',
        bucket: 'sicurera-private',
        accessKeyId: 'test_key_id',
        secretAccessKey: 'test_secret_key',
      },
      mockClient
    );
    // Stub presigned URL generation cleanly for unit test
    r2.createPresignedPutUrl = async (key: string) => `https://test-acct.r2.cloudflarestorage.com/sicurera-private/${key}?X-Amz-Signature=mock`;
    r2.createPresignedGetUrl = async (key: string) => `https://test-acct.r2.cloudflarestorage.com/sicurera-private/${key}?X-Amz-Signature=getmock`;
    setStorageProvider(r2);

    const csrfRes = await handler(new Request('https://sicurera.netlify.app/api/auth/csrf'), mockContext);
    const cookies = extractCookies(csrfRes);

    const loginRes = await handler(
      new Request('https://sicurera.netlify.app/api/auth/login', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: cookieHeader(cookies),
          'X-CSRF-Token': cookies.vaultx_csrf,
        },
        body: JSON.stringify({ identifier: 'netlify_user', password: 'StrongPassword123!' }),
      }),
      mockContext
    );
    expect(loginRes.status).toBe(200);
    Object.assign(cookies, extractCookies(loginRes));

    // Request short-lived upload authorization
    const authUpRes = await handler(
      new Request('https://sicurera.netlify.app/api/documents/upload-url', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: cookieHeader(cookies),
          'X-CSRF-Token': cookies.vaultx_csrf,
        },
        body: JSON.stringify({
          filename: 'certificate.pdf',
          mimeType: 'application/pdf',
          fileSize: 2048,
          folderId: null,
        }),
      }),
      mockContext
    );
    expect(authUpRes.status).toBe(200);
    const authUpJson = await authUpRes.json();
    expect(authUpJson.directUploadSupported).toBe(true);
    expect(authUpJson.uploadUrl).toContain('r2.cloudflarestorage.com');

    // Simulate direct browser-to-R2 encrypted PUT
    objects.set(`sicurera-private/${authUpJson.storageKey}`, Buffer.alloc(2048, 0xaa));

    // Confirm upload -> creates document row (encryptionVersion: 3) & updates quota
    const confirmRes = await handler(
      new Request('https://sicurera.netlify.app/api/documents/confirm-upload', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: cookieHeader(cookies),
          'X-CSRF-Token': cookies.vaultx_csrf,
        },
        body: JSON.stringify({
          uploadToken: authUpJson.uploadToken,
          encryptedMetadata: 'cipher_direct_r2_meta',
          metadataNonce: 'nonce_direct_r2',
          fileHash: 'a'.repeat(64),
          encryptionVersion: 3,
          searchTokens: ['tok_cert'],
        }),
      }),
      mockContext
    );
    expect(confirmRes.status).toBe(201);
    const confirmJson = await confirmRes.json();
    expect(confirmJson.document.encryptionVersion).toBe(3);
    expect(confirmJson.document.fileSize).toBe(2048);

    // Signed URL returns presigned R2 GET URL with clientEncrypted=true
    const signedGet = await handler(
      new Request(`https://sicurera.netlify.app/api/documents/${confirmJson.document.id}/signed-url`, {
        headers: { Cookie: cookieHeader(cookies) },
      }),
      mockContext
    );
    expect(signedGet.status).toBe(200);
    const signedJson = await signedGet.json();
    expect(signedJson.clientEncrypted).toBe(true);
    expect(signedJson.url).toContain('r2.cloudflarestorage.com');
  });
});
