import { describe, expect, it } from 'vitest';
import { classifyStockStatus, computeStockFromMovements } from './stock.js';
import { parseProductsCsv, serializeProductsCsv } from './csv.js';
import type { ProductDto } from './catalogue-schemas.js';

describe('stock ledger helpers', () => {
  it('derives current stock strictly as the sum of movements', () => {
    expect(
      computeStockFromMovements([
        { quantityDelta: 20 },
        { quantityDelta: -3 },
        { quantityDelta: -2 },
        { quantityDelta: 1 },
        { quantityDelta: -4 },
      ]),
    ).toBe(12);
    expect(computeStockFromMovements([])).toBe(0);
    expect(computeStockFromMovements([{ quantityDelta: 3 }, { quantityDelta: -5 }])).toBe(-2);
  });

  it('classifies in-stock, low-stock, out-of-stock, and negative-stock correctly', () => {
    expect(classifyStockStatus(10, 5)).toBe('in_stock');
    expect(classifyStockStatus(5, 5)).toBe('low_stock');
    expect(classifyStockStatus(1, 5)).toBe('low_stock');
    expect(classifyStockStatus(0, 5)).toBe('out_of_stock');
    expect(classifyStockStatus(-2, 5)).toBe('negative_stock');
  });
});

describe('product CSV parser and serializer', () => {
  it('parses valid rows and rejects bad rows with clear line-numbered errors', () => {
    const csv = [
      'name,sku,barcode,category,category_color,price,cost_price,tax_rate_percent,unit,low_stock_threshold,status,initial_stock',
      '"Whole Bean Coffee, 250g",COF-001,5012345678901,Coffee,clay,12.50,7.20,7.5,each,5,active,15',
      'Bad Price Item,BAD-001,,Coffee,clay,abc,2.00,0,each,5,active,10',
      'Bad Unit Item,BAD-002,,Coffee,sage,5.00,2.00,0,box,5,active,10',
      'Duplicate SKU,COF-001,,Coffee,clay,9.00,4.00,0,each,5,active,3',
    ].join('\n');

    const result = parseProductsCsv(csv, 'USD');
    expect(result.totalDataRows).toBe(4);
    expect(result.validRows).toHaveLength(1);
    expect(result.validRows[0]).toMatchObject({
      name: 'Whole Bean Coffee, 250g',
      sku: 'COF-001',
      priceMinor: 1250,
      costPriceMinor: 720,
      taxRateBps: 750,
      initialStock: 15,
    });

    expect(result.errors).toHaveLength(3);
    expect(result.errors[0]!.rowNumber).toBe(3);
    expect(result.errors[0]!.field).toBe('price');
    expect(result.errors[1]!.rowNumber).toBe(4);
    expect(result.errors[1]!.field).toBe('unit');
    expect(result.errors[2]!.rowNumber).toBe(5);
    expect(result.errors[2]!.field).toBe('sku');
  });

  it('exports products to valid CSV with current ledger stock', () => {
    const sample: ProductDto = {
      id: '11111111-1111-4111-8111-111111111111',
      shopId: '22222222-2222-4222-8222-222222222222',
      categoryId: null,
      categoryName: 'Bakery',
      categoryTone: 'ochre',
      name: 'Sourdough Loaf',
      sku: 'BAK-001',
      barcode: '5000111222333',
      priceMinor: 650,
      costPriceMinor: 280,
      taxRateBps: 0,
      unit: 'each',
      lowStockThreshold: 4,
      effectiveLowStockThreshold: 4,
      variants: [],
      status: 'active',
      currentStock: 11,
      stockStatus: 'in_stock',
      flaggedNegativeStock: false,
    };

    const exported = serializeProductsCsv([sample], 'USD');
    expect(exported).toContain(
      'Sourdough Loaf,BAK-001,5000111222333,Bakery,ochre,6.50,2.80,0,each,4,active,0,11',
    );
  });
});
