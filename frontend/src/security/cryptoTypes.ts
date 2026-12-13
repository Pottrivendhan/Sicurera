export type CipherAlgorithm = 'AES-256-GCM';

export interface KdfParams {
  algorithm: 'argon2id';
  version?: number;
  memorySize: number;
  iterations: number;
  parallelism: number;
}

export interface VaultKeyStatus {
  id?: string;
  encryptionVersion: number;
  keyWrapAlgorithm?: string;
  recoveryVersion?: number;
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
  /** Primary Vault Encryption Key (VEK) kept exportable only for re-wrapping during rotation */
  vek: CryptoKey;
  /** HKDF-derived subkey for records (credentials, notes, personal info, document metadata) */
  recordsKey: CryptoKey;
  /** HKDF-derived subkey for file encryption / file key wrapping */
  filesKey: CryptoKey;
  /** HKDF-derived HMAC-SHA256 subkey for privacy-preserving blind search indexes */
  searchKey: CryptoKey;
  /** Key version from vault metadata */
  keyVersion: number;
  /** Legacy compatibility alias for v1 unwrapped keys */
  dek: CryptoKey;
}

export interface EncryptedEnvelope {
  algorithm: CipherAlgorithm;
  version: number;
  keyVersion: number;
  aad: string;
  nonce: string;
  ciphertext: string;
}

export interface WrappedVaultPayload {
  wrappedVaultKey: string;
  keyWrapNonce: string;
  kdfSalt: string;
  kdfParams: KdfParams;
  keyWrapAlgorithm: string;
  recoveryVersion: number;
  recoveryWrappedKey: string;
  recoveryNonce: string;
  recoverySalt: string;
  keyCheckCipher: string;
  keyCheckNonce: string;
}
