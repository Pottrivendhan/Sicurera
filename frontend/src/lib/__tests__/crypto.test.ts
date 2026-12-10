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
} from '../crypto';
import { evaluatePasswordStrength, generateSecurePassword } from '../passwordUtils';

describe('VaultX Client-Side Zero-Knowledge Crypto & Password Utilities', () => {
  it('wraps DEK with Argon2id + AES-256-GCM, unlocks via master password & recovery key, and rotates key', async () => {
    const master = 'CorrectHorseBatteryStaple99!';
    const bundle = await createVaultKeyBundle(master);

    expect(bundle.recoveryKey.startsWith('VX-')).toBe(true);
    expect(bundle.serverPayload.kdfParams.algorithm).toBe('argon2id');

    // Encrypt & decrypt sensitive credential payload
    const secretPayload = { websiteName: 'GitHub', password: 'UltraSecret!Password123' };
    const encrypted = await encryptJson(bundle.dek, secretPayload);
    expect(encrypted.cipherText).not.toContain('UltraSecret');

    const status = {
      encryptionVersion: 1,
      keySetupComplete: true,
      ...bundle.serverPayload,
    };

    // Wrong master password fails
    await expect(unlockWithMasterPassword('WrongPassword!', status)).rejects.toThrow();

    // Correct master password unwraps and decrypts
    const unlocked = await unlockWithMasterPassword(master, status);
    const decrypted = await decryptJson<typeof secretPayload>(
      unlocked.dek,
      encrypted.cipherText,
      encrypted.nonce
    );
    expect(decrypted).toEqual(secretPayload);

    // Recovery key unwraps and decrypts
    const recovered = await unlockWithRecoveryKey(bundle.recoveryKey, status);
    const decryptedViaRecovery = await decryptJson<typeof secretPayload>(
      recovered.dek,
      encrypted.cipherText,
      encrypted.nonce
    );
    expect(decryptedViaRecovery).toEqual(secretPayload);

    // Blind index search tokens match query without exposing plaintext
    const indexTokens = await buildBlindSearchTokens(unlocked.searchKey, ['GitHub Enterprise', 'dev@vaultx.io']);
    const queryTokens = await buildQueryBlindTokens(unlocked.searchKey, 'github');
    expect(indexTokens.some((t) => queryTokens.includes(t))).toBe(true);
    expect(indexTokens.join(',')).not.toContain('github');

    // Rotate master password preserves existing encrypted data decryption
    const rotated = await rewrapVaultKey(unlocked.dek, 'NewMasterPassword2026!!');
    const rotatedStatus = {
      encryptionVersion: 2,
      keySetupComplete: true,
      ...rotated.serverPayload,
    };
    await expect(unlockWithMasterPassword(master, rotatedStatus)).rejects.toThrow();
    const unlockedNew = await unlockWithMasterPassword('NewMasterPassword2026!!', rotatedStatus);
    const decryptedAfterRotation = await decryptJson<typeof secretPayload>(
      unlockedNew.dek,
      encrypted.cipherText,
      encrypted.nonce
    );
    expect(decryptedAfterRotation).toEqual(secretPayload);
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
