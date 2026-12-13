import type { EncryptedEnvelope } from './cryptoTypes';
import { fromBase64, toArrayBuffer } from './keyDerivation';

export async function decryptWithAad(
  key: CryptoKey,
  cipherText: string,
  nonce: string,
  aadContext: string
): Promise<string> {
  const aadBytes = new TextEncoder().encode(aadContext);
  const plainBuf = await crypto.subtle.decrypt(
    {
      name: 'AES-GCM',
      iv: toArrayBuffer(fromBase64(nonce)),
      additionalData: toArrayBuffer(aadBytes),
    },
    key,
    toArrayBuffer(fromBase64(cipherText))
  );
  return new TextDecoder().decode(plainBuf);
}

export async function decryptRawString(
  key: CryptoKey,
  cipherText: string,
  nonce: string
): Promise<string> {
  const plainBuf = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: toArrayBuffer(fromBase64(nonce)) },
    key,
    toArrayBuffer(fromBase64(cipherText))
  );
  return new TextDecoder().decode(plainBuf);
}

function tryParseEnvelope(rawCipher: string): EncryptedEnvelope | null {
  if (!rawCipher.startsWith('{')) return null;
  try {
    const parsed = JSON.parse(rawCipher) as Partial<EncryptedEnvelope>;
    if (
      parsed.algorithm === 'AES-256-GCM' &&
      typeof parsed.version === 'number' &&
      typeof parsed.aad === 'string' &&
      typeof parsed.nonce === 'string' &&
      typeof parsed.ciphertext === 'string'
    ) {
      return parsed as EncryptedEnvelope;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Decrypts either a versioned v2 AES-256-GCM AAD envelope (using HKDF recordsKey)
 * or a legacy v1 base64 ciphertext (using raw VEK/DEK) for backward compatibility.
 */
export async function decryptRecordPayload<T>(
  keys: { recordsKey: CryptoKey; dek: CryptoKey },
  cipherText: string,
  nonce: string,
  expectedResourceType?: string
): Promise<T> {
  const envelope = tryParseEnvelope(cipherText);
  if (envelope) {
    if (expectedResourceType && !envelope.aad.startsWith(`sicurera:${expectedResourceType}:`)) {
      throw new Error('Ciphertext AAD resource type mismatch');
    }
    if (envelope.nonce !== nonce) {
      throw new Error('Ciphertext nonce mismatch');
    }
    const raw = await decryptWithAad(
      keys.recordsKey,
      envelope.ciphertext,
      envelope.nonce,
      envelope.aad
    );
    return JSON.parse(raw) as T;
  }

  // Legacy v1 compatibility path
  const rawLegacy = await decryptRawString(keys.dek, cipherText, nonce);
  return JSON.parse(rawLegacy) as T;
}
