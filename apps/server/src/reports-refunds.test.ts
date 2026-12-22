import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type {
  AuthSessionResponse,
  CustomerDto,
  CustomerHistoryDto,
  DashboardDto,
  ProductDto,
  SaleDto,
  ShopReportDto,
  SyncPushResponse,
} from '@pos/shared';
import { buildServer } from './app.js';
import { createDatabase, type DatabaseHandle } from './db/client.js';
import { parseEnv } from './env.js';

describe('Phase 8: refunds, voids, report reconciliation, dashboard & customers', () => {
  let dbHandle: DatabaseHandle;
  let app: FastifyInstance;
  let ownerToken: string;
  let cashierToken: string;
  let shopId: string;
  let productId: string;
  let customerId: string;
  let sale1: SaleDto;
  let sale2: SaleDto;

  beforeAll(async () => {
    const env = parseEnv({
      NODE_ENV: 'test',
      DATABASE_URL: 'pglite://memory',
      JWT_SECRET: 'test-jwt-secret-key-for-phase8-reports-refunds-0001',
    });
    dbHandle = await createDatabase(env.DATABASE_URL);
    app = buildServer(env, dbHandle.db);

    const setup = await app.inject({
      method: 'POST',
      url: '/api/auth/setup',
      payload: {
        organisationName: 'Insight Retail',
        shopName: 'Main Branch',
        businessType: 'General Retail',
        currency: 'USD',
        ownerName: 'Ada Owner',
        ownerEmail: 'owner@insight.test',
        ownerPassword: 'OwnerPassword123!',
      },
    });
    const session = setup.json() as AuthSessionResponse;
    ownerToken = session.accessToken;
    shopId = session.shops[0]!.id;

    // Create a manager WITH a PIN override (9876) and a cashier (1234)
    const mgrRes = await app.inject({
      method: 'POST',
      url: `/api/shops/${shopId}/staff`,
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: {
        fullName: 'Maya Manager',
        role: 'manager',
        email: 'maya@insight.test',
        password: 'ManagerPassword123!',
      },
    });
    const mgrId = (mgrRes.json() as { staffMember: { id: string } }).staffMember.id;
    await app.inject({
      method: 'PATCH',
      url: `/api/shops/${shopId}/staff/${mgrId}`,
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: { pin: '9876' },
    });

    await app.inject({
      method: 'POST',
      url: `/api/shops/${shopId}/staff`,
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: { fullName: 'Kofi Cashier', role: 'cashier', pin: '1234' },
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
      payload: { deviceId: dev.device.id, deviceSecret: dev.deviceSecret, pin: '1234' },
    });
    cashierToken = (pinRes.json() as AuthSessionResponse).accessToken;

    const prodRes = await app.inject({
      method: 'POST',
      url: `/api/shops/${shopId}/products`,
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: {
        name: 'Specialty Coffee 250g',
        sku: 'REP-001',
        priceMinor: 1000,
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

    // Create optional customer
    const custRes = await app.inject({
      method: 'POST',
      url: `/api/shops/${shopId}/customers`,
      headers: { authorization: `Bearer ${cashierToken}` },
      payload: { fullName: 'Sam Shopper', phone: '555-0199' },
    });
    customerId = (custRes.json() as { customer: CustomerDto }).customer.id;
  });

  afterAll(async () => {
    await app.close();
    await dbHandle.close();
  });

  it('awards customer loyalty points, enforces manager PIN override on refunds, and returns stock', async () => {
    // Sale 1: 3 units ($30.00 = 3000 minor) linked to customer -> 30 loyalty points
    const s1Res = await app.inject({
      method: 'POST',
      url: `/api/shops/${shopId}/sales`,
      headers: { authorization: `Bearer ${cashierToken}` },
      payload: {
        id: randomUUID(),
        customerId,
        items: [{ productId, quantity: 3 }],
        payments: [{ method: 'cash', amountMinor: 3000 }],
      },
    });
    expect(s1Res.statusCode).toBe(201);
    sale1 = (s1Res.json() as { sale: SaleDto }).sale;

    // Sale 2: 2 units ($20.00 = 2000 minor)
    const s2Res = await app.inject({
      method: 'POST',
      url: `/api/shops/${shopId}/sales`,
      headers: { authorization: `Bearer ${cashierToken}` },
      payload: {
        id: randomUUID(),
        items: [{ productId, quantity: 2 }],
        payments: [{ method: 'card_external', amountMinor: 2000, reference: 'CARD-01' }],
      },
    });
    expect(s2Res.statusCode).toBe(201);
    sale2 = (s2Res.json() as { sale: SaleDto }).sale;

    // Cashier without manager PIN override cannot refund (403)
    const blocked = await app.inject({
      method: 'POST',
      url: `/api/shops/${shopId}/refunds`,
      headers: { authorization: `Bearer ${cashierToken}` },
      payload: {
        id: randomUUID(),
        originalSaleId: sale1.id,
        reason: 'Customer changed mind',
        returnToStock: true,
        items: [{ saleItemId: sale1.items[0]!.id, productId, quantity: 1 }],
      },
    });
    expect(blocked.statusCode).toBe(403);

    // Cashier WITH Manager PIN override (9876) succeeds -> returns 1 unit to stock & deducts 10 loyalty points
    const refundRes = await app.inject({
      method: 'POST',
      url: `/api/shops/${shopId}/refunds`,
      headers: { authorization: `Bearer ${cashierToken}` },
      payload: {
        id: randomUUID(),
        originalSaleId: sale1.id,
        reason: 'Customer changed mind',
        returnToStock: true,
        managerOverridePin: '9876',
        items: [{ saleItemId: sale1.items[0]!.id, productId, quantity: 1 }],
      },
    });
    expect(refundRes.statusCode).toBe(201);
    expect((refundRes.json() as { refundTotalMinor: number }).refundTotalMinor).toBe(1000);

    // Check customer history & loyalty points (30 earned - 10 refunded = 20)
    const histRes = await app.inject({
      method: 'GET',
      url: `/api/shops/${shopId}/customers/${customerId}/history`,
      headers: { authorization: `Bearer ${cashierToken}` },
    });
    const history = histRes.json() as CustomerHistoryDto;
    expect(history.customer.loyaltyPoints).toBe(20);
    expect(history.sales).toHaveLength(1);
  });

  it('ACCEPTANCE: offline refund of a synced sale syncs once and report totals reconcile to sales minus refunds', async () => {
    const outboxId = randomUUID();
    const offlineRefundId = randomUUID();
    const returnMovementId = randomUUID();

    const syncPayload = {
      items: [
        {
          outboxId,
          type: 'refund' as const,
          schemaVersion: 1,
          clientCreatedAt: new Date().toISOString(),
          payload: {
            id: offlineRefundId,
            originalSaleId: sale2.id,
            reason: 'Damaged seal returned offline',
            returnToStock: true,
            managerOverridePin: '9876',
            items: [
              {
                saleItemId: sale2.items[0]!.id,
                productId,
                quantity: 1,
                movementId: returnMovementId,
              },
            ],
            clientCreatedAt: new Date().toISOString(),
          },
        },
      ],
    };

    // Push offline refund twice -> first accepted, second deduplicated
    const firstPush = await app.inject({
      method: 'POST',
      url: `/api/shops/${shopId}/sync/push`,
      headers: { authorization: `Bearer ${cashierToken}` },
      payload: syncPayload,
    });
    expect(firstPush.statusCode).toBe(200);
    expect((firstPush.json() as SyncPushResponse).results[0]!.status).toBe('accepted');

    const secondPush = await app.inject({
      method: 'POST',
      url: `/api/shops/${shopId}/sync/push`,
      headers: { authorization: `Bearer ${cashierToken}` },
      payload: syncPayload,
    });
    expect(secondPush.statusCode).toBe(200);
    expect((secondPush.json() as SyncPushResponse).results[0]!.status).toBe('deduplicated');

    // Stock: 20 opening - 3 (sale1) - 2 (sale2) + 1 (refund1) + 1 (offline refund2) = 17
    const prodCheck = await app.inject({
      method: 'GET',
      url: `/api/shops/${shopId}/products?search=REP-001`,
      headers: { authorization: `Bearer ${ownerToken}` },
    });
    expect((prodCheck.json() as { products: ProductDto[] }).products[0]!.currentStock).toBe(17);

    // Report totals reconcile strictly to sum(sales) - sum(refunds)
    // Sales: 3000 + 2000 = 5000; Refunds: 1000 + 1000 = 2000; Net: 3000
    const repRes = await app.inject({
      method: 'GET',
      url: `/api/shops/${shopId}/reports`,
      headers: { authorization: `Bearer ${ownerToken}` },
    });
    expect(repRes.statusCode).toBe(200);
    const report = (repRes.json() as { report: ShopReportDto }).report;
    expect(report.salesSummary.grossSalesMinor).toBe(5000);
    expect(report.salesSummary.refundsTotalMinor).toBe(2000);
    expect(report.salesSummary.netSalesMinor).toBe(
      report.salesSummary.grossSalesMinor - report.salesSummary.refundsTotalMinor,
    );
    expect(report.salesSummary.netSalesMinor).toBe(3000);

    // Dashboard drill-down transactions sum to todayNetSalesMinor
    const dashRes = await app.inject({
      method: 'GET',
      url: `/api/shops/${shopId}/dashboard`,
      headers: { authorization: `Bearer ${ownerToken}` },
    });
    expect(dashRes.statusCode).toBe(200);
    const dashboard = (dashRes.json() as { dashboard: DashboardDto }).dashboard;
    expect(dashboard.todayNetSalesMinor).toBe(3000);
    const txSum = dashboard.todayTransactions.reduce((a, t) => a + t.amountMinor, 0);
    expect(txSum).toBe(dashboard.todayNetSalesMinor);

    // CSV export succeeds
    const csvRes = await app.inject({
      method: 'GET',
      url: `/api/shops/${shopId}/reports/export.csv`,
      headers: { authorization: `Bearer ${ownerToken}` },
    });
    expect(csvRes.statusCode).toBe(200);
    expect(csvRes.body).toContain('summary,net_sales,2,3000');
  });
});
