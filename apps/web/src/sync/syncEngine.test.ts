import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import type {
  CategoryDto,
  ProductDto,
  ShopSettingsDto,
  SyncOutboxItem,
  SyncPullResponse,
  SyncPushItemResult,
  SyncPushResponse,
} from '@pos/shared';
import { createPosDb } from '../db/posDb';
import {
  commitLocalSale,
  getLocalProductsWithStock,
  getPendingOutboxCount,
  hydrateLocalCatalogue,
} from '../db/localSales';
import { computeBackoffMs, runSyncCycle, type SyncTransport } from './syncEngine';

const SHOP: ShopSettingsDto = {
  id: '11111111-1111-4111-8111-111111111111',
  organisationId: '22222222-2222-4222-8222-222222222222',
  name: 'Sync Corner Shop',
  businessType: 'Grocery',
  brandName: 'Sync Corner',
  brandPrimaryColor: '#1E4D3B',
  address: '1 Main St',
  phone: '555-0100',
  currency: 'USD',
  taxMode: 'exclusive',
  defaultTaxRateBps: 1000,
  allowPerProductTaxRates: true,
  receiptHeader: 'Welcome',
  receiptFooter: 'Thanks',
  logoUrl: null,
  lowStockDefaultThreshold: 5,
  allowOverselling: false,
  offlineSessionMaxHours: 24,
  dataRetentionDays: 365,
  status: 'active',
};

const CATEGORY: CategoryDto = {
  id: '33333333-3333-4333-8333-333333333333',
  shopId: SHOP.id,
  name: 'Coffee',
  colorTone: 'clay',
  status: 'active',
};

const PRODUCT: ProductDto = {
  id: '44444444-4444-4444-8444-444444444444',
  shopId: SHOP.id,
  categoryId: CATEGORY.id,
  categoryName: 'Coffee',
  categoryTone: 'clay',
  name: 'House Espresso 250g',
  sku: 'COF-001',
  barcode: '5010001000011',
  priceMinor: 1000,
  costPriceMinor: 500,
  taxRateBps: 1000,
  unit: 'each',
  lowStockThreshold: 5,
  effectiveLowStockThreshold: 5,
  variants: [],
  status: 'active',
  currentStock: 20,
  stockStatus: 'in_stock',
  flaggedNegativeStock: false,
};

/**
 * In-memory idempotent mock server mirroring the real Fastify /sync/push & /sync/pull.
 */
function createMockServer(opts: { failOnPushCall?: number; delayMs?: number } = {}) {
  const acceptedSales = new Map<string, SyncOutboxItem>();
  const processedOutbox = new Map<string, SyncPushItemResult>();
  let stock = 20;
  let pushCalls = 0;

  const transport: SyncTransport = {
    async push(_shopId, body): Promise<SyncPushResponse> {
      pushCalls++;
      if (opts.delayMs) {
        await new Promise((r) => setTimeout(r, opts.delayMs));
      }
      if (opts.failOnPushCall && pushCalls === opts.failOnPushCall) {
        throw new Error('Simulated connection drop mid-batch');
      }

      const results: SyncPushItemResult[] = [];
      for (const item of body.items) {
        if (item.type !== 'sale') continue;
        const prev = processedOutbox.get(item.outboxId);
        if (prev) {
          results.push({ ...prev, status: 'deduplicated' });
          continue;
        }
        if (acceptedSales.has(item.payload.id)) {
          const dedup: SyncPushItemResult = {
            outboxId: item.outboxId,
            saleId: item.payload.id,
            status: 'deduplicated',
            receiptNumber: item.payload.receiptNumber,
            serverReceivedAt: new Date().toISOString(),
          };
          processedOutbox.set(item.outboxId, dedup);
          results.push(dedup);
          continue;
        }

        acceptedSales.set(item.payload.id, item);
        for (const line of item.payload.items) {
          stock -= line.quantity;
        }
        const ok: SyncPushItemResult = {
          outboxId: item.outboxId,
          saleId: item.payload.id,
          status: 'accepted',
          receiptNumber: item.payload.receiptNumber,
          serverReceivedAt: new Date().toISOString(),
        };
        processedOutbox.set(item.outboxId, ok);
        results.push(ok);
      }
      return { serverTime: new Date().toISOString(), results };
    },
    async pull(): Promise<SyncPullResponse> {
      const now = new Date().toISOString();
      return {
        cursor: now,
        serverTime: now,
        settings: SHOP,
        categories: [CATEGORY],
        products: [{ ...PRODUCT, currentStock: stock }],
      };
    },
  };

  return {
    transport,
    getSalesCount: () => acceptedSales.size,
    getStock: () => stock,
  };
}

async function makeOfflineSales(db: ReturnType<typeof createPosDb>, count: number) {
  for (let i = 0; i < count; i++) {
    await commitLocalSale(db, {
      shop: SHOP,
      userId: '55555555-5555-4555-8555-555555555555',
      cashierName: 'Kofi Cashier',
      deviceId: '66666666-6666-4666-8666-666666666666',
      deviceCode: 'D1',
      items: [
        {
          product: PRODUCT,
          variantLabel: null,
          unitPriceMinor: 1000,
          quantity: 1,
          lineDiscountMinor: 0,
          note: null,
        },
      ],
      saleDiscountMinor: 0,
      payments: [{ id: crypto.randomUUID(), method: 'cash', amountMinor: 1100, reference: null }],
      notes: null,
    });
  }
}

describe('Phase 6 client sync engine acceptance criteria (#1-#4)', () => {
  it('ACCEPTANCE #1: 3 offline sales sync to the server once on reconnect', async () => {
    const db = createPosDb(`sync_test_1_${Date.now()}_${Math.random()}`);
    await hydrateLocalCatalogue(db, { shop: SHOP, categories: [CATEGORY], products: [PRODUCT] });
    await makeOfflineSales(db, 3);

    const server = createMockServer();
    const res = await runSyncCycle({
      db,
      shopId: SHOP.id,
      deviceId: '66666666-6666-4666-8666-666666666666',
      transport: server.transport,
    });

    expect(res.skipped).toBe(false);
    expect(res.uploadedCount).toBe(3);
    expect(server.getSalesCount()).toBe(3);
    expect(server.getStock()).toBe(17);
    expect(await getPendingOutboxCount(db, SHOP.id)).toBe(0);
    const { products } = await getLocalProductsWithStock(db, SHOP.id);
    expect(products[0]!.currentStock).toBe(17);

    await db.delete();
  });

  it('ACCEPTANCE #2: pressing Sync twice rapidly prevents overlap and still produces exactly 3 sales', async () => {
    const db = createPosDb(`sync_test_2_${Date.now()}_${Math.random()}`);
    await hydrateLocalCatalogue(db, { shop: SHOP, categories: [CATEGORY], products: [PRODUCT] });
    await makeOfflineSales(db, 3);

    const server = createMockServer({ delayMs: 40 });
    const [first, second] = await Promise.all([
      runSyncCycle({ db, shopId: SHOP.id, deviceId: null, transport: server.transport }),
      runSyncCycle({ db, shopId: SHOP.id, deviceId: null, transport: server.transport }),
    ]);

    expect(first.skipped !== second.skipped).toBe(true);
    expect(server.getSalesCount()).toBe(3);
    expect(server.getStock()).toBe(17);

    await db.delete();
  });

  it('ACCEPTANCE #3: kills connection mid-batch, then reconnects -> all 3 present exactly once', async () => {
    const db = createPosDb(`sync_test_3_${Date.now()}_${Math.random()}`);
    await hydrateLocalCatalogue(db, { shop: SHOP, categories: [CATEGORY], products: [PRODUCT] });
    await makeOfflineSales(db, 3);

    // Batch size 2: batch 1 (2 sales) succeeds, batch 2 (1 sale) drops connection!
    const server = createMockServer({ failOnPushCall: 2 });
    const firstRun = await runSyncCycle({
      db,
      shopId: SHOP.id,
      deviceId: null,
      transport: server.transport,
      batchSize: 2,
    });
    expect(firstRun.uploadedCount).toBe(2);
    expect(firstRun.failedBatchError).toContain('Simulated connection drop');
    expect(firstRun.nextRetryDelayMs).toBeGreaterThan(0);
    expect(await getPendingOutboxCount(db, SHOP.id)).toBe(1);

    // Reconnect and sync again -> remaining 1 sale uploads, total exactly 3
    const secondRun = await runSyncCycle({
      db,
      shopId: SHOP.id,
      deviceId: null,
      transport: server.transport,
      batchSize: 2,
    });
    expect(secondRun.failedBatchError).toBeNull();
    expect(secondRun.uploadedCount).toBe(1);
    expect(server.getSalesCount()).toBe(3);
    expect(server.getStock()).toBe(17);
    expect(await getPendingOutboxCount(db, SHOP.id)).toBe(0);

    await db.delete();
  });

  it('ACCEPTANCE #4: page refresh during sync (entries stuck in sending) resumes without duplicates', async () => {
    const dbName = `sync_test_4_${Date.now()}_${Math.random()}`;
    const db1 = createPosDb(dbName);
    await hydrateLocalCatalogue(db1, { shop: SHOP, categories: [CATEGORY], products: [PRODUCT] });
    await makeOfflineSales(db1, 3);

    // Simulate a browser refresh right after marking entries 'sending' (and even 1 already reached server)
    const server = createMockServer();
    const outboxRows = await db1.outbox.toArray();
    await db1.outbox.update(outboxRows[0]!.id, { status: 'sending' });
    await db1.outbox.update(outboxRows[1]!.id, { status: 'sending' });
    await server.transport.push(SHOP.id, {
      deviceId: null,
      items: [
        {
          outboxId: outboxRows[0]!.id,
          type: 'sale',
          schemaVersion: 1,
          clientCreatedAt: outboxRows[0]!.createdAt,
          payload: outboxRows[0]!.payload as never,
        },
      ],
    });

    // Close & reopen DB (simulates full page refresh)
    db1.close();
    const db2 = createPosDb(dbName);

    const resumed = await runSyncCycle({
      db: db2,
      shopId: SHOP.id,
      deviceId: null,
      transport: server.transport,
    });

    expect(resumed.failedBatchError).toBeNull();
    expect(resumed.deduplicatedCount).toBe(1);
    expect(resumed.uploadedCount).toBe(2);
    expect(server.getSalesCount()).toBe(3);
    expect(server.getStock()).toBe(17);
    expect(await getPendingOutboxCount(db2, SHOP.id)).toBe(0);

    await db2.delete();
  });

  it('computes bounded exponential backoff with jitter', () => {
    const d1 = computeBackoffMs(1, () => 0.5);
    const d2 = computeBackoffMs(2, () => 0.5);
    const d10 = computeBackoffMs(10, () => 0.5);
    expect(d1).toBeGreaterThanOrEqual(1000);
    expect(d2).toBeGreaterThan(d1);
    expect(d10).toBeLessThanOrEqual(61_000);
  });
});
