import type { EncryptedEnvelope } from './cryptoTypes';
import { randomBytes, toArrayBuffer, toBase64 } from './keyDerivation';

export const RECORD_CIPHER_VERSION = 2;

export function buildRecordAad(resourceType: string, keyVersion: number, recordId?: string): string {
  return `sicurera:${resourceType}:v${RECORD_CIPHER_VERSION}:k${keyVersion}${recordId ? `:${recordId}` : ''}`;
}

export async function encryptWithAad(
  key: CryptoKey,
  plaintext: string,
  aadContext: string
): Promise<{ cipherText: string; nonce: string }> {
  const iv = randomBytes(12);
  const encoded = new TextEncoder().encode(plaintext);
  const aadBytes = new TextEncoder().encode(aadContext);

  const cipherBuf = await crypto.subtle.encrypt(
    {
      name: 'AES-GCM',
      iv: toArrayBuffer(iv),
      additionalData: toArrayBuffer(aadBytes),
    },
    key,
    toArrayBuffer(encoded)
  );

  return {
    cipherText: toBase64(new Uint8Array(cipherBuf)),
    nonce: toBase64(iv),
  };
}

export async function encryptRawString(
  key: CryptoKey,
  plaintext: string
): Promise<{ cipherText: string; nonce: string }> {
  const iv = randomBytes(12);
  const encoded = new TextEncoder().encode(plaintext);
  const cipherBuf = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: toArrayBuffer(iv) },
    key,
    toArrayBuffer(encoded)
  );
  return {
    cipherText: toBase64(new Uint8Array(cipherBuf)),
    nonce: toBase64(iv),
  };
}

export async function encryptRecordEnvelope<T>(
  key: CryptoKey,
  data: T,
  options: {
    resourceType: 'credential' | 'note' | 'personal-info' | 'document-meta' | 'key-check';
    keyVersion: number;
    recordId?: string;
  }
): Promise<{ cipherText: string; nonce: string }> {
  const aad = buildRecordAad(options.resourceType, options.keyVersion, options.recordId);
  const inner = await encryptWithAad(key, JSON.stringify(data), aad);

  const envelope: EncryptedEnvelope = {
    algorithm: 'AES-256-GCM',
    version: RECORD_CIPHER_VERSION,
    keyVersion: options.keyVersion,
    aad,
    nonce: inner.nonce,
    ciphertext: inner.cipherText,
  };

  return {
    cipherText: JSON.stringify(envelope),
    nonce: inner.nonce,
  };
}
