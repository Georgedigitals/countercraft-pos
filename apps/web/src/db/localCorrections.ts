import type { SaleDto } from '@pos/shared';
import {
  CURRENT_OUTBOX_SCHEMA_VERSION,
  type LocalCorrectionRecord,
  type LocalStockMovementRecord,
  type OutboxRecord,
  type PosLocalDb,
} from './posDb';

export async function commitLocalRefund(
  db: PosLocalDb,
  params: {
    shopId: string;
    userId: string;
    deviceId: string | null;
    sale: SaleDto;
    reason: string;
    returnToStock: boolean;
    managerOverridePin?: string;
    items: Array<{ saleItemId: string; productId: string; quantity: number; amountMinor: number }>;
  },
): Promise<{ correction: LocalCorrectionRecord; outboxEntry: OutboxRecord }> {
  const correctionId = crypto.randomUUID();
  const nowIso = new Date().toISOString();
  const totalMinor = params.items.reduce((acc, i) => acc + i.amountMinor, 0);

  const movements: LocalStockMovementRecord[] = params.returnToStock
    ? params.items.map((item) => ({
        id: crypto.randomUUID(),
        shopId: params.shopId,
        productId: item.productId,
        saleId: correctionId,
        type: 'refund',
        quantityDelta: item.quantity,
        reason: `Offline refund for ${params.sale.receiptNumber}: ${params.reason}`,
        userId: params.userId,
        deviceId: params.deviceId,
        synced: 0,
        createdAt: nowIso,
      }))
    : [];

  const correction: LocalCorrectionRecord = {
    id: correctionId,
    shopId: params.shopId,
    type: 'refund',
    originalSaleId: params.sale.id,
    reason: params.reason,
    returnToStock: params.returnToStock,
    totalMinor,
    syncStatus: 'pending',
    createdAt: nowIso,
  };

  const outboxEntry: OutboxRecord = {
    id: crypto.randomUUID(),
    shopId: params.shopId,
    type: 'refund',
    schemaVersion: CURRENT_OUTBOX_SCHEMA_VERSION,
    status: 'pending',
    attempts: 0,
    lastError: null,
    createdAt: nowIso,
    payload: {
      id: correctionId,
      originalSaleId: params.sale.id,
      reason: params.reason,
      returnToStock: params.returnToStock,
      ...(params.managerOverridePin ? { managerOverridePin: params.managerOverridePin } : {}),
      items: params.items.map((item, idx) => ({
        saleItemId: item.saleItemId,
        productId: item.productId,
        quantity: item.quantity,
        ...(movements[idx] ? { movementId: movements[idx]!.id } : {}),
      })),
      clientCreatedAt: nowIso,
    },
  };

  await db.transaction('rw', [db.corrections, db.stockMovements, db.outbox], async () => {
    await db.corrections.add(correction);
    if (movements.length > 0) {
      await db.stockMovements.bulkAdd(movements);
    }
    await db.outbox.add(outboxEntry);
  });

  return { correction, outboxEntry };
}

export async function commitLocalVoid(
  db: PosLocalDb,
  params: {
    shopId: string;
    reason: string;
    totalMinor: number;
    itemsSummary: string;
  },
): Promise<{ correction: LocalCorrectionRecord; outboxEntry: OutboxRecord }> {
  const correctionId = crypto.randomUUID();
  const nowIso = new Date().toISOString();

  const correction: LocalCorrectionRecord = {
    id: correctionId,
    shopId: params.shopId,
    type: 'void',
    originalSaleId: null,
    reason: params.reason,
    returnToStock: false,
    totalMinor: params.totalMinor,
    syncStatus: 'pending',
    createdAt: nowIso,
  };

  const outboxEntry: OutboxRecord = {
    id: crypto.randomUUID(),
    shopId: params.shopId,
    type: 'void',
    schemaVersion: CURRENT_OUTBOX_SCHEMA_VERSION,
    status: 'pending',
    attempts: 0,
    lastError: null,
    createdAt: nowIso,
    payload: {
      id: correctionId,
      reason: params.reason,
      totalMinor: params.totalMinor,
      itemsSummary: params.itemsSummary,
      clientCreatedAt: nowIso,
    },
  };

  await db.transaction('rw', [db.corrections, db.outbox], async () => {
    await db.corrections.add(correction);
    await db.outbox.add(outboxEntry);
  });

  return { correction, outboxEntry };
}
