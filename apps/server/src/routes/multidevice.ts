import { randomUUID } from 'node:crypto';
import { and, desc, eq, or, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import {
  canAccessShop,
  createTransferRequestSchema,
  resolveNegativeStockSchema,
  type AuditLogEntryDto,
  type NegativeStockReviewDto,
  type StockTransferDto,
  type TransferStatus,
} from '@pos/shared';
import type { AppDb } from '../db/client.js';
import {
  auditLogs,
  negativeStockReviews,
  products,
  shops,
  stockMovements,
  stockTransfers,
  users,
} from '../db/schema.js';
import type { ServerEnv } from '../env.js';
import { verifyAccessToken } from '../auth/crypto.js';
import type { createAuthGuards } from '../auth/middleware.js';
import { shopEventBus } from '../realtime/eventBus.js';

export async function flagNegativeStockIfNeeded(
  db: AppDb,
  params: {
    organisationId: string;
    shopId: string;
    productId: string;
    triggerSaleId: string | null;
  },
): Promise<boolean> {
  const [row] = await db
    .select({
      total: sql<number>`COALESCE(SUM(${stockMovements.quantityDelta}), 0)::int`,
    })
    .from(stockMovements)
    .where(
      and(eq(stockMovements.shopId, params.shopId), eq(stockMovements.productId, params.productId)),
    );

  const currentStock = Number(row?.total ?? 0);
  if (currentStock >= 0) return false;

  const existingOpen = await db
    .select({ id: negativeStockReviews.id })
    .from(negativeStockReviews)
    .where(
      and(
        eq(negativeStockReviews.shopId, params.shopId),
        eq(negativeStockReviews.productId, params.productId),
        eq(negativeStockReviews.status, 'open'),
      ),
    )
    .limit(1);

  if (existingOpen.length === 0) {
    await db.insert(negativeStockReviews).values({
      id: randomUUID(),
      organisationId: params.organisationId,
      shopId: params.shopId,
      productId: params.productId,
      triggerSaleId: params.triggerSaleId,
      status: 'open',
    });
  }

  shopEventBus.publish({
    type: 'negative_stock_flagged',
    shopId: params.shopId,
    entityId: params.productId,
    timestamp: new Date().toISOString(),
  });
  return true;
}

export function registerMultiDeviceRoutes(
  app: FastifyInstance,
  db: AppDb,
  env: ServerEnv,
  guards: ReturnType<typeof createAuthGuards>,
) {
  // ---- Manager Negative-Stock Review Queue ----
  app.get(
    '/api/shops/:shopId/reviews/negative-stock',
    {
      preHandler: [
        guards.authenticate,
        guards.requirePermission('stock:manage'),
        guards.requireShopAccess,
      ],
    },
    async (request) => {
      const { shopId } = request.params as { shopId: string };
      const query = request.query as { status?: string };

      const conditions = [eq(negativeStockReviews.shopId, shopId)];
      if (query.status === 'open' || query.status === 'resolved') {
        conditions.push(eq(negativeStockReviews.status, query.status));
      }

      const [reviewRows, stockRows] = await Promise.all([
        db
          .select({
            review: negativeStockReviews,
            productName: products.name,
            productSku: products.sku,
          })
          .from(negativeStockReviews)
          .innerJoin(products, eq(products.id, negativeStockReviews.productId))
          .where(and(...conditions))
          .orderBy(desc(negativeStockReviews.flaggedAt))
          .limit(100),
        db
          .select({
            productId: stockMovements.productId,
            total: sql<number>`COALESCE(SUM(${stockMovements.quantityDelta}), 0)::int`,
          })
          .from(stockMovements)
          .where(eq(stockMovements.shopId, shopId))
          .groupBy(stockMovements.productId),
      ]);

      const stockMap = new Map(stockRows.map((r) => [r.productId, Number(r.total)]));
      const list: NegativeStockReviewDto[] = reviewRows.map(
        ({ review, productName, productSku }) => ({
          id: review.id,
          shopId: review.shopId,
          productId: review.productId,
          productName,
          productSku,
          currentStock: stockMap.get(review.productId) ?? 0,
          status: review.status as 'open' | 'resolved',
          triggerSaleId: review.triggerSaleId ?? null,
          resolutionNote: review.resolutionNote ?? null,
          flaggedAt: review.flaggedAt.toISOString(),
          resolvedAt: review.resolvedAt ? review.resolvedAt.toISOString() : null,
        }),
      );

      return { reviews: list };
    },
  );

  app.post(
    '/api/shops/:shopId/reviews/negative-stock/:reviewId/resolve',
    {
      preHandler: [
        guards.authenticate,
        guards.requirePermission('stock:manage'),
        guards.requireShopAccess,
      ],
    },
    async (request, reply) => {
      const { shopId, reviewId } = request.params as { shopId: string; reviewId: string };
      const parsed = resolveNegativeStockSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply
          .code(400)
          .send({ error: 'Validation failed', details: parsed.error.flatten() });
      }

      const [updated] = await db
        .update(negativeStockReviews)
        .set({
          status: 'resolved',
          resolutionNote: parsed.data.resolutionNote,
          resolvedByUserId: request.auth!.userId,
          resolvedAt: new Date(),
        })
        .where(and(eq(negativeStockReviews.id, reviewId), eq(negativeStockReviews.shopId, shopId)))
        .returning();

      if (!updated) {
        return reply.code(404).send({ error: 'Review item not found' });
      }

      await db.insert(auditLogs).values({
        id: randomUUID(),
        organisationId: request.auth!.organisationId,
        shopId,
        actorUserId: request.auth!.userId,
        deviceId: request.auth!.deviceId,
        entityType: 'negative_stock_review',
        entityId: updated.id,
        action: 'resolved',
        fieldName: 'status',
        oldValue: 'open',
        newValue: `resolved: ${parsed.data.resolutionNote}`,
      });

      return { resolved: true, reviewId: updated.id };
    },
  );

  // ---- Audit Log (Read) ----
  app.get(
    '/api/shops/:shopId/audit-logs',
    {
      preHandler: [
        guards.authenticate,
        guards.requirePermission('reports:read'),
        guards.requireShopAccess,
      ],
    },
    async (request) => {
      const { shopId } = request.params as { shopId: string };
      const rows = await db
        .select({ log: auditLogs, actorName: users.fullName })
        .from(auditLogs)
        .innerJoin(users, eq(users.id, auditLogs.actorUserId))
        .where(eq(auditLogs.shopId, shopId))
        .orderBy(desc(auditLogs.createdAt))
        .limit(100);

      const list: AuditLogEntryDto[] = rows.map(({ log, actorName }) => ({
        id: log.id,
        shopId: log.shopId ?? null,
        actorUserId: log.actorUserId,
        actorName,
        deviceId: log.deviceId ?? null,
        entityType: log.entityType,
        entityId: log.entityId,
        action: log.action,
        fieldName: log.fieldName ?? null,
        oldValue: log.oldValue ?? null,
        newValue: log.newValue ?? null,
        createdAt: log.createdAt.toISOString(),
      }));

      return { auditLogs: list };
    },
  );

  // ---- Inter-Shop Stock Transfers (Linked Out + In with In-Transit State) ----
  app.get(
    '/api/transfers',
    {
      preHandler: [guards.authenticate, guards.requirePermission('stock:manage')],
    },
    async (request) => {
      const auth = request.auth!;
      const conditions = [eq(stockTransfers.organisationId, auth.organisationId)];
      if (auth.role !== 'owner' && auth.shopId) {
        conditions.push(
          or(eq(stockTransfers.fromShopId, auth.shopId), eq(stockTransfers.toShopId, auth.shopId))!,
        );
      }

      const [transferRows, orgShops, orgProducts, orgUsers] = await Promise.all([
        db
          .select()
          .from(stockTransfers)
          .where(and(...conditions))
          .orderBy(desc(stockTransfers.createdAt))
          .limit(100),
        db.select().from(shops).where(eq(shops.organisationId, auth.organisationId)),
        db.select().from(products).where(eq(products.organisationId, auth.organisationId)),
        db.select().from(users).where(eq(users.organisationId, auth.organisationId)),
      ]);

      const shopMap = new Map(orgShops.map((s) => [s.id, s.name]));
      const prodMap = new Map(orgProducts.map((p) => [p.id, p]));
      const userMap = new Map(orgUsers.map((u) => [u.id, u.fullName]));

      const list: StockTransferDto[] = transferRows.map((t) => {
        const prod = prodMap.get(t.sourceProductId);
        return {
          id: t.id,
          fromShopId: t.fromShopId,
          fromShopName: shopMap.get(t.fromShopId) ?? 'Unknown Shop',
          toShopId: t.toShopId,
          toShopName: shopMap.get(t.toShopId) ?? 'Unknown Shop',
          sourceProductId: t.sourceProductId,
          destinationProductId: t.destinationProductId ?? null,
          productName: prod?.name ?? 'Unknown Product',
          productSku: prod?.sku ?? '',
          quantity: t.quantity,
          status: t.status as TransferStatus,
          outMovementId: t.outMovementId,
          inMovementId: t.inMovementId ?? null,
          notes: t.notes,
          createdByName: userMap.get(t.createdByUserId) ?? 'Staff',
          createdAt: t.createdAt.toISOString(),
          receivedAt: t.receivedAt ? t.receivedAt.toISOString() : null,
        };
      });

      return { transfers: list };
    },
  );

  app.post(
    '/api/transfers',
    {
      preHandler: [guards.authenticate, guards.requirePermission('stock:manage')],
    },
    async (request, reply) => {
      const parsed = createTransferRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply
          .code(400)
          .send({ error: 'Validation failed', details: parsed.error.flatten() });
      }

      const auth = request.auth!;
      const { fromShopId, toShopId, productId, quantity, notes } = parsed.data;

      if (fromShopId === toShopId) {
        return reply.code(400).send({ error: 'Source and destination shops must be different' });
      }
      if (!canAccessShop({ role: auth.role, shopId: auth.shopId }, fromShopId)) {
        return reply.code(403).send({ error: 'Forbidden: no access to source shop' });
      }

      const [fromShop, toShop] = await Promise.all([
        db
          .select()
          .from(shops)
          .where(and(eq(shops.id, fromShopId), eq(shops.organisationId, auth.organisationId)))
          .limit(1),
        db
          .select()
          .from(shops)
          .where(and(eq(shops.id, toShopId), eq(shops.organisationId, auth.organisationId)))
          .limit(1),
      ]);
      if (!fromShop[0] || !toShop[0]) {
        return reply.code(404).send({ error: 'Source or destination shop not found' });
      }

      const [sourceProd] = await db
        .select()
        .from(products)
        .where(and(eq(products.id, productId), eq(products.shopId, fromShopId)))
        .limit(1);
      if (!sourceProd) {
        return reply.code(404).send({ error: 'Product not found in source shop' });
      }

      const transferId = parsed.data.id ?? randomUUID();
      const outMovementId = randomUUID();

      await db.insert(stockMovements).values({
        id: outMovementId,
        organisationId: auth.organisationId,
        shopId: fromShopId,
        productId: sourceProd.id,
        type: 'transfer',
        quantityDelta: -quantity,
        reason: `Transfer out to ${toShop[0].name}${notes ? `: ${notes}` : ''}`,
        userId: auth.userId,
        deviceId: auth.deviceId,
      });

      await db.insert(stockTransfers).values({
        id: transferId,
        organisationId: auth.organisationId,
        fromShopId,
        toShopId,
        sourceProductId: sourceProd.id,
        quantity,
        status: 'in_transit',
        outMovementId,
        notes,
        createdByUserId: auth.userId,
      });

      await flagNegativeStockIfNeeded(db, {
        organisationId: auth.organisationId,
        shopId: fromShopId,
        productId: sourceProd.id,
        triggerSaleId: null,
      });

      const ts = new Date().toISOString();
      shopEventBus.publish({
        type: 'transfer_updated',
        shopId: fromShopId,
        entityId: transferId,
        timestamp: ts,
      });
      shopEventBus.publish({
        type: 'transfer_updated',
        shopId: toShopId,
        entityId: transferId,
        timestamp: ts,
      });

      return reply.code(201).send({
        transferId,
        outMovementId,
        status: 'in_transit',
      });
    },
  );

  app.post(
    '/api/transfers/:transferId/receive',
    {
      preHandler: [guards.authenticate, guards.requirePermission('stock:manage')],
    },
    async (request, reply) => {
      const { transferId } = request.params as { transferId: string };
      const auth = request.auth!;

      const [transfer] = await db
        .select()
        .from(stockTransfers)
        .where(
          and(
            eq(stockTransfers.id, transferId),
            eq(stockTransfers.organisationId, auth.organisationId),
          ),
        )
        .limit(1);

      if (!transfer) {
        return reply.code(404).send({ error: 'Transfer not found' });
      }
      if (!canAccessShop({ role: auth.role, shopId: auth.shopId }, transfer.toShopId)) {
        return reply.code(403).send({ error: 'Forbidden: no access to destination shop' });
      }
      if (transfer.status !== 'in_transit') {
        return reply.code(409).send({ error: `Transfer is already ${transfer.status}` });
      }

      const [sourceProd] = await db
        .select()
        .from(products)
        .where(eq(products.id, transfer.sourceProductId))
        .limit(1);
      if (!sourceProd) {
        return reply.code(404).send({ error: 'Source product not found' });
      }

      // Match destination product by SKU, or create it automatically in destination shop
      let [destProd] = await db
        .select()
        .from(products)
        .where(and(eq(products.shopId, transfer.toShopId), eq(products.sku, sourceProd.sku)))
        .limit(1);

      if (!destProd) {
        const [created] = await db
          .insert(products)
          .values({
            id: randomUUID(),
            organisationId: auth.organisationId,
            shopId: transfer.toShopId,
            categoryId: null,
            name: sourceProd.name,
            sku: sourceProd.sku,
            barcode: sourceProd.barcode,
            priceMinor: sourceProd.priceMinor,
            costPriceMinor: sourceProd.costPriceMinor,
            taxRateBps: sourceProd.taxRateBps,
            unit: sourceProd.unit,
            lowStockThreshold: sourceProd.lowStockThreshold,
            variantsJson: sourceProd.variantsJson,
            status: 'active',
          })
          .returning();
        destProd = created!;
      }

      const inMovementId = randomUUID();
      await db.insert(stockMovements).values({
        id: inMovementId,
        organisationId: auth.organisationId,
        shopId: transfer.toShopId,
        productId: destProd.id,
        type: 'transfer',
        quantityDelta: transfer.quantity,
        reason: `Transfer in (${transfer.id.slice(0, 8)})`,
        userId: auth.userId,
        deviceId: auth.deviceId,
      });

      await db
        .update(stockTransfers)
        .set({
          status: 'received',
          destinationProductId: destProd.id,
          inMovementId,
          receivedByUserId: auth.userId,
          receivedAt: new Date(),
        })
        .where(eq(stockTransfers.id, transfer.id));

      const ts = new Date().toISOString();
      shopEventBus.publish({
        type: 'transfer_updated',
        shopId: transfer.fromShopId,
        entityId: transfer.id,
        timestamp: ts,
      });
      shopEventBus.publish({
        type: 'transfer_updated',
        shopId: transfer.toShopId,
        entityId: transfer.id,
        timestamp: ts,
      });

      return {
        transferId: transfer.id,
        destinationProductId: destProd.id,
        inMovementId,
        status: 'received',
      };
    },
  );

  app.post(
    '/api/transfers/:transferId/cancel',
    {
      preHandler: [guards.authenticate, guards.requirePermission('stock:manage')],
    },
    async (request, reply) => {
      const { transferId } = request.params as { transferId: string };
      const auth = request.auth!;

      const [transfer] = await db
        .select()
        .from(stockTransfers)
        .where(
          and(
            eq(stockTransfers.id, transferId),
            eq(stockTransfers.organisationId, auth.organisationId),
          ),
        )
        .limit(1);

      if (!transfer) {
        return reply.code(404).send({ error: 'Transfer not found' });
      }
      if (!canAccessShop({ role: auth.role, shopId: auth.shopId }, transfer.fromShopId)) {
        return reply
          .code(403)
          .send({ error: 'Forbidden: only the sending shop or owner can cancel' });
      }
      if (transfer.status !== 'in_transit') {
        return reply
          .code(409)
          .send({ error: `Cannot cancel transfer in status ${transfer.status}` });
      }

      // Append compensating movement back into source shop (never delete original movement)
      await db.insert(stockMovements).values({
        id: randomUUID(),
        organisationId: auth.organisationId,
        shopId: transfer.fromShopId,
        productId: transfer.sourceProductId,
        type: 'transfer',
        quantityDelta: transfer.quantity,
        reason: `Transfer cancelled (${transfer.id.slice(0, 8)})`,
        userId: auth.userId,
        deviceId: auth.deviceId,
      });

      await db
        .update(stockTransfers)
        .set({ status: 'cancelled' })
        .where(eq(stockTransfers.id, transfer.id));

      const ts = new Date().toISOString();
      shopEventBus.publish({
        type: 'transfer_updated',
        shopId: transfer.fromShopId,
        entityId: transfer.id,
        timestamp: ts,
      });
      shopEventBus.publish({
        type: 'transfer_updated',
        shopId: transfer.toShopId,
        entityId: transfer.id,
        timestamp: ts,
      });

      return { transferId: transfer.id, status: 'cancelled' };
    },
  );

  // ---- Real-Time Server-Sent Events (SSE) ----
  app.get('/api/shops/:shopId/events', async (request, reply) => {
    const { shopId } = request.params as { shopId: string };
    const query = request.query as { token?: string };
    const authHeader = request.headers.authorization;
    const rawToken = authHeader?.startsWith('Bearer ')
      ? authHeader.slice('Bearer '.length).trim()
      : query.token;

    if (!rawToken) {
      return reply.code(401).send({ error: 'Authentication required' });
    }

    try {
      const claims = await verifyAccessToken(rawToken, env);
      if (!canAccessShop({ role: claims.role, shopId: claims.shopId }, shopId)) {
        return reply.code(403).send({ error: 'Forbidden' });
      }
    } catch {
      return reply.code(401).send({ error: 'Invalid token' });
    }

    reply.raw.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'Access-Control-Allow-Origin': env.CORS_ORIGIN,
    });
    reply.raw.write(': connected\n\n');

    const unsubscribe = shopEventBus.subscribe(shopId, (event) => {
      reply.raw.write(`data: ${JSON.stringify(event)}\n\n`);
    });

    const heartbeat = setInterval(() => {
      reply.raw.write(': heartbeat\n\n');
    }, 25_000);

    request.raw.on('close', () => {
      clearInterval(heartbeat);
      unsubscribe();
    });
  });
}
