import type { KdfParams, VaultKeyStatus } from './cryptoTypes';
import {
  deriveWrappingKey,
  fromBase64,
  randomBytes,
  toArrayBuffer,
  toBase64,
  zeroize,
} from './keyDerivation';

export const RECOVERY_VERSION = 2;

export function generateRecoveryKeyString(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = randomBytes(24);
  let chars = '';
  for (let i = 0; i < bytes.length; i++) {
    chars += alphabet[bytes[i] % alphabet.length];
  }
  zeroize(bytes);
  const groups = chars.match(/.{1,4}/g) ?? [];
  return `SR-${groups.join('-')}`;
}

export function normalizeRecoveryInput(input: string): string {
  return input.trim().toUpperCase();
}

export async function wrapVekWithRecoveryKey(
  rawVek: Uint8Array,
  recoveryKey: string,
  params: KdfParams,
  keyVersion: number
): Promise<{ recoveryWrappedKey: string; recoveryNonce: string; recoverySalt: string }> {
  const recoverySalt = randomBytes(16);
  const recoveryNonce = randomBytes(12);
  const recoveryKek = await deriveWrappingKey(
    normalizeRecoveryInput(recoveryKey),
    recoverySalt,
    params
  );

  const aad = new TextEncoder().encode(`sicurera:recovery-wrap:v${RECOVERY_VERSION}:k${keyVersion}`);
  const wrappedBuf = await crypto.subtle.encrypt(
    {
      name: 'AES-GCM',
      iv: toArrayBuffer(recoveryNonce),
      additionalData: toArrayBuffer(aad),
    },
    recoveryKek,
    toArrayBuffer(rawVek)
  );

  return {
    recoveryWrappedKey: toBase64(new Uint8Array(wrappedBuf)),
    recoveryNonce: toBase64(recoveryNonce),
    recoverySalt: toBase64(recoverySalt),
  };
}

export async function unwrapVekWithRecoveryKey(
  recoveryKey: string,
  status: VaultKeyStatus
): Promise<Uint8Array> {
  if (!status.recoveryWrappedKey || !status.recoveryNonce || !status.recoverySalt || !status.kdfParams) {
    throw new Error('Recovery key metadata is unavailable');
  }

  const recoveryKek = await deriveWrappingKey(
    normalizeRecoveryInput(recoveryKey),
    fromBase64(status.recoverySalt),
    status.kdfParams
  );

  const iv = toArrayBuffer(fromBase64(status.recoveryNonce));
  const cipher = toArrayBuffer(fromBase64(status.recoveryWrappedKey));

  // v2 binds AAD; support v1 recovery keys created prior to AAD binding
  if ((status.recoveryVersion ?? 1) >= 2 || (status.kdfParams.version ?? 1) >= 2) {
    const aad = new TextEncoder().encode(
      `sicurera:recovery-wrap:v${status.recoveryVersion ?? 2}:k${status.encryptionVersion}`
    );
    const rawBuf = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv, additionalData: toArrayBuffer(aad) },
      recoveryKek,
      cipher
    );
    return new Uint8Array(rawBuf);
  }

  const legacyBuf = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, recoveryKek, cipher);
  return new Uint8Array(legacyBuf);
}
