import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildServer } from './app.js';
import { createDatabase, type DatabaseHandle } from './db/client.js';
import { parseEnv } from './env.js';

describe('Wave D: Double-Entry Accounting Journal CSV Export', () => {
  let app: FastifyInstance;
  let dbHandle: DatabaseHandle;
  let ownerToken = '';
  let shopId = '';
  let productId = '';

  beforeAll(async () => {
    const env = parseEnv({
      NODE_ENV: 'test',
      DATABASE_URL: 'pglite://memory',
      JWT_SECRET: 'test-jwt-secret-key-for-wave-d-accounting-ci-0001',
    });
    dbHandle = await createDatabase(env.DATABASE_URL);
    app = buildServer(env, dbHandle.db);

    const setupRes = await app.inject({
      method: 'POST',
      url: '/api/auth/setup',
      payload: {
        organisationName: 'Wave D Books Co',
        shopName: 'Main Counter',
        businessType: 'General Retail',
        currency: 'USD',
        ownerName: 'Owner D',
        ownerEmail: 'owner@waved.test',
        ownerPassword: 'Password123!',
      },
    });
    expect(setupRes.statusCode).toBe(201);
    const body = setupRes.json() as { accessToken: string; shops: Array<{ id: string }> };
    ownerToken = body.accessToken;
    shopId = body.shops[0]!.id;

    // Enable 10% exclusive tax
    await app.inject({
      method: 'PATCH',
      url: `/api/shops/${shopId}/settings`,
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: { taxMode: 'exclusive', defaultTaxRateBps: 1000, allowOverselling: true },
    });

    const prodRes = await app.inject({
      method: 'POST',
      url: `/api/shops/${shopId}/products`,
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: { name: 'Ceramic Mug', sku: 'MUG-01', priceMinor: 1000, costPriceMinor: 400 },
    });
    expect(prodRes.statusCode).toBe(201);
    productId = (prodRes.json() as { product: { id: string } }).product.id;
  });

  afterAll(async () => {
    await app.close();
    await dbHandle.close();
  });

  it('produces a balanced double-entry accounting journal CSV where SUM(Debit) === SUM(Credit)', async () => {
    // 1. Split payment sale: $10.00 net + $1.00 tax = $11.00 total ($6.00 cash tendered for $5.00 net + $6.00 card)
    const saleId = randomUUID();
    const saleRes = await app.inject({
      method: 'POST',
      url: `/api/shops/${shopId}/sales`,
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: {
        id: saleId,
        items: [{ productId, quantity: 1 }],
        payments: [
          { method: 'cash', amountMinor: 600 },
          { method: 'card_external', amountMinor: 600, reference: 'VISA-9988' },
        ],
      },
    });
    expect(saleRes.statusCode).toBe(201);
    const sale = (saleRes.json() as { sale: { items: Array<{ id: string }> } }).sale;

    // 2. Partial/full refund of the sale
    const refundRes = await app.inject({
      method: 'POST',
      url: `/api/shops/${shopId}/refunds`,
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: {
        id: randomUUID(),
        originalSaleId: saleId,
        reason: 'Customer changed mind',
        returnToStock: true,
        items: [{ saleItemId: sale.items[0]!.id, productId, quantity: 1, amountMinor: 1100 }],
      },
    });
    expect(refundRes.statusCode).toBe(201);

    // 3. Download accounting journal CSV and verify SUM(Debit) === SUM(Credit)
    const csvRes = await app.inject({
      method: 'GET',
      url: `/api/shops/${shopId}/reports/accounting-journal.csv`,
      headers: { authorization: `Bearer ${ownerToken}` },
    });
    expect(csvRes.statusCode).toBe(200);
    expect(csvRes.headers['content-type']).toContain('text/csv');

    const rows = csvRes.body.trim().split('\n');
    expect(rows[0]).toBe('Date,JournalNo,Account,Description,Debit,Credit,Currency');
    expect(rows.length).toBeGreaterThan(4);

    let totalDebitCents = 0;
    let totalCreditCents = 0;
    for (const line of rows.slice(1)) {
      const cols = line.split(',');
      const debit = Math.round(Number(cols[cols.length - 3]) * 100);
      const credit = Math.round(Number(cols[cols.length - 2]) * 100);
      totalDebitCents += debit;
      totalCreditCents += credit;
    }

    expect(totalDebitCents).toBeGreaterThan(0);
    expect(totalDebitCents).toBe(totalCreditCents);
  });
});
