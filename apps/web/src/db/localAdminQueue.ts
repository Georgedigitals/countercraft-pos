import type { CustomerDto, ProductDto } from '@pos/shared';
import type { PosLocalDb } from './posDb';
import { api } from '../lib/api';

export type AdminQueueItem =
  | {
      id: string;
      shopId: string;
      kind: 'customer_create';
      localId: string;
      payload: { fullName: string; phone: string };
      createdAt: string;
    }
  | {
      id: string;
      shopId: string;
      kind: 'stock_receive';
      movementId: string;
      payload: {
        reason: string;
        items: Array<{
          movementId: string;
          productId: string;
          quantity: number;
          batchCode?: string;
          expiresAt?: string | null;
        }>;
      };
      createdAt: string;
    }
  | {
      id: string;
      shopId: string;
      kind: 'stock_adjust';
      movementId: string;
      payload: {
        movementId: string;
        productId: string;
        quantityDelta: number;
        reason: string;
      };
      createdAt: string;
    }
  | {
      id: string;
      shopId: string;
      kind: 'product_create';
      localId: string;
      payload: Record<string, unknown>;
      createdAt: string;
    }
  | {
      id: string;
      shopId: string;
      kind: 'product_update';
      productId: string;
      payload: Record<string, unknown>;
      createdAt: string;
    };

function queueKey(shopId: string): string {
  return `offlineAdminQueue:${shopId}`;
}

export async function getAdminQueue(db: PosLocalDb, shopId: string): Promise<AdminQueueItem[]> {
  const row = await db.meta.get(queueKey(shopId));
  if (!row || typeof row.value !== 'string') return [];
  try {
    const parsed = JSON.parse(row.value) as AdminQueueItem[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

async function saveAdminQueue(
  db: PosLocalDb,
  shopId: string,
  items: AdminQueueItem[],
): Promise<void> {
  await db.meta.put({ key: queueKey(shopId), value: JSON.stringify(items) });
}

export async function enqueueAdminAction(
  db: PosLocalDb,
  item: AdminQueueItem,
): Promise<void> {
  const list = await getAdminQueue(db, item.shopId);
  list.push(item);
  await saveAdminQueue(db, item.shopId, list);
}

export async function queueOfflineCustomer(
  db: PosLocalDb,
  params: { shopId: string; fullName: string; phone: string },
): Promise<CustomerDto> {
  const localId = crypto.randomUUID();
  const nowIso = new Date().toISOString();
  const customer: CustomerDto = {
    id: localId,
    shopId: params.shopId,
    fullName: params.fullName,
    phone: params.phone,
    loyaltyPoints: 0,
    status: 'active',
    createdAt: nowIso,
  };
  await db.customers.put(customer);
  await enqueueAdminAction(db, {
    id: crypto.randomUUID(),
    shopId: params.shopId,
    kind: 'customer_create',
    localId,
    payload: { fullName: params.fullName, phone: params.phone },
    createdAt: nowIso,
  });
  return customer;
}

export async function queueOfflineStockReceive(
  db: PosLocalDb,
  params: {
    shopId: string;
    userId: string;
    deviceId: string | null;
    productId: string;
    quantity: number;
    reason: string;
    batchCode?: string;
    expiresAt?: string | null;
  },
): Promise<void> {
  const movementId = crypto.randomUUID();
  const nowIso = new Date().toISOString();
  await db.stockMovements.put({
    id: movementId,
    shopId: params.shopId,
    productId: params.productId,
    saleId: null,
    type: 'purchase',
    quantityDelta: params.quantity,
    reason: params.reason || 'Offline stock delivery received',
    userId: params.userId,
    deviceId: params.deviceId,
    synced: 0,
    createdAt: nowIso,
  });
  await enqueueAdminAction(db, {
    id: crypto.randomUUID(),
    shopId: params.shopId,
    kind: 'stock_receive',
    movementId,
    payload: {
      reason: params.reason || 'Offline stock delivery received',
      items: [
        {
          movementId,
          productId: params.productId,
          quantity: params.quantity,
          ...(params.batchCode ? { batchCode: params.batchCode } : {}),
          ...(params.expiresAt ? { expiresAt: params.expiresAt } : {}),
        },
      ],
    },
    createdAt: nowIso,
  });
}

export async function queueOfflineStockAdjust(
  db: PosLocalDb,
  params: {
    shopId: string;
    userId: string;
    deviceId: string | null;
    productId: string;
    quantityDelta: number;
    reason: string;
  },
): Promise<void> {
  const movementId = crypto.randomUUID();
  const nowIso = new Date().toISOString();
  await db.stockMovements.put({
    id: movementId,
    shopId: params.shopId,
    productId: params.productId,
    saleId: null,
    type: 'adjustment',
    quantityDelta: params.quantityDelta,
    reason: params.reason,
    userId: params.userId,
    deviceId: params.deviceId,
    synced: 0,
    createdAt: nowIso,
  });
  await enqueueAdminAction(db, {
    id: crypto.randomUUID(),
    shopId: params.shopId,
    kind: 'stock_adjust',
    movementId,
    payload: {
      movementId,
      productId: params.productId,
      quantityDelta: params.quantityDelta,
      reason: params.reason,
    },
    createdAt: nowIso,
  });
}

export async function queueOfflineProductCreate(
  db: PosLocalDb,
  shopId: string,
  payload: Record<string, unknown>,
  localProduct: ProductDto,
): Promise<void> {
  await db.products.put(localProduct);
  await db.stockSnapshots.put({
    shopId,
    productId: localProduct.id,
    quantity: localProduct.currentStock,
    capturedAt: new Date().toISOString(),
  });
  await enqueueAdminAction(db, {
    id: crypto.randomUUID(),
    shopId,
    kind: 'product_create',
    localId: localProduct.id,
    payload,
    createdAt: new Date().toISOString(),
  });
}

export async function queueOfflineProductUpdate(
  db: PosLocalDb,
  shopId: string,
  productId: string,
  payload: Record<string, unknown>,
  updatedLocal: ProductDto,
): Promise<void> {
  await db.products.put(updatedLocal);
  await enqueueAdminAction(db, {
    id: crypto.randomUUID(),
    shopId,
    kind: 'product_update',
    productId,
    payload,
    createdAt: new Date().toISOString(),
  });
}

export async function flushAdminQueue(
  db: PosLocalDb,
  shopId: string,
  accessToken: string,
): Promise<{ syncedCount: number; remainingCount: number }> {
  const queue = await getAdminQueue(db, shopId);
  if (queue.length === 0) return { syncedCount: 0, remainingCount: 0 };

  const remaining: AdminQueueItem[] = [];
  let syncedCount = 0;

  for (const item of queue) {
    try {
      if (item.kind === 'customer_create') {
        const res = await api.createCustomer(accessToken, shopId, item.payload);
        await db.customers.delete(item.localId);
        await db.customers.put(res.customer);
        syncedCount += 1;
      } else if (item.kind === 'stock_receive') {
        await api.receiveStock(accessToken, shopId, item.payload);
        await db.stockMovements.update(item.movementId, { synced: 1 });
        syncedCount += 1;
      } else if (item.kind === 'stock_adjust') {
        await api.adjustStock(accessToken, shopId, item.payload);
        await db.stockMovements.update(item.movementId, { synced: 1 });
        syncedCount += 1;
      } else if (item.kind === 'product_create') {
        const res = await api.createProduct(accessToken, shopId, item.payload);
        await db.products.delete(item.localId);
        await db.products.put(res.product);
        syncedCount += 1;
      } else if (item.kind === 'product_update') {
        const res = await api.updateProduct(accessToken, shopId, item.productId, item.payload);
        await db.products.put(res.product);
        syncedCount += 1;
      }
    } catch (err) {
      // Keep network failures in queue; drop 409/duplicate-style conflicts only if needed
      const status = (err as { status?: number }).status;
      if (status && status >= 400 && status < 500 && status !== 401 && status !== 429) {
        // Non-retryable client validation/conflict error — avoid looping forever
        continue;
      }
      remaining.push(item);
    }
  }

  await saveAdminQueue(db, shopId, remaining);
  return { syncedCount, remainingCount: remaining.length };
}
