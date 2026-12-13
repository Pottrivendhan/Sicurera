import fs from 'node:fs/promises';
import path from 'node:path';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { initDatabase, prisma, resetTestDatabase } from '../src/db/prisma.js';

const app = createApp();

async function createAuthedUser(email: string, username: string) {
  const agent = request.agent(app);
  const csrfRes = await agent.get('/api/auth/csrf');
  const csrfToken = csrfRes.body.csrfToken as string;

  const regRes = await agent
    .post('/api/auth/register')
    .set('X-CSRF-Token', csrfToken)
    .send({
      fullName: username,
      email,
      username,
      password: 'StrongPassword123!',
      confirmPassword: 'StrongPassword123!',
      acceptTerms: true,
    });
  expect(regRes.status).toBe(201);

  const csrfCookie = regRes.headers['set-cookie']
    ?.find((c: string) => c.startsWith('vaultx_csrf='))
    ?.split(';')[0]
    ?.split('=')[1];

  return { agent, csrf: csrfCookie || csrfToken, userId: regRes.body.user.id as string };
}

async function uploadPdfBatch(
  agent: ReturnType<typeof request.agent>,
  csrf: string,
  count: number,
  folderId: string | null,
  prefix: string
) {
  const req = agent
    .post('/api/documents/upload')
    .set('X-CSRF-Token', csrf)
    .field('clientEncrypted', 'true')
    .field('encryptionVersion', '3');
  if (folderId) {
    req.field('folderId', folderId);
  }
  const metaItems = [];
  for (let i = 1; i <= count; i++) {
    const cipherBuf = Buffer.concat([
      Buffer.from([0x56, 0x58, 0x33, 0x01]),
      Buffer.from(`ZK_CIPHER_${prefix}_${i}`.padEnd(32, '_')),
    ]);
    req.attach('files', cipherBuf, { filename: `${prefix}-${i}.pdf`, contentType: 'application/octet-stream' });
    metaItems.push({
      title: 'Encrypted Document',
      encryptedMetadata: `cipher_${prefix}_${i}`,
      metadataNonce: `nonce_${prefix}_${i}`,
      encryptionVersion: 3,
      searchTokens: [],
    });
  }
  req.field('metadataItems', JSON.stringify(metaItems));
  const res = await req;
  expect(res.status).toBe(201);
  return res.body.documents as Array<{ id: string; folderId: string | null }>;
}

describe('Hierarchical Folder & Document Visibility (Google Drive behavior)', () => {
  beforeAll(async () => {
    await initDatabase();
    await resetTestDatabase();
  });

  afterAll(async () => {
    await fs.rm(path.resolve(process.cwd(), 'data/test-storage'), { recursive: true, force: true });
  });

  it('enforces strict root vs folder isolation, accurate folder/subfolder counts, bulk moves, and ownership', async () => {
    const alice = await createAuthedUser('alice_folders@sicurera.test', 'alice_folders');
    const bob = await createAuthedUser('bob_folders@sicurera.test', 'bob_folders');

    // 1. Create Certifications folder
    const certFolderRes = await alice.agent
      .post('/api/folders')
      .set('X-CSRF-Token', alice.csrf)
      .send({ folderName: 'Certifications' });
    expect(certFolderRes.status).toBe(201);
    const certFolderId = certFolderRes.body.folder.id as string;

    // 2. Upload 7 documents inside Certifications
    const certDocs = await uploadPdfBatch(alice.agent, alice.csrf, 7, certFolderId, 'cert');
    expect(certDocs).toHaveLength(7);
    expect(certDocs.every((d) => d.folderId === certFolderId)).toBe(true);

    // 3. Verify root Documents displays ZERO documents (both default and ?folderId=root)
    const rootDefault = await alice.agent.get('/api/documents');
    expect(rootDefault.status).toBe(200);
    expect(rootDefault.body.documents).toHaveLength(0);

    const rootExplicit = await alice.agent.get('/api/documents?folderId=root');
    expect(rootExplicit.status).toBe(200);
    expect(rootExplicit.body.documents).toHaveLength(0);

    // 4. Open Certifications and verify all 7 documents appear
    const certDetails = await alice.agent.get(`/api/folders/${certFolderId}`);
    expect(certDetails.status).toBe(200);
    expect(certDetails.body.documents).toHaveLength(7);

    // 5. Create Education folder + nested Semester 1 subfolder
    const eduFolderRes = await alice.agent
      .post('/api/folders')
      .set('X-CSRF-Token', alice.csrf)
      .send({ folderName: 'Education' });
    expect(eduFolderRes.status).toBe(201);
    const eduFolderId = eduFolderRes.body.folder.id as string;

    const subFolderRes = await alice.agent
      .post('/api/folders')
      .set('X-CSRF-Token', alice.csrf)
      .send({ folderName: 'Semester 1', parentFolderId: eduFolderId });
    expect(subFolderRes.status).toBe(201);

    // 6. Upload 3 documents inside Education
    const eduDocs = await uploadPdfBatch(alice.agent, alice.csrf, 3, eduFolderId, 'edu');
    expect(eduDocs).toHaveLength(3);

    // 7. Verify folder counts: Certifications = 7 files / 0 subfolders, Education = 3 files / 1 subfolder
    const foldersListRes = await alice.agent.get('/api/folders');
    expect(foldersListRes.status).toBe(200);
    const certSummary = foldersListRes.body.folders.find((f: { id: string }) => f.id === certFolderId);
    const eduSummary = foldersListRes.body.folders.find((f: { id: string }) => f.id === eduFolderId);
    expect(certSummary.documentCount).toBe(7);
    expect(certSummary.subFolderCount).toBe(0);
    expect(eduSummary.documentCount).toBe(3);
    expect(eduSummary.subFolderCount).toBe(1);

    // 8. Upload 2 documents directly to root (folder_id IS NULL)
    const rootDocs = await uploadPdfBatch(alice.agent, alice.csrf, 2, null, 'root');
    expect(rootDocs).toHaveLength(2);
    expect(rootDocs.every((d) => d.folderId === null)).toBe(true);

    // 9. Verify root displays ONLY those 2 documents
    const rootAfter = await alice.agent.get('/api/documents?folderId=root');
    expect(rootAfter.status).toBe(200);
    expect(rootAfter.body.documents).toHaveLength(2);

    // 10a. Move 1 document from Certifications -> Education (PATCH single)
    const moveSingle = await alice.agent
      .patch(`/api/documents/${certDocs[0].id}`)
      .set('X-CSRF-Token', alice.csrf)
      .send({ folderId: eduFolderId });
    expect(moveSingle.status).toBe(200);
    expect(moveSingle.body.document.folderId).toBe(eduFolderId);

    // 10b. Move 1 document from Certifications -> Root (null)
    const moveToRoot = await alice.agent
      .patch(`/api/documents/${certDocs[1].id}`)
      .set('X-CSRF-Token', alice.csrf)
      .send({ folderId: null });
    expect(moveToRoot.status).toBe(200);
    expect(moveToRoot.body.document.folderId).toBeNull();

    // 10c. Bulk move the 2 original root documents into Education
    const bulkMove = await alice.agent
      .post('/api/documents/move-bulk')
      .set('X-CSRF-Token', alice.csrf)
      .send({
        documentIds: rootDocs.map((d) => d.id),
        targetFolderId: eduFolderId,
      });
    expect(bulkMove.status).toBe(200);
    expect(bulkMove.body.movedCount).toBe(2);

    // Verify final counts & zero duplicate DB rows (total active docs = 12)
    const foldersAfterMove = await alice.agent.get('/api/folders');
    const certFinal = foldersAfterMove.body.folders.find((f: { id: string }) => f.id === certFolderId);
    const eduFinal = foldersAfterMove.body.folders.find((f: { id: string }) => f.id === eduFolderId);
    const rootFinal = await alice.agent.get('/api/documents?folderId=root');

    expect(certFinal.documentCount).toBe(5); // 7 - 1 moved to edu - 1 moved to root
    expect(eduFinal.documentCount).toBe(6); // 3 + 1 from cert + 2 from root
    expect(rootFinal.body.documents).toHaveLength(1); // certDocs[1] moved to root

    const totalDbDocs = await prisma.document.count({ where: { userId: alice.userId, isDeleted: false } });
    expect(totalDbDocs).toBe(12);

    // Security check: Bob cannot move Alice's document or move his doc into Alice's folder
    const bobCrossMove = await bob.agent
      .post('/api/documents/move-bulk')
      .set('X-CSRF-Token', bob.csrf)
      .send({ documentIds: [certDocs[2].id], targetFolderId: null });
    expect(bobCrossMove.status).toBe(200);
    expect(bobCrossMove.body.movedCount).toBe(0);

    const bobIntoAliceFolder = await bob.agent
      .post('/api/documents/move-bulk')
      .set('X-CSRF-Token', bob.csrf)
      .send({ documentIds: [certDocs[2].id], targetFolderId: eduFolderId });
    expect(bobIntoAliceFolder.status).toBe(404);
  });
});
