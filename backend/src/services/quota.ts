import { prisma } from '../db/prisma.js';
import { env } from '../config/env.js';
import { HttpError } from '../middleware/errorHandler.js';
import { getStorageAdapter } from './storage.js';

export interface StorageQuotaSnapshot {
  userUsedBytes: number;
  userQuotaBytes: number;
  globalUsedBytes: number;
  globalBudgetBytes: number;
  globalRemainingBytes: number;
  billingProtectionActive: boolean;
  storageProvider: 'local' | 'r2' | 's3';
}

export function getQuotaLimits() {
  const userQuotaBytes = process.env.USER_STORAGE_QUOTA_BYTES
    ? Number(process.env.USER_STORAGE_QUOTA_BYTES)
    : env.userStorageQuotaBytes;

  const globalBudgetBytes = process.env.GLOBAL_STORAGE_BUDGET_BYTES
    ? Number(process.env.GLOBAL_STORAGE_BUDGET_BYTES)
    : env.globalFreeBudgetBytes;

  const allowPaidStorage =
    process.env.ALLOW_PAID_STORAGE !== undefined
      ? process.env.ALLOW_PAID_STORAGE === 'true'
      : env.allowPaidStorage;

  return {
    userQuotaBytes,
    globalBudgetBytes,
    allowPaidStorage,
  };
}

export async function getGlobalUsedBytes(): Promise<number> {
  const agg = await prisma.user.aggregate({
    _sum: { storageUsedBytes: true },
  });
  return Number(agg._sum.storageUsedBytes ?? 0);
}

export async function getStorageQuotaSnapshot(userId: string): Promise<StorageQuotaSnapshot> {
  const [user, globalUsedBytes] = await Promise.all([
    prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { storageUsedBytes: true },
    }),
    getGlobalUsedBytes(),
  ]);

  const { userQuotaBytes, globalBudgetBytes, allowPaidStorage } = getQuotaLimits();
  const userUsedBytes = Number(user.storageUsedBytes);
  const globalRemainingBytes = Math.max(0, globalBudgetBytes - globalUsedBytes);

  return {
    userUsedBytes,
    userQuotaBytes,
    globalUsedBytes,
    globalBudgetBytes,
    globalRemainingBytes,
    billingProtectionActive: !allowPaidStorage,
    storageProvider: getStorageAdapter().providerName,
  };
}

export async function assertUploadWithinQuotaAndBudget(
  userId: string,
  incomingBytes: number
): Promise<StorageQuotaSnapshot> {
  const snapshot = await getStorageQuotaSnapshot(userId);
  const { allowPaidStorage } = getQuotaLimits();

  if (snapshot.userUsedBytes + incomingBytes > snapshot.userQuotaBytes) {
    throw new HttpError(
      413,
      `Personal storage quota exceeded (${snapshot.userUsedBytes + incomingBytes} bytes exceeds ${snapshot.userQuotaBytes} bytes limit).`
    );
  }

  if (!allowPaidStorage && snapshot.globalUsedBytes + incomingBytes > snapshot.globalBudgetBytes) {
    throw new HttpError(
      413,
      `Global free-tier storage budget exceeded (${snapshot.globalRemainingBytes} bytes remaining in shared 10 GB free allowance). Upload rejected by billing protection.`
    );
  }

  return snapshot;
}

export async function decrementUserStorageSafe(userId: string, freedBytes: number): Promise<void> {
  if (freedBytes <= 0) return;
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { storageUsedBytes: true },
  });
  if (!user) return;
  const nextBytes = Math.max(0, Number(user.storageUsedBytes) - freedBytes);
  await prisma.user.update({
    where: { id: userId },
    data: { storageUsedBytes: BigInt(nextBytes) },
  });
}
