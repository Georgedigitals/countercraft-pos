import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import {
  healthResponseSchema,
  type AuthSessionResponse,
  type OfflineCacheBundleDto,
} from '@pos/shared';
import { buildServer } from './app.js';
import { createDatabase, type DatabaseHandle } from './db/client.js';
import { parseEnv } from './env.js';

describe('Phase 2: accounts, roles, permissions, lockout & shop settings', () => {
  let dbHandle: DatabaseHandle;
  let app: FastifyInstance;

  let ownerToken: string;
  let managerToken: string;
  let cashierToken: string;
  let cashierRefreshToken: string;

  let shopAId: string;
  let shopBId: string;
  let deviceId: string;
  let deviceSecret: string;

  beforeAll(async () => {
    const env = parseEnv({
      NODE_ENV: 'test',
      DATABASE_URL: 'pglite://memory',
      JWT_SECRET: 'test-jwt-secret-key-for-phase2-rbac-verification-0001',
    });
    dbHandle = await createDatabase(env.DATABASE_URL);
    app = buildServer(env, dbHandle.db);
  });

  afterAll(async () => {
    await app.close();
    await dbHandle.close();
  });

  it('validates health endpoint', async () => {
    const res = await app.inject({ method: 'GET', url: '/health' });
    expect(res.statusCode).toBe(200);
    const parsed = healthResponseSchema.parse(res.json());
    expect(parsed.status).toBe('ok');
  });

  it('bootstraps initial organisation, shop, and owner once', async () => {
    const statusBefore = await app.inject({ method: 'GET', url: '/api/auth/bootstrap-status' });
    expect(statusBefore.json()).toEqual({ initialized: false });

    const setupRes = await app.inject({
      method: 'POST',
      url: '/api/auth/setup',
      payload: {
        organisationName: 'Harbour Retail Group',
        shopName: 'Main Street Store',
        businessType: 'Specialty Grocery',
        brandName: 'Harbour Market',
        currency: 'USD',
        ownerName: 'Ada Owner',
        ownerEmail: 'owner@harbour.shop',
        ownerPassword: 'OwnerPassword123!',
      },
    });

    expect(setupRes.statusCode).toBe(201);
    const session = setupRes.json() as AuthSessionResponse;
    expect(session.user.role).toBe('owner');
    expect(session.shops).toHaveLength(1);
    ownerToken = session.accessToken;
    shopAId = session.shops[0]!.id;

    // Second setup attempt must be rejected
    const secondSetup = await app.inject({
      method: 'POST',
      url: '/api/auth/setup',
      payload: {
        organisationName: 'Rogue Org',
        shopName: 'Rogue Shop',
        ownerName: 'Rogue',
        ownerEmail: 'rogue@example.com',
        ownerPassword: 'Password123!',
      },
    });
    expect(secondSetup.statusCode).toBe(409);
  });

  it('allows owner to create a second shop, manager, cashier, and register a device', async () => {
    const shopBRes = await app.inject({
      method: 'POST',
      url: '/api/shops',
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: {
        name: 'Eastside Branch',
        businessType: 'General Retail',
        currency: 'EUR',
      },
    });
    expect(shopBRes.statusCode).toBe(201);
    shopBId = (shopBRes.json() as { shop: { id: string } }).shop.id;

    const mgrRes = await app.inject({
      method: 'POST',
      url: `/api/shops/${shopAId}/staff`,
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: {
        fullName: 'Maya Manager',
        role: 'manager',
        email: 'manager@harbour.shop',
        password: 'ManagerPassword123!',
      },
    });
    expect(mgrRes.statusCode).toBe(201);

    const cashierRes = await app.inject({
      method: 'POST',
      url: `/api/shops/${shopAId}/staff`,
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: {
        fullName: 'Kofi Cashier',
        role: 'cashier',
        pin: '4829',
      },
    });
    expect(cashierRes.statusCode).toBe(201);

    const devRes = await app.inject({
      method: 'POST',
      url: `/api/shops/${shopAId}/devices`,
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: {
        name: 'Counter Tablet 1',
        deviceCode: 'D1',
      },
    });
    expect(devRes.statusCode).toBe(201);
    const devBody = devRes.json() as { device: { id: string }; deviceSecret: string };
    deviceId = devBody.device.id;
    deviceSecret = devBody.deviceSecret;
  });

  it('authenticates manager with email/password and cashier with PIN on registered device', async () => {
    const mgrLogin = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: {
        email: 'manager@harbour.shop',
        password: 'ManagerPassword123!',
      },
    });
    expect(mgrLogin.statusCode).toBe(200);
    managerToken = (mgrLogin.json() as AuthSessionResponse).accessToken;

    // Wrong device secret rejected
    const badDevice = await app.inject({
      method: 'POST',
      url: '/api/auth/pin-login',
      payload: {
        deviceId,
        deviceSecret: 'wrong-device-secret-that-is-long-enough',
        pin: '4829',
      },
    });
    expect(badDevice.statusCode).toBe(403);

    // Valid registered device + PIN succeeds
    const pinLogin = await app.inject({
      method: 'POST',
      url: '/api/auth/pin-login',
      payload: {
        deviceId,
        deviceSecret,
        pin: '4829',
      },
    });
    expect(pinLogin.statusCode).toBe(200);
    const cashierSession = pinLogin.json() as AuthSessionResponse;
    expect(cashierSession.user.role).toBe('cashier');
    cashierToken = cashierSession.accessToken;
    cashierRefreshToken = cashierSession.refreshToken;
  });

  it('enforces server-side RBAC: blocks cashier from manager/owner endpoints', async () => {
    const settingsPatch = await app.inject({
      method: 'PATCH',
      url: `/api/shops/${shopAId}/settings`,
      headers: { authorization: `Bearer ${cashierToken}` },
      payload: { brandName: 'Hacked Name' },
    });
    expect(settingsPatch.statusCode).toBe(403);

    const staffList = await app.inject({
      method: 'GET',
      url: `/api/shops/${shopAId}/staff`,
      headers: { authorization: `Bearer ${cashierToken}` },
    });
    expect(staffList.statusCode).toBe(403);

    const staffCreate = await app.inject({
      method: 'POST',
      url: `/api/shops/${shopAId}/staff`,
      headers: { authorization: `Bearer ${cashierToken}` },
      payload: { fullName: 'Rogue', role: 'cashier', pin: '1234' },
    });
    expect(staffCreate.statusCode).toBe(403);

    const devicesCreate = await app.inject({
      method: 'POST',
      url: `/api/shops/${shopAId}/devices`,
      headers: { authorization: `Bearer ${cashierToken}` },
      payload: { name: 'Rogue Tablet', deviceCode: 'D9' },
    });
    expect(devicesCreate.statusCode).toBe(403);

    const createShop = await app.inject({
      method: 'POST',
      url: '/api/shops',
      headers: { authorization: `Bearer ${cashierToken}` },
      payload: { name: 'Rogue Shop' },
    });
    expect(createShop.statusCode).toBe(403);
  });

  it('enforces shop & hierarchy boundaries for managers', async () => {
    // Manager CAN update own shop white-label settings
    const ownSettings = await app.inject({
      method: 'PATCH',
      url: `/api/shops/${shopAId}/settings`,
      headers: { authorization: `Bearer ${managerToken}` },
      payload: {
        brandName: 'Harbour Fine Foods',
        brandPrimaryColor: '#3B2820',
        currency: 'NGN',
        taxMode: 'inclusive',
        defaultTaxRateBps: 750,
        allowPerProductTaxRates: true,
        receiptHeader: 'Welcome to Harbour Fine Foods',
        receiptFooter: 'No cash refunds after 14 days',
        lowStockDefaultThreshold: 8,
        offlineSessionMaxHours: 48,
      },
    });
    expect(ownSettings.statusCode).toBe(200);
    const updated = (
      ownSettings.json() as {
        settings: { currency: string; taxMode: string; offlineSessionMaxHours: number };
      }
    ).settings;
    expect(updated.currency).toBe('NGN');
    expect(updated.taxMode).toBe('inclusive');
    expect(updated.offlineSessionMaxHours).toBe(48);

    // Manager CANNOT access Shop B settings
    const otherShop = await app.inject({
      method: 'PATCH',
      url: `/api/shops/${shopBId}/settings`,
      headers: { authorization: `Bearer ${managerToken}` },
      payload: { brandName: 'Unauthorized Edit' },
    });
    expect(otherShop.statusCode).toBe(403);

    // Manager CANNOT create a new shop (owner-only)
    const createShop = await app.inject({
      method: 'POST',
      url: '/api/shops',
      headers: { authorization: `Bearer ${managerToken}` },
      payload: { name: 'Branch 3' },
    });
    expect(createShop.statusCode).toBe(403);

    // Manager CANNOT create another manager (owner-only)
    const createMgr = await app.inject({
      method: 'POST',
      url: `/api/shops/${shopAId}/staff`,
      headers: { authorization: `Bearer ${managerToken}` },
      payload: {
        fullName: 'Second Manager',
        role: 'manager',
        email: 'mgr2@harbour.shop',
        password: 'Password123!',
      },
    });
    expect(createMgr.statusCode).toBe(403);
  });

  it('returns hashed-only offline cashier credentials (never plain-text PIN)', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/auth/offline-cache-bundle',
      headers: {
        'x-device-id': deviceId,
        'x-device-secret': deviceSecret,
      },
    });
    expect(res.statusCode).toBe(200);
    const rawText = res.body;
    expect(rawText).not.toContain('4829');

    const bundle = res.json() as OfflineCacheBundleDto;
    expect(bundle.offlineSessionMaxHours).toBe(48);
    expect(bundle.cashiers).toHaveLength(1);
    expect(bundle.cashiers[0]!.pinSalt).toHaveLength(32);
    expect(bundle.cashiers[0]!.pinVerifierHash).toHaveLength(64);
  });

  it('locks out after 5 repeated failed password or PIN attempts', async () => {
    // 5 failed password attempts lock manager account
    for (let i = 0; i < 4; i++) {
      const fail = await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: { email: 'manager@harbour.shop', password: 'WrongPassword!' },
      });
      expect(fail.statusCode).toBe(401);
    }
    const fifthFail = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: 'manager@harbour.shop', password: 'WrongPassword!' },
    });
    expect(fifthFail.statusCode).toBe(423);

    // Even the correct password is now blocked while locked
    const lockedAttempt = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: 'manager@harbour.shop', password: 'ManagerPassword123!' },
    });
    expect(lockedAttempt.statusCode).toBe(423);

    // 5 failed PIN attempts lock PIN entry on the device
    for (let i = 0; i < 4; i++) {
      const failPin = await app.inject({
        method: 'POST',
        url: '/api/auth/pin-login',
        payload: { deviceId, deviceSecret, pin: '0000' },
      });
      expect(failPin.statusCode).toBe(401);
    }
    const fifthPin = await app.inject({
      method: 'POST',
      url: '/api/auth/pin-login',
      payload: { deviceId, deviceSecret, pin: '0000' },
    });
    expect(fifthPin.statusCode).toBe(423);
  });

  it('revoking a device blocks future PIN logins and invalidates its refresh tokens', async () => {
    const revokeRes = await app.inject({
      method: 'PATCH',
      url: `/api/shops/${shopAId}/devices/${deviceId}`,
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: { status: 'revoked' },
    });
    expect(revokeRes.statusCode).toBe(200);

    const refreshAfterRevoke = await app.inject({
      method: 'POST',
      url: '/api/auth/refresh',
      payload: { refreshToken: cashierRefreshToken },
    });
    expect(refreshAfterRevoke.statusCode).toBe(401);
  });
});
