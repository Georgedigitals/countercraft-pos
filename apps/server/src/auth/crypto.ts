import { createHash, pbkdf2Sync, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { SignJWT, jwtVerify } from 'jose';
import type { Role } from '@pos/shared';
import type { ServerEnv } from '../env.js';

export const OFFLINE_PBKDF2_ITERATIONS = 100_000;

export function hashSecret(plain: string): string {
  const salt = randomBytes(16).toString('hex');
  const derived = scryptSync(plain, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifySecret(plain: string, stored: string): boolean {
  const parts = stored.split(':');
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  const derived = scryptSync(plain, salt, 64);
  const expected = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expected.length) return false;
  return timingSafeEqual(derived, expected);
}

/**
 * Generates a WebCrypto-compatible PBKDF2-SHA256 hash so cashiers can unlock
 * offline on a registered device without plain-text PINs ever leaving the server.
 */
export function deriveOfflinePinVerifier(
  pin: string,
  saltHex = randomBytes(16).toString('hex'),
): { salt: string; verifierHash: string; iterations: number } {
  const hash = pbkdf2Sync(
    pin,
    Buffer.from(saltHex, 'hex'),
    OFFLINE_PBKDF2_ITERATIONS,
    32,
    'sha256',
  ).toString('hex');
  return {
    salt: saltHex,
    verifierHash: hash,
    iterations: OFFLINE_PBKDF2_ITERATIONS,
  };
}

export function sha256Hex(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

export function generateSecureToken(): string {
  return randomBytes(32).toString('base64url');
}

export interface AccessTokenClaims {
  sub: string;
  orgId: string;
  shopId: string | null;
  role: Role;
  deviceId: string | null;
}

export async function signAccessToken(
  claims: AccessTokenClaims,
  env: Pick<ServerEnv, 'JWT_SECRET' | 'ACCESS_TOKEN_TTL_SECONDS'>,
): Promise<string> {
  const key = new TextEncoder().encode(env.JWT_SECRET);
  return new SignJWT({
    orgId: claims.orgId,
    shopId: claims.shopId,
    role: claims.role,
    deviceId: claims.deviceId,
  })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(claims.sub)
    .setIssuedAt()
    .setExpirationTime(`${env.ACCESS_TOKEN_TTL_SECONDS}s`)
    .sign(key);
}

export async function verifyAccessToken(
  token: string,
  env: Pick<ServerEnv, 'JWT_SECRET'>,
): Promise<AccessTokenClaims> {
  const key = new TextEncoder().encode(env.JWT_SECRET);
  const { payload } = await jwtVerify(token, key, { algorithms: ['HS256'] });
  if (
    typeof payload.sub !== 'string' ||
    typeof payload.orgId !== 'string' ||
    typeof payload.role !== 'string'
  ) {
    throw new Error('Malformed access token claims');
  }
  return {
    sub: payload.sub,
    orgId: payload.orgId,
    shopId: typeof payload.shopId === 'string' ? payload.shopId : null,
    role: payload.role as Role,
    deviceId: typeof payload.deviceId === 'string' ? payload.deviceId : null,
  };
}
