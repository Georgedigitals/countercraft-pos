import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { createShopRequestSchema, updateShopSettingsRequestSchema } from '@pos/shared';
import type { AppDb } from '../db/client.js';
import { organisations, shops } from '../db/schema.js';
import { toShopDto } from '../auth/mappers.js';
import type { createAuthGuards } from '../auth/middleware.js';

export function registerShopRoutes(
  app: FastifyInstance,
  db: AppDb,
  guards: ReturnType<typeof createAuthGuards>,
) {
  app.get('/api/shops', { preHandler: [guards.authenticate] }, async (request) => {
    const auth = request.auth!;
    const rows =
      auth.role === 'owner'
        ? await db.select().from(shops).where(eq(shops.organisationId, auth.organisationId))
        : auth.shopId
          ? await db.select().from(shops).where(eq(shops.id, auth.shopId))
          : [];
    return { shops: rows.map(toShopDto) };
  });

  app.post(
    '/api/shops',
    { preHandler: [guards.authenticate, guards.requirePermission('shops:manage')] },
    async (request, reply) => {
      const parsed = createShopRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply
          .code(400)
          .send({ error: 'Validation failed', details: parsed.error.flatten() });
      }
      const data = parsed.data;
      const [org] = await db
        .select()
        .from(organisations)
        .where(eq(organisations.id, request.auth!.organisationId))
        .limit(1);
      if (org) {
        const existingShops = await db
          .select({ id: shops.id })
          .from(shops)
          .where(eq(shops.organisationId, org.id));
        if (existingShops.length >= org.maxShops) {
          return reply.code(403).send({
            error: `Your current plan allows up to ${org.maxShops} shop branch(es). Upgrade in Billing to add more.`,
          });
        }
      }

      const [created] = await db
        .insert(shops)
        .values({
          id: randomUUID(),
          organisationId: request.auth!.organisationId,
          name: data.name,
          businessType: data.businessType,
          brandName: data.brandName ?? data.name,
          brandPrimaryColor: data.brandPrimaryColor,
          address: data.address,
          phone: data.phone,
          currency: data.currency,
          status: 'active',
        })
        .returning();

      return reply.code(201).send({ shop: toShopDto(created!) });
    },
  );

  app.get(
    '/api/shops/:shopId/settings',
    { preHandler: [guards.authenticate, guards.requireShopAccess] },
    async (request, reply) => {
      const { shopId } = request.params as { shopId: string };
      const [shop] = await db.select().from(shops).where(eq(shops.id, shopId)).limit(1);
      if (!shop) {
        return reply.code(404).send({ error: 'Shop not found' });
      }
      return { settings: toShopDto(shop) };
    },
  );

  app.patch(
    '/api/shops/:shopId/settings',
    {
      preHandler: [
        guards.authenticate,
        guards.requirePermission('shop_settings:manage'),
        guards.requireShopAccess,
      ],
    },
    async (request, reply) => {
      const { shopId } = request.params as { shopId: string };
      const parsed = updateShopSettingsRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply
          .code(400)
          .send({ error: 'Validation failed', details: parsed.error.flatten() });
      }

      const [updated] = await db
        .update(shops)
        .set({
          ...parsed.data,
          updatedAt: new Date(),
        })
        .where(and(eq(shops.id, shopId), eq(shops.organisationId, request.auth!.organisationId)))
        .returning();

      if (!updated) {
        return reply.code(404).send({ error: 'Shop not found' });
      }

      return { settings: toShopDto(updated) };
    },
  );
}
