import { randomUUID } from 'node:crypto';
import { and, desc, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import {
  createCustomerRequestSchema,
  updateCustomerRequestSchema,
  type CurrencyCode,
  type CustomerDto,
  type CustomerHistoryDto,
} from '@pos/shared';
import type { AppDb } from '../db/client.js';
import { customers, sales } from '../db/schema.js';
import type { createAuthGuards } from '../auth/middleware.js';
import { recordAudit } from '../audit/logger.js';

export function registerCustomerRoutes(
  app: FastifyInstance,
  db: AppDb,
  guards: ReturnType<typeof createAuthGuards>,
) {
  app.get(
    '/api/shops/:shopId/customers',
    {
      preHandler: [
        guards.authenticate,
        guards.requirePermission('pos:sell'),
        guards.requireShopAccess,
      ],
    },
    async (request) => {
      const { shopId } = request.params as { shopId: string };
      const rows = await db
        .select()
        .from(customers)
        .where(and(eq(customers.shopId, shopId), eq(customers.status, 'active')))
        .orderBy(desc(customers.createdAt));

      const list: CustomerDto[] = rows.map((c) => ({
        id: c.id,
        shopId: c.shopId,
        fullName: c.fullName,
        phone: c.phone,
        loyaltyPoints: c.loyaltyPoints,
        status: c.status as 'active' | 'inactive',
        createdAt: c.createdAt.toISOString(),
      }));
      return { customers: list };
    },
  );

  app.post(
    '/api/shops/:shopId/customers',
    {
      preHandler: [
        guards.authenticate,
        guards.requirePermission('pos:sell'),
        guards.requireShopAccess,
      ],
    },
    async (request, reply) => {
      const { shopId } = request.params as { shopId: string };
      const parsed = createCustomerRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply
          .code(400)
          .send({ error: 'Validation failed', details: parsed.error.flatten() });
      }

      const [created] = await db
        .insert(customers)
        .values({
          id: randomUUID(),
          organisationId: request.auth!.organisationId,
          shopId,
          fullName: parsed.data.fullName,
          phone: parsed.data.phone,
          loyaltyPoints: 0,
          status: 'active',
        })
        .returning();

      return reply.code(201).send({
        customer: {
          id: created!.id,
          shopId: created!.shopId,
          fullName: created!.fullName,
          phone: created!.phone,
          loyaltyPoints: created!.loyaltyPoints,
          status: created!.status as 'active' | 'inactive',
          createdAt: created!.createdAt.toISOString(),
        },
      });
    },
  );

  app.patch(
    '/api/shops/:shopId/customers/:customerId',
    {
      preHandler: [
        guards.authenticate,
        guards.requirePermission('staff:manage'),
        guards.requireShopAccess,
      ],
    },
    async (request, reply) => {
      const { shopId, customerId } = request.params as { shopId: string; customerId: string };
      const parsed = updateCustomerRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply
          .code(400)
          .send({ error: 'Validation failed', details: parsed.error.flatten() });
      }

      const [updated] = await db
        .update(customers)
        .set({ ...parsed.data, updatedAt: new Date() })
        .where(and(eq(customers.id, customerId), eq(customers.shopId, shopId)))
        .returning();

      if (!updated) {
        return reply.code(404).send({ error: 'Customer not found' });
      }

      return {
        customer: {
          id: updated.id,
          shopId: updated.shopId,
          fullName: updated.fullName,
          phone: updated.phone,
          loyaltyPoints: updated.loyaltyPoints,
          status: updated.status as 'active' | 'inactive',
          createdAt: updated.createdAt.toISOString(),
        },
      };
    },
  );

  app.get(
    '/api/shops/:shopId/customers/:customerId/history',
    {
      preHandler: [
        guards.authenticate,
        guards.requirePermission('pos:sell'),
        guards.requireShopAccess,
      ],
    },
    async (request, reply) => {
      const { shopId, customerId } = request.params as { shopId: string; customerId: string };
      const [cust] = await db
        .select()
        .from(customers)
        .where(and(eq(customers.id, customerId), eq(customers.shopId, shopId)))
        .limit(1);

      if (!cust) {
        return reply.code(404).send({ error: 'Customer not found' });
      }

      const custSales = await db
        .select()
        .from(sales)
        .where(and(eq(sales.shopId, shopId), eq(sales.customerId, customerId)))
        .orderBy(desc(sales.createdAt))
        .limit(50);

      const history: CustomerHistoryDto = {
        customer: {
          id: cust.id,
          shopId: cust.shopId,
          fullName: cust.fullName,
          phone: cust.phone,
          loyaltyPoints: cust.loyaltyPoints,
          status: cust.status as 'active' | 'inactive',
          createdAt: cust.createdAt.toISOString(),
        },
        sales: custSales.map((s) => ({
          id: s.id,
          receiptNumber: s.receiptNumber,
          grandTotalMinor: s.grandTotalMinor,
          currency: s.currency as CurrencyCode,
          createdAt: s.createdAt.toISOString(),
        })),
      };
      return history;
    },
  );

  // Customer data privacy / PII deletion workflow (preserves immutable sales totals)
  app.post(
    '/api/shops/:shopId/customers/:customerId/redact',
    {
      preHandler: [
        guards.authenticate,
        guards.requirePermission('staff:manage'),
        guards.requireShopAccess,
      ],
    },
    async (request, reply) => {
      const { shopId, customerId } = request.params as { shopId: string; customerId: string };
      const [existing] = await db
        .select()
        .from(customers)
        .where(and(eq(customers.id, customerId), eq(customers.shopId, shopId)))
        .limit(1);

      if (!existing) {
        return reply.code(404).send({ error: 'Customer not found' });
      }

      await db
        .update(customers)
        .set({
          fullName: 'Deleted Customer',
          phone: '',
          loyaltyPoints: 0,
          status: 'inactive',
          updatedAt: new Date(),
        })
        .where(eq(customers.id, customerId));

      await recordAudit(db, {
        organisationId: request.auth!.organisationId,
        shopId,
        actorUserId: request.auth!.userId,
        deviceId: request.auth!.deviceId,
        entityType: 'customer',
        entityId: customerId,
        action: 'customer_pii_redacted',
        fieldName: 'fullName',
        oldValue: existing.fullName,
        newValue: 'Deleted Customer',
      });

      return { redacted: true, customerId };
    },
  );
}
