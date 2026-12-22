import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { AuthSessionResponse, ProductDto, StockMovementDto } from '@pos/shared';
import { buildServer } from './app.js';
import { createDatabase, type DatabaseHandle } from './db/client.js';
import { parseEnv } from './env.js';

describe('Phase 3: catalogue, append-only stock ledger, overselling & CSV import/export', () => {
  let dbHandle: DatabaseHandle;
  let app: FastifyInstance;
  let ownerToken: string;
  let cashierToken: string;
  let shopId: string;
  let testProductId: string;

  beforeAll(async () => {
    const env = parseEnv({
      NODE_ENV: 'test',
      DATABASE_URL: 'pglite://memory',
      JWT_SECRET: 'test-jwt-secret-key-for-phase3-catalogue-verification-0001',
    });
    dbHandle = await createDatabase(env.DATABASE_URL);
    app = buildServer(env, dbHandle.db);

    const setup = await app.inject({
      method: 'POST',
      url: '/api/auth/setup',
      payload: {
        organisationName: 'Ledger Retail Co',
        shopName: 'Market Street',
        businessType: 'Specialty Grocery',
        currency: 'USD',
        ownerName: 'Ada Owner',
        ownerEmail: 'owner@ledger.shop',
        ownerPassword: 'OwnerPassword123!',
      },
    });
    const session = setup.json() as AuthSessionResponse;
    ownerToken = session.accessToken;
    shopId = session.shops[0]!.id;

    // Create a cashier + registered device to verify read-only cashier permissions
    await app.inject({
      method: 'POST',
      url: `/api/shops/${shopId}/staff`,
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: { fullName: 'Kofi Cashier', role: 'cashier', pin: '1357' },
    });
    const devRes = await app.inject({
      method: 'POST',
      url: `/api/shops/${shopId}/devices`,
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: { name: 'Counter 1', deviceCode: 'D1' },
    });
    const dev = devRes.json() as { device: { id: string }; deviceSecret: string };
    const pinRes = await app.inject({
      method: 'POST',
      url: '/api/auth/pin-login',
      payload: { deviceId: dev.device.id, deviceSecret: dev.deviceSecret, pin: '1357' },
    });
    cashierToken = (pinRes.json() as AuthSessionResponse).accessToken;
  });

  afterAll(async () => {
    await app.close();
    await dbHandle.close();
  });

  it('seeds 40 realistic products with mixed healthy, low-stock, and out-of-stock levels', async () => {
    const seedRes = await app.inject({
      method: 'POST',
      url: `/api/shops/${shopId}/catalogue/seed`,
      headers: { authorization: `Bearer ${ownerToken}` },
    });
    expect(seedRes.statusCode).toBe(201);
    const summary = seedRes.json() as { categoriesCreated: number; productsCreated: number };
    expect(summary.categoriesCreated).toBe(6);
    expect(summary.productsCreated).toBe(40);

    // Calling seed again is idempotent
    const secondSeed = await app.inject({
      method: 'POST',
      url: `/api/shops/${shopId}/catalogue/seed`,
      headers: { authorization: `Bearer ${ownerToken}` },
    });
    expect((secondSeed.json() as { productsCreated: number }).productsCreated).toBe(0);

    const listRes = await app.inject({
      method: 'GET',
      url: `/api/shops/${shopId}/products`,
      headers: { authorization: `Bearer ${cashierToken}` },
    });
    expect(listRes.statusCode).toBe(200);
    const list = (listRes.json() as { products: ProductDto[] }).products;
    expect(list).toHaveLength(40);
    expect(list.some((p) => p.stockStatus === 'in_stock')).toBe(true);
    expect(list.some((p) => p.stockStatus === 'low_stock')).toBe(true);
    expect(list.some((p) => p.stockStatus === 'out_of_stock')).toBe(true);
  });

  it('derives current stock strictly from the sum of movements (receive, adjust, stocktake, idempotent retry)', async () => {
    const prodRes = await app.inject({
      method: 'POST',
      url: `/api/shops/${shopId}/products`,
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: {
        name: 'Artisan Olive Focaccia',
        sku: 'TEST-FOC-1',
        barcode: '5999000111222',
        priceMinor: 550,
        costPriceMinor: 250,
        unit: 'each',
        lowStockThreshold: 5,
      },
    });
    expect(prodRes.statusCode).toBe(201);
    const created = (prodRes.json() as { product: ProductDto }).product;
    expect(created.currentStock).toBe(0);
    testProductId = created.id;

    // Receive +20 with explicit UUID (idempotent retry must NOT double-add)
    const receiveMovementId = randomUUID();
    for (let i = 0; i < 2; i++) {
      const rec = await app.inject({
        method: 'POST',
        url: `/api/shops/${shopId}/stock/receive`,
        headers: { authorization: `Bearer ${ownerToken}` },
        payload: {
          reason: 'Morning bakery delivery',
          items: [{ movementId: receiveMovementId, productId: testProductId, quantity: 20 }],
        },
      });
      expect(rec.statusCode).toBe(201);
    }

    // Adjustment without a reason must fail validation
    const badAdj = await app.inject({
      method: 'POST',
      url: `/api/shops/${shopId}/stock/adjust`,
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: { productId: testProductId, quantityDelta: -2, reason: '' },
    });
    expect(badAdj.statusCode).toBe(400);

    // Valid adjustment: -4 (damaged) -> stock should be 16
    const adj = await app.inject({
      method: 'POST',
      url: `/api/shops/${shopId}/stock/adjust`,
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: { productId: testProductId, quantityDelta: -4, reason: 'Damaged in display' },
    });
    expect(adj.statusCode).toBe(201);
    expect((adj.json() as { currentStock: number }).currentStock).toBe(16);

    // Stocktake counted 13 -> records delta -3 -> stock should be 13
    const st = await app.inject({
      method: 'POST',
      url: `/api/shops/${shopId}/stock/stocktake`,
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: {
        reason: 'Evening count',
        items: [{ productId: testProductId, countedQuantity: 13 }],
      },
    });
    expect(st.statusCode).toBe(201);
    const stBody = st.json() as { adjustments: Array<{ delta: number }> };
    expect(stBody.adjustments[0]!.delta).toBe(-3);

    // Verify product stock === exact sum of ledger movements
    const movRes = await app.inject({
      method: 'GET',
      url: `/api/shops/${shopId}/stock/movements?productId=${testProductId}`,
      headers: { authorization: `Bearer ${ownerToken}` },
    });
    const movements = (movRes.json() as { movements: StockMovementDto[] }).movements;
    const sum = movements.reduce((acc, m) => acc + m.quantityDelta, 0);
    expect(sum).toBe(13);

    const prodList = await app.inject({
      method: 'GET',
      url: `/api/shops/${shopId}/products?search=TEST-FOC-1`,
      headers: { authorization: `Bearer ${ownerToken}` },
    });
    const found = (prodList.json() as { products: ProductDto[] }).products[0]!;
    expect(found.currentStock).toBe(sum);
  });

  it('enforces overselling setting and flags negative stock when permitted', async () => {
    // Default allowOverselling = false -> adjusting -20 from 13 (-7) must be blocked (409)
    const blocked = await app.inject({
      method: 'POST',
      url: `/api/shops/${shopId}/stock/adjust`,
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: { productId: testProductId, quantityDelta: -20, reason: 'Large breakage' },
    });
    expect(blocked.statusCode).toBe(409);

    // Enable allowOverselling in shop settings
    const enable = await app.inject({
      method: 'PATCH',
      url: `/api/shops/${shopId}/settings`,
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: { allowOverselling: true },
    });
    expect(enable.statusCode).toBe(200);

    // Now adjusting -15 from 13 -> -2 succeeds and flags negative stock
    const allowed = await app.inject({
      method: 'POST',
      url: `/api/shops/${shopId}/stock/adjust`,
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: { productId: testProductId, quantityDelta: -15, reason: 'Unrecorded counter pulls' },
    });
    expect(allowed.statusCode).toBe(201);
    expect(allowed.json()).toMatchObject({ currentStock: -2, flaggedNegativeStock: true });
  });

  it('blocks cashiers from modifying products or stock', async () => {
    const createProd = await app.inject({
      method: 'POST',
      url: `/api/shops/${shopId}/products`,
      headers: { authorization: `Bearer ${cashierToken}` },
      payload: { name: 'Forbidden', sku: 'NOPE-1', priceMinor: 100 },
    });
    expect(createProd.statusCode).toBe(403);

    const receive = await app.inject({
      method: 'POST',
      url: `/api/shops/${shopId}/stock/receive`,
      headers: { authorization: `Bearer ${cashierToken}` },
      payload: { items: [{ productId: testProductId, quantity: 5 }] },
    });
    expect(receive.statusCode).toBe(403);
  });

  it('rejects bad CSV rows with clear messages and imports valid CSV cleanly', async () => {
    const badCsv = [
      'name,sku,barcode,category,category_color,price,cost_price,tax_rate_percent,unit,low_stock_threshold,status,initial_stock',
      'Good Item,CSV-GOOD-1,5999000111991,Pantry,ochre,4.50,2.00,5,each,5,active,10',
      'Bad Price,CSV-BAD-1,,Pantry,ochre,not-a-price,1.00,0,each,5,active,5',
      'Bad Unit,CSV-BAD-2,,Pantry,ochre,3.00,1.00,0,crate,5,active,5',
    ].join('\n');

    const badImport = await app.inject({
      method: 'POST',
      url: `/api/shops/${shopId}/products/import`,
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: { csvText: badCsv },
    });
    expect(badImport.statusCode).toBe(400);
    const badBody = badImport.json() as { errors: Array<{ rowNumber: number; field: string }> };
    expect(badBody.errors).toHaveLength(2);
    expect(badBody.errors[0]!.field).toBe('price');
    expect(badBody.errors[1]!.field).toBe('unit');

    const goodCsv = [
      'name,sku,barcode,category,category_color,price,cost_price,tax_rate_percent,unit,low_stock_threshold,status,initial_stock',
      'Imported Jam 250g,CSV-JAM-1,5999000111999,Bakery & Pantry,ochre,6.25,3.10,0,each,4,active,9',
    ].join('\n');

    const goodImport = await app.inject({
      method: 'POST',
      url: `/api/shops/${shopId}/products/import`,
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: { csvText: goodCsv },
    });
    expect(goodImport.statusCode).toBe(201);
    expect(goodImport.json()).toEqual({ importedCount: 1, movementsCount: 1 });

    const exportRes = await app.inject({
      method: 'GET',
      url: `/api/shops/${shopId}/products/export.csv`,
      headers: { authorization: `Bearer ${ownerToken}` },
    });
    expect(exportRes.statusCode).toBe(200);
    expect(exportRes.headers['content-type']).toContain('text/csv');
    expect(exportRes.body).toContain('Imported Jam 250g,CSV-JAM-1');
  });
});
