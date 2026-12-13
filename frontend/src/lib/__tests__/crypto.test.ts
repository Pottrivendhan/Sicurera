import { describe, it, expect } from 'vitest';
import {
  createVaultKeyBundle,
  unlockWithMasterPassword,
  unlockWithRecoveryKey,
  encryptJson,
  decryptJson,
  buildBlindSearchTokens,
  buildQueryBlindTokens,
  rewrapVaultKey,
  encryptFileChunked,
  decryptFilePayload,
} from '../crypto';
import { evaluatePasswordStrength, generateSecurePassword } from '../passwordUtils';

describe('SICURERA Zero-Knowledge Crypto, Chunked Files, Recovery & Key Rotation', () => {
  it('wraps VEK with Argon2id + AES-256-GCM AAD, unlocks via master/recovery, rotates key, and verifies nonce uniqueness', async () => {
    const master = 'CorrectHorseBatteryStaple99!';
    const bundle = await createVaultKeyBundle(master);

    expect(bundle.recoveryKey.startsWith('SR-')).toBe(true);
    expect(bundle.serverPayload.kdfParams.algorithm).toBe('argon2id');
    expect(bundle.serverPayload.kdfParams.version).toBe(2);
    expect(bundle.serverPayload.keyWrapAlgorithm).toBe('AES-256-GCM-AAD-V2');

    // Encrypt & decrypt sensitive credential payload using HKDF recordsKey + AAD envelope
    const secretPayload = { websiteName: 'GitHub', password: 'UltraSecret!Password123' };
    const encrypted1 = await encryptJson(bundle, secretPayload, 'credential', 'rec-1');
    const encrypted2 = await encryptJson(bundle, secretPayload, 'credential', 'rec-1');

    // Unique 96-bit nonces even for identical plaintext
    expect(encrypted1.nonce).not.toBe(encrypted2.nonce);
    expect(encrypted1.cipherText).not.toContain('UltraSecret');

    const status = {
      encryptionVersion: 1,
      keyWrapAlgorithm: bundle.serverPayload.keyWrapAlgorithm,
      recoveryVersion: bundle.serverPayload.recoveryVersion,
      keySetupComplete: true,
      wrappedVaultKey: bundle.serverPayload.wrappedVaultKey,
      keyWrapNonce: bundle.serverPayload.keyWrapNonce,
      kdfSalt: bundle.serverPayload.kdfSalt,
      kdfParams: bundle.serverPayload.kdfParams,
      recoveryWrappedKey: bundle.serverPayload.recoveryWrappedKey,
      recoveryNonce: bundle.serverPayload.recoveryNonce,
      recoverySalt: bundle.serverPayload.recoverySalt,
      keyCheckCipher: bundle.serverPayload.keyCheckCipher,
      keyCheckNonce: bundle.serverPayload.keyCheckNonce,
    };

    // Wrong master password fails
    await expect(unlockWithMasterPassword('WrongPassword!', status)).rejects.toThrow();

    // Correct master password unwraps and decrypts
    const unlocked = await unlockWithMasterPassword(master, status);
    const decrypted = await decryptJson<typeof secretPayload>(
      unlocked,
      encrypted1.cipherText,
      encrypted1.nonce,
      'credential'
    );
    expect(decrypted).toEqual(secretPayload);

    // Wrong resource type AAD fails
    await expect(
      decryptJson<typeof secretPayload>(unlocked, encrypted1.cipherText, encrypted1.nonce, 'note')
    ).rejects.toThrow(/AAD/i);

    // Recovery key unwraps and decrypts
    const recovered = await unlockWithRecoveryKey(bundle.recoveryKey, status);
    const decryptedViaRecovery = await decryptJson<typeof secretPayload>(
      recovered,
      encrypted1.cipherText,
      encrypted1.nonce,
      'credential'
    );
    expect(decryptedViaRecovery).toEqual(secretPayload);

    // Blind index search tokens match query without exposing plaintext
    const indexTokens = await buildBlindSearchTokens(unlocked.searchKey, [
      'GitHub Enterprise',
      'dev@sicurera.app',
    ]);
    const queryTokens = await buildQueryBlindTokens(unlocked.searchKey, 'github');
    expect(indexTokens.some((t) => queryTokens.includes(t))).toBe(true);
    expect(indexTokens.join(',')).not.toContain('github');

    // Rotate master password preserves existing encrypted data decryption
    const rotated = await rewrapVaultKey(unlocked.vek, 'NewMasterPassword2026!!', 2);
    const rotatedStatus = {
      encryptionVersion: 2,
      keyWrapAlgorithm: rotated.serverPayload.keyWrapAlgorithm,
      recoveryVersion: rotated.serverPayload.recoveryVersion,
      keySetupComplete: true,
      wrappedVaultKey: rotated.serverPayload.wrappedVaultKey,
      keyWrapNonce: rotated.serverPayload.keyWrapNonce,
      kdfSalt: rotated.serverPayload.kdfSalt,
      kdfParams: rotated.serverPayload.kdfParams,
      recoveryWrappedKey: rotated.serverPayload.recoveryWrappedKey,
      recoveryNonce: rotated.serverPayload.recoveryNonce,
      recoverySalt: rotated.serverPayload.recoverySalt,
      keyCheckCipher: rotated.serverPayload.keyCheckCipher,
      keyCheckNonce: rotated.serverPayload.keyCheckNonce,
    };
    await expect(unlockWithMasterPassword(master, rotatedStatus)).rejects.toThrow();
    const unlockedNew = await unlockWithMasterPassword('NewMasterPassword2026!!', rotatedStatus);
    const decryptedAfterRotation = await decryptJson<typeof secretPayload>(
      unlockedNew,
      encrypted1.cipherText,
      encrypted1.nonce,
      'credential'
    );
    expect(decryptedAfterRotation).toEqual(secretPayload);
  });

  it('encrypts multi-chunk files with per-chunk AES-256-GCM AAD and rejects tampered/truncated/wrong-docId ciphertext', async () => {
    const bundle = await createVaultKeyBundle('FileVaultMasterPass123!');
    const docId = '11111111-2222-4333-8444-555555555555';
    const originalText = 'CONFIDENTIAL-CERT-DATA-'.repeat(20); // > 400 bytes -> 7 chunks at chunkSize=64
    const plainBlob = new Blob([originalText], { type: 'application/pdf' });

    const chunked = await encryptFileChunked(bundle.filesKey, plainBlob, {
      docId,
      mimeType: 'application/pdf',
      chunkSize: 64,
    });

    expect(chunked.encryptionVersion).toBe(3);
    expect(chunked.totalChunks).toBeGreaterThan(5);

    const encBytes = new Uint8Array(await chunked.encryptedBlob.arrayBuffer());
    // Must carry VX3\x01 magic and NOT contain plaintext marker
    expect(encBytes[0]).toBe(0x56);
    expect(encBytes[1]).toBe(0x58);
    expect(encBytes[2]).toBe(0x33);
    expect(new TextDecoder().decode(encBytes)).not.toContain('CONFIDENTIAL-CERT-DATA');

    // Valid decryption succeeds
    const { plainBuffer, mimeType } = await decryptFilePayload(bundle, encBytes.buffer, docId);
    expect(mimeType).toBe('application/pdf');
    expect(new TextDecoder().decode(plainBuffer)).toBe(originalText);

    // Wrong document ID AAD fails
    await expect(
      decryptFilePayload(bundle, encBytes.buffer, '99999999-2222-4333-8444-555555555555')
    ).rejects.toThrow(/identity mismatch/i);

    // Tampered ciphertext byte fails GCM auth check
    const tampered = encBytes.slice();
    tampered[tampered.length - 5] ^= 0xff;
    await expect(decryptFilePayload(bundle, tampered.buffer, docId)).rejects.toThrow();

    // Truncated file fails chunk length check
    const truncated = encBytes.slice(0, encBytes.length - 10);
    await expect(decryptFilePayload(bundle, truncated.buffer, docId)).rejects.toThrow();
  });

  it('generates strong passwords respecting all selected character sets', () => {
    const pw = generateSecurePassword({
      length: 20,
      uppercase: true,
      lowercase: true,
      numbers: true,
      symbols: true,
    });
    expect(pw).toHaveLength(20);
    expect(/[A-Z]/.test(pw)).toBe(true);
    expect(/[a-z]/.test(pw)).toBe(true);
    expect(/[0-9]/.test(pw)).toBe(true);
    expect(/[^A-Za-z0-9]/.test(pw)).toBe(true);
    expect(evaluatePasswordStrength(pw).score).toBeGreaterThanOrEqual(3);
  });
});
