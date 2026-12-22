import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import type {
  CategoryDto,
  ProductDto,
  ShopSettingsDto,
  SyncPullResponse,
  SyncPushItemResult,
  SyncPushResponse,
} from '@pos/shared';
import { createPosDb } from '../db/posDb';
import { commitLocalSale, getPendingOutboxCount, hydrateLocalCatalogue } from '../db/localSales';
import { runSyncCycle, type SyncTransport } from './syncEngine';

const SHOP: ShopSettingsDto = {
  id: '11111111-1111-4111-8111-111111111111',
  organisationId: '22222222-2222-4222-8222-222222222222',
  name: 'Chaos Test Shop',
  businessType: 'General Retail',
  brandName: 'Chaos Test',
  brandPrimaryColor: '#1E4D3B',
  address: '',
  phone: '',
  currency: 'USD',
  taxMode: 'exclusive',
  defaultTaxRateBps: 0,
  allowPerProductTaxRates: true,
  receiptHeader: '',
  receiptFooter: '',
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
  name: 'General',
  colorTone: 'clay',
  status: 'active',
};

const PRODUCT: ProductDto = {
  id: '44444444-4444-4444-8444-444444444444',
  shopId: SHOP.id,
  categoryId: CATEGORY.id,
  categoryName: 'General',
  categoryTone: 'clay',
  name: 'Chaos Espresso',
  sku: 'CHS-001',
  barcode: '5010009999999',
  priceMinor: 500,
  costPriceMinor: 250,
  taxRateBps: 0,
  unit: 'each',
  lowStockThreshold: 5,
  effectiveLowStockThreshold: 5,
  variants: [],
  status: 'active',
  currentStock: 100,
  stockStatus: 'in_stock',
  flaggedNegativeStock: false,
};

describe('Phase 10 network-chaos sync test', () => {
  it('delivers all 15 offline sales with zero duplicates despite random mid-batch drops and lost ACKs', async () => {
    const db = createPosDb(`chaos_sync_${Date.now()}_${Math.random()}`);
    await hydrateLocalCatalogue(db, { shop: SHOP, categories: [CATEGORY], products: [PRODUCT] });

    for (let i = 0; i < 15; i++) {
      await commitLocalSale(db, {
        shop: SHOP,
        userId: '55555555-5555-4555-8555-555555555555',
        cashierName: 'Kofi Cashier',
        deviceId: null,
        deviceCode: 'D1',
        items: [
          {
            product: PRODUCT,
            variantLabel: null,
            unitPriceMinor: 500,
            quantity: 1,
            lineDiscountMinor: 0,
            note: null,
          },
        ],
        saleDiscountMinor: 0,
        payments: [{ id: crypto.randomUUID(), method: 'cash', amountMinor: 500, reference: null }],
        notes: null,
      });
    }

    // Deterministic pseudo-random chaos: drops before processing OR drops ACK after processing!
    let seed = 42;
    const nextRand = () => {
      seed = (seed * 1664525 + 1013904223) % 4294967296;
      return seed / 4294967296;
    };

    const serverSales = new Set<string>();
    const serverMovements = new Set<string>();
    let serverStock = 100;
    let simulatedDrops = 0;

    const chaosTransport: SyncTransport = {
      async push(_shopId, body): Promise<SyncPushResponse> {
        const roll = nextRand();
        // 30% chance: drop before server sees the request
        if (roll < 0.3) {
          simulatedDrops++;
          throw new Error('Chaos: network dropped before reaching server');
        }

        const results: SyncPushItemResult[] = [];
        for (const item of body.items) {
          if (item.type !== 'sale') continue;
          const already = serverSales.has(item.payload.id);
          if (!already) {
            serverSales.add(item.payload.id);
            for (const line of item.payload.items) {
              if (!serverMovements.has(line.movementId)) {
                serverMovements.add(line.movementId);
                serverStock -= line.quantity;
              }
            }
          }
          results.push({
            outboxId: item.outboxId,
            saleId: item.payload.id,
            status: already ? 'deduplicated' : 'accepted',
            receiptNumber: item.payload.receiptNumber,
            serverReceivedAt: new Date().toISOString(),
          });
        }

        // 25% chance: server persisted the batch, but ACK is lost on the wire!
        if (roll >= 0.3 && roll < 0.55) {
          simulatedDrops++;
          throw new Error('Chaos: response ACK lost after server commit');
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
          products: [{ ...PRODUCT, currentStock: serverStock }],
        };
      },
    };

    // Retry sync until outbox is fully drained
    let runs = 0;
    while ((await getPendingOutboxCount(db, SHOP.id)) > 0 && runs < 40) {
      runs++;
      await runSyncCycle({
        db,
        shopId: SHOP.id,
        deviceId: null,
        transport: chaosTransport,
        batchSize: 3,
      });
    }

    expect(simulatedDrops).toBeGreaterThan(0);
    expect(await getPendingOutboxCount(db, SHOP.id)).toBe(0);
    expect(serverSales.size).toBe(15);
    expect(serverMovements.size).toBe(15);
    expect(serverStock).toBe(85);

    await db.delete();
  });
});
