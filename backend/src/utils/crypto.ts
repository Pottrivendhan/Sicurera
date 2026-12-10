import crypto from 'node:crypto';
import argon2 from 'argon2';
import { env } from '../config/env.js';

export async function hashAccountPassword(password: string): Promise<string> {
  return argon2.hash(password, {
    type: argon2.argon2id,
    memoryCost: 65536, // 64 MiB
    timeCost: 3,
    parallelism: 1,
  });
}

export async function verifyAccountPassword(hash: string, password: string): Promise<boolean> {
  try {
    return await argon2.verify(hash, password);
  } catch {
    return false;
  }
}

export function generateRandomToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString('hex');
}

export function sha256Hex(value: string | Buffer): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

/**
 * Server-side AES-256-GCM envelope encryption for stored document blobs at rest.
 * Format: [1 byte version=1][12 bytes IV][16 bytes authTag][ciphertext]
 */
function getFileMasterKey(): Buffer {
  const hex = env.fileEncryptionKeyHex;
  if (/^[0-9a-fA-F]{64}$/.test(hex)) {
    return Buffer.from(hex, 'hex');
  }
  return crypto.createHash('sha256').update(hex).digest();
}

export function encryptBufferAtRest(plaintext: Buffer, aadContext: string): Buffer {
  const key = getFileMasterKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(aadContext, 'utf8'));
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([Buffer.from([1]), iv, tag, encrypted]);
}

export function decryptBufferAtRest(payload: Buffer, aadContext: string): Buffer {
  if (payload.length < 29) {
    throw new Error('Corrupted encrypted storage payload');
  }
  const version = payload[0];
  if (version !== 1) {
    throw new Error(`Unsupported storage encryption version: ${version}`);
  }
  const iv = payload.subarray(1, 13);
  const tag = payload.subarray(13, 29);
  const ciphertext = payload.subarray(29);
  const key = getFileMasterKey();
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAAD(Buffer.from(aadContext, 'utf8'));
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
}

export function createSignedDownloadToken(documentId: string, userId: string, ttlSeconds = 120): string {
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  const payload = Buffer.from(JSON.stringify({ documentId, userId, exp }), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', env.signedUrlSecret)
    .update(payload)
    .digest('base64url');
  return `${payload}.${sig}`;
}

export function verifySignedDownloadToken(token: string): { documentId: string; userId: string } | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', env.signedUrlSecret)
    .update(payload)
    .digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      documentId?: string;
      userId?: string;
      exp?: number;
    };
    if (!parsed.documentId || !parsed.userId || !parsed.exp) return null;
    if (Math.floor(Date.now() / 1000) > parsed.exp) return null;
    return { documentId: parsed.documentId, userId: parsed.userId };
  } catch {
    return null;
  }
}

export interface SignedUploadClaims {
  docId: string;
  userId: string;
  folderId: string | null;
  storageKey: string;
  mimeType: string;
  fileSize: number;
  exp: number;
}

export function createSignedUploadToken(
  claims: Omit<SignedUploadClaims, 'exp'>,
  ttlSeconds = 180
): string {
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  const payload = Buffer.from(JSON.stringify({ ...claims, exp }), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', env.signedUrlSecret)
    .update(`upload:${payload}`)
    .digest('base64url');
  return `${payload}.${sig}`;
}

export function verifySignedUploadToken(token: string): SignedUploadClaims | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', env.signedUrlSecret)
    .update(`upload:${payload}`)
    .digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as Partial<SignedUploadClaims>;
    if (!parsed.docId || !parsed.userId || !parsed.storageKey || !parsed.mimeType || !parsed.fileSize || !parsed.exp) {
      return null;
    }
    if (Math.floor(Date.now() / 1000) > parsed.exp) return null;
    return {
      docId: parsed.docId,
      userId: parsed.userId,
      folderId: parsed.folderId ?? null,
      storageKey: parsed.storageKey,
      mimeType: parsed.mimeType,
      fileSize: parsed.fileSize,
      exp: parsed.exp,
    };
  } catch {
    return null;
  }
}
