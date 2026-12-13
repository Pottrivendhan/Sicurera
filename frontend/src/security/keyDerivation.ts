import { argon2id } from 'hash-wasm';
import type { KdfParams } from './cryptoTypes';

export const DEFAULT_KDF_PARAMS: KdfParams = {
  algorithm: 'argon2id',
  version: 2,
  memorySize: 65536, // 64 MiB calibrated baseline
  iterations: 3,
  parallelism: 1,
};

export function toBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function fromBase64(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function randomBytes(length: number): Uint8Array {
  const arr = new Uint8Array(length);
  crypto.getRandomValues(arr);
  return arr;
}

export function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

export function zeroize(bytes: Uint8Array | null | undefined): void {
  if (bytes) {
    bytes.fill(0);
  }
}

export async function deriveWrappingKey(
  secret: string,
  saltBytes: Uint8Array,
  params: KdfParams
): Promise<CryptoKey> {
  const derived = await argon2id({
    password: secret,
    salt: saltBytes,
    parallelism: params.parallelism,
    iterations: params.iterations,
    memorySize: params.memorySize,
    hashLength: 32,
    outputType: 'binary',
  });

  try {
    return await crypto.subtle.importKey(
      'raw',
      toArrayBuffer(derived),
      { name: 'AES-GCM' },
      false,
      ['encrypt', 'decrypt']
    );
  } finally {
    zeroize(derived);
  }
}

export async function deriveSubkeysFromRawVek(rawVek: Uint8Array): Promise<{
  vek: CryptoKey;
  recordsKey: CryptoKey;
  filesKey: CryptoKey;
  searchKey: CryptoKey;
}> {
  const vek = await crypto.subtle.importKey(
    'raw',
    toArrayBuffer(rawVek),
    { name: 'AES-GCM' },
    true,
    ['encrypt', 'decrypt']
  );

  const hkdfBase = await crypto.subtle.importKey(
    'raw',
    toArrayBuffer(rawVek),
    'HKDF',
    false,
    ['deriveKey']
  );

  const hkdfSalt = new TextEncoder().encode('SICURERA-ZK-HKDF-V2');

  const [recordsKey, filesKey, searchKey] = await Promise.all([
    crypto.subtle.deriveKey(
      {
        name: 'HKDF',
        hash: 'SHA-256',
        salt: toArrayBuffer(hkdfSalt),
        info: toArrayBuffer(new TextEncoder().encode('sicurera:subkey:records:v2')),
      },
      hkdfBase,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt']
    ),
    crypto.subtle.deriveKey(
      {
        name: 'HKDF',
        hash: 'SHA-256',
        salt: toArrayBuffer(hkdfSalt),
        info: toArrayBuffer(new TextEncoder().encode('sicurera:subkey:files:v2')),
      },
      hkdfBase,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt']
    ),
    crypto.subtle.deriveKey(
      {
        name: 'HKDF',
        hash: 'SHA-256',
        salt: toArrayBuffer(hkdfSalt),
        info: toArrayBuffer(new TextEncoder().encode('sicurera:subkey:search-index:v2')),
      },
      hkdfBase,
      { name: 'HMAC', hash: 'SHA-256', length: 256 },
      false,
      ['sign']
    ),
  ]);

  return { vek, recordsKey, filesKey, searchKey };
}

/** Legacy v1 search key derivation for vaults initialized prior to HKDF v2 */
export async function deriveLegacyV1SearchKey(rawVek: Uint8Array): Promise<CryptoKey> {
  const domainInput = new Uint8Array(rawVek.length + 13);
  domainInput.set(rawVek, 0);
  domainInput.set(new TextEncoder().encode('VAULTX_SEARCH'), rawVek.length);
  const searchKeyRaw = await crypto.subtle.digest('SHA-256', toArrayBuffer(domainInput));
  zeroize(domainInput);
  return crypto.subtle.importKey(
    'raw',
    searchKeyRaw,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
}
