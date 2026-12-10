import { argon2id } from 'hash-wasm';

const KEY_CHECK_PLAINTEXT = 'VAULTX_KEY_VALID_V1';

export const DEFAULT_KDF_PARAMS = {
  algorithm: 'argon2id' as const,
  memorySize: 65536, // 64 MiB
  iterations: 3,
  parallelism: 1,
};

export interface KdfParams {
  algorithm: 'argon2id';
  memorySize: number;
  iterations: number;
  parallelism: number;
}

export interface VaultKeyStatus {
  id?: string;
  encryptionVersion: number;
  keySetupComplete: boolean;
  wrappedVaultKey: string | null;
  keyWrapNonce: string | null;
  kdfSalt: string | null;
  kdfParams: KdfParams | null;
  recoveryWrappedKey: string | null;
  recoveryNonce: string | null;
  recoverySalt: string | null;
  keyCheckCipher: string | null;
  keyCheckNonce: string | null;
}

export interface UnlockedVaultKeys {
  dek: CryptoKey;
  searchKey: CryptoKey;
}

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function fromBase64(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function randomBytes(length: number): Uint8Array {
  const arr = new Uint8Array(length);
  crypto.getRandomValues(arr);
  return arr;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

async function deriveKekFromSecret(
  secret: string,
  saltBytes: Uint8Array,
  params: KdfParams
): Promise<CryptoKey> {
  const derivedHex = await argon2id({
    password: secret,
    salt: saltBytes,
    parallelism: params.parallelism,
    iterations: params.iterations,
    memorySize: params.memorySize,
    hashLength: 32,
    outputType: 'binary',
  });

  return crypto.subtle.importKey('raw', toArrayBuffer(derivedHex), { name: 'AES-GCM' }, false, [
    'encrypt',
    'decrypt',
  ]);
}

async function importRawDek(rawDek: Uint8Array): Promise<UnlockedVaultKeys> {
  const dek = await crypto.subtle.importKey('raw', toArrayBuffer(rawDek), { name: 'AES-GCM' }, true, [
    'encrypt',
    'decrypt',
  ]);
  // Derive a separate deterministic search-index HMAC key from raw DEK via SHA-256 domain separation
  const domainInput = new Uint8Array(rawDek.length + 13);
  domainInput.set(rawDek, 0);
  domainInput.set(new TextEncoder().encode('VAULTX_SEARCH'), rawDek.length);
  const searchKeyRaw = await crypto.subtle.digest('SHA-256', toArrayBuffer(domainInput));
  const searchKey = await crypto.subtle.importKey(
    'raw',
    searchKeyRaw,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  return { dek, searchKey };
}

export function generateRecoveryKeyString(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = randomBytes(24);
  let chars = '';
  for (let i = 0; i < bytes.length; i++) {
    chars += alphabet[bytes[i] % alphabet.length];
  }
  const groups = chars.match(/.{1,4}/g) ?? [];
  return `VX-${groups.join('-')}`;
}

export async function createVaultKeyBundle(masterPassword: string) {
  const rawDek = randomBytes(32);
  const recoveryKey = generateRecoveryKeyString();
  const keys = await importRawDek(rawDek);
  const serverPayload = await buildWrappedKeyPayload(rawDek, keys.dek, masterPassword, recoveryKey);
  rawDek.fill(0);
  return { ...keys, recoveryKey, serverPayload };
}

async function buildWrappedKeyPayload(
  rawDek: Uint8Array,
  dek: CryptoKey,
  masterPassword: string,
  recoveryKey: string
) {
  const kdfSalt = randomBytes(16);
  const recoverySalt = randomBytes(16);
  const keyWrapNonce = randomBytes(12);
  const recoveryNonce = randomBytes(12);

  const kek = await deriveKekFromSecret(masterPassword, kdfSalt, DEFAULT_KDF_PARAMS);
  const recoveryKek = await deriveKekFromSecret(
    recoveryKey.trim().toUpperCase(),
    recoverySalt,
    DEFAULT_KDF_PARAMS
  );

  const wrappedBuf = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: toArrayBuffer(keyWrapNonce) },
    kek,
    toArrayBuffer(rawDek)
  );
  const recoveryWrappedBuf = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: toArrayBuffer(recoveryNonce) },
    recoveryKek,
    toArrayBuffer(rawDek)
  );

  const checkEncrypted = await encryptString(dek, KEY_CHECK_PLAINTEXT);

  return {
    wrappedVaultKey: toBase64(new Uint8Array(wrappedBuf)),
    keyWrapNonce: toBase64(keyWrapNonce),
    kdfSalt: toBase64(kdfSalt),
    kdfParams: DEFAULT_KDF_PARAMS,
    recoveryWrappedKey: toBase64(new Uint8Array(recoveryWrappedBuf)),
    recoveryNonce: toBase64(recoveryNonce),
    recoverySalt: toBase64(recoverySalt),
    keyCheckCipher: checkEncrypted.cipherText,
    keyCheckNonce: checkEncrypted.nonce,
  };
}

export async function rewrapVaultKey(dek: CryptoKey, newMasterPassword: string) {
  const rawBuf = await crypto.subtle.exportKey('raw', dek);
  const rawDek = new Uint8Array(rawBuf);
  const recoveryKey = generateRecoveryKeyString();
  const serverPayload = await buildWrappedKeyPayload(rawDek, dek, newMasterPassword, recoveryKey);
  rawDek.fill(0);
  return { recoveryKey, serverPayload };
}

export async function unlockWithMasterPassword(
  masterPassword: string,
  status: VaultKeyStatus
): Promise<UnlockedVaultKeys> {
  if (!status.wrappedVaultKey || !status.keyWrapNonce || !status.kdfSalt || !status.kdfParams) {
    throw new Error('Vault key metadata is incomplete');
  }
  const kek = await deriveKekFromSecret(masterPassword, fromBase64(status.kdfSalt), status.kdfParams);
  const rawBuf = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: toArrayBuffer(fromBase64(status.keyWrapNonce)) },
    kek,
    toArrayBuffer(fromBase64(status.wrappedVaultKey))
  );
  const rawDek = new Uint8Array(rawBuf);
  const keys = await importRawDek(rawDek);
  rawDek.fill(0);

  if (status.keyCheckCipher && status.keyCheckNonce) {
    const check = await decryptString(keys.dek, status.keyCheckCipher, status.keyCheckNonce);
    if (check !== KEY_CHECK_PLAINTEXT) {
      throw new Error('Master password verification failed');
    }
  }
  return keys;
}

export async function unlockWithRecoveryKey(
  recoveryKey: string,
  status: VaultKeyStatus
): Promise<UnlockedVaultKeys> {
  if (!status.recoveryWrappedKey || !status.recoveryNonce || !status.recoverySalt || !status.kdfParams) {
    throw new Error('Recovery key metadata is unavailable');
  }
  const recoveryKek = await deriveKekFromSecret(
    recoveryKey.trim().toUpperCase(),
    fromBase64(status.recoverySalt),
    status.kdfParams
  );
  const rawBuf = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: toArrayBuffer(fromBase64(status.recoveryNonce)) },
    recoveryKek,
    toArrayBuffer(fromBase64(status.recoveryWrappedKey))
  );
  const rawDek = new Uint8Array(rawBuf);
  const keys = await importRawDek(rawDek);
  rawDek.fill(0);

  if (status.keyCheckCipher && status.keyCheckNonce) {
    const check = await decryptString(keys.dek, status.keyCheckCipher, status.keyCheckNonce);
    if (check !== KEY_CHECK_PLAINTEXT) {
      throw new Error('Recovery key verification failed');
    }
  }
  return keys;
}

export async function encryptString(
  dek: CryptoKey,
  plaintext: string
): Promise<{ cipherText: string; nonce: string }> {
  const iv = randomBytes(12);
  const encoded = new TextEncoder().encode(plaintext);
  const cipherBuf = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: toArrayBuffer(iv) },
    dek,
    toArrayBuffer(encoded)
  );
  return {
    cipherText: toBase64(new Uint8Array(cipherBuf)),
    nonce: toBase64(iv),
  };
}

export async function decryptString(
  dek: CryptoKey,
  cipherText: string,
  nonce: string
): Promise<string> {
  const plainBuf = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: toArrayBuffer(fromBase64(nonce)) },
    dek,
    toArrayBuffer(fromBase64(cipherText))
  );
  return new TextDecoder().decode(plainBuf);
}

export async function encryptJson<T>(
  dek: CryptoKey,
  data: T
): Promise<{ cipherText: string; nonce: string }> {
  return encryptString(dek, JSON.stringify(data));
}

export async function decryptJson<T>(
  dek: CryptoKey,
  cipherText: string,
  nonce: string
): Promise<T> {
  const raw = await decryptString(dek, cipherText, nonce);
  return JSON.parse(raw) as T;
}

export async function encryptFileBytes(dek: CryptoKey, plaintext: ArrayBuffer): Promise<Uint8Array> {
  const iv = randomBytes(12);
  const cipherBuf = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: toArrayBuffer(iv) },
    dek,
    plaintext
  );
  const out = new Uint8Array(12 + cipherBuf.byteLength);
  out.set(iv, 0);
  out.set(new Uint8Array(cipherBuf), 12);
  return out;
}

export async function decryptFileBytes(dek: CryptoKey, payload: ArrayBuffer): Promise<ArrayBuffer> {
  const bytes = new Uint8Array(payload);
  if (bytes.length < 28) {
    throw new Error('Encrypted file payload is corrupted');
  }
  const iv = bytes.slice(0, 12);
  const ciphertext = bytes.slice(12);
  return crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: toArrayBuffer(iv) },
    dek,
    toArrayBuffer(ciphertext)
  );
}

export async function sha256HexBuffer(buffer: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', buffer);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function extractNormalizedTerms(inputs: Array<string | undefined | null>): string[] {
  const set = new Set<string>();
  for (const input of inputs) {
    if (!input) continue;
    const cleaned = input.toLowerCase().replace(/[^a-z0-9._-]+/g, ' ').trim();
    if (!cleaned) continue;
    for (const word of cleaned.split(/\s+/)) {
      if (word.length >= 2) {
        set.add(word);
        // Add prefix tokens (3..8 chars) so prefix searches match privacy-preserving blind indexes
        for (let len = 3; len <= Math.min(8, word.length); len++) {
          set.add(word.slice(0, len));
        }
      }
    }
  }
  return Array.from(set).slice(0, 60);
}

async function hmacToken(searchKey: CryptoKey, term: string): Promise<string> {
  const sig = await crypto.subtle.sign('HMAC', searchKey, new TextEncoder().encode(term));
  const bytes = new Uint8Array(sig).slice(0, 12);
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function buildBlindSearchTokens(
  searchKey: CryptoKey,
  fields: Array<string | undefined | null>
): Promise<string[]> {
  const terms = extractNormalizedTerms(fields);
  return Promise.all(terms.map((t) => hmacToken(searchKey, t)));
}

export async function buildQueryBlindTokens(searchKey: CryptoKey, query: string): Promise<string[]> {
  const cleaned = query.toLowerCase().replace(/[^a-z0-9._-]+/g, ' ').trim();
  if (!cleaned) return [];
  const words = cleaned.split(/\s+/).filter((w) => w.length >= 2).slice(0, 10);
  return Promise.all(words.map((w) => hmacToken(searchKey, w)));
}
