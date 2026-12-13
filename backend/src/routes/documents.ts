import path from 'node:path';
import crypto from 'node:crypto';
import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { prisma } from '../db/prisma.js';
import { env } from '../config/env.js';
import { requireAuth } from '../middleware/auth.js';
import { HttpError } from '../middleware/errorHandler.js';
import { validateUploadedFile } from '../utils/fileValidator.js';
import {
  createSignedDownloadToken,
  createSignedUploadToken,
  sha256Hex,
  verifySignedDownloadToken,
  verifySignedUploadToken,
} from '../utils/crypto.js';
import { getStorageAdapter } from '../services/storage.js';
import { assertUploadWithinQuotaAndBudget, decrementUserStorageSafe } from '../services/quota.js';
import { logAuditEvent } from '../services/audit.js';

export const documentsRouter = Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: env.maxFileSizeBytes,
    files: 10,
  },
});

const metadataItemSchema = z.object({
  docId: z.string().uuid().optional(),
  title: z.string().trim().min(1).max(200).optional(),
  encryptedMetadata: z.string().min(8).max(48000),
  metadataNonce: z.string().min(8).max(128),
  mimeType: z.string().trim().max(160).optional(),
  fileSize: z.number().int().positive().optional(),
  fileHash: z.string().length(64).optional(),
  encryptionVersion: z.number().int().min(2).max(3).optional(),
  searchTokens: z.array(z.string().max(128)).max(100).optional().default([]),
});

function assertValidClientCiphertextBuffer(buf: Buffer, encryptionVersion: number): void {
  if (buf.length < 28) {
    throw new HttpError(400, 'Encrypted file payload is too short');
  }
  if (encryptionVersion === 3) {
    // Must carry authenticated chunked header magic "VX3\x01"
    if (buf[0] !== 0x56 || buf[1] !== 0x58 || buf[2] !== 0x33 || buf[3] !== 0x01) {
      throw new HttpError(400, 'Invalid chunked zero-knowledge ciphertext format');
    }
    return;
  }
  // Reject obvious unencrypted plaintext signatures disguised as client ciphertext
  const ascii4 = buf.subarray(0, 5).toString('latin1');
  if (
    ascii4.startsWith('%PDF-') ||
    ascii4.startsWith('MZ') ||
    ascii4.startsWith('\x7fELF') ||
    (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) ||
    (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) ||
    (buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04)
  ) {
    throw new HttpError(400, 'Plaintext document binaries are rejected; client-side encryption required');
  }
}

const updateDocSchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  folderId: z.string().uuid().nullable().optional(),
  encryptedMetadata: z.string().min(8).max(32000).optional(),
  metadataNonce: z.string().min(8).max(128).optional(),
  searchTokens: z.array(z.string().max(128)).max(100).optional(),
});

// Short-lived HMAC signed URL endpoint (no public bucket exposure; strict signature + DB ownership check)
documentsRouter.get('/signed-download', async (req, res, next) => {
  try {
    const token = typeof req.query.token === 'string' ? req.query.token : '';
    const inline = req.query.inline === '1';
    const verified = verifySignedDownloadToken(token);
    if (!verified) {
      throw new HttpError(403, 'Invalid or expired download link');
    }

    const doc = await prisma.document.findFirst({
      where: {
        id: verified.documentId,
        userId: verified.userId,
        isDeleted: false,
      },
    });
    if (!doc) {
      throw new HttpError(404, 'Document not found');
    }

    const storage = getStorageAdapter();
    const isClientEncrypted = doc.encryptionVersion >= 2;
    const fileBuf =
      isClientEncrypted && storage.getRawObject
        ? await storage.getRawObject(doc.storageKey)
        : await storage.getDecryptedObject(doc.storageKey, `${doc.userId}:${doc.id}`);

    res.setHeader('Content-Type', isClientEncrypted ? 'application/octet-stream' : doc.mimeType);
    res.setHeader('X-Vault-Client-Encrypted', isClientEncrypted ? '1' : '0');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store, private');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    res.setHeader(
      'Content-Disposition',
      `${inline ? 'inline' : 'attachment'}; filename="sicurera-document${getExtForMime(doc.mimeType)}"`
    );

    res.send(fileBuf);
  } catch (err) {
    next(err);
  }
});

function getExtForMime(mime: string): string {
  switch (mime) {
    case 'application/pdf':
      return '.pdf';
    case 'image/png':
      return '.png';
    case 'image/jpeg':
      return '.jpg';
    case 'image/webp':
      return '.webp';
    case 'application/vnd.openxmlformats-officedocument.wordprocessingml.document':
      return '.docx';
    case 'text/markdown':
      return '.md';
    case 'text/csv':
      return '.csv';
    default:
      return '.txt';
  }
}

documentsRouter.use(requireAuth);

documentsRouter.get('/', async (req, res, next) => {
  try {
    const userId = req.authUser!.id;
    const rawFolderId = typeof req.query.folderId === 'string' ? req.query.folderId.trim() : undefined;
    const scope = typeof req.query.scope === 'string' ? req.query.scope : undefined;
    const sortBy = typeof req.query.sortBy === 'string' ? req.query.sortBy : 'createdAt';
    const order = req.query.order === 'asc' ? 'asc' : 'desc';

    const orderBy =
      sortBy === 'fileSize'
        ? { fileSize: order as 'asc' | 'desc' }
        : sortBy === 'mimeType'
          ? { mimeType: order as 'asc' | 'desc' }
          : sortBy === 'title'
            ? { title: order as 'asc' | 'desc' }
            : { createdAt: order as 'asc' | 'desc' };

    // Strict hierarchical visibility: default and ?folderId=root return ONLY folder_id IS NULL
    const folderFilter =
      scope === 'all'
        ? {}
        : !rawFolderId || rawFolderId === 'root' || rawFolderId === 'null'
          ? { folderId: null }
          : { folderId: rawFolderId };

    const [documents, favorites] = await Promise.all([
      prisma.document.findMany({
        where: {
          userId,
          isDeleted: false,
          ...folderFilter,
        },
        orderBy,
      }),
      prisma.favorite.findMany({
        where: { userId, resourceType: 'DOCUMENT' },
        select: { resourceId: true },
      }),
    ]);

    const favSet = new Set(favorites.map((f) => f.resourceId));
    res.json({
      documents: documents.map((d) => ({
        ...d,
        isFavorite: favSet.has(d.id),
      })),
    });
  } catch (err) {
    next(err);
  }
});

documentsRouter.post('/move-bulk', async (req, res, next) => {
  try {
    const userId = req.authUser!.id;
    const { documentIds, targetFolderId } = z
      .object({
        documentIds: z.array(z.string().uuid()).min(1).max(100),
        targetFolderId: z.string().uuid().nullable(),
      })
      .parse(req.body);

    if (targetFolderId !== null) {
      const targetFolder = await prisma.folder.findFirst({
        where: { id: targetFolderId, userId, isDeleted: false },
        select: { id: true },
      });
      if (!targetFolder) {
        throw new HttpError(404, 'Target folder not found');
      }
    }

    const result = await prisma.document.updateMany({
      where: {
        userId,
        id: { in: documentIds },
        isDeleted: false,
      },
      data: {
        folderId: targetFolderId,
      },
    });

    await logAuditEvent({
      userId,
      action: 'DOCUMENTS_MOVED',
      resourceType: 'DOCUMENT',
      metadata: { movedCount: result.count, targetFolderId: targetFolderId ?? 'root' },
      req,
    });

    res.json({ movedCount: result.count, targetFolderId });
  } catch (err) {
    next(err);
  }
});

const ALLOWED_DIRECT_UPLOAD_EXTS = new Map<string, string>([
  ['.pdf', 'application/pdf'],
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.webp', 'image/webp'],
  ['.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
  ['.txt', 'text/plain'],
  ['.md', 'text/markdown'],
  ['.csv', 'text/csv'],
]);

// Short-lived direct-to-R2 presigned upload authorization (bypasses Netlify 6 MB payload limit)
documentsRouter.post('/upload-url', async (req, res, next) => {
  try {
    const userId = req.authUser!.id;
    const { filename, mimeType, fileSize, folderId: rawFolderId } = z
      .object({
        filename: z.string().trim().min(1).max(200),
        mimeType: z.string().trim().min(1).max(160),
        fileSize: z.number().int().positive().max(env.maxFileSizeBytes),
        folderId: z.string().uuid().nullable().optional(),
      })
      .parse(req.body);

    const ext = path.extname(filename).toLowerCase();
    const mappedMime = ALLOWED_DIRECT_UPLOAD_EXTS.get(ext);
    if (!mappedMime) {
      throw new HttpError(400, `Unsupported or blocked file type: ${ext || 'unknown'}`);
    }

    const folderId = rawFolderId ?? null;
    if (folderId) {
      const folder = await prisma.folder.findFirst({
        where: { id: folderId, userId, isDeleted: false },
        select: { id: true },
      });
      if (!folder) {
        throw new HttpError(404, 'Target folder not found');
      }
    }

    await assertUploadWithinQuotaAndBudget(userId, fileSize);

    const storage = getStorageAdapter();
    if (!storage.createPresignedPutUrl) {
      res.json({
        directUploadSupported: false,
        storageProvider: storage.providerName,
      });
      return;
    }

    const docId = crypto.randomUUID();
    const storageKey = `users/${userId}/${folderId ?? 'root'}/${docId}${ext}`;
    const detectedMime = mimeType === mappedMime || mimeType.startsWith('image/') ? mimeType : mappedMime;
    const uploadUrl = await storage.createPresignedPutUrl(storageKey, 'application/octet-stream', 180);
    const uploadToken = createSignedUploadToken({
      docId,
      userId,
      folderId,
      storageKey,
      mimeType: detectedMime,
      fileSize,
    });

    res.json({
      directUploadSupported: true,
      storageProvider: storage.providerName,
      uploadUrl,
      uploadToken,
      docId,
      storageKey,
      expiresInSeconds: 180,
    });
  } catch (err) {
    next(err);
  }
});

documentsRouter.post('/confirm-upload', async (req, res, next) => {
  try {
    const userId = req.authUser!.id;
    const data = z
      .object({
        uploadToken: z.string().min(20),
        encryptedMetadata: z.string().min(8).max(48000),
        metadataNonce: z.string().min(8).max(128),
        fileHash: z.string().length(64),
        encryptionVersion: z.number().int().min(2).max(3).optional().default(3),
        searchTokens: z.array(z.string().max(128)).max(100).optional().default([]),
      })
      .parse(req.body);

    const claims = verifySignedUploadToken(data.uploadToken);
    if (!claims || claims.userId !== userId) {
      throw new HttpError(403, 'Invalid or expired upload authorization');
    }

    const storage = getStorageAdapter();
    const exists = await storage.objectExists(claims.storageKey);
    if (!exists) {
      throw new HttpError(400, 'Encrypted file was not found in private R2 storage');
    }

    await assertUploadWithinQuotaAndBudget(userId, claims.fileSize);

    const [doc] = await prisma.$transaction([
      prisma.document.create({
        data: {
          id: claims.docId,
          userId,
          folderId: claims.folderId,
          title: 'Encrypted Document',
          encryptedMetadata: data.encryptedMetadata,
          metadataNonce: data.metadataNonce,
          storageKey: claims.storageKey,
          mimeType: claims.mimeType,
          fileSize: claims.fileSize,
          fileHash: data.fileHash,
          encryptionVersion: data.encryptionVersion,
          searchTokens: data.searchTokens,
        },
      }),
      prisma.user.update({
        where: { id: userId },
        data: { storageUsedBytes: { increment: claims.fileSize } },
      }),
    ]);

    await logAuditEvent({
      userId,
      action: 'DOCUMENT_UPLOADED',
      resourceType: 'DOCUMENT',
      resourceId: doc.id,
      metadata: {
        fileSize: doc.fileSize,
        encryptionVersion: doc.encryptionVersion,
        directR2: true,
      },
      req,
    });

    res.status(201).json({ document: { ...doc, isFavorite: false } });
  } catch (err) {
    next(err);
  }
});

documentsRouter.post('/upload', upload.array('files', 10), async (req, res, next) => {
  try {
    const userId = req.authUser!.id;
    const files = (req.files as Express.Multer.File[] | undefined) ?? [];
    if (files.length === 0) {
      throw new HttpError(400, 'At least one file must be provided');
    }

    const isClientEncrypted = req.body.clientEncrypted === 'true';
    if (!isClientEncrypted) {
      throw new HttpError(
        400,
        'Zero-knowledge encryption required: documents must be encrypted in the browser before upload'
      );
    }

    const folderIdRaw = typeof req.body.folderId === 'string' ? req.body.folderId.trim() : '';
    const folderId =
      folderIdRaw && folderIdRaw !== 'null' && folderIdRaw !== 'undefined' && folderIdRaw !== 'root'
        ? folderIdRaw
        : null;

    if (folderId) {
      const folder = await prisma.folder.findFirst({
        where: { id: folderId, userId, isDeleted: false },
      });
      if (!folder) {
        throw new HttpError(404, 'Target folder not found');
      }
    }

    let parsedMetaList: Array<z.infer<typeof metadataItemSchema>> = [];
    if (typeof req.body.metadataItems === 'string') {
      parsedMetaList = z.array(metadataItemSchema).parse(JSON.parse(req.body.metadataItems));
    } else if (typeof req.body.encryptedMetadata === 'string' && typeof req.body.metadataNonce === 'string') {
      parsedMetaList = [
        metadataItemSchema.parse({
          docId: req.body.docId,
          title: req.body.title,
          encryptedMetadata: req.body.encryptedMetadata,
          metadataNonce: req.body.metadataNonce,
          mimeType: req.body.mimeType,
          encryptionVersion: req.body.encryptionVersion ? Number(req.body.encryptionVersion) : 3,
          searchTokens: req.body.searchTokens ? JSON.parse(req.body.searchTokens) : [],
        }),
      ];
    } else {
      throw new HttpError(400, 'Encrypted document metadata is required');
    }

    if (parsedMetaList.length !== files.length) {
      throw new HttpError(400, 'Metadata items count must match uploaded files count');
    }

    const totalSize = files.reduce((sum, f) => sum + f.size, 0);
    await assertUploadWithinQuotaAndBudget(userId, totalSize);

    // Validate extension allowlist & client ciphertext envelope (block dangerous extensions & plaintext uploads)
    const validated = files.map((file, idx) => {
      const meta = parsedMetaList[idx];
      const ext = path.extname(path.basename(file.originalname)).toLowerCase();
      const allowedMime = ALLOWED_DIRECT_UPLOAD_EXTS.get(ext);
      if (!allowedMime) {
        throw new HttpError(400, `Unsupported or blocked file type: ${ext || 'unknown'}`);
      }
      const encVer = meta.encryptionVersion ?? 3;
      assertValidClientCiphertextBuffer(file.buffer, encVer);
      return {
        file,
        meta,
        ext,
        mimeType: meta.mimeType && allowedMime ? meta.mimeType : allowedMime,
        encryptionVersion: encVer,
      };
    });

    const storage = getStorageAdapter();
    const createdDocs = [];

    for (const item of validated) {
      const docId = item.meta.docId || crypto.randomUUID();
      const storageKey = `users/${userId}/${folderId ?? 'root'}/${docId}${item.ext}`;
      // Store client-encrypted ciphertext directly without server-side key wrapping
      await storage.putRawObject(storageKey, item.file.buffer);

      const doc = await prisma.document.create({
        data: {
          id: docId,
          userId,
          folderId,
          title: 'Encrypted Document',
          encryptedMetadata: item.meta.encryptedMetadata,
          metadataNonce: item.meta.metadataNonce,
          storageKey,
          mimeType: item.mimeType,
          fileSize: item.file.size,
          fileHash: item.meta.fileHash || sha256Hex(item.file.buffer),
          encryptionVersion: item.encryptionVersion,
          searchTokens: item.meta.searchTokens,
        },
      });
      createdDocs.push({ ...doc, isFavorite: false });

      await logAuditEvent({
        userId,
        action: 'DOCUMENT_UPLOADED',
        resourceType: 'DOCUMENT',
        resourceId: doc.id,
        metadata: { fileSize: doc.fileSize, encryptionVersion: doc.encryptionVersion },
        req,
      });
    }

    await prisma.user.update({
      where: { id: userId },
      data: { storageUsedBytes: { increment: totalSize } },
    });

    res.status(201).json({ documents: createdDocs });
  } catch (err) {
    next(err);
  }
});

// Controlled per-user migration from legacy v1 (server-encrypted) -> v3 (client-encrypted chunked ZK)
documentsRouter.post('/:id/migrate-zk', upload.single('file'), async (req, res, next) => {
  try {
    const userId = req.authUser!.id;
    const file = req.file;
    if (!file) {
      throw new HttpError(400, 'Client-encrypted ciphertext file is required');
    }

    const targetDocId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
    const existing = await prisma.document.findFirst({
      where: { id: targetDocId, userId, isDeleted: false },
    });
    if (!existing) {
      throw new HttpError(404, 'Document not found');
    }
    if (existing.encryptionVersion >= 2) {
      throw new HttpError(409, 'Document is already zero-knowledge encrypted');
    }

    const body = z
      .object({
        encryptedMetadata: z.string().min(8).max(48000),
        metadataNonce: z.string().min(8).max(128),
        fileHash: z.string().length(64),
        searchTokens: z.string().optional(),
      })
      .parse(req.body);

    assertValidClientCiphertextBuffer(file.buffer, 3);
    const searchTokens = body.searchTokens ? (JSON.parse(body.searchTokens) as string[]) : [];

    const storage = getStorageAdapter();
    await storage.putRawObject(existing.storageKey, file.buffer);

    const sizeDelta = file.size - existing.fileSize;
    const updated = await prisma.document.update({
      where: { id: existing.id },
      data: {
        title: 'Encrypted Document',
        encryptedMetadata: body.encryptedMetadata,
        metadataNonce: body.metadataNonce,
        fileHash: body.fileHash,
        fileSize: file.size,
        encryptionVersion: 3,
        searchTokens,
      },
    });

    if (sizeDelta !== 0) {
      await prisma.user.update({
        where: { id: userId },
        data: { storageUsedBytes: { increment: sizeDelta } },
      });
    }

    await logAuditEvent({
      userId,
      action: 'DOCUMENT_MIGRATED_ZK',
      resourceType: 'DOCUMENT',
      resourceId: existing.id,
      req,
    });

    res.json({ document: updated });
  } catch (err) {
    next(err);
  }
});

documentsRouter.get('/:id', async (req, res, next) => {
  try {
    const userId = req.authUser!.id;
    const doc = await prisma.document.findFirst({
      where: { id: req.params.id, userId, isDeleted: false },
    });
    if (!doc) {
      throw new HttpError(404, 'Document not found');
    }

    await prisma.document.update({
      where: { id: doc.id },
      data: { lastAccessedAt: new Date() },
    });

    const fav = await prisma.favorite.findUnique({
      where: {
        userId_resourceType_resourceId: {
          userId,
          resourceType: 'DOCUMENT',
          resourceId: doc.id,
        },
      },
    });

    res.json({ document: { ...doc, isFavorite: Boolean(fav) } });
  } catch (err) {
    next(err);
  }
});

documentsRouter.patch('/:id', async (req, res, next) => {
  try {
    const userId = req.authUser!.id;
    const data = updateDocSchema.parse(req.body);

    const targetDocId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
    const existing = await prisma.document.findFirst({
      where: { id: targetDocId, userId, isDeleted: false },
    });
    if (!existing) {
      throw new HttpError(404, 'Document not found');
    }

    if (data.folderId !== undefined && data.folderId !== null) {
      const folder = await prisma.folder.findFirst({
        where: { id: data.folderId, userId, isDeleted: false },
      });
      if (!folder) {
        throw new HttpError(404, 'Target folder not found');
      }
    }

    const updated = await prisma.document.update({
      where: { id: existing.id },
      data: {
        ...(data.title !== undefined ? { title: data.title } : {}),
        ...(data.folderId !== undefined ? { folderId: data.folderId } : {}),
        ...(data.encryptedMetadata !== undefined ? { encryptedMetadata: data.encryptedMetadata } : {}),
        ...(data.metadataNonce !== undefined ? { metadataNonce: data.metadataNonce } : {}),
        ...(data.searchTokens !== undefined ? { searchTokens: data.searchTokens } : {}),
      },
    });

    res.json({ document: updated });
  } catch (err) {
    next(err);
  }
});

documentsRouter.get('/:id/signed-url', async (req, res, next) => {
  try {
    const userId = req.authUser!.id;
    const doc = await prisma.document.findFirst({
      where: { id: req.params.id, userId, isDeleted: false },
      select: { id: true, storageKey: true, encryptionVersion: true, mimeType: true },
    });
    if (!doc) {
      throw new HttpError(404, 'Document not found');
    }
    const storage = getStorageAdapter();
    if (doc.encryptionVersion >= 2 && storage.createPresignedGetUrl) {
      const presignedUrl = await storage.createPresignedGetUrl(doc.storageKey, 120);
      res.json({
        url: presignedUrl,
        clientEncrypted: true,
        encryptionVersion: doc.encryptionVersion,
        mimeType: doc.mimeType,
        expiresInSeconds: 120,
      });
      return;
    }
    const token = createSignedDownloadToken(doc.id, userId, 120);
    const inline = req.query.inline === '1' ? '&inline=1' : '';
    res.json({
      url: `/api/documents/signed-download?token=${encodeURIComponent(token)}${inline}`,
      clientEncrypted: doc.encryptionVersion >= 2,
      encryptionVersion: doc.encryptionVersion,
      mimeType: doc.mimeType,
      expiresInSeconds: 120,
    });
  } catch (err) {
    next(err);
  }
});

documentsRouter.get('/:id/download', async (req, res, next) => {
  try {
    const userId = req.authUser!.id;
    const inline = req.query.inline === '1';

    const doc = await prisma.document.findFirst({
      where: { id: req.params.id, userId, isDeleted: false },
    });
    if (!doc) {
      throw new HttpError(404, 'Document not found');
    }

    const storage = getStorageAdapter();
    const isClientEncrypted = doc.encryptionVersion >= 2;
    const fileBuf =
      isClientEncrypted && storage.getRawObject
        ? await storage.getRawObject(doc.storageKey)
        : await storage.getDecryptedObject(doc.storageKey, `${doc.userId}:${doc.id}`);

    await prisma.document.update({
      where: { id: doc.id },
      data: { lastAccessedAt: new Date() },
    });

    await logAuditEvent({
      userId,
      action: inline ? 'DOCUMENT_PREVIEWED' : 'DOCUMENT_DOWNLOADED',
      resourceType: 'DOCUMENT',
      resourceId: doc.id,
      req,
    });

    res.setHeader('Content-Type', isClientEncrypted ? 'application/octet-stream' : doc.mimeType);
    res.setHeader('X-Vault-Client-Encrypted', isClientEncrypted ? '1' : '0');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store, private');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    res.setHeader(
      'Content-Disposition',
      `${inline ? 'inline' : 'attachment'}; filename="sicurera-document${getExtForMime(doc.mimeType)}"`
    );

    res.send(fileBuf);
  } catch (err) {
    next(err);
  }
});

documentsRouter.delete('/:id', async (req, res, next) => {
  try {
    const userId = req.authUser!.id;
    const permanent = req.query.permanent === 'true';

    const doc = await prisma.document.findFirst({
      where: { id: req.params.id, userId },
    });
    if (!doc) {
      throw new HttpError(404, 'Document not found');
    }

    if (permanent) {
      const storage = getStorageAdapter();
      await storage.deleteObject(doc.storageKey).catch(() => undefined);

      await prisma.$transaction([
        prisma.trashItem.deleteMany({
          where: { userId, resourceType: 'DOCUMENT', resourceId: doc.id },
        }),
        prisma.favorite.deleteMany({
          where: { userId, resourceType: 'DOCUMENT', resourceId: doc.id },
        }),
        prisma.document.delete({ where: { id: doc.id } }),
      ]);
      await decrementUserStorageSafe(userId, doc.fileSize);

      await logAuditEvent({
        userId,
        action: 'DOCUMENT_DELETED_PERMANENT',
        resourceType: 'DOCUMENT',
        resourceId: doc.id,
        req,
      });

      res.json({ deleted: true, permanent: true });
      return;
    }

    const now = new Date();
    await prisma.$transaction([
      prisma.document.update({
        where: { id: doc.id },
        data: { isDeleted: true, deletedAt: now },
      }),
      prisma.trashItem.upsert({
        where: {
          userId_resourceType_resourceId: {
            userId,
            resourceType: 'DOCUMENT',
            resourceId: doc.id,
          },
        },
        update: { deletedAt: now },
        create: {
          userId,
          resourceType: 'DOCUMENT',
          resourceId: doc.id,
          encryptedLabel: doc.encryptedMetadata,
          labelNonce: doc.metadataNonce,
          deletedAt: now,
        },
      }),
    ]);

    await logAuditEvent({
      userId,
      action: 'DOCUMENT_TRASHED',
      resourceType: 'DOCUMENT',
      resourceId: doc.id,
      req,
    });

    res.json({ deleted: true, permanent: false });
  } catch (err) {
    next(err);
  }
});
