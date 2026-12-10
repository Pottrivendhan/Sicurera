import type { Request } from 'express';
import { prisma } from '../db/prisma.js';

export interface AuditInput {
  userId: string;
  action: string;
  resourceType?: string;
  resourceId?: string;
  metadata?: Record<string, string | number | boolean | null>;
  req?: Request;
}

export async function logAuditEvent(input: AuditInput): Promise<void> {
  try {
    const ipAddress = input.req
      ? (input.req.headers['x-forwarded-for']?.toString().split(',')[0]?.trim() ||
        input.req.ip ||
        'unknown')
      : undefined;
    const userAgent = input.req ? (input.req.headers['user-agent'] || 'unknown').slice(0, 250) : undefined;

    await prisma.auditLog.create({
      data: {
        userId: input.userId,
        action: input.action,
        resourceType: input.resourceType,
        resourceId: input.resourceId,
        ipAddress,
        userAgent,
        metadata: input.metadata ?? undefined,
      },
    });
  } catch {
    // Audit logging should never crash a primary request flow, and never log sensitive payloads.
  }
}
