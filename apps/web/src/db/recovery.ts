import type { RecoveryExportBundle, SyncOutboxItem } from '@pos/shared';
import { CURRENT_OUTBOX_SCHEMA_VERSION, type PosLocalDb } from './posDb';

/**
 * Exports all unsynced (pending / sending / failed) local outbox items
 * to a portable JSON recovery bundle so sales can never be trapped on a device.
 */
export async function buildLocalRecoveryBundle(
  db: PosLocalDb,
  shopId: string,
): Promise<RecoveryExportBundle> {
  const rows = (
    await db.outbox
      .where('shopId')
      .equals(shopId)
      .filter((e) => e.status !== 'synced')
      .toArray()
  ).sort((a, b) => a.createdAt.localeCompare(b.createdAt));

  const items: SyncOutboxItem[] = rows.map(
    (entry) =>
      ({
        outboxId: entry.id,
        type: entry.type,
        schemaVersion: entry.schemaVersion,
        clientCreatedAt: entry.createdAt,
        payload: entry.payload,
      }) as SyncOutboxItem,
  );

  return {
    exportedAt: new Date().toISOString(),
    shopId,
    schemaVersion: CURRENT_OUTBOX_SCHEMA_VERSION,
    items,
  };
}
