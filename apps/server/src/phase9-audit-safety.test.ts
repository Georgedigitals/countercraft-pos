import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type {
  AuditLogEntryDto,
  AuthSessionResponse,
  CustomerDto,
  ProductDto,
  SaleDto,
} from '@pos/shared';
import { buildServer } from './app.js';
import { createDatabase, type DatabaseHandle } from './db/client.js';
import { parseEnv } from './env.js';

describe('Phase 9: audit trail completeness, full export, customer redaction & recovery import', () => {
  let dbHandle: DatabaseHandle;
  let app: FastifyInstance;
  let ownerToken: string;
  let shopId: string;
  let productId: string;
  let customerId: string;

  beforeAll(async () => {
    const env = parseEnv({
      NODE_ENV: 'test',
      DATABASE_URL: 'pglite://memory',
      JWT_SECRET: 'test-jwt-secret-key-for-phase9-audit-safety-0001',
    });
    dbHandle = await createDatabase(env.DATABASE_URL);
    app = buildServer(env, dbHandle.db);

    const setup = await app.inject({
      method: 'POST',
      url: '/api/auth/setup',
      payload: {
        organisationName: 'Trustworthy Retail',
        shopName: 'Main Shop',
        businessType: 'General Retail',
        currency: 'USD',
        ownerName: 'Ada Owner',
        ownerEmail: 'owner@trust.test',
        ownerPassword: 'OwnerPassword123!',
      },
    });
    const session = setup.json() as AuthSessionResponse;
    ownerToken = session.accessToken;
    shopId = session.shops[0]!.id;

    // Trigger sensitive actions that must appear in the append-only audit log:
    // 1. Login
    await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: 'owner@trust.test', password: 'OwnerPassword123!' },
    });

    // 2. Staff created + Device registered
    await app.inject({
      method: 'POST',
      url: `/api/shops/${shopId}/staff`,
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: { fullName: 'Kofi Cashier', role: 'cashier', pin: '1234' },
    });
    await app.inject({
      method: 'POST',
      url: `/api/shops/${shopId}/devices`,
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: { name: 'Counter 1', deviceCode: 'D1' },
    });

    // 3. Product created + price edited + stock received & adjusted
    const prodRes = await app.inject({
      method: 'POST',
      url: `/api/shops/${shopId}/products`,
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: { name: 'Audit Coffee', sku: 'AUD-001', priceMinor: 1000, costPriceMinor: 500 },
    });
    productId = (prodRes.json() as { product: ProductDto }).product.id;

    await app.inject({
      method: 'PATCH',
      url: `/api/shops/${shopId}/products/${productId}`,
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: { priceMinor: 1200 },
    });
    await app.inject({
      method: 'POST',
      url: `/api/shops/${shopId}/stock/receive`,
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: { reason: 'Opening', items: [{ productId, quantity: 10 }] },
    });
    await app.inject({
      method: 'POST',
      url: `/api/shops/${shopId}/stock/adjust`,
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: { productId, quantityDelta: -1, reason: 'Damaged bag' },
    });

    // 4. Customer created + sale with discount + reprint
    const custRes = await app.inject({
      method: 'POST',
      url: `/api/shops/${shopId}/customers`,
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: { fullName: 'Jane Privacy', phone: '555-9999' },
    });
    customerId = (custRes.json() as { customer: CustomerDto }).customer.id;

    const saleRes = await app.inject({
      method: 'POST',
      url: `/api/shops/${shopId}/sales`,
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: {
        id: randomUUID(),
        customerId,
        items: [{ productId, quantity: 1 }],
        saleDiscountMinor: 200,
        payments: [{ method: 'cash', amountMinor: 1000 }],
      },
    });
    const sale = (saleRes.json() as { sale: SaleDto }).sale;
    await app.inject({
      method: 'POST',
      url: `/api/shops/${shopId}/sales/${sale.id}/reprint`,
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: { paperWidthMm: 80, channel: 'print' },
    });
  });

  afterAll(async () => {
    await app.close();
    await dbHandle.close();
  });

  it('records audit entries for every sensitive action and redacts customer PII while preserving sales', async () => {
    const redactRes = await app.inject({
      method: 'POST',
      url: `/api/shops/${shopId}/customers/${customerId}/redact`,
      headers: { authorization: `Bearer ${ownerToken}` },
    });
    expect(redactRes.statusCode).toBe(200);

    // Customer PII is redacted, but sale still exists with original total
    const histRes = await app.inject({
      method: 'GET',
      url: `/api/shops/${shopId}/customers/${customerId}/history`,
      headers: { authorization: `Bearer ${ownerToken}` },
    });
    const hist = histRes.json() as {
      customer: CustomerDto;
      sales: Array<{ grandTotalMinor: number }>;
    };
    expect(hist.customer.fullName).toBe('Deleted Customer');
    expect(hist.customer.phone).toBe('');
    expect(hist.sales).toHaveLength(1);
    expect(hist.sales[0]!.grandTotalMinor).toBe(1000);

    // Verify all sensitive actions exist in audit log
    const auditRes = await app.inject({
      method: 'GET',
      url: `/api/shops/${shopId}/audit-logs`,
      headers: { authorization: `Bearer ${ownerToken}` },
    });
    const actions = (auditRes.json() as { auditLogs: AuditLogEntryDto[] }).auditLogs.map(
      (l) => l.action,
    );
    expect(actions).toContain('login_success');
    expect(actions).toContain('staff_created');
    expect(actions).toContain('device_registered');
    expect(actions).toContain('product_updated');
    expect(actions).toContain('stock_adjusted');
    expect(actions).toContain('sale_discount_applied');
    expect(actions).toContain('receipt_reprinted');
    expect(actions).toContain('customer_pii_redacted');
  });

  it('exports full shop CSV and idempotently imports a local recovery bundle', async () => {
    const exportRes = await app.inject({
      method: 'GET',
      url: `/api/shops/${shopId}/export/full-csv`,
      headers: { authorization: `Bearer ${ownerToken}` },
    });
    expect(exportRes.statusCode).toBe(200);
    expect(exportRes.body).toContain('product,');
    expect(exportRes.body).toContain('sale,');
    expect(exportRes.body).toContain('stock_movement,');

    const bundle = {
      exportedAt: new Date().toISOString(),
      shopId,
      schemaVersion: 1,
      items: [
        {
          outboxId: randomUUID(),
          type: 'sale' as const,
          schemaVersion: 1,
          clientCreatedAt: new Date().toISOString(),
          payload: {
            id: randomUUID(),
            items: [{ movementId: randomUUID(), productId, quantity: 1, lineDiscountMinor: 0 }],
            saleDiscountMinor: 0,
            payments: [{ id: randomUUID(), method: 'cash' as const, amountMinor: 1200 }],
            clientCreatedAt: new Date().toISOString(),
            claimedGrandTotalMinor: 1200,
            claimedTaxTotalMinor: 0,
          },
        },
      ],
    };

    const imp1 = await app.inject({
      method: 'POST',
      url: `/api/shops/${shopId}/sync/recovery-import`,
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: bundle,
    });
    expect(imp1.statusCode).toBe(200);
    expect((imp1.json() as { results: Array<{ status: string }> }).results[0]!.status).toBe(
      'accepted',
    );

    // Re-importing the exact same recovery bundle is idempotent
    const imp2 = await app.inject({
      method: 'POST',
      url: `/api/shops/${shopId}/sync/recovery-import`,
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: bundle,
    });
    expect(imp2.statusCode).toBe(200);
    expect((imp2.json() as { results: Array<{ status: string }> }).results[0]!.status).toBe(
      'deduplicated',
    );
  });
});
