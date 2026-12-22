import { randomUUID } from 'node:crypto';
import { and, asc, desc, eq, isNotNull, lte } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import {
  calculateLineGrossFromMilli,
  createPurchaseOrderSchema,
  createSupplierSchema,
  receivePurchaseOrderSchema,
  updateSupplierSchema,
  type ExpiringBatchDto,
  type PurchaseOrderDto,
  type PurchaseOrderStatus,
  type SupplierDto,
} from '@pos/shared';
import type { AppDb } from '../db/client.js';
import {
  products,
  purchaseOrderItems,
  purchaseOrders,
  stockMovements,
  suppliers,
} from '../db/schema.js';
import type { createAuthGuards } from '../auth/middleware.js';
import { recordAudit } from '../audit/logger.js';
import { shopEventBus } from '../realtime/eventBus.js';

export function registerPurchasingRoutes(
  app: FastifyInstance,
  db: AppDb,
  guards: ReturnType<typeof createAuthGuards>,
) {
  // ---- Suppliers ----
  app.get(
    '/api/shops/:shopId/suppliers',
    {
      preHandler: [
        guards.authenticate,
        guards.requirePermission('stock:manage'),
        guards.requireShopAccess,
      ],
    },
    async (request) => {
      const { shopId } = request.params as { shopId: string };
      const rows = await db
        .select()
        .from(suppliers)
        .where(eq(suppliers.shopId, shopId))
        .orderBy(asc(suppliers.name));

      const list: SupplierDto[] = rows.map((r) => ({
        id: r.id,
        shopId: r.shopId,
        name: r.name,
        contactName: r.contactName,
        phone: r.phone,
        email: r.email,
        notes: r.notes,
        status: r.status as 'active' | 'inactive',
        createdAt: r.createdAt.toISOString(),
        updatedAt: r.updatedAt.toISOString(),
      }));
      return { suppliers: list };
    },
  );

  app.post(
    '/api/shops/:shopId/suppliers',
    {
      preHandler: [
        guards.authenticate,
        guards.requirePermission('stock:manage'),
        guards.requireShopAccess,
      ],
    },
    async (request, reply) => {
      const { shopId } = request.params as { shopId: string };
      const parsed = createSupplierSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply
          .code(400)
          .send({ error: 'Validation failed', details: parsed.error.flatten() });
      }

      const id = randomUUID();
      const now = new Date();
      await db.insert(suppliers).values({
        id,
        organisationId: request.auth!.organisationId,
        shopId,
        name: parsed.data.name,
        contactName: parsed.data.contactName,
        phone: parsed.data.phone,
        email: parsed.data.email,
        notes: parsed.data.notes,
        status: 'active',
        createdAt: now,
        updatedAt: now,
      });

      await recordAudit(db, {
        organisationId: request.auth!.organisationId,
        shopId,
        actorUserId: request.auth!.userId,
        deviceId: request.auth!.deviceId,
        entityType: 'supplier',
        entityId: id,
        action: 'supplier_created',
        newValue: parsed.data.name,
      });

      const dto: SupplierDto = {
        id,
        shopId,
        name: parsed.data.name,
        contactName: parsed.data.contactName,
        phone: parsed.data.phone,
        email: parsed.data.email,
        notes: parsed.data.notes,
        status: 'active',
        createdAt: now.toISOString(),
        updatedAt: now.toISOString(),
      };
      return reply.code(201).send({ supplier: dto });
    },
  );

  app.patch(
    '/api/shops/:shopId/suppliers/:supplierId',
    {
      preHandler: [
        guards.authenticate,
        guards.requirePermission('stock:manage'),
        guards.requireShopAccess,
      ],
    },
    async (request, reply) => {
      const { shopId, supplierId } = request.params as { shopId: string; supplierId: string };
      const parsed = updateSupplierSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply
          .code(400)
          .send({ error: 'Validation failed', details: parsed.error.flatten() });
      }

      const [existing] = await db
        .select()
        .from(suppliers)
        .where(and(eq(suppliers.id, supplierId), eq(suppliers.shopId, shopId)))
        .limit(1);
      if (!existing) {
        return reply.code(404).send({ error: 'Supplier not found' });
      }

      const now = new Date();
      await db
        .update(suppliers)
        .set({
          name: parsed.data.name ?? existing.name,
          contactName: parsed.data.contactName ?? existing.contactName,
          phone: parsed.data.phone ?? existing.phone,
          email: parsed.data.email ?? existing.email,
          notes: parsed.data.notes ?? existing.notes,
          status: parsed.data.status ?? existing.status,
          updatedAt: now,
        })
        .where(eq(suppliers.id, supplierId));

      await recordAudit(db, {
        organisationId: request.auth!.organisationId,
        shopId,
        actorUserId: request.auth!.userId,
        deviceId: request.auth!.deviceId,
        entityType: 'supplier',
        entityId: supplierId,
        action: 'supplier_updated',
        oldValue: existing.status,
        newValue: parsed.data.status ?? existing.status,
      });

      const [updated] = await db
        .select()
        .from(suppliers)
        .where(eq(suppliers.id, supplierId))
        .limit(1);

      return {
        supplier: {
          id: updated!.id,
          shopId: updated!.shopId,
          name: updated!.name,
          contactName: updated!.contactName,
          phone: updated!.phone,
          email: updated!.email,
          notes: updated!.notes,
          status: updated!.status as 'active' | 'inactive',
          createdAt: updated!.createdAt.toISOString(),
          updatedAt: updated!.updatedAt.toISOString(),
        } satisfies SupplierDto,
      };
    },
  );

  // ---- Purchase Orders ----
  async function loadPurchaseOrderDto(poId: string): Promise<PurchaseOrderDto | null> {
    const [poRow] = await db
      .select({
        id: purchaseOrders.id,
        shopId: purchaseOrders.shopId,
        supplierId: purchaseOrders.supplierId,
        supplierName: suppliers.name,
        poNumber: purchaseOrders.poNumber,
        status: purchaseOrders.status,
        expectedAt: purchaseOrders.expectedAt,
        notes: purchaseOrders.notes,
        createdAt: purchaseOrders.createdAt,
        updatedAt: purchaseOrders.updatedAt,
      })
      .from(purchaseOrders)
      .innerJoin(suppliers, eq(suppliers.id, purchaseOrders.supplierId))
      .where(eq(purchaseOrders.id, poId))
      .limit(1);

    if (!poRow) return null;

    const itemRows = await db
      .select({
        id: purchaseOrderItems.id,
        productId: purchaseOrderItems.productId,
        productName: products.name,
        sku: products.sku,
        unit: products.unit,
        orderedQtyMilli: purchaseOrderItems.orderedQtyMilli,
        receivedQtyMilli: purchaseOrderItems.receivedQtyMilli,
        unitCostMinor: purchaseOrderItems.unitCostMinor,
      })
      .from(purchaseOrderItems)
      .innerJoin(products, eq(products.id, purchaseOrderItems.productId))
      .where(eq(purchaseOrderItems.poId, poId));

    const totalCostMinor = itemRows.reduce(
      (acc, i) => acc + calculateLineGrossFromMilli(i.unitCostMinor, i.orderedQtyMilli),
      0,
    );

    return {
      id: poRow.id,
      shopId: poRow.shopId,
      supplierId: poRow.supplierId,
      supplierName: poRow.supplierName,
      poNumber: poRow.poNumber,
      status: poRow.status as PurchaseOrderStatus,
      expectedAt: poRow.expectedAt ? poRow.expectedAt.toISOString() : null,
      notes: poRow.notes,
      totalCostMinor,
      items: itemRows,
      createdAt: poRow.createdAt.toISOString(),
      updatedAt: poRow.updatedAt.toISOString(),
    };
  }

  app.get(
    '/api/shops/:shopId/purchase-orders',
    {
      preHandler: [
        guards.authenticate,
        guards.requirePermission('stock:manage'),
        guards.requireShopAccess,
      ],
    },
    async (request) => {
      const { shopId } = request.params as { shopId: string };
      const poRows = await db
        .select({ id: purchaseOrders.id })
        .from(purchaseOrders)
        .where(eq(purchaseOrders.shopId, shopId))
        .orderBy(desc(purchaseOrders.createdAt));

      const orders: PurchaseOrderDto[] = [];
      for (const r of poRows) {
        const dto = await loadPurchaseOrderDto(r.id);
        if (dto) orders.push(dto);
      }
      return { purchaseOrders: orders };
    },
  );

  app.post(
    '/api/shops/:shopId/purchase-orders',
    {
      preHandler: [
        guards.authenticate,
        guards.requirePermission('stock:manage'),
        guards.requireShopAccess,
      ],
    },
    async (request, reply) => {
      const { shopId } = request.params as { shopId: string };
      const parsed = createPurchaseOrderSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply
          .code(400)
          .send({ error: 'Validation failed', details: parsed.error.flatten() });
      }

      const [sup] = await db
        .select({ id: suppliers.id })
        .from(suppliers)
        .where(and(eq(suppliers.id, parsed.data.supplierId), eq(suppliers.shopId, shopId)))
        .limit(1);
      if (!sup) {
        return reply.code(404).send({ error: 'Supplier not found in this shop' });
      }

      for (const item of parsed.data.items) {
        const [prod] = await db
          .select({ id: products.id })
          .from(products)
          .where(and(eq(products.id, item.productId), eq(products.shopId, shopId)))
          .limit(1);
        if (!prod) {
          return reply.code(404).send({ error: `Product not found: ${item.productId}` });
        }
      }

      const now = new Date();
      const poId = randomUUID();
      const dateTag = now.toISOString().slice(0, 10).replace(/-/g, '');
      const poNumber = `PO-${dateTag}-${poId.slice(0, 4).toUpperCase()}`;

      await db.insert(purchaseOrders).values({
        id: poId,
        organisationId: request.auth!.organisationId,
        shopId,
        supplierId: parsed.data.supplierId,
        poNumber,
        status: 'ordered',
        expectedAt: parsed.data.expectedAt ? new Date(parsed.data.expectedAt) : null,
        notes: parsed.data.notes,
        createdByUserId: request.auth!.userId,
        createdAt: now,
        updatedAt: now,
      });

      for (const item of parsed.data.items) {
        await db.insert(purchaseOrderItems).values({
          id: randomUUID(),
          poId,
          productId: item.productId,
          orderedQtyMilli: item.orderedQtyMilli,
          receivedQtyMilli: 0,
          unitCostMinor: item.unitCostMinor,
        });
      }

      await recordAudit(db, {
        organisationId: request.auth!.organisationId,
        shopId,
        actorUserId: request.auth!.userId,
        deviceId: request.auth!.deviceId,
        entityType: 'purchase_order',
        entityId: poId,
        action: 'po_created',
        newValue: poNumber,
      });

      const dto = await loadPurchaseOrderDto(poId);
      return reply.code(201).send({ purchaseOrder: dto });
    },
  );

  app.post(
    '/api/shops/:shopId/purchase-orders/:poId/receive',
    {
      preHandler: [
        guards.authenticate,
        guards.requirePermission('stock:manage'),
        guards.requireShopAccess,
      ],
    },
    async (request, reply) => {
      const { shopId, poId } = request.params as { shopId: string; poId: string };
      const parsed = receivePurchaseOrderSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply
          .code(400)
          .send({ error: 'Validation failed', details: parsed.error.flatten() });
      }

      const [po] = await db
        .select()
        .from(purchaseOrders)
        .where(and(eq(purchaseOrders.id, poId), eq(purchaseOrders.shopId, shopId)))
        .limit(1);
      if (!po) {
        return reply.code(404).send({ error: 'Purchase order not found' });
      }
      if (po.status === 'cancelled' || po.status === 'received') {
        return reply.code(409).send({ error: `Purchase order is already ${po.status}` });
      }

      const poItems = await db
        .select()
        .from(purchaseOrderItems)
        .where(eq(purchaseOrderItems.poId, poId));
      const itemMap = new Map(poItems.map((i) => [i.id, i]));

      const recordedMovementIds: string[] = [];
      for (const rec of parsed.data.items) {
        const line = itemMap.get(rec.poItemId);
        if (!line) {
          return reply.code(404).send({ error: `PO item not found: ${rec.poItemId}` });
        }

        const nextReceived = line.receivedQtyMilli + rec.receiveQtyMilli;
        await db
          .update(purchaseOrderItems)
          .set({ receivedQtyMilli: nextReceived })
          .where(eq(purchaseOrderItems.id, line.id));
        line.receivedQtyMilli = nextReceived;

        const movementId = randomUUID();
        const wholeDelta = Math.max(1, Math.round(rec.receiveQtyMilli / 1000));
        await db.insert(stockMovements).values({
          id: movementId,
          organisationId: request.auth!.organisationId,
          shopId,
          productId: line.productId,
          type: 'purchase',
          quantityDelta: wholeDelta,
          quantityDeltaMilli: rec.receiveQtyMilli,
          batchCode: rec.batchCode?.trim() || null,
          expiresAt: rec.expiresAt ? new Date(rec.expiresAt) : null,
          reason: parsed.data.note?.trim()
            ? `PO ${po.poNumber}: ${parsed.data.note.trim()}`
            : `PO ${po.poNumber} received`,
          userId: request.auth!.userId,
          deviceId: request.auth!.deviceId,
        });
        recordedMovementIds.push(movementId);
      }

      const allReceived = poItems.every((i) => i.receivedQtyMilli >= i.orderedQtyMilli);
      const nextStatus: PurchaseOrderStatus = allReceived ? 'received' : 'partially_received';
      await db
        .update(purchaseOrders)
        .set({ status: nextStatus, updatedAt: new Date() })
        .where(eq(purchaseOrders.id, poId));

      await recordAudit(db, {
        organisationId: request.auth!.organisationId,
        shopId,
        actorUserId: request.auth!.userId,
        deviceId: request.auth!.deviceId,
        entityType: 'purchase_order',
        entityId: poId,
        action: 'po_received',
        oldValue: po.status,
        newValue: `${nextStatus} (${recordedMovementIds.length} movements)`,
      });

      shopEventBus.publish({
        type: 'stock_updated',
        shopId,
        entityId: poId,
        timestamp: new Date().toISOString(),
      });

      const dto = await loadPurchaseOrderDto(poId);
      return { purchaseOrder: dto, recordedMovementIds };
    },
  );

  app.post(
    '/api/shops/:shopId/purchase-orders/:poId/cancel',
    {
      preHandler: [
        guards.authenticate,
        guards.requirePermission('stock:manage'),
        guards.requireShopAccess,
      ],
    },
    async (request, reply) => {
      const { shopId, poId } = request.params as { shopId: string; poId: string };
      const [po] = await db
        .select()
        .from(purchaseOrders)
        .where(and(eq(purchaseOrders.id, poId), eq(purchaseOrders.shopId, shopId)))
        .limit(1);
      if (!po) {
        return reply.code(404).send({ error: 'Purchase order not found' });
      }
      if (po.status === 'received') {
        return reply.code(409).send({ error: 'Cannot cancel a fully received purchase order' });
      }

      await db
        .update(purchaseOrders)
        .set({ status: 'cancelled', updatedAt: new Date() })
        .where(eq(purchaseOrders.id, poId));

      await recordAudit(db, {
        organisationId: request.auth!.organisationId,
        shopId,
        actorUserId: request.auth!.userId,
        deviceId: request.auth!.deviceId,
        entityType: 'purchase_order',
        entityId: poId,
        action: 'po_cancelled',
        oldValue: po.status,
        newValue: 'cancelled',
      });

      const dto = await loadPurchaseOrderDto(poId);
      return { purchaseOrder: dto };
    },
  );

  // ---- Batch / Expiry Alerts ----
  app.get(
    '/api/shops/:shopId/stock/expiring',
    {
      preHandler: [
        guards.authenticate,
        guards.requirePermission('stock:manage'),
        guards.requireShopAccess,
      ],
    },
    async (request) => {
      const { shopId } = request.params as { shopId: string };
      const query = request.query as { days?: string };
      const days = Math.min(Math.max(Number(query.days) || 30, 1), 365);
      const now = new Date();
      const cutoff = new Date(now.getTime() + days * 24 * 60 * 60 * 1000);

      const rows = await db
        .select({
          movementId: stockMovements.id,
          productId: stockMovements.productId,
          productName: products.name,
          sku: products.sku,
          unit: products.unit,
          batchCode: stockMovements.batchCode,
          expiresAt: stockMovements.expiresAt,
          quantityDelta: stockMovements.quantityDelta,
          quantityDeltaMilli: stockMovements.quantityDeltaMilli,
        })
        .from(stockMovements)
        .innerJoin(products, eq(products.id, stockMovements.productId))
        .where(
          and(
            eq(stockMovements.shopId, shopId),
            eq(stockMovements.type, 'purchase'),
            isNotNull(stockMovements.expiresAt),
            lte(stockMovements.expiresAt, cutoff),
          ),
        )
        .orderBy(asc(stockMovements.expiresAt));

      const batches: ExpiringBatchDto[] = rows.map((r) => {
        const exp = r.expiresAt!;
        const diffMs = exp.getTime() - now.getTime();
        const daysUntilExpiry = Math.ceil(diffMs / (24 * 60 * 60 * 1000));
        return {
          movementId: r.movementId,
          productId: r.productId,
          productName: r.productName,
          sku: r.sku,
          unit: r.unit,
          batchCode: r.batchCode ?? 'UNLABELED',
          expiresAt: exp.toISOString(),
          quantityReceivedMilli: r.quantityDeltaMilli ?? r.quantityDelta * 1000,
          daysUntilExpiry,
          isExpired: diffMs < 0,
        };
      });

      return { batches };
    },
  );
}
