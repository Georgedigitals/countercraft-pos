import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { AuthSessionResponse } from '@pos/shared';
import { buildServer } from './app.js';
import { createDatabase, type DatabaseHandle } from './db/client.js';
import { organisations, products, shops, users } from './db/schema.js';
import { hashSecret } from './auth/crypto.js';
import { parseEnv } from './env.js';

describe('Phase 10 security: tenant isolation, security headers & readiness', () => {
  let dbHandle: DatabaseHandle;
  let app: FastifyInstance;
  let tenantAToken: string;
  let shopAId: string;
  let shopBId: string;
  let productAId: string;

  beforeAll(async () => {
    const env = parseEnv({
      NODE_ENV: 'test',
      DATABASE_URL: 'pglite://memory',
      JWT_SECRET: 'test-jwt-secret-key-for-phase10-tenant-isolation-0001',
    });
    dbHandle = await createDatabase(env.DATABASE_URL);
    app = buildServer(env, dbHandle.db);

    // Tenant A via setup
    const setupA = await app.inject({
      method: 'POST',
      url: '/api/auth/setup',
      payload: {
        organisationName: 'Tenant A Retail',
        shopName: 'Shop A',
        businessType: 'Grocery',
        currency: 'USD',
        ownerName: 'Owner A',
        ownerEmail: 'ownera@tenanta.test',
        ownerPassword: 'OwnerAPassword123!',
      },
    });
    const sessionA = setupA.json() as AuthSessionResponse;
    tenantAToken = sessionA.accessToken;
    shopAId = sessionA.shops[0]!.id;

    const prodARes = await app.inject({
      method: 'POST',
      url: `/api/shops/${shopAId}/products`,
      headers: { authorization: `Bearer ${tenantAToken}` },
      payload: { name: 'Tenant A Item', sku: 'TA-001', priceMinor: 500 },
    });
    productAId = (prodARes.json() as { product: { id: string } }).product.id;

    // Tenant B seeded directly in the same PostgreSQL database
    const orgBId = randomUUID();
    shopBId = randomUUID();
    await dbHandle.db.insert(organisations).values({
      id: orgBId,
      name: 'Tenant B Retail',
      status: 'active',
    });
    await dbHandle.db.insert(shops).values({
      id: shopBId,
      organisationId: orgBId,
      name: 'Shop B Secret',
      brandName: 'Shop B Secret',
      currency: 'EUR',
      status: 'active',
    });
    await dbHandle.db.insert(users).values({
      id: randomUUID(),
      organisationId: orgBId,
      shopId: shopBId,
      role: 'owner',
      fullName: 'Owner B',
      email: 'ownerb@tenantb.test',
      passwordHash: hashSecret('OwnerBPassword123!'),
      status: 'active',
    });
    await dbHandle.db.insert(products).values({
      id: randomUUID(),
      organisationId: orgBId,
      shopId: shopBId,
      name: 'Secret Tenant B Product',
      sku: 'TB-SECRET',
      priceMinor: 9999,
      costPriceMinor: 1000,
      unit: 'each',
      status: 'active',
    });
  });

  afterAll(async () => {
    await app.close();
    await dbHandle.close();
  });

  it('sets strict security headers and exposes /ready database check', async () => {
    const res = await app.inject({ method: 'GET', url: '/ready' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ status: 'ready' });
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-frame-options']).toBe('DENY');
  });

  it('blocks Tenant A from reading or modifying any Tenant B data', async () => {
    const endpoints: Array<{ method: 'GET' | 'PATCH' | 'POST'; url: string; payload?: object }> = [
      { method: 'GET', url: `/api/shops/${shopBId}/settings` },
      { method: 'PATCH', url: `/api/shops/${shopBId}/settings`, payload: { brandName: 'Pwned' } },
      { method: 'GET', url: `/api/shops/${shopBId}/products` },
      { method: 'GET', url: `/api/shops/${shopBId}/sales` },
      { method: 'GET', url: `/api/shops/${shopBId}/reports` },
      { method: 'GET', url: `/api/shops/${shopBId}/dashboard` },
      { method: 'GET', url: `/api/shops/${shopBId}/customers` },
      { method: 'GET', url: `/api/shops/${shopBId}/staff` },
      { method: 'GET', url: `/api/shops/${shopBId}/devices` },
      {
        method: 'POST',
        url: '/api/transfers',
        payload: { fromShopId: shopAId, toShopId: shopBId, productId: productAId, quantity: 1 },
      },
    ];

    for (const ep of endpoints) {
      const res = await app.inject({
        method: ep.method,
        url: ep.url,
        headers: { authorization: `Bearer ${tenantAToken}` },
        payload: ep.payload,
      });
      expect([403, 404]).toContain(res.statusCode);
      expect(res.body).not.toContain('Shop B Secret');
      expect(res.body).not.toContain('Secret Tenant B Product');
    }
  });
});
