import { createHmac, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { AuthSessionResponse, BillingStatusResponse } from '@pos/shared';
import { buildServer } from './app.js';
import { createDatabase, type DatabaseHandle } from './db/client.js';
import { billingPayments } from './db/schema.js';
import { parseEnv } from './env.js';

const PAYSTACK_SECRET = 'sk_test_countercraft_billing_secret_0001';

describe('SaaS self-serve 21-day trial signup & Paystack billing', () => {
  let dbHandle: DatabaseHandle;
  let app: FastifyInstance;

  beforeAll(async () => {
    const env = parseEnv({
      NODE_ENV: 'test',
      PORT: '3001',
      HOST: '127.0.0.1',
      DATABASE_URL: 'pglite://memory',
      CORS_ORIGIN: 'http://localhost:5173',
      JWT_SECRET: 'test-jwt-secret-key-for-billing-wave-0001',
      PAYSTACK_SECRET_KEY: PAYSTACK_SECRET,
      APP_PUBLIC_URL: 'http://localhost:5173',
    });
    dbHandle = await createDatabase(env.DATABASE_URL);
    app = buildServer(env, dbHandle.db);
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
    await dbHandle.close();
  });

  it('allows multiple isolated stores to register for a 21-day free trial and verifies Paystack HMAC webhook', async () => {
    // 1. Register first org via self-serve /register
    const reg1 = await app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: {
        organisationName: 'Apex Mart Group',
        shopName: 'Apex Wuse',
        businessType: 'Supermarket',
        currency: 'NGN',
        ownerName: 'Ada Obi',
        ownerEmail: 'ada@apexmart.test',
        ownerPassword: 'Password123!',
      },
    });
    expect(reg1.statusCode).toBe(201);
    const s1 = reg1.json() as AuthSessionResponse;
    expect(s1.billing?.subscriptionStatus).toBe('trial');
    expect(s1.billing?.daysRemaining).toBe(21);
    expect(s1.billing?.isAccessAllowed).toBe(true);
    expect(s1.billing?.maxShops).toBe(3);

    // 2. Duplicate email rejected
    const dup = await app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: {
        organisationName: 'Dup Org',
        shopName: 'Dup Shop',
        businessType: 'Retail',
        currency: 'NGN',
        ownerName: 'Ada Again',
        ownerEmail: 'ada@apexmart.test',
        ownerPassword: 'Password123!',
      },
    });
    expect(dup.statusCode).toBe(409);

    // 3. Second independent tenant can also sign up for a 21-day trial
    const reg2 = await app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: {
        organisationName: 'Beta Pharmacy Ltd',
        shopName: 'Beta Garki',
        businessType: 'Pharmacy',
        currency: 'NGN',
        ownerName: 'Tunde Bello',
        ownerEmail: 'tunde@betapharm.test',
        ownerPassword: 'Password123!',
      },
    });
    expect(reg2.statusCode).toBe(201);
    const s2 = reg2.json() as AuthSessionResponse;
    expect(s2.user.organisationId).not.toBe(s1.user.organisationId);

    // 4. Seed a pending Starter payment for Org 1
    const reference = 'CC-TEST-WEBHOOK-001';
    await dbHandle.db.insert(billingPayments).values({
      id: randomUUID(),
      organisationId: s1.user.organisationId,
      reference,
      plan: 'starter',
      amountKobo: 1_500_000,
      currency: 'NGN',
      status: 'pending',
    });

    const payloadStr = JSON.stringify({
      event: 'charge.success',
      data: {
        reference,
        status: 'success',
        channel: 'card',
        paid_at: new Date().toISOString(),
        customer: { customer_code: 'CUS_test_123' },
      },
    });

    // 5. Bad signature must be rejected (401)
    const badHook = await app.inject({
      method: 'POST',
      url: '/api/billing/paystack/webhook',
      headers: {
        'content-type': 'application/json',
        'x-paystack-signature': 'invalid-sig',
      },
      payload: payloadStr,
    });
    expect(badHook.statusCode).toBe(401);

    // 6. Valid HMAC-SHA512 signature activates subscription
    const validSig = createHmac('sha512', PAYSTACK_SECRET).update(payloadStr).digest('hex');
    const okHook = await app.inject({
      method: 'POST',
      url: '/api/billing/paystack/webhook',
      headers: {
        'content-type': 'application/json',
        'x-paystack-signature': validSig,
      },
      payload: payloadStr,
    });
    expect(okHook.statusCode).toBe(200);

    // Replaying the same webhook must stay idempotent
    const replayHook = await app.inject({
      method: 'POST',
      url: '/api/billing/paystack/webhook',
      headers: {
        'content-type': 'application/json',
        'x-paystack-signature': validSig,
      },
      payload: payloadStr,
    });
    expect(replayHook.statusCode).toBe(200);

    // 7. Verify billing status switched to active Starter plan (maxShops = 1)
    const statusRes = await app.inject({
      method: 'GET',
      url: '/api/billing/status',
      headers: { authorization: `Bearer ${s1.accessToken}` },
    });
    expect(statusRes.statusCode).toBe(200);
    const statusBody = statusRes.json() as BillingStatusResponse;
    expect(statusBody.billing.subscriptionStatus).toBe('active');
    expect(statusBody.billing.plan).toBe('starter');
    expect(statusBody.billing.maxShops).toBe(1);
    expect(statusBody.payments[0]?.status).toBe('success');

    // 8. Starter plan blocks creating a 2nd shop branch (403)
    const secondShopRes = await app.inject({
      method: 'POST',
      url: '/api/shops',
      headers: { authorization: `Bearer ${s1.accessToken}` },
      payload: { name: 'Apex Maitama', currency: 'NGN' },
    });
    expect(secondShopRes.statusCode).toBe(403);
  });
});
