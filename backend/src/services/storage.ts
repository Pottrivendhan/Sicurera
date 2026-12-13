import fs from 'node:fs/promises';
import path from 'node:path';
import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
  HeadBucketCommand,
  CreateBucketCommand,
  HeadObjectCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { env } from '../config/env.js';
import { HttpError } from '../middleware/errorHandler.js';
import { encryptBufferAtRest, decryptBufferAtRest } from '../utils/crypto.js';

export interface StorageProvider {
  readonly providerName: 'local' | 'r2' | 's3';
  putEncryptedObject(key: string, plaintextBuffer: Buffer, aadContext: string): Promise<void>;
  putRawObject(key: string, ciphertextBuffer: Buffer): Promise<void>;
  getDecryptedObject(key: string, aadContext: string): Promise<Buffer>;
  getRawObject?(key: string): Promise<Buffer>;
  deleteObject(key: string): Promise<void>;
  objectExists(key: string): Promise<boolean>;
  createPresignedPutUrl?(key: string, contentType: string, ttlSeconds?: number): Promise<string>;
  createPresignedGetUrl?(key: string, ttlSeconds?: number): Promise<string>;
}

// Backwards-compatible alias
export type StorageAdapter = StorageProvider;

export class LocalStorageProvider implements StorageProvider {
  readonly providerName = 'local' as const;
  private baseDir: string;

  constructor(baseDir: string) {
    this.baseDir = path.resolve(baseDir);
  }

  private resolveSafePath(key: string): string {
    const normalized = key.replace(/\\/g, '/').replace(/^\/+/, '');
    if (normalized.includes('..')) {
      throw new Error('Invalid storage key');
    }
    const target = path.resolve(this.baseDir, normalized);
    if (!target.startsWith(this.baseDir + path.sep) && target !== this.baseDir) {
      throw new Error('Storage path traversal blocked');
    }
    return target;
  }

  async putEncryptedObject(key: string, plaintextBuffer: Buffer, aadContext: string): Promise<void> {
    const targetPath = this.resolveSafePath(key);
    await fs.mkdir(path.dirname(targetPath), { recursive: true });
    const encrypted = encryptBufferAtRest(plaintextBuffer, aadContext);
    await fs.writeFile(targetPath, encrypted);
  }

  async putRawObject(key: string, ciphertextBuffer: Buffer): Promise<void> {
    const targetPath = this.resolveSafePath(key);
    await fs.mkdir(path.dirname(targetPath), { recursive: true });
    await fs.writeFile(targetPath, ciphertextBuffer);
  }

  async getDecryptedObject(key: string, aadContext: string): Promise<Buffer> {
    const targetPath = this.resolveSafePath(key);
    const encrypted = await fs.readFile(targetPath);
    return decryptBufferAtRest(encrypted, aadContext);
  }

  async getRawObject(key: string): Promise<Buffer> {
    const targetPath = this.resolveSafePath(key);
    return fs.readFile(targetPath);
  }

  async deleteObject(key: string): Promise<void> {
    const targetPath = this.resolveSafePath(key);
    try {
      await fs.unlink(targetPath);
    } catch (err: unknown) {
      if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') {
        throw err;
      }
    }
  }

  async objectExists(key: string): Promise<boolean> {
    const targetPath = this.resolveSafePath(key);
    try {
      await fs.access(targetPath);
      return true;
    } catch {
      return false;
    }
  }
}

export interface R2Config {
  endpoint: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
}

export class CloudflareR2Provider implements StorageProvider {
  readonly providerName = 'r2' as const;
  private client: S3Client;
  private bucket: string;

  constructor(config: R2Config, customClient?: S3Client) {
    if (!config.bucket || !config.endpoint || !config.accessKeyId || !config.secretAccessKey) {
      throw new HttpError(
        503,
        'Cloudflare R2 is not configured. Set R2_ACCOUNT_ID/R2_ENDPOINT, R2_BUCKET_NAME, R2_ACCESS_KEY_ID, and R2_SECRET_ACCESS_KEY.'
      );
    }
    this.bucket = config.bucket;
    this.client =
      customClient ??
      new S3Client({
        region: 'auto',
        endpoint: config.endpoint,
        forcePathStyle: true,
        credentials: {
          accessKeyId: config.accessKeyId,
          secretAccessKey: config.secretAccessKey,
        },
      });
  }

  async putEncryptedObject(key: string, plaintextBuffer: Buffer, aadContext: string): Promise<void> {
    // Legacy v1 path only
    const encrypted = encryptBufferAtRest(plaintextBuffer, aadContext);
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: encrypted,
        ContentType: 'application/octet-stream',
        Metadata: {
          vaultx_encrypted: 'aes-256-gcm-v1',
        },
      })
    );
  }

  async putRawObject(key: string, ciphertextBuffer: Buffer): Promise<void> {
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: ciphertextBuffer,
        ContentType: 'application/octet-stream',
        Metadata: {
          vaultx_encrypted: 'client-aes-256-gcm-zk',
        },
      })
    );
  }

  async getDecryptedObject(key: string, aadContext: string): Promise<Buffer> {
    const response = await this.client.send(
      new GetObjectCommand({
        Bucket: this.bucket,
        Key: key,
      })
    );
    if (!response.Body) {
      throw new Error('R2 object body is empty');
    }
    const bytes = await response.Body.transformToByteArray();
    return decryptBufferAtRest(Buffer.from(bytes), aadContext);
  }

  async getRawObject(key: string): Promise<Buffer> {
    const response = await this.client.send(
      new GetObjectCommand({
        Bucket: this.bucket,
        Key: key,
      })
    );
    if (!response.Body) {
      throw new Error('R2 object body is empty');
    }
    const bytes = await response.Body.transformToByteArray();
    return Buffer.from(bytes);
  }

  async deleteObject(key: string): Promise<void> {
    await this.client.send(
      new DeleteObjectCommand({
        Bucket: this.bucket,
        Key: key,
      })
    );
  }

  async objectExists(key: string): Promise<boolean> {
    try {
      await this.client.send(
        new HeadObjectCommand({
          Bucket: this.bucket,
          Key: key,
        })
      );
      return true;
    } catch {
      return false;
    }
  }

  async createPresignedPutUrl(key: string, contentType: string, ttlSeconds = 180): Promise<string> {
    const command = new PutObjectCommand({
      Bucket: this.bucket,
      Key: key,
      ContentType: contentType,
      Metadata: {
        vaultx_encrypted: 'client-aes-256-gcm-v2',
      },
    });
    return getSignedUrl(this.client, command, { expiresIn: ttlSeconds });
  }

  async createPresignedGetUrl(key: string, ttlSeconds = 120): Promise<string> {
    const command = new GetObjectCommand({
      Bucket: this.bucket,
      Key: key,
    });
    return getSignedUrl(this.client, command, { expiresIn: ttlSeconds });
  }
}

class S3PrivateStorageAdapter implements StorageProvider {
  readonly providerName = 's3' as const;
  private client: S3Client;
  private bucket: string;
  private bucketVerified = false;

  constructor() {
    this.bucket = env.s3.bucket;
    this.client = new S3Client({
      endpoint: env.s3.endpoint,
      region: env.s3.region,
      forcePathStyle: env.s3.forcePathStyle,
      credentials: {
        accessKeyId: env.s3.accessKey,
        secretAccessKey: env.s3.secretKey,
      },
    });
  }

  private async ensureBucket(): Promise<void> {
    if (this.bucketVerified) return;
    try {
      await this.client.send(new HeadBucketCommand({ Bucket: this.bucket }));
      this.bucketVerified = true;
    } catch {
      await this.client.send(new CreateBucketCommand({ Bucket: this.bucket }));
      this.bucketVerified = true;
    }
  }

  async putEncryptedObject(key: string, plaintextBuffer: Buffer, aadContext: string): Promise<void> {
    await this.ensureBucket();
    const encrypted = encryptBufferAtRest(plaintextBuffer, aadContext);
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: encrypted,
        ContentType: 'application/octet-stream',
      })
    );
  }

  async putRawObject(key: string, ciphertextBuffer: Buffer): Promise<void> {
    await this.ensureBucket();
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: ciphertextBuffer,
        ContentType: 'application/octet-stream',
      })
    );
  }

  async getDecryptedObject(key: string, aadContext: string): Promise<Buffer> {
    const response = await this.client.send(
      new GetObjectCommand({
        Bucket: this.bucket,
        Key: key,
      })
    );
    if (!response.Body) {
      throw new Error('Object body is empty');
    }
    const bytes = await response.Body.transformToByteArray();
    return decryptBufferAtRest(Buffer.from(bytes), aadContext);
  }

  async getRawObject(key: string): Promise<Buffer> {
    const response = await this.client.send(
      new GetObjectCommand({
        Bucket: this.bucket,
        Key: key,
      })
    );
    if (!response.Body) {
      throw new Error('Object body is empty');
    }
    const bytes = await response.Body.transformToByteArray();
    return Buffer.from(bytes);
  }

  async deleteObject(key: string): Promise<void> {
    await this.client.send(
      new DeleteObjectCommand({
        Bucket: this.bucket,
        Key: key,
      })
    );
  }

  async objectExists(key: string): Promise<boolean> {
    try {
      await this.client.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key }));
      return true;
    } catch {
      return false;
    }
  }
}

let adapterInstance: StorageProvider | null = null;

export function setStorageProvider(provider: StorageProvider | null): void {
  adapterInstance = provider;
}

export function getStorageAdapter(): StorageProvider {
  if (!adapterInstance) {
    if (env.storageDriver === 'r2') {
      adapterInstance = new CloudflareR2Provider({
        endpoint: env.r2.endpoint,
        bucket: env.r2.bucket,
        accessKeyId: env.r2.accessKeyId,
        secretAccessKey: env.r2.secretAccessKey,
      });
    } else if (env.storageDriver === 's3') {
      adapterInstance = new S3PrivateStorageAdapter();
    } else {
      adapterInstance = new LocalStorageProvider(env.localStorageDir);
    }
  }
  return adapterInstance;
}
