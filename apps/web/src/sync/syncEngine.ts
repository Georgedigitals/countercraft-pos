import type {
  SyncOutboxItem,
  SyncPullResponse,
  SyncPushResponse,
  SyncSalePayload,
} from '@pos/shared';
import type { OutboxRecord, PosLocalDb } from '../db/posDb';
import { hydrateLocalCatalogue } from '../db/localSales';
import { hydrateLocalCustomers } from '../db/localShifts';
import { api } from '../lib/api';

export interface SyncTransport {
  push: (
    shopId: string,
    body: { deviceId: string | null; items: SyncOutboxItem[] },
  ) => Promise<SyncPushResponse>;
  pull: (shopId: string, cursor: string | null) => Promise<SyncPullResponse>;
}

export interface SyncRunResult {
  skipped: boolean;
  uploadedCount: number;
  deduplicatedCount: number;
  quarantinedCount: number;
  failedBatchError: string | null;
  lastSyncedAt: string | null;
  nextRetryDelayMs: number | null;
}

const inMemoryLocks = new Set<string>();
const LOCK_LEASE_MS = 30_000;

/**
 * Computes exponential backoff with random jitter (1s -> 2s -> 4s ... capped at 60s).
 */
export function computeBackoffMs(attempts: number, rng = Math.random): number {
  const base = Math.min(60_000, 1_000 * 2 ** Math.max(0, attempts - 1));
  const jitter = Math.round(rng() * Math.min(1_000, base * 0.3));
  return base + jitter;
}

async function withCrossTabLock<T>(
  lockKey: string,
  fn: () => Promise<T>,
): Promise<{ acquired: true; value: T } | { acquired: false }> {
  if (inMemoryLocks.has(lockKey)) {
    return { acquired: false };
  }

  const navLocks =
    typeof navigator !== 'undefined' && 'locks' in navigator
      ? (
          navigator as Navigator & {
            locks?: {
              request: <R>(
                name: string,
                opts: { ifAvailable: boolean },
                cb: (lock: unknown) => Promise<R>,
              ) => Promise<R>;
            };
          }
        ).locks
      : undefined;

  if (navLocks?.request) {
    return navLocks.request(lockKey, { ifAvailable: true }, async (lock) => {
      if (!lock) return { acquired: false as const };
      inMemoryLocks.add(lockKey);
      try {
        return { acquired: true as const, value: await fn() };
      } finally {
        inMemoryLocks.delete(lockKey);
      }
    });
  }

  // Fallback cross-tab lease lock via localStorage
  const storageKey = `pos.syncLock.${lockKey}`;
  const hasStorage = typeof localStorage !== 'undefined';
  const now = Date.now();
  if (hasStorage) {
    const existing = Number(localStorage.getItem(storageKey) ?? '0');
    if (existing > now) {
      return { acquired: false };
    }
    localStorage.setItem(storageKey, String(now + LOCK_LEASE_MS));
  }

  inMemoryLocks.add(lockKey);
  try {
    return { acquired: true, value: await fn() };
  } finally {
    inMemoryLocks.delete(lockKey);
    if (hasStorage) {
      localStorage.removeItem(storageKey);
    }
  }
}

export function createApiSyncTransport(accessToken: string): SyncTransport {
  return {
    push: (shopId, body) => api.syncPush(accessToken, shopId, body),
    pull: (shopId, cursor) => api.syncPull(accessToken, shopId, cursor),
  };
}

/**
 * Executes one locked sync cycle:
 *   1. Recovers any entries left in 'sending' from a mid-sync refresh/crash.
 *   2. Uploads pending outbox entries in chronological batches.
 *   3. Marks entries synced ONLY after server confirmation (or failed if quarantined).
 *   4. Pulls latest shop settings, categories, products, and ledger stock after upload.
 */
export async function runSyncCycle(params: {
  db: PosLocalDb;
  shopId: string;
  deviceId: string | null;
  transport: SyncTransport;
  batchSize?: number;
}): Promise<SyncRunResult> {
  const { db, shopId, deviceId, transport, batchSize = 10 } = params;
  const lockKey = `${db.name}:${shopId}`;

  const locked = await withCrossTabLock(lockKey, async (): Promise<SyncRunResult> => {
    let uploadedCount = 0;
    let deduplicatedCount = 0;
    let quarantinedCount = 0;
    let failedBatchError: string | null = null;
    let maxAttempts = 0;

    // 1. Crash / page-refresh recovery: reset any stuck 'sending' entries back to 'pending'
    const stuckSending = await db.outbox
      .where('shopId')
      .equals(shopId)
      .filter((e) => e.status === 'sending')
      .toArray();
    for (const entry of stuckSending) {
      await db.outbox.update(entry.id, { status: 'pending' });
    }

    // 2. Fetch pending outbox entries in chronological order
    const pending: OutboxRecord[] = (
      await db.outbox
        .where('shopId')
        .equals(shopId)
        .filter((e) => e.status === 'pending')
        .toArray()
    ).sort((a, b) => a.createdAt.localeCompare(b.createdAt));

    // 3. Upload in batches
    for (let offset = 0; offset < pending.length; offset += batchSize) {
      const batch = pending.slice(offset, offset + batchSize);

      // Mark batch 'sending' before network call
      await db.transaction('rw', db.outbox, async () => {
        for (const entry of batch) {
          await db.outbox.update(entry.id, { status: 'sending' });
        }
      });

      const wireItems: SyncOutboxItem[] = batch.map(
        (entry) =>
          ({
            outboxId: entry.id,
            type: entry.type,
            schemaVersion: entry.schemaVersion,
            clientCreatedAt: entry.createdAt,
            payload: entry.payload as unknown as SyncSalePayload,
          }) as SyncOutboxItem,
      );

      try {
        const pushRes = await transport.push(shopId, { deviceId, items: wireItems });
        const resultByOutboxId = new Map(pushRes.results.map((r) => [r.outboxId, r]));

        // Mark synced/failed ONLY after server confirmation
        await db.transaction(
          'rw',
          [db.outbox, db.sales, db.corrections, db.shifts, db.stockMovements],
          async () => {
            for (const entry of batch) {
              const res = resultByOutboxId.get(entry.id);
              const entityId = String((entry.payload as { id?: string }).id ?? '');

              if (!res) {
                await db.outbox.update(entry.id, {
                  status: 'pending',
                  attempts: entry.attempts + 1,
                  lastError: 'Server did not confirm this entry',
                });
                continue;
              }

              if (res.status === 'accepted' || res.status === 'deduplicated') {
                if (res.status === 'accepted') uploadedCount++;
                else deduplicatedCount++;

                await db.outbox.update(entry.id, {
                  status: 'synced',
                  lastError: null,
                });
                if (entityId) {
                  if (entry.type === 'sale') {
                    await db.sales.update(entityId, {
                      syncStatus: 'synced',
                      ...(res.receiptNumber ? { receiptNumber: res.receiptNumber } : {}),
                    });
                  } else if (entry.type === 'shift_open' || entry.type === 'shift_close') {
                    await db.shifts.update(entityId, { syncStatus: 'synced' });
                  } else {
                    await db.corrections.update(entityId, { syncStatus: 'synced' });
                  }
                  const movs = await db.stockMovements.where('saleId').equals(entityId).toArray();
                  for (const m of movs) {
                    await db.stockMovements.update(m.id, { synced: 1 });
                  }
                }
              } else if (res.status === 'quarantined') {
                quarantinedCount++;
                await db.outbox.update(entry.id, {
                  status: 'failed',
                  attempts: entry.attempts + 1,
                  lastError: res.reason ?? 'Quarantined by server for manager review',
                });
                if (entityId) {
                  if (entry.type === 'sale') {
                    await db.sales.update(entityId, { syncStatus: 'failed' });
                  } else if (entry.type === 'shift_open' || entry.type === 'shift_close') {
                    await db.shifts.update(entityId, { syncStatus: 'failed' });
                  } else {
                    await db.corrections.update(entityId, { syncStatus: 'failed' });
                  }
                }
              }
            }
          },
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Network connection lost during sync';
        failedBatchError = msg;

        // Restore in-flight batch back to 'pending' with incremented attempts
        await db.transaction('rw', db.outbox, async () => {
          for (const entry of batch) {
            const nextAttempts = entry.attempts + 1;
            maxAttempts = Math.max(maxAttempts, nextAttempts);
            await db.outbox.update(entry.id, {
              status: 'pending',
              attempts: nextAttempts,
              lastError: msg,
            });
          }
        });
        break;
      }
    }

    // 4. Pull latest changes after upload succeeds
    let lastSyncedAt: string | null = null;
    if (!failedBatchError) {
      const cursorKey = `syncCursor:${shopId}`;
      const lastSyncKey = `lastSyncedAt:${shopId}`;
      const existingCursor = await db.meta.get(cursorKey);
      const pullRes = await transport.pull(
        shopId,
        typeof existingCursor?.value === 'string' ? existingCursor.value : null,
      );

      await hydrateLocalCatalogue(db, {
        shop: pullRes.settings,
        categories: pullRes.categories,
        products: pullRes.products,
      });

      if (pullRes.customers) {
        await hydrateLocalCustomers(db, shopId, pullRes.customers);
      }

      lastSyncedAt = pullRes.serverTime;
      await db.meta.bulkPut([
        { key: cursorKey, value: pullRes.cursor },
        { key: lastSyncKey, value: pullRes.serverTime },
      ]);
    }

    return {
      skipped: false,
      uploadedCount,
      deduplicatedCount,
      quarantinedCount,
      failedBatchError,
      lastSyncedAt,
      nextRetryDelayMs: failedBatchError ? computeBackoffMs(Math.max(1, maxAttempts)) : null,
    };
  });

  if (!locked.acquired) {
    return {
      skipped: true,
      uploadedCount: 0,
      deduplicatedCount: 0,
      quarantinedCount: 0,
      failedBatchError: null,
      lastSyncedAt: null,
      nextRetryDelayMs: null,
    };
  }

  return locked.value;
}

export async function retryFailedOutboxItem(db: PosLocalDb, outboxId: string): Promise<void> {
  await db.outbox.update(outboxId, { status: 'pending', lastError: null });
}

export async function getLastSyncedAt(db: PosLocalDb, shopId: string): Promise<string | null> {
  const row = await db.meta.get(`lastSyncedAt:${shopId}`);
  return typeof row?.value === 'string' ? row.value : null;
}
