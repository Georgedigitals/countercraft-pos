import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type {
  AuthSessionResponse,
  ProductDto,
  QuarantinedSaleDto,
  SaleDto,
  SyncPullResponse,
  SyncPushResponse,
} from '@pos/shared';
import { buildServer } from './app.js';
import { createDatabase, type DatabaseHandle } from './db/client.js';
import { parseEnv } from './env.js';

describe('Phase 6 server sync: 10x idempotent replay, tampered-total quarantine & pull', () => {
  let dbHandle: DatabaseHandle;
  let app: FastifyInstance;
  let ownerToken: string;
  let cashierToken: string;
  let shopId: string;
  let productId: string;

  beforeAll(async () => {
    const env = parseEnv({
      NODE_ENV: 'test',
      DATABASE_URL: 'pglite://memory',
      JWT_SECRET: 'test-jwt-secret-key-for-phase6-sync-verification-0001',
    });
    dbHandle = await createDatabase(env.DATABASE_URL);
    app = buildServer(env, dbHandle.db);

    const setup = await app.inject({
      method: 'POST',
      url: '/api/auth/setup',
      payload: {
        organisationName: 'SyncTest Retail',
        shopName: 'Central Counter',
        businessType: 'General Retail',
        currency: 'USD',
        ownerName: 'Ada Owner',
        ownerEmail: 'owner@synctest.shop',
        ownerPassword: 'OwnerPassword123!',
      },
    });
    const session = setup.json() as AuthSessionResponse;
    ownerToken = session.accessToken;
    shopId = session.shops[0]!.id;

    await app.inject({
      method: 'PATCH',
      url: `/api/shops/${shopId}/settings`,
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: { taxMode: 'exclusive', defaultTaxRateBps: 1000 }, // 10% exclusive
    });

    await app.inject({
      method: 'POST',
      url: `/api/shops/${shopId}/staff`,
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: { fullName: 'Kofi Cashier', role: 'cashier', pin: '1122' },
    });
    const devRes = await app.inject({
      method: 'POST',
      url: `/api/shops/${shopId}/devices`,
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: { name: 'Tablet 1', deviceCode: 'D1' },
    });
    const dev = devRes.json() as { device: { id: string }; deviceSecret: string };
    const pinRes = await app.inject({
      method: 'POST',
      url: '/api/auth/pin-login',
      payload: { deviceId: dev.device.id, deviceSecret: dev.deviceSecret, pin: '1122' },
    });
    cashierToken = (pinRes.json() as AuthSessionResponse).accessToken;

    const prodRes = await app.inject({
      method: 'POST',
      url: `/api/shops/${shopId}/products`,
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: {
        name: 'Sync Coffee 250g',
        sku: 'SYN-001',
        priceMinor: 1000, // $10.00 + 10% tax = $11.00 (1100 minor)
        costPriceMinor: 500,
        unit: 'each',
      },
    });
    productId = (prodRes.json() as { product: ProductDto }).product.id;

    await app.inject({
      method: 'POST',
      url: `/api/shops/${shopId}/stock/receive`,
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: { reason: 'Opening stock', items: [{ productId, quantity: 20 }] },
    });
  });

  afterAll(async () => {
    await app.close();
    await dbHandle.close();
  });

  it('ACCEPTANCE #5: replays the exact same sync push 10 times -> 1 sale, 1 stock deduction', async () => {
    const outboxId = randomUUID();
    const saleId = randomUUID();
    const movementId = randomUUID();
    const skewedDeviceTime = '2026-12-10T09:00:00.000Z';

    const payload = {
      items: [
        {
          outboxId,
          type: 'sale' as const,
          schemaVersion: 1,
          clientCreatedAt: skewedDeviceTime,
          payload: {
            id: saleId,
            receiptNumber: 'D1-1217-0001',
            items: [{ movementId, productId, quantity: 2, lineDiscountMinor: 0 }],
            saleDiscountMinor: 0,
            payments: [{ id: randomUUID(), method: 'cash' as const, amountMinor: 2500 }],
            clientCreatedAt: skewedDeviceTime,
            claimedGrandTotalMinor: 2200, // 2 * 1000 + 200 tax
            claimedTaxTotalMinor: 200,
          },
        },
      ],
    };

    for (let attempt = 0; attempt < 10; attempt++) {
      const res = await app.inject({
        method: 'POST',
        url: `/api/shops/${shopId}/sync/push`,
        headers: { authorization: `Bearer ${cashierToken}` },
        payload,
      });
      expect(res.statusCode).toBe(200);
      const body = res.json() as SyncPushResponse;
      expect(body.results[0]!.status).toBe(attempt === 0 ? 'accepted' : 'deduplicated');
    }

    // Exactly 1 sale in DB
    const salesRes = await app.inject({
      method: 'GET',
      url: `/api/shops/${shopId}/sales`,
      headers: { authorization: `Bearer ${ownerToken}` },
    });
    const allSales = (salesRes.json() as { sales: SaleDto[] }).sales;
    expect(allSales).toHaveLength(1);
    expect(allSales[0]!.clientCreatedAt).toBe(skewedDeviceTime);
    // Server received time must be distinct from the skewed 2026-12-10 device time
    expect(allSales[0]!.createdAt).not.toBe(skewedDeviceTime);

    // Exactly 1 stock deduction (-2 from 20 = 18)
    const pullRes = await app.inject({
      method: 'GET',
      url: `/api/shops/${shopId}/sync/pull`,
      headers: { authorization: `Bearer ${cashierToken}` },
    });
    expect(pullRes.statusCode).toBe(200);
    const pull = pullRes.json() as SyncPullResponse;
    expect(pull.products[0]!.currentStock).toBe(18);
  });

  it('ACCEPTANCE #6: quarantines a tampered total instead of accepting it or deducting stock', async () => {
    const outboxId = randomUUID();
    const tamperedSaleId = randomUUID();

    const res = await app.inject({
      method: 'POST',
      url: `/api/shops/${shopId}/sync/push`,
      headers: { authorization: `Bearer ${cashierToken}` },
      payload: {
        items: [
          {
            outboxId,
            type: 'sale',
            schemaVersion: 1,
            clientCreatedAt: new Date().toISOString(),
            payload: {
              id: tamperedSaleId,
              items: [{ movementId: randomUUID(), productId, quantity: 1, lineDiscountMinor: 0 }],
              saleDiscountMinor: 0,
              payments: [{ id: randomUUID(), method: 'cash', amountMinor: 1100 }],
              clientCreatedAt: new Date().toISOString(),
              claimedGrandTotalMinor: 100, // Tampered! Server expects 1100
              claimedTaxTotalMinor: 100,
            },
          },
        ],
      },
    });

    expect(res.statusCode).toBe(200);
    const body = res.json() as SyncPushResponse;
    expect(body.results[0]!.status).toBe('quarantined');
    expect(body.results[0]!.reason).toContain('Total mismatch');

    // Must NOT be in accepted sales
    const salesRes = await app.inject({
      method: 'GET',
      url: `/api/shops/${shopId}/sales`,
      headers: { authorization: `Bearer ${ownerToken}` },
    });
    const allSales = (salesRes.json() as { sales: SaleDto[] }).sales;
    expect(allSales.some((s) => s.id === tamperedSaleId)).toBe(false);

    // Stock must remain 18 (zero deduction for quarantined sale)
    const pullRes = await app.inject({
      method: 'GET',
      url: `/api/shops/${shopId}/sync/pull`,
      headers: { authorization: `Bearer ${ownerToken}` },
    });
    expect((pullRes.json() as SyncPullResponse).products[0]!.currentStock).toBe(18);

    // Must be visible in manager quarantine queue
    const qRes = await app.inject({
      method: 'GET',
      url: `/api/shops/${shopId}/sync/quarantine`,
      headers: { authorization: `Bearer ${ownerToken}` },
    });
    expect(qRes.statusCode).toBe(200);
    const quarantined = (qRes.json() as { quarantined: QuarantinedSaleDto[] }).quarantined;
    expect(quarantined).toHaveLength(1);
    expect(quarantined[0]!.saleId).toBe(tamperedSaleId);
    expect(quarantined[0]!.claimedTotalMinor).toBe(100);
    expect(quarantined[0]!.expectedTotalMinor).toBe(1100);
  });
});
