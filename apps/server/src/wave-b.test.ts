import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildServer } from './app.js';
import { createDatabase, type DatabaseHandle } from './db/client.js';
import { parseEnv } from './env.js';

describe('Wave B: HttpOnly Refresh Cookie, Offline Shifts & Customer Pull', () => {
  let app: FastifyInstance;
  let dbHandle: DatabaseHandle;
  let token = '';
  let shopId = '';
  let cookieHeader = '';

  beforeAll(async () => {
    const env = parseEnv({
      NODE_ENV: 'test',
      DATABASE_URL: 'pglite://memory',
      JWT_SECRET: 'test-jwt-secret-key-for-wave-b-hardening-0001',
    });
    dbHandle = await createDatabase(env.DATABASE_URL);
    app = buildServer(env, dbHandle.db);

    const setupRes = await app.inject({
      method: 'POST',
      url: '/api/auth/setup',
      payload: {
        organisationName: 'Wave B Retail',
        shopName: 'Wave B Store',
        businessType: 'General Retail',
        currency: 'USD',
        ownerName: 'Wave B Owner',
        ownerEmail: 'owner@waveb.test',
        ownerPassword: 'Password123!',
      },
    });
    expect(setupRes.statusCode).toBe(201);
    const setupBody = setupRes.json() as { accessToken: string; shops: Array<{ id: string }> };
    token = setupBody.accessToken;
    shopId = setupBody.shops[0]!.id;
  });

  afterAll(async () => {
    await app.close();
    await dbHandle.close();
  });

  it('sets an HttpOnly SameSite=Strict refresh cookie on login, refreshes from cookie, and clears on logout', async () => {
    const loginRes = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: {
        email: 'owner@waveb.test',
        password: 'Password123!',
      },
    });
    expect(loginRes.statusCode).toBe(200);
    const setCookie = loginRes.headers['set-cookie'];
    const cookieStr = Array.isArray(setCookie) ? setCookie.join('; ') : String(setCookie ?? '');
    expect(cookieStr).toContain('pos_refresh_token=');
    expect(cookieStr).toContain('HttpOnly');
    expect(cookieStr).toContain('SameSite=Strict');

    const match = cookieStr.match(/pos_refresh_token=([^;]+)/);
    expect(match).toBeTruthy();
    cookieHeader = `pos_refresh_token=${match![1]}`;

    // Refresh using ONLY the HttpOnly cookie (empty body)
    const refreshRes = await app.inject({
      method: 'POST',
      url: '/api/auth/refresh',
      headers: { cookie: cookieHeader },
      payload: {},
    });
    expect(refreshRes.statusCode).toBe(200);
    const refreshBody = refreshRes.json() as { accessToken: string; refreshToken: string };
    expect(refreshBody.accessToken).toBeTruthy();

    // Update cookie header from rotated refresh cookie
    const nextCookie = refreshRes.headers['set-cookie'];
    const nextCookieStr = Array.isArray(nextCookie)
      ? nextCookie.join('; ')
      : String(nextCookie ?? '');
    const nextMatch = nextCookieStr.match(/pos_refresh_token=([^;]+)/);
    expect(nextMatch).toBeTruthy();
    cookieHeader = `pos_refresh_token=${nextMatch![1]}`;

    // Logout clears the cookie
    const logoutRes = await app.inject({
      method: 'POST',
      url: '/api/auth/logout',
      headers: { cookie: cookieHeader },
      payload: {},
    });
    expect(logoutRes.statusCode).toBe(204);
    const clearCookie = String(logoutRes.headers['set-cookie'] ?? '');
    expect(clearCookie).toContain('pos_refresh_token=;');
  });

  it('syncs offline shift_open and shift_close idempotently via /sync/push', async () => {
    const shiftId = randomUUID();
    const openOutboxId = randomUUID();
    const closeOutboxId = randomUUID();
    const openedAt = new Date().toISOString();
    const closedAt = new Date(Date.now() + 60_000).toISOString();

    const items = [
      {
        outboxId: openOutboxId,
        type: 'shift_open',
        schemaVersion: 1,
        clientCreatedAt: openedAt,
        payload: {
          id: shiftId,
          openingFloatMinor: 15000,
          notes: 'Morning float offline',
          openedAt,
        },
      },
      {
        outboxId: closeOutboxId,
        type: 'shift_close',
        schemaVersion: 1,
        clientCreatedAt: closedAt,
        payload: {
          id: shiftId,
          countedCashMinor: 14800,
          notes: 'Short 2.00 offline',
          closedAt,
        },
      },
    ];

    const firstPush = await app.inject({
      method: 'POST',
      url: `/api/shops/${shopId}/sync/push`,
      headers: { authorization: `Bearer ${token}` },
      payload: { deviceId: null, items },
    });
    expect(firstPush.statusCode).toBe(200);
    const firstBody = firstPush.json() as {
      results: Array<{ outboxId: string; status: string }>;
    };
    expect(firstBody.results).toMatchObject([
      { outboxId: openOutboxId, status: 'accepted' },
      { outboxId: closeOutboxId, status: 'accepted' },
    ]);

    // Replay the exact same batch -> must deduplicate cleanly
    const replayPush = await app.inject({
      method: 'POST',
      url: `/api/shops/${shopId}/sync/push`,
      headers: { authorization: `Bearer ${token}` },
      payload: { deviceId: null, items },
    });
    expect(replayPush.statusCode).toBe(200);
    const replayBody = replayPush.json() as {
      results: Array<{ outboxId: string; status: string }>;
    };
    expect(replayBody.results).toMatchObject([
      { outboxId: openOutboxId, status: 'deduplicated' },
      { outboxId: closeOutboxId, status: 'deduplicated' },
    ]);

    // Verify shift is closed with expected variance (-200 minor)
    const shiftsRes = await app.inject({
      method: 'GET',
      url: `/api/shops/${shopId}/shifts`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(shiftsRes.statusCode).toBe(200);
    const shiftsBody = shiftsRes.json() as {
      shifts: Array<{ id: string; status: string; varianceMinor: number | null }>;
    };
    const found = shiftsBody.shifts.find((s) => s.id === shiftId);
    expect(found).toBeTruthy();
    expect(found!.status).toBe('closed');
    expect(found!.varianceMinor).toBe(-200);
  });

  it('includes active customers in /sync/pull for offline customer selection', async () => {
    const createCust = await app.inject({
      method: 'POST',
      url: `/api/shops/${shopId}/customers`,
      headers: { authorization: `Bearer ${token}` },
      payload: {
        fullName: 'Ada Lovelace',
        phone: '+15550199',
        email: 'ada@example.com',
      },
    });
    expect(createCust.statusCode).toBe(201);

    const pullRes = await app.inject({
      method: 'GET',
      url: `/api/shops/${shopId}/sync/pull`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(pullRes.statusCode).toBe(200);
    const pullBody = pullRes.json() as {
      customers?: Array<{ fullName: string; phone: string | null }>;
    };
    expect(Array.isArray(pullBody.customers)).toBe(true);
    expect(pullBody.customers!.some((c) => c.fullName === 'Ada Lovelace')).toBe(true);
  });
});
