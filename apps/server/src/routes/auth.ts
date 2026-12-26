import { randomUUID } from 'node:crypto';
import { and, eq, isNull } from 'drizzle-orm';
import type { FastifyInstance, FastifyReply } from 'fastify';
import {
  emailLoginRequestSchema,
  pinLoginRequestSchema,
  refreshTokenRequestSchema,
  registerTrialRequestSchema,
  setupRequestSchema,
  TRIAL_DAYS,
  type AuthSessionResponse,
  type OfflineCacheBundleDto,
} from '@pos/shared';
import { computeBillingStatus } from './billing.js';
import type { AppDb } from '../db/client.js';
import { devices, organisations, refreshTokens, shops, users, type UserRow } from '../db/schema.js';
import type { ServerEnv } from '../env.js';
import {
  generateSecureToken,
  hashSecret,
  OFFLINE_PBKDF2_ITERATIONS,
  sha256Hex,
  signAccessToken,
  verifySecret,
} from '../auth/crypto.js';
import { toAuthUserDto, toShopDto } from '../auth/mappers.js';
import type { createAuthGuards } from '../auth/middleware.js';
import { recordAudit } from '../audit/logger.js';

const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_MS = 15 * 60 * 1000;

export function registerAuthRoutes(
  app: FastifyInstance,
  db: AppDb,
  env: ServerEnv,
  guards: ReturnType<typeof createAuthGuards>,
) {
  const devicePinFailures = new Map<string, { attempts: number; lockedUntil: number | null }>();
  const REFRESH_COOKIE_NAME = 'pos_refresh_token';

  function setRefreshCookie(reply: FastifyReply, rawRefresh: string) {
    reply.setCookie(REFRESH_COOKIE_NAME, rawRefresh, {
      httpOnly: true,
      sameSite: 'strict',
      secure: env.NODE_ENV === 'production',
      path: '/api/auth',
      maxAge: env.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60,
    });
  }

  async function issueSession(
    user: UserRow,
    deviceId: string | null,
    reply?: FastifyReply,
  ): Promise<AuthSessionResponse> {
    const accessToken = await signAccessToken(
      {
        sub: user.id,
        orgId: user.organisationId,
        shopId: user.shopId ?? null,
        role: user.role as AuthSessionResponse['user']['role'],
        deviceId,
      },
      env,
    );

    const rawRefresh = generateSecureToken();
    const expiresAt = new Date(Date.now() + env.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000);
    await db.insert(refreshTokens).values({
      id: randomUUID(),
      userId: user.id,
      deviceId,
      tokenHash: sha256Hex(rawRefresh),
      expiresAt,
    });

    const accessibleShops =
      user.role === 'owner'
        ? await db.select().from(shops).where(eq(shops.organisationId, user.organisationId))
        : user.shopId
          ? await db.select().from(shops).where(eq(shops.id, user.shopId))
          : [];

    const [org] = await db
      .select()
      .from(organisations)
      .where(eq(organisations.id, user.organisationId))
      .limit(1);

    if (reply) {
      setRefreshCookie(reply, rawRefresh);
    }

    return {
      accessToken,
      refreshToken: rawRefresh,
      expiresInSeconds: env.ACCESS_TOKEN_TTL_SECONDS,
      user: toAuthUserDto(user),
      shops: accessibleShops.map(toShopDto),
      ...(org ? { billing: computeBillingStatus(org, env.PAYSTACK_SECRET_KEY) } : {}),
    };
  }

  app.get('/api/auth/bootstrap-status', async () => {
    const existing = await db.select({ id: organisations.id }).from(organisations).limit(1);
    return { initialized: existing.length > 0 };
  });

  app.post('/api/auth/setup', async (request, reply) => {
    const existing = await db.select({ id: organisations.id }).from(organisations).limit(1);
    if (existing.length > 0) {
      return reply.code(409).send({ error: 'System is already initialized' });
    }

    const parsed = setupRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Validation failed', details: parsed.error.flatten() });
    }

    const data = parsed.data;
    const orgId = randomUUID();
    const shopId = randomUUID();
    const ownerId = randomUUID();

    await db.insert(organisations).values({
      id: orgId,
      name: data.organisationName,
      status: 'active',
    });

    await db.insert(shops).values({
      id: shopId,
      organisationId: orgId,
      name: data.shopName,
      businessType: data.businessType,
      brandName: data.brandName ?? data.shopName,
      currency: data.currency,
      status: 'active',
    });

    const [owner] = await db
      .insert(users)
      .values({
        id: ownerId,
        organisationId: orgId,
        shopId,
        role: 'owner',
        fullName: data.ownerName,
        email: data.ownerEmail.toLowerCase(),
        passwordHash: hashSecret(data.ownerPassword),
        status: 'active',
      })
      .returning();

    if (!owner) {
      return reply.code(500).send({ error: 'Failed to create owner account' });
    }

    return reply.code(201).send(await issueSession(owner, null, reply));
  });

  // Self-serve multi-tenant SaaS signup — starts an isolated 21-day free trial
  app.post('/api/auth/register', async (request, reply) => {
    const parsed = registerTrialRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Validation failed', details: parsed.error.flatten() });
    }

    const data = parsed.data;
    const normalizedEmail = data.ownerEmail.toLowerCase();
    const existingEmail = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, normalizedEmail))
      .limit(1);

    if (existingEmail.length > 0) {
      return reply
        .code(409)
        .send({ error: 'An account with this email already exists. Please sign in instead.' });
    }

    const orgId = randomUUID();
    const shopId = randomUUID();
    const ownerId = randomUUID();
    const trialEndsAt = new Date(Date.now() + TRIAL_DAYS * 86_400_000);

    await db.insert(organisations).values({
      id: orgId,
      name: data.organisationName,
      status: 'active',
      plan: 'trial',
      subscriptionStatus: 'trial',
      trialEndsAt,
      maxShops: 3, // Allow testing multi-branch Owner HQ during the 21-day trial
    });

    await db.insert(shops).values({
      id: shopId,
      organisationId: orgId,
      name: data.shopName,
      businessType: data.businessType,
      brandName: data.brandName ?? data.shopName,
      currency: data.currency,
      status: 'active',
    });

    const [owner] = await db
      .insert(users)
      .values({
        id: ownerId,
        organisationId: orgId,
        shopId,
        role: 'owner',
        fullName: data.ownerName,
        email: normalizedEmail,
        passwordHash: hashSecret(data.ownerPassword),
        status: 'active',
      })
      .returning();

    if (!owner) {
      return reply.code(500).send({ error: 'Failed to create trial account' });
    }

    await recordAudit(db, {
      organisationId: orgId,
      shopId,
      actorUserId: owner.id,
      entityType: 'auth',
      entityId: owner.id,
      action: 'trial_registered',
      newValue: `${TRIAL_DAYS}-day trial until ${trialEndsAt.toISOString()}`,
    });

    return reply.code(201).send(await issueSession(owner, null, reply));
  });

  app.post('/api/auth/login', async (request, reply) => {
    const parsed = emailLoginRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Validation failed', details: parsed.error.flatten() });
    }

    const email = parsed.data.email.toLowerCase();
    const [user] = await db.select().from(users).where(eq(users.email, email)).limit(1);

    if (!user || !user.passwordHash || user.role === 'cashier') {
      return reply.code(401).send({ error: 'Invalid email or password' });
    }

    if (user.status !== 'active') {
      return reply.code(403).send({ error: 'Account is deactivated' });
    }

    if (user.lockedUntil && user.lockedUntil.getTime() > Date.now()) {
      return reply.code(423).send({
        error: 'Account temporarily locked after repeated failed attempts',
        lockedUntil: user.lockedUntil.toISOString(),
      });
    }

    const ok = verifySecret(parsed.data.password, user.passwordHash);
    if (!ok) {
      const nextAttempts = user.failedLoginAttempts + 1;
      const lockedUntil =
        nextAttempts >= MAX_FAILED_ATTEMPTS ? new Date(Date.now() + LOCKOUT_MS) : null;

      await db
        .update(users)
        .set({
          failedLoginAttempts: nextAttempts,
          lockedUntil,
          updatedAt: new Date(),
        })
        .where(eq(users.id, user.id));

      if (lockedUntil) {
        await recordAudit(db, {
          organisationId: user.organisationId,
          shopId: user.shopId ?? null,
          actorUserId: user.id,
          entityType: 'auth',
          entityId: user.id,
          action: 'login_locked',
          fieldName: 'lockedUntil',
          newValue: lockedUntil.toISOString(),
        });
        return reply.code(423).send({
          error: 'Account temporarily locked after repeated failed attempts',
          lockedUntil: lockedUntil.toISOString(),
        });
      }
      return reply.code(401).send({ error: 'Invalid email or password' });
    }

    if (user.failedLoginAttempts > 0 || user.lockedUntil) {
      await db
        .update(users)
        .set({ failedLoginAttempts: 0, lockedUntil: null, updatedAt: new Date() })
        .where(eq(users.id, user.id));
    }

    await recordAudit(db, {
      organisationId: user.organisationId,
      shopId: user.shopId ?? null,
      actorUserId: user.id,
      entityType: 'auth',
      entityId: user.id,
      action: 'login_success',
      newValue: user.email ?? 'email',
    });

    return issueSession(user, null, reply);
  });

  app.post('/api/auth/pin-login', async (request, reply) => {
    const parsed = pinLoginRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Validation failed', details: parsed.error.flatten() });
    }

    const { deviceId, deviceSecret, pin } = parsed.data;
    const [device] = await db.select().from(devices).where(eq(devices.id, deviceId)).limit(1);

    if (
      !device ||
      device.status !== 'active' ||
      !verifySecret(deviceSecret, device.deviceSecretHash)
    ) {
      return reply.code(403).send({ error: 'Device is not registered or has been revoked' });
    }

    const failureState = devicePinFailures.get(device.id);
    if (failureState?.lockedUntil && failureState.lockedUntil > Date.now()) {
      return reply.code(423).send({
        error: 'PIN entry temporarily locked on this device after repeated failed attempts',
        lockedUntil: new Date(failureState.lockedUntil).toISOString(),
      });
    }

    const shopCashiers = await db
      .select()
      .from(users)
      .where(
        and(eq(users.shopId, device.shopId), eq(users.role, 'cashier'), eq(users.status, 'active')),
      );

    const matched = shopCashiers.find((u) => u.pinHash && verifySecret(pin, u.pinHash));

    if (!matched) {
      const nextAttempts = (failureState?.attempts ?? 0) + 1;
      const lockedUntil = nextAttempts >= MAX_FAILED_ATTEMPTS ? Date.now() + LOCKOUT_MS : null;
      devicePinFailures.set(device.id, { attempts: nextAttempts, lockedUntil });

      if (lockedUntil) {
        return reply.code(423).send({
          error: 'PIN entry temporarily locked on this device after repeated failed attempts',
          lockedUntil: new Date(lockedUntil).toISOString(),
        });
      }
      return reply.code(401).send({ error: 'Invalid PIN' });
    }

    if (matched.lockedUntil && matched.lockedUntil.getTime() > Date.now()) {
      return reply.code(423).send({
        error: 'Cashier account is temporarily locked',
        lockedUntil: matched.lockedUntil.toISOString(),
      });
    }

    devicePinFailures.delete(device.id);
    await db
      .update(devices)
      .set({ lastSeenAt: new Date(), updatedAt: new Date() })
      .where(eq(devices.id, device.id));

    await recordAudit(db, {
      organisationId: matched.organisationId,
      shopId: device.shopId,
      actorUserId: matched.id,
      deviceId: device.id,
      entityType: 'auth',
      entityId: matched.id,
      action: 'pin_login_success',
      newValue: device.deviceCode,
    });

    return issueSession(matched, device.id, reply);
  });

  app.post('/api/auth/refresh', async (request, reply) => {
    const cookieToken = request.cookies?.[REFRESH_COOKIE_NAME];
    const parsed = refreshTokenRequestSchema.safeParse(request.body ?? {});
    const rawToken = cookieToken || (parsed.success ? parsed.data.refreshToken : null);
    if (!rawToken) {
      return reply.code(401).send({ error: 'Refresh token required' });
    }

    const tokenHash = sha256Hex(rawToken);
    const [existing] = await db
      .select()
      .from(refreshTokens)
      .where(and(eq(refreshTokens.tokenHash, tokenHash), isNull(refreshTokens.revokedAt)))
      .limit(1);

    if (!existing || existing.expiresAt.getTime() <= Date.now()) {
      return reply.code(401).send({ error: 'Invalid or expired refresh token' });
    }

    if (existing.deviceId) {
      const [device] = await db
        .select()
        .from(devices)
        .where(and(eq(devices.id, existing.deviceId), eq(devices.status, 'active')))
        .limit(1);
      if (!device) {
        return reply.code(401).send({ error: 'Device has been revoked' });
      }
    }

    const [user] = await db
      .select()
      .from(users)
      .where(and(eq(users.id, existing.userId), eq(users.status, 'active')))
      .limit(1);

    if (!user) {
      return reply.code(401).send({ error: 'Account is inactive' });
    }

    await db
      .update(refreshTokens)
      .set({ revokedAt: new Date() })
      .where(eq(refreshTokens.id, existing.id));

    return issueSession(user, existing.deviceId ?? null, reply);
  });

  app.post('/api/auth/logout', async (request, reply) => {
    const cookieToken = request.cookies?.[REFRESH_COOKIE_NAME];
    const parsed = refreshTokenRequestSchema.safeParse(request.body ?? {});
    const rawToken = cookieToken || (parsed.success ? parsed.data.refreshToken : null);
    if (rawToken) {
      const tokenHash = sha256Hex(rawToken);
      await db
        .update(refreshTokens)
        .set({ revokedAt: new Date() })
        .where(eq(refreshTokens.tokenHash, tokenHash));
    }
    reply.clearCookie(REFRESH_COOKIE_NAME, { path: '/api/auth' });
    return reply.code(204).send();
  });

  app.get('/api/auth/me', { preHandler: [guards.authenticate] }, async (request, reply) => {
    const auth = request.auth!;
    const [user] = await db.select().from(users).where(eq(users.id, auth.userId)).limit(1);
    if (!user) {
      return reply.code(401).send({ error: 'User not found' });
    }

    const accessibleShops =
      user.role === 'owner'
        ? await db.select().from(shops).where(eq(shops.organisationId, user.organisationId))
        : user.shopId
          ? await db.select().from(shops).where(eq(shops.id, user.shopId))
          : [];

    return {
      user: toAuthUserDto(user),
      shops: accessibleShops.map(toShopDto),
    };
  });

  /**
   * Returns salted PBKDF2-SHA256 verifier hashes (never plain-text PINs)
   * for active cashiers in the registered device's shop so offline PIN unlock
   * works for up to `offlineSessionMaxHours`.
   */
  app.get('/api/auth/offline-cache-bundle', async (request, reply) => {
    const deviceId = request.headers['x-device-id'];
    const deviceSecret = request.headers['x-device-secret'];

    if (typeof deviceId !== 'string' || typeof deviceSecret !== 'string') {
      return reply.code(401).send({ error: 'Registered device credentials required' });
    }

    const [device] = await db.select().from(devices).where(eq(devices.id, deviceId)).limit(1);
    if (
      !device ||
      device.status !== 'active' ||
      !verifySecret(deviceSecret, device.deviceSecretHash)
    ) {
      return reply.code(403).send({ error: 'Device is not registered or has been revoked' });
    }

    const [shop] = await db.select().from(shops).where(eq(shops.id, device.shopId)).limit(1);
    if (!shop) {
      return reply.code(404).send({ error: 'Shop not found' });
    }

    const shopCashiers = await db
      .select()
      .from(users)
      .where(and(eq(users.shopId, shop.id), eq(users.role, 'cashier'), eq(users.status, 'active')));

    const now = new Date();
    const expiresAt = new Date(now.getTime() + shop.offlineSessionMaxHours * 60 * 60 * 1000);

    const bundle: OfflineCacheBundleDto = {
      deviceId: device.id,
      shopId: shop.id,
      offlineSessionMaxHours: shop.offlineSessionMaxHours,
      issuedAt: now.toISOString(),
      expiresAt: expiresAt.toISOString(),
      cashiers: shopCashiers
        .filter((c) => c.offlinePinSalt && c.offlinePinVerifierHash)
        .map((c) => ({
          userId: c.id,
          fullName: c.fullName,
          role: 'cashier',
          pinSalt: c.offlinePinSalt!,
          pinVerifierHash: c.offlinePinVerifierHash!,
          iterations: OFFLINE_PBKDF2_ITERATIONS,
        })),
    };

    return bundle;
  });
}
