import path from 'node:path';

export interface ValidatedFile {
  safeOriginalName: string;
  extension: string;
  detectedMimeType: string;
}

const BLOCKED_EXTENSIONS = new Set([
  '.exe', '.dll', '.bat', '.cmd', '.ps1', '.sh', '.bash', '.zsh',
  '.js', '.mjs', '.cjs', '.ts', '.jsx', '.tsx', '.html', '.htm',
  '.svg', '.php', '.py', '.rb', '.pl', '.jar', '.msi', '.vbs',
  '.vbe', '.scr', '.com', '.pif', '.hta', '.wsf', '.reg',
]);

const ALLOWED_EXTENSIONS = new Map<string, string[]>([
  ['.pdf', ['application/pdf']],
  ['.png', ['image/png']],
  ['.jpg', ['image/jpeg']],
  ['.jpeg', ['image/jpeg']],
  ['.webp', ['image/webp']],
  ['.docx', ['application/vnd.openxmlformats-officedocument.wordprocessingml.document']],
  ['.txt', ['text/plain']],
  ['.md', ['text/markdown', 'text/plain']],
  ['.csv', ['text/csv', 'application/csv', 'text/plain']],
]);

function startsWithBytes(buf: Buffer, bytes: number[]): boolean {
  if (buf.length < bytes.length) return false;
  for (let i = 0; i < bytes.length; i++) {
    if (buf[i] !== bytes[i]) return false;
  }
  return true;
}

function hasExecutableSignature(buf: Buffer): boolean {
  // Windows PE (MZ), ELF, Mach-O, Java class, Shebang
  if (startsWithBytes(buf, [0x4d, 0x5a])) return true; // MZ
  if (startsWithBytes(buf, [0x7f, 0x45, 0x4c, 0x46])) return true; // \x7fELF
  if (startsWithBytes(buf, [0xfe, 0xed, 0xfa, 0xce])) return true;
  if (startsWithBytes(buf, [0xce, 0xfa, 0xed, 0xfe])) return true;
  if (startsWithBytes(buf, [0xcf, 0xfa, 0xed, 0xfe])) return true;
  if (startsWithBytes(buf, [0xca, 0xfe, 0xba, 0xbe])) return true;
  if (startsWithBytes(buf, [0x23, 0x21])) return true; // #!
  return false;
}

function sanitizeFilename(rawName: string): string {
  const base = path.basename(rawName).replace(/[\x00-\x1f\x7f<>:"/\\|?*]/g, '_').trim();
  return base.slice(0, 180) || 'document';
}

export function validateUploadedFile(
  originalName: string,
  claimedMimeType: string,
  buffer: Buffer
): ValidatedFile {
  if (!buffer || buffer.length === 0) {
    throw new Error('Uploaded file is empty');
  }

  const safeOriginalName = sanitizeFilename(originalName);
  const ext = path.extname(safeOriginalName).toLowerCase();

  if (!ext || BLOCKED_EXTENSIONS.has(ext) || !ALLOWED_EXTENSIONS.has(ext)) {
    throw new Error(`Unsupported or blocked file type: ${ext || 'unknown'}`);
  }

  if (hasExecutableSignature(buffer)) {
    throw new Error('Executable or script file signatures are strictly prohibited');
  }

  // Magic-byte signature verification per allowlisted extension
  if (ext === '.pdf') {
    const header = buffer.subarray(0, 1024).toString('latin1');
    if (!header.includes('%PDF-')) {
      throw new Error('File content does not match PDF signature');
    }
    return { safeOriginalName, extension: ext, detectedMimeType: 'application/pdf' };
  }

  if (ext === '.png') {
    if (!startsWithBytes(buffer, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
      throw new Error('File content does not match PNG signature');
    }
    return { safeOriginalName, extension: ext, detectedMimeType: 'image/png' };
  }

  if (ext === '.jpg' || ext === '.jpeg') {
    if (!startsWithBytes(buffer, [0xff, 0xd8, 0xff])) {
      throw new Error('File content does not match JPEG signature');
    }
    return { safeOriginalName, extension: ext, detectedMimeType: 'image/jpeg' };
  }

  if (ext === '.webp') {
    const riff = buffer.subarray(0, 4).toString('ascii') === 'RIFF';
    const webp = buffer.subarray(8, 12).toString('ascii') === 'WEBP';
    if (!riff || !webp) {
      throw new Error('File content does not match WEBP signature');
    }
    return { safeOriginalName, extension: ext, detectedMimeType: 'image/webp' };
  }

  if (ext === '.docx') {
    // DOCX is a ZIP container (PK\x03\x04) containing word/ entries
    if (!startsWithBytes(buffer, [0x50, 0x4b, 0x03, 0x04])) {
      throw new Error('File content does not match DOCX signature');
    }
    if (!buffer.includes(Buffer.from('word/', 'ascii')) && !buffer.includes(Buffer.from('[Content_Types].xml', 'ascii'))) {
      throw new Error('Archive does not appear to be a valid DOCX document');
    }
    return {
      safeOriginalName,
      extension: ext,
      detectedMimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    };
  }

  // Plain text / Markdown / CSV safety check
  if (buffer.includes(0x00)) {
    throw new Error('Binary content is not allowed in text documents');
  }
  const sample = buffer.subarray(0, 4096).toString('utf8').toLowerCase();
  if (sample.includes('<script') || sample.includes('<!doctype html') || sample.includes('<html')) {
    throw new Error('HTML or script content is not allowed');
  }

  const allowedMimes = ALLOWED_EXTENSIONS.get(ext)!;
  const resolvedMime = allowedMimes.includes(claimedMimeType) ? claimedMimeType : allowedMimes[0];

  return {
    safeOriginalName,
    extension: ext,
    detectedMimeType: resolvedMime,
  };
}
