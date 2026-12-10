process.env.NODE_ENV = 'test';
process.env.USE_PGLITE = 'true';
process.env.PGLITE_MEMORY = 'true';
process.env.LOCAL_STORAGE_DIR = './data/test-storage';

import fs from 'node:fs/promises';
import path from 'node:path';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { initDatabase, prisma, resetTestDatabase } from '../src/db/prisma.js';

const app = createApp();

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

  // Grab updated CSRF cookie issued on register
  const csrfCookie = regRes.headers['set-cookie']
    ?.find((c: string) => c.startsWith('vaultx_csrf='))
    ?.split(';')[0]
    ?.split('=')[1];

  return { agent, csrf: csrfCookie || csrfToken, userId: regRes.body.user.id as string, regRes };
}

describe('VaultX Security, Isolation, Storage & Auth Integration', () => {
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

  it('registers user with Argon2id hash, verifies email, and isolates multi-user data', async () => {
    const userA = await createAuthedAgent({
      fullName: 'Alice Vault',
      email: 'alice@vaultx.test',
      username: 'alice_vault',
      password: 'StrongPassword123!',
    });

    const userB = await createAuthedAgent({
      fullName: 'Bob Intruder',
      email: 'bob@vaultx.test',
      username: 'bob_intruder',
      password: 'StrongPassword456!',
    });

    // Verify password is stored hashed with Argon2id, never plaintext
    const dbAlice = await prisma.user.findUniqueOrThrow({ where: { id: userA.userId } });
    expect(dbAlice.passwordHash.startsWith('$argon2id$')).toBe(true);
    expect(dbAlice.passwordHash).not.toContain('StrongPassword123!');

    // Verify email token flow
    const verifyToken = userA.regRes.body.devVerificationToken;
    expect(verifyToken).toBeTruthy();
    const verifyRes = await userA.agent
      .post('/api/auth/verify-email')
      .set('X-CSRF-Token', userA.csrf)
      .send({ token: verifyToken });
    expect(verifyRes.status).toBe(200);
    expect(verifyRes.body.verified).toBe(true);

    // User A creates folder, credential, note, personal info, and uploads a valid PDF
    const folderRes = await userA.agent
      .post('/api/folders')
      .set('X-CSRF-Token', userA.csrf)
      .send({ folderName: 'University Certificates' });
    expect(folderRes.status).toBe(201);
    const folderId = folderRes.body.folder.id as string;

    const credRes = await userA.agent
      .post('/api/credentials')
      .set('X-CSRF-Token', userA.csrf)
      .send({
        encryptedPayload: 'cipher_cred_payload_base64',
        nonce: 'nonce_12345678',
        searchTokens: ['tok_github_alice'],
      });
    expect(credRes.status).toBe(201);
    const credId = credRes.body.credential.id as string;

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

    const pdfBuffer = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF');
    const uploadRes = await userA.agent
      .post('/api/documents/upload')
      .set('X-CSRF-Token', userA.csrf)
      .field('folderId', folderId)
      .field('title', 'Encrypted Document')
      .field('encryptedMetadata', 'cipher_doc_metadata_123456')
      .field('metadataNonce', 'nonce_doc_123456')
      .field('searchTokens', JSON.stringify(['tok_degree_pdf']))
      .attach('files', pdfBuffer, { filename: 'degree.pdf', contentType: 'application/pdf' });
    expect(uploadRes.status).toBe(201);
    const docId = uploadRes.body.documents[0].id as string;

    // User A can download their own decrypted PDF
    const dlRes = await userA.agent.get(`/api/documents/${docId}/download`);
    expect(dlRes.status).toBe(200);
    expect(Buffer.from(dlRes.body).toString('utf8')).toContain('%PDF-1.4');

    // User A can generate and use a short-lived signed URL
    const signedMeta = await userA.agent.get(`/api/documents/${docId}/signed-url`);
    expect(signedMeta.status).toBe(200);
    const signedDownload = await request(app).get(signedMeta.body.url);
    expect(signedDownload.status).toBe(200);

    // User B CANNOT access, update, delete, favorite, or download ANY of User A's resources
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

  it('blocks executable/disguised malicious file uploads and locks account on repeated failed logins', async () => {
    const user = await createAuthedAgent({
      fullName: 'Security Tester',
      email: 'sec@vaultx.test',
      username: 'sec_tester',
      password: 'ValidPassword99!',
    });

    // Disguised Windows PE executable (.exe renamed to .pdf)
    const fakePdfExe = Buffer.from('MZ\x90\x00This is an executable disguised as pdf');
    const badUpload1 = await user.agent
      .post('/api/documents/upload')
      .set('X-CSRF-Token', user.csrf)
      .field('encryptedMetadata', 'cipher_bad_123456')
      .field('metadataNonce', 'nonce_bad_123456')
      .attach('files', fakePdfExe, { filename: 'payload.pdf', contentType: 'application/pdf' });
    expect(badUpload1.status).toBe(400);

    // Blocked .html extension
    const htmlBuf = Buffer.from('<html><script>alert(1)</script></html>');
    const badUpload2 = await user.agent
      .post('/api/documents/upload')
      .set('X-CSRF-Token', user.csrf)
      .field('encryptedMetadata', 'cipher_bad_123456')
      .field('metadataNonce', 'nonce_bad_123456')
      .attach('files', htmlBuf, { filename: 'evil.html', contentType: 'text/html' });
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
