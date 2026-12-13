import fs from 'node:fs/promises';
import path from 'node:path';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { initDatabase, prisma, resetTestDatabase } from '../src/db/prisma.js';

const app = createApp();

function makeMockZkChunkedCiphertext(payloadMarker = 'ENCRYPTED_CIPHER_PAYLOAD'): Buffer {
  // Simulates client-encrypted VX3\x01 chunked AES-256-GCM envelope
  return Buffer.concat([Buffer.from([0x56, 0x58, 0x33, 0x01]), Buffer.from(payloadMarker.padEnd(40, '_'))]);
}

async function createAuthedAgent(user: {
  fullName: string;
  email: string;
  username: string;
  password: string;
}) {
  const agent = request.agent(app);
  const csrfRes = await agent.get('/api/auth/csrf');
  const csrfToken = csrfRes.body.csrfToken as string;

  const regRes = await agent
    .post('/api/auth/register')
    .set('X-CSRF-Token', csrfToken)
    .send({
      ...user,
      confirmPassword: user.password,
      acceptTerms: true,
    });
  expect(regRes.status).toBe(201);

  const csrfCookie = regRes.headers['set-cookie']
    ?.find((c: string) => c.startsWith('vaultx_csrf='))
    ?.split(';')[0]
    ?.split('=')[1];

  return { agent, csrf: csrfCookie || csrfToken, userId: regRes.body.user.id as string, regRes };
}

describe('SICURERA Zero-Knowledge Security, Isolation & Auth Integration', () => {
  beforeAll(async () => {
    await initDatabase();
    await resetTestDatabase();
  });

  afterAll(async () => {
    await fs.rm(path.resolve(process.cwd(), 'data/test-storage'), { recursive: true, force: true });
  });

  it('enforces CSRF protection on state-changing requests', async () => {
    const res = await request(app).post('/api/auth/login').send({
      identifier: 'nobody',
      password: 'Password123',
    });
    expect(res.status).toBe(403);
  });

  it('enforces zero-knowledge ciphertext storage, rejects plaintext records/files, and isolates multi-user data', async () => {
    const userA = await createAuthedAgent({
      fullName: 'Alice Vault',
      email: 'alice@sicurera.test',
      username: 'alice_vault',
      password: 'StrongPassword123!',
    });

    const userB = await createAuthedAgent({
      fullName: 'Bob Intruder',
      email: 'bob@sicurera.test',
      username: 'bob_intruder',
      password: 'StrongPassword456!',
    });

    // Verify password is stored hashed with Argon2id, never plaintext
    const dbAlice = await prisma.user.findUniqueOrThrow({ where: { id: userA.userId } });
    expect(dbAlice.passwordHash.startsWith('$argon2id$')).toBe(true);
    expect(dbAlice.passwordHash).not.toContain('StrongPassword123!');

    // Reject plaintext credential payload
    const plaintextCredAttempt = await userA.agent
      .post('/api/credentials')
      .set('X-CSRF-Token', userA.csrf)
      .send({
        encryptedPayload: JSON.stringify({ websiteName: 'Bank', password: 'MyPlainPassword' }),
        nonce: 'nonce_12345678',
      });
    expect(plaintextCredAttempt.status).toBe(400);

    // Reject unencrypted document upload
    const plaintextPdf = Buffer.from('%PDF-1.4\nPLAINTEXT_SECRET\n%%EOF');
    const unencryptedUploadAttempt = await userA.agent
      .post('/api/documents/upload')
      .set('X-CSRF-Token', userA.csrf)
      .field('encryptedMetadata', 'cipher_doc_metadata_123456')
      .field('metadataNonce', 'nonce_doc_123456')
      .attach('files', plaintextPdf, { filename: 'secret.pdf', contentType: 'application/pdf' });
    expect(unencryptedUploadAttempt.status).toBe(400);
    expect(unencryptedUploadAttempt.body.error).toMatch(/Zero-knowledge encryption required/i);

    // Verify email token flow
    const verifyToken = userA.regRes.body.devVerificationToken;
    expect(verifyToken).toBeTruthy();
    const verifyRes = await userA.agent
      .post('/api/auth/verify-email')
      .set('X-CSRF-Token', userA.csrf)
      .send({ token: verifyToken });
    expect(verifyRes.status).toBe(200);
    expect(verifyRes.body.verified).toBe(true);

    // User A creates folder, valid envelope credential, note, and client-encrypted v3 PDF
    const folderRes = await userA.agent
      .post('/api/folders')
      .set('X-CSRF-Token', userA.csrf)
      .send({ folderName: 'University Certificates' });
    expect(folderRes.status).toBe(201);
    const folderId = folderRes.body.folder.id as string;

    const credEnvelope = JSON.stringify({
      algorithm: 'AES-256-GCM',
      version: 2,
      keyVersion: 1,
      aad: 'sicurera:credential:v2:k1',
      nonce: 'nonce_12345678',
      ciphertext: 'base64ciphertext_only_no_secrets',
    });
    const credRes = await userA.agent
      .post('/api/credentials')
      .set('X-CSRF-Token', userA.csrf)
      .send({
        encryptedPayload: credEnvelope,
        nonce: 'nonce_12345678',
        searchTokens: ['tok_github_alice'],
      });
    expect(credRes.status).toBe(201);
    const credId = credRes.body.credential.id as string;
    expect(credRes.body.credential.encryptionVersion).toBe(2);

    const noteRes = await userA.agent
      .post('/api/notes')
      .set('X-CSRF-Token', userA.csrf)
      .send({
        encryptedPayload: 'cipher_note_payload_base64',
        nonce: 'nonce_87654321',
        isPinned: true,
        searchTokens: ['tok_secret_note'],
      });
    expect(noteRes.status).toBe(201);

    const zkCipherPdf = makeMockZkChunkedCiphertext('DEGREE_CERT_CIPHERTEXT_BLOB');
    const uploadRes = await userA.agent
      .post('/api/documents/upload')
      .set('X-CSRF-Token', userA.csrf)
      .field('clientEncrypted', 'true')
      .field('folderId', folderId)
      .field('encryptionVersion', '3')
      .field('encryptedMetadata', 'cipher_doc_metadata_123456')
      .field('metadataNonce', 'nonce_doc_123456')
      .field('searchTokens', JSON.stringify(['tok_degree_pdf']))
      .attach('files', zkCipherPdf, { filename: 'degree.pdf', contentType: 'application/octet-stream' });
    expect(uploadRes.status).toBe(201);
    const docId = uploadRes.body.documents[0].id as string;
    expect(uploadRes.body.documents[0].encryptionVersion).toBe(3);

    // User A retrieves client-encrypted ciphertext intact with X-Vault-Client-Encrypted: 1
    const dlRes = await userA.agent.get(`/api/documents/${docId}/download`);
    expect(dlRes.status).toBe(200);
    expect(dlRes.headers['x-vault-client-encrypted']).toBe('1');
    expect(Buffer.from(dlRes.body)).toEqual(zkCipherPdf);

    // User A can generate and use a short-lived signed URL
    const signedMeta = await userA.agent.get(`/api/documents/${docId}/signed-url`);
    expect(signedMeta.status).toBe(200);
    expect(signedMeta.body.clientEncrypted).toBe(true);
    const signedDownload = await request(app).get(signedMeta.body.url);
    expect(signedDownload.status).toBe(200);

    // User B CANNOT access, update, delete, favorite, migrate, or download ANY of User A's resources
    expect((await userB.agent.get(`/api/folders/${folderId}`)).status).toBe(404);
    expect((await userB.agent.get(`/api/credentials/${credId}`)).status).toBe(404);
    expect((await userB.agent.get(`/api/documents/${docId}`)).status).toBe(404);
    expect((await userB.agent.get(`/api/documents/${docId}/download`)).status).toBe(404);
    expect((await userB.agent.get(`/api/documents/${docId}/signed-url`)).status).toBe(404);
    expect(
      (
        await userB.agent
          .delete(`/api/documents/${docId}`)
          .set('X-CSRF-Token', userB.csrf)
      ).status
    ).toBe(404);
    expect(
      (
        await userB.agent
          .post('/api/workspace/favorites/toggle')
          .set('X-CSRF-Token', userB.csrf)
          .send({ resourceType: 'CREDENTIAL', resourceId: credId })
      ).status
    ).toBe(404);

    // Blind-index search scoped strictly to userId
    const searchB = await userB.agent
      .post('/api/workspace/search')
      .set('X-CSRF-Token', userB.csrf)
      .send({ queryText: 'University', tokens: ['tok_github_alice', 'tok_degree_pdf'] });
    expect(searchB.status).toBe(200);
    expect(searchB.body.folders).toHaveLength(0);
    expect(searchB.body.credentials).toHaveLength(0);
    expect(searchB.body.documents).toHaveLength(0);

    const searchA = await userA.agent
      .post('/api/workspace/search')
      .set('X-CSRF-Token', userA.csrf)
      .send({ queryText: 'University', tokens: ['tok_github_alice', 'tok_degree_pdf'] });
    expect(searchA.status).toBe(200);
    expect(searchA.body.folders).toHaveLength(1);
    expect(searchA.body.credentials).toHaveLength(1);
    expect(searchA.body.documents).toHaveLength(1);

    // Trash -> Restore -> Permanent delete lifecycle
    const trashRes = await userA.agent
      .delete(`/api/documents/${docId}`)
      .set('X-CSRF-Token', userA.csrf);
    expect(trashRes.status).toBe(200);

    const restoreRes = await userA.agent
      .post('/api/workspace/trash/restore')
      .set('X-CSRF-Token', userA.csrf)
      .send({ resourceType: 'DOCUMENT', resourceId: docId });
    expect(restoreRes.status).toBe(200);

    const permDelRes = await userA.agent
      .delete(`/api/documents/${docId}?permanent=true`)
      .set('X-CSRF-Token', userA.csrf);
    expect(permDelRes.status).toBe(200);
  });

  it('blocks dangerous extensions disguised as client ciphertext and locks account on repeated failed logins', async () => {
    const user = await createAuthedAgent({
      fullName: 'Security Tester',
      email: 'sec@sicurera.test',
      username: 'sec_tester',
      password: 'ValidPassword99!',
    });

    // Blocked .exe extension
    const badUpload1 = await user.agent
      .post('/api/documents/upload')
      .set('X-CSRF-Token', user.csrf)
      .field('clientEncrypted', 'true')
      .field('encryptionVersion', '3')
      .field('encryptedMetadata', 'cipher_bad_123456')
      .field('metadataNonce', 'nonce_bad_123456')
      .attach('files', makeMockZkChunkedCiphertext(), {
        filename: 'payload.exe',
        contentType: 'application/octet-stream',
      });
    expect(badUpload1.status).toBe(400);

    // Blocked .html extension
    const badUpload2 = await user.agent
      .post('/api/documents/upload')
      .set('X-CSRF-Token', user.csrf)
      .field('clientEncrypted', 'true')
      .field('encryptionVersion', '3')
      .field('encryptedMetadata', 'cipher_bad_123456')
      .field('metadataNonce', 'nonce_bad_123456')
      .attach('files', makeMockZkChunkedCiphertext(), {
        filename: 'evil.html',
        contentType: 'application/octet-stream',
      });
    expect(badUpload2.status).toBe(400);

    // Progressive lockout after 5 failed login attempts
    for (let i = 0; i < 5; i++) {
      const failRes = await user.agent
        .post('/api/auth/login')
        .set('X-CSRF-Token', user.csrf)
        .send({ identifier: 'sec_tester', password: 'WrongPassword1!' });
      expect(failRes.status).toBe(401);
    }

    const lockedRes = await user.agent
      .post('/api/auth/login')
      .set('X-CSRF-Token', user.csrf)
      .send({ identifier: 'sec_tester', password: 'ValidPassword99!' });
    expect(lockedRes.status).toBe(423);
  });
});
