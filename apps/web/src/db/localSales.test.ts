import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import type { CategoryDto, ProductDto, ShopSettingsDto } from '@pos/shared';
import { createPosDb, CURRENT_OUTBOX_SCHEMA_VERSION } from './posDb';
import {
  commitLocalSale,
  getLocalProductsWithStock,
  getLocalSales,
  getPendingOutboxCount,
  hydrateLocalCatalogue,
} from './localSales';

const SHOP: ShopSettingsDto = {
  id: '11111111-1111-4111-8111-111111111111',
  organisationId: '22222222-2222-4222-8222-222222222222',
  name: 'Offline Corner Shop',
  businessType: 'Grocery',
  brandName: 'Offline Corner',
  brandPrimaryColor: '#1E4D3B',
  address: '10 Market St',
  phone: '555-0100',
  currency: 'USD',
  taxMode: 'exclusive',
  defaultTaxRateBps: 750,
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
  priceMinor: 1250,
  costPriceMinor: 700,
  taxRateBps: 750,
  unit: 'each',
  lowStockThreshold: 5,
  effectiveLowStockThreshold: 5,
  variants: [],
  status: 'active',
  currentStock: 10,
  stockStatus: 'in_stock',
  flaggedNegativeStock: false,
};

describe('Phase 5 offline durability (IndexedDB / Dexie)', () => {
  it('persists 5 offline sales, stock movements, and outbox entries across DB close and reopen', async () => {
    const dbName = `test_pos_offline_${Date.now()}_${Math.random()}`;
    const db1 = createPosDb(dbName);

    await hydrateLocalCatalogue(db1, {
      shop: SHOP,
      categories: [CATEGORY],
      products: [PRODUCT],
    });

    // Complete 5 offline sales (1 unit each -> stock 10 -> 5)
    for (let i = 0; i < 5; i++) {
      const committed = await commitLocalSale(db1, {
        shop: SHOP,
        userId: '55555555-5555-4555-8555-555555555555',
        cashierName: 'Kofi Cashier',
        deviceId: '66666666-6666-4666-8666-666666666666',
        deviceCode: 'D1',
        items: [
          {
            product: PRODUCT,
            variantLabel: null,
            unitPriceMinor: 1250,
            quantity: 1,
            lineDiscountMinor: 0,
            note: null,
          },
        ],
        saleDiscountMinor: 0,
        payments: [{ id: crypto.randomUUID(), method: 'cash', amountMinor: 2000, reference: null }],
        notes: null,
      });

      expect(committed.sale.grandTotalMinor).toBe(1344);
      expect(committed.sale.changeDueMinor).toBe(656);
      expect(committed.outboxEntry.schemaVersion).toBe(CURRENT_OUTBOX_SCHEMA_VERSION);
      expect(committed.outboxEntry.status).toBe('pending');
    }

    // Simulate closing the browser and reopening fresh
    db1.close();
    const db2 = createPosDb(dbName);

    const salesAfterReopen = await getLocalSales(db2, SHOP.id);
    expect(salesAfterReopen).toHaveLength(5);

    const outboxCount = await getPendingOutboxCount(db2, SHOP.id);
    expect(outboxCount).toBe(5);

    const { products } = await getLocalProductsWithStock(db2, SHOP.id);
    expect(products[0]!.currentStock).toBe(5);
    expect(products[0]!.stockStatus).toBe('low_stock');

    await db2.delete();
  });

  it('rolls back atomically when overselling is disallowed so no partial sale or outbox is written', async () => {
    const dbName = `test_pos_rollback_${Date.now()}_${Math.random()}`;
    const db = createPosDb(dbName);

    await hydrateLocalCatalogue(db, {
      shop: SHOP,
      categories: [CATEGORY],
      products: [{ ...PRODUCT, currentStock: 2 }],
    });

    await expect(
      commitLocalSale(db, {
        shop: SHOP,
        userId: '55555555-5555-4555-8555-555555555555',
        cashierName: 'Kofi Cashier',
        deviceId: null,
        deviceCode: 'D1',
        items: [
          {
            product: { ...PRODUCT, currentStock: 2 },
            variantLabel: null,
            unitPriceMinor: 1250,
            quantity: 5,
            lineDiscountMinor: 0,
            note: null,
          },
        ],
        saleDiscountMinor: 0,
        payments: [
          { id: crypto.randomUUID(), method: 'cash', amountMinor: 10000, reference: null },
        ],
        notes: null,
      }),
    ).rejects.toThrow(/Insufficient local stock/);

    expect(await getLocalSales(db, SHOP.id)).toHaveLength(0);
    expect(await getPendingOutboxCount(db, SHOP.id)).toBe(0);
    const { products } = await getLocalProductsWithStock(db, SHOP.id);
    expect(products[0]!.currentStock).toBe(2);

    await db.delete();
  });
});
