import type { UnlockedVaultKeys, VaultKeyStatus, WrappedVaultPayload } from './cryptoTypes';
import {
  DEFAULT_KDF_PARAMS,
  deriveLegacyV1SearchKey,
  deriveSubkeysFromRawVek,
  deriveWrappingKey,
  fromBase64,
  randomBytes,
  toArrayBuffer,
  toBase64,
  zeroize,
} from './keyDerivation';
import { encryptWithAad } from './encryption';
import { decryptRawString, decryptWithAad } from './decryption';
import {
  generateRecoveryKeyString,
  RECOVERY_VERSION,
  unwrapVekWithRecoveryKey,
  wrapVekWithRecoveryKey,
} from './recovery';

const KEY_CHECK_PLAINTEXT = 'SICURERA_ZK_KEY_VALID_V2';
const LEGACY_KEY_CHECK_PLAINTEXT = 'VAULTX_KEY_VALID_V1';

async function buildWrappedBundle(
  rawVek: Uint8Array,
  recordsKey: CryptoKey,
  masterPassword: string,
  recoveryKey: string,
  keyVersion: number
): Promise<WrappedVaultPayload> {
  const kdfSalt = randomBytes(16);
  const keyWrapNonce = randomBytes(12);
  const kek = await deriveWrappingKey(masterPassword, kdfSalt, DEFAULT_KDF_PARAMS);

  const wrapAad = new TextEncoder().encode(`sicurera:vek-wrap:v2:k${keyVersion}`);
  const wrappedBuf = await crypto.subtle.encrypt(
    {
      name: 'AES-GCM',
      iv: toArrayBuffer(keyWrapNonce),
      additionalData: toArrayBuffer(wrapAad),
    },
    kek,
    toArrayBuffer(rawVek)
  );

  const recoveryWrapped = await wrapVekWithRecoveryKey(
    rawVek,
    recoveryKey,
    DEFAULT_KDF_PARAMS,
    keyVersion
  );

  const checkAad = `sicurera:key-check:v2:k${keyVersion}`;
  const checkEncrypted = await encryptWithAad(recordsKey, KEY_CHECK_PLAINTEXT, checkAad);

  return {
    wrappedVaultKey: toBase64(new Uint8Array(wrappedBuf)),
    keyWrapNonce: toBase64(keyWrapNonce),
    kdfSalt: toBase64(kdfSalt),
    kdfParams: DEFAULT_KDF_PARAMS,
    keyWrapAlgorithm: 'AES-256-GCM-AAD-V2',
    recoveryVersion: RECOVERY_VERSION,
    ...recoveryWrapped,
    keyCheckCipher: checkEncrypted.cipherText,
    keyCheckNonce: checkEncrypted.nonce,
  };
}

export async function createVaultKeyBundle(masterPassword: string): Promise<
  UnlockedVaultKeys & {
    recoveryKey: string;
    serverPayload: WrappedVaultPayload;
  }
> {
  const rawVek = randomBytes(32);
  const recoveryKey = generateRecoveryKeyString();

  try {
    const subkeys = await deriveSubkeysFromRawVek(rawVek);
    const serverPayload = await buildWrappedBundle(
      rawVek,
      subkeys.recordsKey,
      masterPassword,
      recoveryKey,
      1
    );
    return {
      ...subkeys,
      keyVersion: 1,
      dek: subkeys.vek,
      recoveryKey,
      serverPayload,
    };
  } finally {
    zeroize(rawVek);
  }
}

async function verifyAndBuildUnlockedKeys(
  rawVek: Uint8Array,
  status: VaultKeyStatus
): Promise<UnlockedVaultKeys> {
  const isV2 = (status.kdfParams?.version ?? 1) >= 2 || status.keyWrapAlgorithm === 'AES-256-GCM-AAD-V2';

  if (isV2) {
    const subkeys = await deriveSubkeysFromRawVek(rawVek);
    if (status.keyCheckCipher && status.keyCheckNonce) {
      const checkAad = `sicurera:key-check:v2:k${status.encryptionVersion}`;
      const check = await decryptWithAad(
        subkeys.recordsKey,
        status.keyCheckCipher,
        status.keyCheckNonce,
        checkAad
      );
      if (check !== KEY_CHECK_PLAINTEXT) {
        throw new Error('Vault key verification failed');
      }
    }
    return {
      ...subkeys,
      keyVersion: status.encryptionVersion,
      dek: subkeys.vek,
    };
  }

  // Legacy v1 vault support (still derives v2 subkeys for new v2+ records while retaining raw vek as dek)
  const subkeys = await deriveSubkeysFromRawVek(rawVek);
  const legacySearchKey = await deriveLegacyV1SearchKey(rawVek);
  if (status.keyCheckCipher && status.keyCheckNonce) {
    const check = await decryptRawString(subkeys.vek, status.keyCheckCipher, status.keyCheckNonce);
    if (check !== LEGACY_KEY_CHECK_PLAINTEXT && check !== KEY_CHECK_PLAINTEXT) {
      throw new Error('Legacy vault key verification failed');
    }
  }
  return {
    vek: subkeys.vek,
    recordsKey: subkeys.recordsKey,
    filesKey: subkeys.filesKey,
    searchKey: legacySearchKey,
    keyVersion: status.encryptionVersion,
    dek: subkeys.vek,
  };
}

export async function unlockWithMasterPassword(
  masterPassword: string,
  status: VaultKeyStatus
): Promise<UnlockedVaultKeys> {
  if (!status.wrappedVaultKey || !status.keyWrapNonce || !status.kdfSalt || !status.kdfParams) {
    throw new Error('Vault key metadata is incomplete');
  }

  const kek = await deriveWrappingKey(masterPassword, fromBase64(status.kdfSalt), status.kdfParams);
  const iv = toArrayBuffer(fromBase64(status.keyWrapNonce));
  const cipher = toArrayBuffer(fromBase64(status.wrappedVaultKey));
  const isV2 = (status.kdfParams.version ?? 1) >= 2 || status.keyWrapAlgorithm === 'AES-256-GCM-AAD-V2';

  let rawVek: Uint8Array;
  if (isV2) {
    const wrapAad = new TextEncoder().encode(`sicurera:vek-wrap:v2:k${status.encryptionVersion}`);
    const plainBuf = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv, additionalData: toArrayBuffer(wrapAad) },
      kek,
      cipher
    );
    rawVek = new Uint8Array(plainBuf);
  } else {
    const plainBuf = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, kek, cipher);
    rawVek = new Uint8Array(plainBuf);
  }

  try {
    return await verifyAndBuildUnlockedKeys(rawVek, status);
  } finally {
    zeroize(rawVek);
  }
}

export async function unlockWithRecoveryKey(
  recoveryKey: string,
  status: VaultKeyStatus
): Promise<UnlockedVaultKeys> {
  const rawVek = await unwrapVekWithRecoveryKey(recoveryKey, status);
  try {
    return await verifyAndBuildUnlockedKeys(rawVek, status);
  } finally {
    zeroize(rawVek);
  }
}

export async function rewrapVaultKey(
  vek: CryptoKey,
  newMasterPassword: string,
  nextKeyVersion: number
): Promise<{ recoveryKey: string; serverPayload: WrappedVaultPayload }> {
  const rawBuf = await crypto.subtle.exportKey('raw', vek);
  const rawVek = new Uint8Array(rawBuf);
  const recoveryKey = generateRecoveryKeyString();

  try {
    const subkeys = await deriveSubkeysFromRawVek(rawVek);
    const serverPayload = await buildWrappedBundle(
      rawVek,
      subkeys.recordsKey,
      newMasterPassword,
      recoveryKey,
      nextKeyVersion
    );
    return { recoveryKey, serverPayload };
  } finally {
    zeroize(rawVek);
  }
}
