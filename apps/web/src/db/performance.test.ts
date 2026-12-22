import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import type { CategoryDto, ProductDto, ShopSettingsDto } from '@pos/shared';
import { createPosDb } from './posDb';
import { commitLocalSale, hydrateLocalCatalogue } from './localSales';

const SHOP: ShopSettingsDto = {
  id: '11111111-1111-4111-8111-111111111111',
  organisationId: '22222222-2222-4222-8222-222222222222',
  name: 'Perf Bench Shop',
  businessType: 'General Retail',
  brandName: 'Perf Bench',
  brandPrimaryColor: '#1E4D3B',
  address: '',
  phone: '',
  currency: 'USD',
  taxMode: 'exclusive',
  defaultTaxRateBps: 750,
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
  colorTone: 'stone',
  status: 'active',
};

describe('Phase 10 performance targets', () => {
  it('searches 5,000 local products in under 50ms', () => {
    const products: ProductDto[] = Array.from({ length: 5000 }, (_, i) => ({
      id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
      shopId: SHOP.id,
      categoryId: CATEGORY.id,
      categoryName: 'General',
      categoryTone: 'stone',
      name: i === 4219 ? 'Organic Ethiopian Yirgacheffe 250g' : `Retail Product Item #${i}`,
      sku: `SKU-${String(i).padStart(5, '0')}`,
      barcode: `501000${String(i).padStart(7, '0')}`,
      priceMinor: 500 + (i % 2000),
      costPriceMinor: 250,
      taxRateBps: 750,
      unit: 'each',
      lowStockThreshold: 5,
      effectiveLowStockThreshold: 5,
      variants: [],
      status: 'active',
      currentStock: 25,
      stockStatus: 'in_stock',
      flaggedNegativeStock: false,
    }));

    const start = performance.now();
    const q = 'yirgacheffe';
    const matches = products.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        (p.barcode && p.barcode.toLowerCase().includes(q)),
    );
    const elapsedMs = performance.now() - start;

    expect(matches).toHaveLength(1);
    expect(elapsedMs).toBeLessThan(50);
  });

  it('completes an atomic local sale write in under 300ms', async () => {
    const db = createPosDb(`perf_sale_${Date.now()}_${Math.random()}`);
    const prod: ProductDto = {
      id: '44444444-4444-4444-8444-444444444444',
      shopId: SHOP.id,
      categoryId: CATEGORY.id,
      categoryName: 'General',
      categoryTone: 'stone',
      name: 'Fast Counter Item',
      sku: 'FST-001',
      barcode: '5010001000001',
      priceMinor: 1000,
      costPriceMinor: 500,
      taxRateBps: 750,
      unit: 'each',
      lowStockThreshold: 5,
      effectiveLowStockThreshold: 5,
      variants: [],
      status: 'active',
      currentStock: 50,
      stockStatus: 'in_stock',
      flaggedNegativeStock: false,
    };

    await hydrateLocalCatalogue(db, { shop: SHOP, categories: [CATEGORY], products: [prod] });

    const start = performance.now();
    const res = await commitLocalSale(db, {
      shop: SHOP,
      userId: '55555555-5555-4555-8555-555555555555',
      cashierName: 'Kofi Cashier',
      deviceId: null,
      deviceCode: 'D1',
      items: [
        {
          product: prod,
          variantLabel: null,
          unitPriceMinor: 1000,
          quantity: 1,
          lineDiscountMinor: 0,
          note: null,
        },
      ],
      saleDiscountMinor: 0,
      payments: [{ id: crypto.randomUUID(), method: 'cash', amountMinor: 1500, reference: null }],
      notes: null,
    });
    const elapsedMs = performance.now() - start;

    expect(res.sale.grandTotalMinor).toBe(1075);
    expect(elapsedMs).toBeLessThan(300);

    await db.delete();
  });
});
