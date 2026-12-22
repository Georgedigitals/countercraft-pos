import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type {
  AuditLogEntryDto,
  AuthSessionResponse,
  NegativeStockReviewDto,
  ProductDto,
  SaleDto,
  StockTransferDto,
  SyncPushResponse,
} from '@pos/shared';
import { buildServer } from './app.js';
import { createDatabase, type DatabaseHandle } from './db/client.js';
import { parseEnv } from './env.js';

describe('Phase 7: multi-device offline merge, negative stock queue, LWW audit & transfers', () => {
  let dbHandle: DatabaseHandle;
  let app: FastifyInstance;
  let ownerToken: string;
  let device1Token: string;
  let device2Token: string;
  let shopAId: string;
  let shopBId: string;
  let productId: string;
  let sale1Id: string;

  beforeAll(async () => {
    const env = parseEnv({
      NODE_ENV: 'test',
      DATABASE_URL: 'pglite://memory',
      JWT_SECRET: 'test-jwt-secret-key-for-phase7-multidevice-verification-0001',
    });
    dbHandle = await createDatabase(env.DATABASE_URL);
    app = buildServer(env, dbHandle.db);

    const setup = await app.inject({
      method: 'POST',
      url: '/api/auth/setup',
      payload: {
        organisationName: 'MultiShop Retail Group',
        shopName: 'Downtown Flagship',
        businessType: 'General Retail',
        currency: 'USD',
        ownerName: 'Ada Owner',
        ownerEmail: 'owner@multishop.test',
        ownerPassword: 'OwnerPassword123!',
      },
    });
    const session = setup.json() as AuthSessionResponse;
    ownerToken = session.accessToken;
    shopAId = session.shops[0]!.id;

    // Second shop under the same owner
    const shopBRes = await app.inject({
      method: 'POST',
      url: '/api/shops',
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: { name: 'Uptown Branch', currency: 'USD' },
    });
    shopBId = (shopBRes.json() as { shop: { id: string } }).shop.id;

    // Two cashiers & two registered devices in Shop A
    await app.inject({
      method: 'POST',
      url: `/api/shops/${shopAId}/staff`,
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: { fullName: 'Cashier One', role: 'cashier', pin: '1111' },
    });
    await app.inject({
      method: 'POST',
      url: `/api/shops/${shopAId}/staff`,
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: { fullName: 'Cashier Two', role: 'cashier', pin: '2222' },
    });

    const dev1Res = await app.inject({
      method: 'POST',
      url: `/api/shops/${shopAId}/devices`,
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: { name: 'Counter 1', deviceCode: 'D1' },
    });
    const dev2Res = await app.inject({
      method: 'POST',
      url: `/api/shops/${shopAId}/devices`,
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: { name: 'Counter 2', deviceCode: 'D2' },
    });
    const d1 = dev1Res.json() as { device: { id: string }; deviceSecret: string };
    const d2 = dev2Res.json() as { device: { id: string }; deviceSecret: string };

    const login1 = await app.inject({
      method: 'POST',
      url: '/api/auth/pin-login',
      payload: { deviceId: d1.device.id, deviceSecret: d1.deviceSecret, pin: '1111' },
    });
    const login2 = await app.inject({
      method: 'POST',
      url: '/api/auth/pin-login',
      payload: { deviceId: d2.device.id, deviceSecret: d2.deviceSecret, pin: '2222' },
    });
    device1Token = (login1.json() as AuthSessionResponse).accessToken;
    device2Token = (login2.json() as AuthSessionResponse).accessToken;

    // Create product with 3 units in stock ($10.00, 0% tax)
    const prodRes = await app.inject({
      method: 'POST',
      url: `/api/shops/${shopAId}/products`,
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: {
        name: 'Limited Roast 250g',
        sku: 'LTD-001',
        barcode: '5099000111222',
        priceMinor: 1000,
        costPriceMinor: 500,
        unit: 'each',
      },
    });
    productId = (prodRes.json() as { product: ProductDto }).product.id;

    await app.inject({
      method: 'POST',
      url: `/api/shops/${shopAId}/stock/receive`,
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: { reason: 'Initial 3 units', items: [{ productId, quantity: 3 }] },
    });
  });

  afterAll(async () => {
    await app.close();
    await dbHandle.close();
  });

  it('ACCEPTANCE: two devices sell last 3 units offline (3 + 2), sync -> both sales survive, stock is -2 & flagged in review queue', async () => {
    sale1Id = randomUUID();
    const sale2Id = randomUUID();

    // Device 1 sells 3 units offline
    const sync1 = await app.inject({
      method: 'POST',
      url: `/api/shops/${shopAId}/sync/push`,
      headers: { authorization: `Bearer ${device1Token}` },
      payload: {
        items: [
          {
            outboxId: randomUUID(),
            type: 'sale',
            schemaVersion: 1,
            clientCreatedAt: new Date().toISOString(),
            payload: {
              id: sale1Id,
              receiptNumber: 'D1-1217-0001',
              items: [{ movementId: randomUUID(), productId, quantity: 3, lineDiscountMinor: 0 }],
              saleDiscountMinor: 0,
              payments: [{ id: randomUUID(), method: 'cash', amountMinor: 3000 }],
              clientCreatedAt: new Date().toISOString(),
              claimedGrandTotalMinor: 3000,
              claimedTaxTotalMinor: 0,
            },
          },
        ],
      },
    });
    expect(sync1.statusCode).toBe(200);
    expect((sync1.json() as SyncPushResponse).results[0]!.status).toBe('accepted');

    // Device 2 also sold 2 units offline and now syncs
    const sync2 = await app.inject({
      method: 'POST',
      url: `/api/shops/${shopAId}/sync/push`,
      headers: { authorization: `Bearer ${device2Token}` },
      payload: {
        items: [
          {
            outboxId: randomUUID(),
            type: 'sale',
            schemaVersion: 1,
            clientCreatedAt: new Date().toISOString(),
            payload: {
              id: sale2Id,
              receiptNumber: 'D2-1217-0001',
              items: [{ movementId: randomUUID(), productId, quantity: 2, lineDiscountMinor: 0 }],
              saleDiscountMinor: 0,
              payments: [{ id: randomUUID(), method: 'cash', amountMinor: 2000 }],
              clientCreatedAt: new Date().toISOString(),
              claimedGrandTotalMinor: 2000,
              claimedTaxTotalMinor: 0,
            },
          },
        ],
      },
    });
    expect(sync2.statusCode).toBe(200);
    expect((sync2.json() as SyncPushResponse).results[0]!.status).toBe('accepted');

    // Both sales survive
    const salesRes = await app.inject({
      method: 'GET',
      url: `/api/shops/${shopAId}/sales`,
      headers: { authorization: `Bearer ${ownerToken}` },
    });
    const allSales = (salesRes.json() as { sales: SaleDto[] }).sales;
    expect(allSales.map((s) => s.id)).toContain(sale1Id);
    expect(allSales.map((s) => s.id)).toContain(sale2Id);

    // Stock is -2 and flagged NEGATIVE STOCK
    const prodRes = await app.inject({
      method: 'GET',
      url: `/api/shops/${shopAId}/products?search=LTD-001`,
      headers: { authorization: `Bearer ${ownerToken}` },
    });
    const prod = (prodRes.json() as { products: ProductDto[] }).products[0]!;
    expect(prod.currentStock).toBe(-2);
    expect(prod.flaggedNegativeStock).toBe(true);
    expect(prod.stockStatus).toBe('negative_stock');

    // Manager review queue shows the product
    const queueRes = await app.inject({
      method: 'GET',
      url: `/api/shops/${shopAId}/reviews/negative-stock?status=open`,
      headers: { authorization: `Bearer ${ownerToken}` },
    });
    expect(queueRes.statusCode).toBe(200);
    const reviews = (queueRes.json() as { reviews: NegativeStockReviewDto[] }).reviews;
    expect(reviews).toHaveLength(1);
    expect(reviews[0]!.productId).toBe(productId);
    expect(reviews[0]!.currentStock).toBe(-2);
    expect(reviews[0]!.status).toBe('open');
  });

  it('records per-field product edits in audit log and keeps deactivated products on past sales', async () => {
    const patchRes = await app.inject({
      method: 'PATCH',
      url: `/api/shops/${shopAId}/products/${productId}`,
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: {
        name: 'Limited Roast Reserve 250g',
        priceMinor: 1400,
        barcode: '5099000999888',
        status: 'inactive',
      },
    });
    expect(patchRes.statusCode).toBe(200);

    const auditRes = await app.inject({
      method: 'GET',
      url: `/api/shops/${shopAId}/audit-logs`,
      headers: { authorization: `Bearer ${ownerToken}` },
    });
    const logs = (auditRes.json() as { auditLogs: AuditLogEntryDto[] }).auditLogs;
    const fields = logs.map((l) => l.fieldName);
    expect(fields).toContain('name');
    expect(fields).toContain('priceMinor');
    expect(fields).toContain('barcode');
    expect(fields).toContain('status');

    // Past sale still keeps original name & $10.00 price snapshot
    const pastSaleRes = await app.inject({
      method: 'GET',
      url: `/api/shops/${shopAId}/sales/${sale1Id}`,
      headers: { authorization: `Bearer ${ownerToken}` },
    });
    const pastSale = (pastSaleRes.json() as { sale: SaleDto }).sale;
    expect(pastSale.items[0]!.productNameSnapshot).toBe('Limited Roast 250g');
    expect(pastSale.items[0]!.unitPriceMinorSnapshot).toBe(1000);
  });

  it('transfers stock between shops as two linked movements (out -> in_transit -> in)', async () => {
    const prodRes = await app.inject({
      method: 'POST',
      url: `/api/shops/${shopAId}/products`,
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: {
        name: 'Transferable Tea Tin',
        sku: 'TRF-001',
        priceMinor: 800,
        costPriceMinor: 400,
        unit: 'each',
      },
    });
    const srcProductId = (prodRes.json() as { product: ProductDto }).product.id;

    await app.inject({
      method: 'POST',
      url: `/api/shops/${shopAId}/stock/receive`,
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: { reason: 'Stock for transfer', items: [{ productId: srcProductId, quantity: 10 }] },
    });

    // Dispatch 4 units from Shop A -> Shop B
    const dispatchRes = await app.inject({
      method: 'POST',
      url: '/api/transfers',
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: {
        fromShopId: shopAId,
        toShopId: shopBId,
        productId: srcProductId,
        quantity: 4,
        notes: 'Branch restock',
      },
    });
    expect(dispatchRes.statusCode).toBe(201);
    const { transferId } = dispatchRes.json() as { transferId: string; status: string };

    // Shop A stock is now 6; transfer is in_transit
    const shopAProd = await app.inject({
      method: 'GET',
      url: `/api/shops/${shopAId}/products?search=TRF-001`,
      headers: { authorization: `Bearer ${ownerToken}` },
    });
    expect((shopAProd.json() as { products: ProductDto[] }).products[0]!.currentStock).toBe(6);

    // Receive at Shop B
    const receiveRes = await app.inject({
      method: 'POST',
      url: `/api/transfers/${transferId}/receive`,
      headers: { authorization: `Bearer ${ownerToken}` },
    });
    expect(receiveRes.statusCode).toBe(200);
    expect((receiveRes.json() as { status: string }).status).toBe('received');

    // Shop B now has +4 units
    const shopBProd = await app.inject({
      method: 'GET',
      url: `/api/shops/${shopBId}/products?search=TRF-001`,
      headers: { authorization: `Bearer ${ownerToken}` },
    });
    expect((shopBProd.json() as { products: ProductDto[] }).products[0]!.currentStock).toBe(4);

    // Transfer list shows linked out & in movements
    const listRes = await app.inject({
      method: 'GET',
      url: '/api/transfers',
      headers: { authorization: `Bearer ${ownerToken}` },
    });
    const transfers = (listRes.json() as { transfers: StockTransferDto[] }).transfers;
    expect(transfers[0]!.status).toBe('received');
    expect(transfers[0]!.outMovementId).toBeTruthy();
    expect(transfers[0]!.inMovementId).toBeTruthy();
  });
});
