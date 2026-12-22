import { randomUUID } from 'node:crypto';
import type { AppDb } from '../db/client.js';
import { auditLogs } from '../db/schema.js';

export interface AuditEntryInput {
  organisationId: string;
  shopId: string | null;
  actorUserId: string;
  deviceId?: string | null;
  entityType: string;
  entityId: string;
  action: string;
  fieldName?: string | null;
  oldValue?: string | null;
  newValue?: string | null;
}

export async function recordAudit(db: AppDb, entry: AuditEntryInput): Promise<void> {
  await db.insert(auditLogs).values({
    id: randomUUID(),
    organisationId: entry.organisationId,
    shopId: entry.shopId,
    actorUserId: entry.actorUserId,
    deviceId: entry.deviceId ?? null,
    entityType: entry.entityType,
    entityId: entry.entityId,
    action: entry.action,
    fieldName: entry.fieldName ?? null,
    oldValue: entry.oldValue ?? null,
    newValue: entry.newValue ?? null,
  });
}
