import { randomBytes, toArrayBuffer, zeroize } from './keyDerivation';

/**
 * Authenticated Chunked File Encryption Format (v3):
 * [4 bytes magic "VX3\x01"]
 * [4 bytes uint32 BE header length]
 * [header JSON bytes: { version: 3, docId, mimeType, chunkSize, totalPlainSize, totalChunks, wrappedFileKeyB64, fileKeyNonceB64 }]
 * [chunk_0: 12-byte nonce + AES-256-GCM(chunk_0, AAD = `${docId}:v3:${index}:${totalChunks}:${plainLen}`)]
 * ...
 */

const MAGIC = new Uint8Array([0x56, 0x58, 0x33, 0x01]); // "VX3\x01"
export const DEFAULT_CHUNK_SIZE = 1024 * 1024; // 1 MiB chunks for streaming-safe memory & integrity

interface ChunkedFileHeader {
  version: 3;
  algorithm: 'AES-256-GCM-CHUNKED';
  docId: string;
  mimeType: string;
  chunkSize: number;
  totalPlainSize: number;
  totalChunks: number;
  wrappedFileKey: string;
  fileKeyNonce: string;
}

function encodeBase64(bytes: Uint8Array): string {
  let binary = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode(...bytes.subarray(i, i + step));
  }
  return btoa(binary);
}

function decodeBase64(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function buildChunkAad(docId: string, chunkIndex: number, totalChunks: number, plainLen: number): Uint8Array {
  return new TextEncoder().encode(`sicurera:file:${docId}:v3:${chunkIndex}/${totalChunks}:${plainLen}`);
}

export async function encryptFileChunked(
  filesKey: CryptoKey,
  file: Blob,
  options: { docId: string; mimeType: string; chunkSize?: number }
): Promise<{
  encryptedBlob: Blob;
  ciphertextSha256: string;
  encryptedSize: number;
  totalChunks: number;
  encryptionVersion: 3;
}> {
  const chunkSize = options.chunkSize ?? DEFAULT_CHUNK_SIZE;
  const totalPlainSize = file.size;
  const totalChunks = Math.max(1, Math.ceil(totalPlainSize / chunkSize));

  // Dedicated per-file 256-bit File Encryption Key (FEK) wrapped by vault filesKey
  const rawFek = randomBytes(32);
  const fek = await crypto.subtle.importKey('raw', toArrayBuffer(rawFek), { name: 'AES-GCM' }, false, [
    'encrypt',
  ]);
  const fileKeyNonce = randomBytes(12);
  const keyWrapAad = new TextEncoder().encode(`sicurera:fek-wrap:${options.docId}:v3`);
  const wrappedFekBuf = await crypto.subtle.encrypt(
    {
      name: 'AES-GCM',
      iv: toArrayBuffer(fileKeyNonce),
      additionalData: toArrayBuffer(keyWrapAad),
    },
    filesKey,
    toArrayBuffer(rawFek)
  );
  zeroize(rawFek);

  const header: ChunkedFileHeader = {
    version: 3,
    algorithm: 'AES-256-GCM-CHUNKED',
    docId: options.docId,
    mimeType: options.mimeType,
    chunkSize,
    totalPlainSize,
    totalChunks,
    wrappedFileKey: encodeBase64(new Uint8Array(wrappedFekBuf)),
    fileKeyNonce: encodeBase64(fileKeyNonce),
  };

  const headerBytes = new TextEncoder().encode(JSON.stringify(header));
  const prefix = new Uint8Array(8 + headerBytes.length);
  prefix.set(MAGIC, 0);
  new DataView(prefix.buffer).setUint32(4, headerBytes.length, false);
  prefix.set(headerBytes, 8);

  const parts: BlobPart[] = [toArrayBuffer(prefix)];

  for (let idx = 0; idx < totalChunks; idx++) {
    const start = idx * chunkSize;
    const end = Math.min(totalPlainSize, start + chunkSize);
    const sliceBuf = await file.slice(start, end).arrayBuffer();
    const iv = randomBytes(12);
    const aad = buildChunkAad(options.docId, idx, totalChunks, sliceBuf.byteLength);

    const cipherBuf = await crypto.subtle.encrypt(
      {
        name: 'AES-GCM',
        iv: toArrayBuffer(iv),
        additionalData: toArrayBuffer(aad),
      },
      fek,
      sliceBuf
    );

    const chunkFrame = new Uint8Array(12 + cipherBuf.byteLength);
    chunkFrame.set(iv, 0);
    chunkFrame.set(new Uint8Array(cipherBuf), 12);
    parts.push(toArrayBuffer(chunkFrame));
  }

  const encryptedBlob = new Blob(parts, { type: 'application/octet-stream' });
  const digestBuf = await crypto.subtle.digest('SHA-256', await encryptedBlob.arrayBuffer());
  const ciphertextSha256 = Array.from(new Uint8Array(digestBuf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');

  return {
    encryptedBlob,
    ciphertextSha256,
    encryptedSize: encryptedBlob.size,
    totalChunks,
    encryptionVersion: 3,
  };
}

export async function decryptFilePayload(
  keys: { filesKey: CryptoKey; dek: CryptoKey },
  payloadBuffer: ArrayBuffer,
  expectedDocId?: string
): Promise<{ plainBuffer: ArrayBuffer; mimeType?: string }> {
  const bytes = new Uint8Array(payloadBuffer);

  // Check v3 chunked magic header "VX3\x01"
  if (
    bytes.length >= 12 &&
    bytes[0] === MAGIC[0] &&
    bytes[1] === MAGIC[1] &&
    bytes[2] === MAGIC[2] &&
    bytes[3] === MAGIC[3]
  ) {
    const headerLen = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(4, false);
    if (8 + headerLen > bytes.length) {
      throw new Error('Corrupted encrypted file header');
    }
    const headerJson = new TextDecoder().decode(bytes.subarray(8, 8 + headerLen));
    const header = JSON.parse(headerJson) as ChunkedFileHeader;
    if (header.version !== 3 || header.algorithm !== 'AES-256-GCM-CHUNKED') {
      throw new Error('Unsupported chunked encryption format');
    }
    if (expectedDocId && header.docId !== expectedDocId) {
      throw new Error('Document identity mismatch in encrypted file header');
    }

    const keyWrapAad = new TextEncoder().encode(`sicurera:fek-wrap:${header.docId}:v3`);
    const rawFekBuf = await crypto.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: toArrayBuffer(decodeBase64(header.fileKeyNonce)),
        additionalData: toArrayBuffer(keyWrapAad),
      },
      keys.filesKey,
      toArrayBuffer(decodeBase64(header.wrappedFileKey))
    );
    const fek = await crypto.subtle.importKey('raw', rawFekBuf, { name: 'AES-GCM' }, false, ['decrypt']);

    let offset = 8 + headerLen;
    const plainChunks: Uint8Array[] = [];
    let totalDecrypted = 0;

    for (let idx = 0; idx < header.totalChunks; idx++) {
      const remainingPlain = header.totalPlainSize - totalDecrypted;
      const expectedPlainLen = Math.min(header.chunkSize, remainingPlain);
      const expectedFrameLen = 12 + expectedPlainLen + 16; // 12B IV + plain + 16B GCM tag

      if (offset + expectedFrameLen > bytes.length) {
        throw new Error(`Truncated or corrupted chunk ${idx}`);
      }

      const iv = bytes.subarray(offset, offset + 12);
      const cipherWithTag = bytes.subarray(offset + 12, offset + expectedFrameLen);
      const aad = buildChunkAad(header.docId, idx, header.totalChunks, expectedPlainLen);

      const plainChunkBuf = await crypto.subtle.decrypt(
        {
          name: 'AES-GCM',
          iv: toArrayBuffer(iv),
          additionalData: toArrayBuffer(aad),
        },
        fek,
        toArrayBuffer(cipherWithTag)
      );

      const plainU8 = new Uint8Array(plainChunkBuf);
      plainChunks.push(plainU8);
      totalDecrypted += plainU8.length;
      offset += expectedFrameLen;
    }

    if (offset !== bytes.length || totalDecrypted !== header.totalPlainSize) {
      throw new Error('Encrypted file length mismatch or trailing bytes detected');
    }

    const merged = new Uint8Array(totalDecrypted);
    let writePos = 0;
    for (const c of plainChunks) {
      merged.set(c, writePos);
      writePos += c.length;
    }
    return { plainBuffer: merged.buffer, mimeType: header.mimeType };
  }

  // Fallback for v2 single-shot client-encrypted files ([12B IV][ciphertext+tag])
  if (bytes.length < 28) {
    throw new Error('Encrypted file payload is corrupted');
  }
  const iv = bytes.subarray(0, 12);
  const ciphertext = bytes.subarray(12);
  const plainBuffer = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: toArrayBuffer(iv) },
    keys.dek,
    toArrayBuffer(ciphertext)
  );
  return { plainBuffer };
}
