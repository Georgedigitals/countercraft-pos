import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildServer } from './app.js';
import { createDatabase, type DatabaseHandle } from './db/client.js';
import { parseEnv } from './env.js';

describe('Wave C: Owner All-Shops Dashboard, Suppliers & POs, Fractional Weight & Expiring Batches', () => {
  let app: FastifyInstance;
  let dbHandle: DatabaseHandle;
  let ownerToken = '';
  let shop1Id = '';
  let shop2Id = '';
  let kgProductId = '';

  beforeAll(async () => {
    const env = parseEnv({
      NODE_ENV: 'test',
      DATABASE_URL: 'pglite://memory',
      JWT_SECRET: 'test-jwt-secret-key-for-wave-c-retail-power-0001',
    });
    dbHandle = await createDatabase(env.DATABASE_URL);
    app = buildServer(env, dbHandle.db);

    const setupRes = await app.inject({
      method: 'POST',
      url: '/api/auth/setup',
      payload: {
        organisationName: 'Wave C Multi-Branch Co',
        shopName: 'Branch North',
        businessType: 'Grocery',
        currency: 'USD',
        ownerName: 'Owner C',
        ownerEmail: 'owner@wavec.test',
        ownerPassword: 'Password123!',
      },
    });
    expect(setupRes.statusCode).toBe(201);
    const setupBody = setupRes.json() as { accessToken: string; shops: Array<{ id: string }> };
    ownerToken = setupBody.accessToken;
    shop1Id = setupBody.shops[0]!.id;

    // Create a second shop under the same owner
    const shop2Res = await app.inject({
      method: 'POST',
      url: '/api/shops',
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: { name: 'Branch South', businessType: 'Grocery', currency: 'USD' },
    });
    expect(shop2Res.statusCode).toBe(201);
    shop2Id = (shop2Res.json() as { shop: { id: string } }).shop.id;

    // Create a weighted (kg) product in Branch North
    const prodRes = await app.inject({
      method: 'POST',
      url: `/api/shops/${shop1Id}/products`,
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: {
        name: 'Organic Coffee Beans (Bulk)',
        sku: 'COF-KG-01',
        priceMinor: 1000, // $10.00 / kg
        costPriceMinor: 600,
        unit: 'kg',
      },
    });
    expect(prodRes.statusCode).toBe(201);
    kgProductId = (prodRes.json() as { product: { id: string } }).product.id;
  });

  afterAll(async () => {
    await app.close();
    await dbHandle.close();
  });

  it('creates supplier & PO, receives partial then full delivery into stock_movements, and surfaces expiring batches', async () => {
    const supRes = await app.inject({
      method: 'POST',
      url: `/api/shops/${shop1Id}/suppliers`,
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: { name: 'Highland Roasters', contactName: 'Maria', phone: '+15550101' },
    });
    expect(supRes.statusCode).toBe(201);
    const supplierId = (supRes.json() as { supplier: { id: string } }).supplier.id;

    // Create PO for 10 kg (10_000 milli)
    const poRes = await app.inject({
      method: 'POST',
      url: `/api/shops/${shop1Id}/purchase-orders`,
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: {
        supplierId,
        items: [{ productId: kgProductId, orderedQtyMilli: 10_000, unitCostMinor: 600 }],
      },
    });
    expect(poRes.statusCode).toBe(201);
    const po = (
      poRes.json() as {
        purchaseOrder: { id: string; status: string; items: Array<{ id: string }> };
      }
    ).purchaseOrder;
    expect(po.status).toBe('ordered');
    const poItemId = po.items[0]!.id;

    // Partial receive: 4 kg with an expiry date 10 days from now
    const expSoon = new Date(Date.now() + 10 * 24 * 60 * 60 * 1000).toISOString();
    const rec1 = await app.inject({
      method: 'POST',
      url: `/api/shops/${shop1Id}/purchase-orders/${po.id}/receive`,
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: {
        items: [{ poItemId, receiveQtyMilli: 4_000, batchCode: 'LOT-SOON-1', expiresAt: expSoon }],
      },
    });
    expect(rec1.statusCode).toBe(200);
    expect((rec1.json() as { purchaseOrder: { status: string } }).purchaseOrder.status).toBe(
      'partially_received',
    );

    // Remaining receive: 6 kg -> PO becomes received
    const rec2 = await app.inject({
      method: 'POST',
      url: `/api/shops/${shop1Id}/purchase-orders/${po.id}/receive`,
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: {
        items: [{ poItemId, receiveQtyMilli: 6_000, batchCode: 'LOT-FRESH-2' }],
      },
    });
    expect(rec2.statusCode).toBe(200);
    expect((rec2.json() as { purchaseOrder: { status: string } }).purchaseOrder.status).toBe(
      'received',
    );

    // Verify stock ledger increased by 4 + 6 = +10 (from 0 -> 10)
    const prodList = await app.inject({
      method: 'GET',
      url: `/api/shops/${shop1Id}/products`,
      headers: { authorization: `Bearer ${ownerToken}` },
    });
    const prod = (
      prodList.json() as { products: Array<{ id: string; currentStock: number }> }
    ).products.find((p) => p.id === kgProductId);
    expect(prod?.currentStock).toBe(10);

    // Verify expiring batches endpoint surfaces LOT-SOON-1
    const expRes = await app.inject({
      method: 'GET',
      url: `/api/shops/${shop1Id}/stock/expiring?days=30`,
      headers: { authorization: `Bearer ${ownerToken}` },
    });
    expect(expRes.statusCode).toBe(200);
    const batches = (expRes.json() as { batches: Array<{ batchCode: string }> }).batches;
    expect(batches.some((b) => b.batchCode === 'LOT-SOON-1')).toBe(true);
  });

  it('computes exact fractional kg sale totals via quantityMilli and aggregates multi-shop Owner Dashboard', async () => {
    // Sell 0.500 kg at $10.00/kg -> $5.00 (500 minor units)
    const saleRes = await app.inject({
      method: 'POST',
      url: `/api/shops/${shop1Id}/sales`,
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: {
        id: randomUUID(),
        items: [{ productId: kgProductId, quantity: 1, quantityMilli: 500 }],
        payments: [{ method: 'cash', amountMinor: 500 }],
      },
    });
    expect(saleRes.statusCode).toBe(201);
    const sale = (saleRes.json() as { sale: { grandTotalMinor: number } }).sale;
    expect(sale.grandTotalMinor).toBe(500);

    // Consolidated Owner Dashboard across both shops
    const dashRes = await app.inject({
      method: 'GET',
      url: '/api/owner/dashboard',
      headers: { authorization: `Bearer ${ownerToken}` },
    });
    expect(dashRes.statusCode).toBe(200);
    const dash = dashRes.json() as {
      shopCount: number;
      totalsByCurrency: Array<{ currency: string; todayNetSalesMinor: number }>;
      shops: Array<{ shopId: string }>;
    };
    expect(dash.shopCount).toBe(2);
    expect(dash.shops.map((s) => s.shopId)).toContain(shop1Id);
    expect(dash.shops.map((s) => s.shopId)).toContain(shop2Id);
    expect(dash.totalsByCurrency.find((g) => g.currency === 'USD')?.todayNetSalesMinor).toBe(500);
  });
});
