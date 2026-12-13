export {
  DEFAULT_KDF_PARAMS,
  type KdfParams,
  type VaultKeyStatus,
  type UnlockedVaultKeys,
  type EncryptedEnvelope,
  type WrappedVaultPayload,
  createVaultKeyBundle,
  unlockWithMasterPassword,
  unlockWithRecoveryKey,
  rewrapVaultKey,
  generateRecoveryKeyString,
  buildBlindSearchTokens,
  buildQueryBlindTokens,
  encryptFileChunked,
  decryptFilePayload,
  encryptRecordEnvelope,
  decryptRecordPayload,
} from '../security';

import { encryptRecordEnvelope, decryptRecordPayload, encryptRawString, decryptRawString } from '../security';

/**
 * Compatibility helpers for pages migrating incrementally to envelope AAD encryption.
 * Accepts either UnlockedVaultKeys or a CryptoKey directly (test compatibility).
 */
export async function encryptJson<T>(
  keyOrKeys: CryptoKey | { recordsKey: CryptoKey; keyVersion: number },
  data: T,
  resourceType: 'credential' | 'note' | 'personal-info' | 'document-meta' = 'credential',
  recordId?: string
): Promise<{ cipherText: string; nonce: string }> {
  if ('recordsKey' in keyOrKeys) {
    return encryptRecordEnvelope(keyOrKeys.recordsKey, data, {
      resourceType,
      keyVersion: keyOrKeys.keyVersion,
      recordId,
    });
  }
  return encryptRawString(keyOrKeys, JSON.stringify(data));
}

export async function decryptJson<T>(
  keyOrKeys: CryptoKey | { recordsKey: CryptoKey; dek: CryptoKey },
  cipherText: string,
  nonce: string,
  expectedResourceType?: string
): Promise<T> {
  if ('recordsKey' in keyOrKeys) {
    return decryptRecordPayload<T>(keyOrKeys, cipherText, nonce, expectedResourceType);
  }
  const raw = await decryptRawString(keyOrKeys, cipherText, nonce);
  return JSON.parse(raw) as T;
}

export async function sha256HexBuffer(buffer: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', buffer);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}
