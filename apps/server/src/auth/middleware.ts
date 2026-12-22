import { and, eq } from 'drizzle-orm';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { canAccessShop, hasPermission, type Permission, type Role } from '@pos/shared';
import type { AppDb } from '../db/client.js';
import { shops, users } from '../db/schema.js';
import type { ServerEnv } from '../env.js';
import { verifyAccessToken } from './crypto.js';

export interface AuthenticatedContext {
  userId: string;
  organisationId: string;
  shopId: string | null;
  role: Role;
  fullName: string;
  email: string | null;
  deviceId: string | null;
}

declare module 'fastify' {
  interface FastifyRequest {
    auth?: AuthenticatedContext;
  }
}

export function createAuthGuards(db: AppDb, env: Pick<ServerEnv, 'JWT_SECRET'>) {
  async function authenticate(request: FastifyRequest, reply: FastifyReply) {
    const header = request.headers.authorization;
    if (!header || !header.startsWith('Bearer ')) {
      return reply.code(401).send({ error: 'Authentication required' });
    }
    const token = header.slice('Bearer '.length).trim();
    try {
      const claims = await verifyAccessToken(token, env);
      const [user] = await db
        .select()
        .from(users)
        .where(and(eq(users.id, claims.sub), eq(users.status, 'active')))
        .limit(1);

      if (!user) {
        return reply.code(401).send({ error: 'Account is inactive or no longer valid' });
      }

      request.auth = {
        userId: user.id,
        organisationId: user.organisationId,
        shopId: user.shopId ?? null,
        role: user.role as Role,
        fullName: user.fullName,
        email: user.email ?? null,
        deviceId: claims.deviceId,
      };
    } catch {
      return reply.code(401).send({ error: 'Invalid or expired access token' });
    }
  }

  function requirePermission(permission: Permission) {
    return async (request: FastifyRequest, reply: FastifyReply) => {
      if (!request.auth) {
        return reply.code(401).send({ error: 'Authentication required' });
      }
      if (!hasPermission(request.auth.role, permission)) {
        return reply.code(403).send({
          error: 'Forbidden: insufficient permissions',
          requiredPermission: permission,
        });
      }
    };
  }

  async function requireShopAccess(request: FastifyRequest, reply: FastifyReply) {
    if (!request.auth) {
      return reply.code(401).send({ error: 'Authentication required' });
    }
    const params = request.params as { shopId?: string };
    const shopId = params.shopId;
    if (!shopId) {
      return reply.code(400).send({ error: 'Missing shopId parameter' });
    }

    const [shop] = await db
      .select()
      .from(shops)
      .where(and(eq(shops.id, shopId), eq(shops.organisationId, request.auth.organisationId)))
      .limit(1);

    if (!shop) {
      return reply.code(404).send({ error: 'Shop not found' });
    }

    if (!canAccessShop({ role: request.auth.role, shopId: request.auth.shopId }, shop.id)) {
      return reply.code(403).send({ error: 'Forbidden: no access to this shop' });
    }
  }

  return { authenticate, requirePermission, requireShopAccess };
}
