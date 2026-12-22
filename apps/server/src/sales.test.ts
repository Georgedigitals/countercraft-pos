import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { AuthSessionResponse, ProductDto, SaleDto, ShiftDto } from '@pos/shared';
import { buildServer } from './app.js';
import { createDatabase, type DatabaseHandle } from './db/client.js';
import { parseEnv } from './env.js';

describe('Phase 4: sales, immutable price/tax snapshots, reprints & shift cash drawer', () => {
  let dbHandle: DatabaseHandle;
  let app: FastifyInstance;
  let ownerToken: string;
  let cashierToken: string;
  let shopId: string;
  let productId: string;
  let shiftId: string;
  let firstSaleId: string;

  beforeAll(async () => {
    const env = parseEnv({
      NODE_ENV: 'test',
      DATABASE_URL: 'pglite://memory',
      JWT_SECRET: 'test-jwt-secret-key-for-phase4-sales-verification-0001',
    });
    dbHandle = await createDatabase(env.DATABASE_URL);
    app = buildServer(env, dbHandle.db);

    const setup = await app.inject({
      method: 'POST',
      url: '/api/auth/setup',
      payload: {
        organisationName: 'CounterCraft Retail',
        shopName: 'High Street',
        businessType: 'General Retail',
        currency: 'USD',
        ownerName: 'Ada Owner',
        ownerEmail: 'owner@counter.shop',
        ownerPassword: 'OwnerPassword123!',
      },
    });
    const session = setup.json() as AuthSessionResponse;
    ownerToken = session.accessToken;
    shopId = session.shops[0]!.id;

    // Configure 7.5% exclusive default tax
    await app.inject({
      method: 'PATCH',
      url: `/api/shops/${shopId}/settings`,
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: { taxMode: 'exclusive', defaultTaxRateBps: 750 },
    });

    // Register device D1 & create cashier
    await app.inject({
      method: 'POST',
      url: `/api/shops/${shopId}/staff`,
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: { fullName: 'Kofi Cashier', role: 'cashier', pin: '2468' },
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
      payload: { deviceId: dev.device.id, deviceSecret: dev.deviceSecret, pin: '2468' },
    });
    cashierToken = (pinRes.json() as AuthSessionResponse).accessToken;

    // Create a product ($12.50) and receive 10 units into stock
    const prodRes = await app.inject({
      method: 'POST',
      url: `/api/shops/${shopId}/products`,
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: {
        name: 'House Espresso 250g',
        sku: 'COF-100',
        barcode: '5010001000100',
        priceMinor: 1250,
        costPriceMinor: 700,
        unit: 'each',
      },
    });
    productId = (prodRes.json() as { product: ProductDto }).product.id;

    await app.inject({
      method: 'POST',
      url: `/api/shops/${shopId}/stock/receive`,
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: { reason: 'Opening stock', items: [{ productId, quantity: 10 }] },
    });
  });

  afterAll(async () => {
    await app.close();
    await dbHandle.close();
  });

  it('opens a shift, completes an idempotent cash sale with exact tax/change, and deducts stock once', async () => {
    const openRes = await app.inject({
      method: 'POST',
      url: `/api/shops/${shopId}/shifts/open`,
      headers: { authorization: `Bearer ${cashierToken}` },
      payload: { openingFloatMinor: 10000, notes: 'Morning float' },
    });
    expect(openRes.statusCode).toBe(201);
    shiftId = (openRes.json() as { shift: ShiftDto }).shift.id;

    // 1x $12.50 @ 7.5% exclusive tax = 94 cents tax -> $13.44 (1344 minor)
    // Tendered $20.00 (2000) -> change due $6.56 (656 minor)
    firstSaleId = randomUUID();
    const salePayload = {
      id: firstSaleId,
      shiftId,
      items: [{ productId, quantity: 1, lineDiscountMinor: 0 }],
      payments: [{ method: 'cash', amountMinor: 2000 }],
    };

    const saleRes = await app.inject({
      method: 'POST',
      url: `/api/shops/${shopId}/sales`,
      headers: { authorization: `Bearer ${cashierToken}` },
      payload: salePayload,
    });
    expect(saleRes.statusCode).toBe(201);
    const sale = (saleRes.json() as { sale: SaleDto }).sale;
    expect(sale.receiptNumber).toMatch(/^D1-\d{4}-0001$/);
    expect(sale.subtotalMinor).toBe(1250);
    expect(sale.taxTotalMinor).toBe(94);
    expect(sale.grandTotalMinor).toBe(1344);
    expect(sale.changeDueMinor).toBe(656);

    // Retry with the exact same sale UUID -> idempotent, no duplicate stock deduction
    const retryRes = await app.inject({
      method: 'POST',
      url: `/api/shops/${shopId}/sales`,
      headers: { authorization: `Bearer ${cashierToken}` },
      payload: salePayload,
    });
    expect(retryRes.statusCode).toBe(200);
    expect((retryRes.json() as { deduplicated: boolean }).deduplicated).toBe(true);

    const prodCheck = await app.inject({
      method: 'GET',
      url: `/api/shops/${shopId}/products?search=COF-100`,
      headers: { authorization: `Bearer ${ownerToken}` },
    });
    const currentStock = (prodCheck.json() as { products: ProductDto[] }).products[0]!.currentStock;
    expect(currentStock).toBe(9);
  });

  it('preserves immutable price and tax snapshots even after product price changes', async () => {
    await app.inject({
      method: 'PATCH',
      url: `/api/shops/${shopId}/products/${productId}`,
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: { priceMinor: 1999, taxRateBps: 2000 },
    });

    const pastSaleRes = await app.inject({
      method: 'GET',
      url: `/api/shops/${shopId}/sales/${firstSaleId}`,
      headers: { authorization: `Bearer ${ownerToken}` },
    });
    const pastSale = (pastSaleRes.json() as { sale: SaleDto }).sale;
    expect(pastSale.items[0]!.unitPriceMinorSnapshot).toBe(1250);
    expect(pastSale.items[0]!.taxRateBpsSnapshot).toBe(750);
    expect(pastSale.grandTotalMinor).toBe(1344);
  });

  it('blocks cashiers from whole-sale discounts (403) and allows managers with split payments', async () => {
    const blocked = await app.inject({
      method: 'POST',
      url: `/api/shops/${shopId}/sales`,
      headers: { authorization: `Bearer ${cashierToken}` },
      payload: {
        id: randomUUID(),
        items: [{ productId, quantity: 1 }],
        saleDiscountMinor: 200,
        payments: [{ method: 'cash', amountMinor: 2500 }],
      },
    });
    expect(blocked.statusCode).toBe(403);

    // Owner applies whole-sale discount + split payment (Card External + Cash)
    // Product is now $19.99 @ 20% exclusive -> minus $2.00 discount = $17.99 net + $3.60 tax = $21.59 (2159)
    const splitRes = await app.inject({
      method: 'POST',
      url: `/api/shops/${shopId}/sales`,
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: {
        id: randomUUID(),
        items: [{ productId, quantity: 1 }],
        saleDiscountMinor: 200,
        payments: [
          { method: 'card_external', amountMinor: 1500, reference: 'POS-TERM-9921' },
          { method: 'cash', amountMinor: 1000 },
        ],
      },
    });
    expect(splitRes.statusCode).toBe(201);
    const splitSale = (splitRes.json() as { sale: SaleDto }).sale;
    expect(splitSale.grandTotalMinor).toBe(2159);
    expect(splitSale.changeDueMinor).toBe(341);
    expect(splitSale.payments).toHaveLength(2);
  });

  it('logs receipt reprints and reconciles shift expected cash vs counted variance', async () => {
    const reprintRes = await app.inject({
      method: 'POST',
      url: `/api/shops/${shopId}/sales/${firstSaleId}/reprint`,
      headers: { authorization: `Bearer ${cashierToken}` },
      payload: { paperWidthMm: 58, channel: 'print' },
    });
    expect(reprintRes.statusCode).toBe(201);
    expect(reprintRes.json()).toEqual({ reprintCount: 1 });

    // Close cashier shift: opening 10000 + net cash sale 1344 = expected 11344
    // Counted 11300 -> variance = -44
    const closeRes = await app.inject({
      method: 'POST',
      url: `/api/shops/${shopId}/shifts/${shiftId}/close`,
      headers: { authorization: `Bearer ${cashierToken}` },
      payload: { countedCashMinor: 11300, notes: 'Slightly short 44c' },
    });
    expect(closeRes.statusCode).toBe(200);
    const closed = (closeRes.json() as { shift: ShiftDto }).shift;
    expect(closed.expectedCashMinor).toBe(11344);
    expect(closed.countedCashMinor).toBe(11300);
    expect(closed.varianceMinor).toBe(-44);
    expect(closed.status).toBe('closed');
  });
});
