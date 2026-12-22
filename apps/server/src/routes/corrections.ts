import { randomUUID } from 'node:crypto';
import { and, desc, eq, inArray, or, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import {
  createRefundRequestSchema,
  createVoidRequestSchema,
  hasPermission,
  type CreateRefundRequest,
  type CreateVoidRequest,
  type SaleCorrectionDto,
} from '@pos/shared';
import type { AppDb } from '../db/client.js';
import {
  auditLogs,
  customers,
  saleCorrectionItems,
  saleCorrections,
  saleItems,
  sales,
  stockMovements,
  users,
} from '../db/schema.js';
import { verifySecret } from '../auth/crypto.js';
import type { AuthenticatedContext, createAuthGuards } from '../auth/middleware.js';
import { shopEventBus } from '../realtime/eventBus.js';

export async function processRefundInternal(
  db: AppDb,
  params: {
    auth: AuthenticatedContext;
    shopId: string;
    data: CreateRefundRequest;
  },
): Promise<
  | { ok: true; correctionId: string; refundTotalMinor: number; deduplicated: boolean }
  | { ok: false; statusCode: number; error: string }
> {
  const { auth, shopId, data } = params;

  // 1. Idempotency by client-generated correction UUID
  const [existing] = await db
    .select()
    .from(saleCorrections)
    .where(eq(saleCorrections.id, data.id))
    .limit(1);

  if (existing) {
    return {
      ok: true,
      correctionId: existing.id,
      refundTotalMinor: existing.refundTotalMinor,
      deduplicated: true,
    };
  }

  // 2. Authorization: requires sales:refund permission OR valid manager/owner PIN override
  let approvedByUserId = auth.userId;
  if (!hasPermission(auth.role, 'sales:refund')) {
    if (!data.managerOverridePin) {
      return {
        ok: false,
        statusCode: 403,
        error: 'Refunds require manager permission or a manager PIN override',
      };
    }

    const approvers = await db
      .select()
      .from(users)
      .where(
        and(
          eq(users.organisationId, auth.organisationId),
          eq(users.status, 'active'),
          or(eq(users.role, 'owner'), and(eq(users.role, 'manager'), eq(users.shopId, shopId))),
        ),
      );

    const matchedApprover = approvers.find(
      (u) => u.pinHash && verifySecret(data.managerOverridePin!, u.pinHash),
    );
    if (!matchedApprover) {
      return {
        ok: false,
        statusCode: 403,
        error: 'Invalid manager PIN override',
      };
    }
    approvedByUserId = matchedApprover.id;
  }

  // 3. Load original sale & its items
  const [originalSale] = await db
    .select()
    .from(sales)
    .where(and(eq(sales.id, data.originalSaleId), eq(sales.shopId, shopId)))
    .limit(1);

  if (!originalSale) {
    return { ok: false, statusCode: 404, error: 'Original sale not found' };
  }

  const origItems = await db.select().from(saleItems).where(eq(saleItems.saleId, originalSale.id));
  const origItemMap = new Map(origItems.map((i) => [i.id, i]));

  // Check prior refunds to prevent over-refunding quantities
  const priorCorrections = await db
    .select({ id: saleCorrections.id })
    .from(saleCorrections)
    .where(
      and(eq(saleCorrections.originalSaleId, originalSale.id), eq(saleCorrections.type, 'refund')),
    );

  const alreadyRefundedQty = new Map<string, number>();
  if (priorCorrections.length > 0) {
    const priorItems = await db
      .select()
      .from(saleCorrectionItems)
      .where(
        inArray(
          saleCorrectionItems.correctionId,
          priorCorrections.map((c) => c.id),
        ),
      );
    for (const pi of priorItems) {
      if (pi.saleItemId) {
        alreadyRefundedQty.set(
          pi.saleItemId,
          (alreadyRefundedQty.get(pi.saleItemId) ?? 0) + pi.quantity,
        );
      }
    }
  }

  let refundTotalMinor = 0;
  let taxTotalMinor = 0;
  const computedItems: Array<{
    saleItemId: string;
    productId: string;
    productNameSnapshot: string;
    quantity: number;
    amountMinor: number;
    taxMinor: number;
    movementId: string | null;
  }> = [];

  for (const reqItem of data.items) {
    const orig = origItemMap.get(reqItem.saleItemId);
    if (!orig) {
      return {
        ok: false,
        statusCode: 400,
        error: `Sale item not found on original sale: ${reqItem.saleItemId}`,
      };
    }

    const refundedSoFar = alreadyRefundedQty.get(orig.id) ?? 0;
    const remainingQty = orig.quantity - refundedSoFar;
    if (reqItem.quantity > remainingQty) {
      return {
        ok: false,
        statusCode: 400,
        error: `Cannot refund ${reqItem.quantity} of "${orig.productNameSnapshot}" (only ${remainingQty} refundable)`,
      };
    }

    // Proportional exact integer refund of line total & tax
    const amountMinor = Math.round((orig.lineTotalMinor * reqItem.quantity) / orig.quantity);
    const taxMinor = Math.round((orig.lineTaxMinor * reqItem.quantity) / orig.quantity);
    refundTotalMinor += amountMinor;
    taxTotalMinor += taxMinor;

    computedItems.push({
      saleItemId: orig.id,
      productId: orig.productId,
      productNameSnapshot: orig.productNameSnapshot,
      quantity: reqItem.quantity,
      amountMinor,
      taxMinor,
      movementId: data.returnToStock ? (reqItem.movementId ?? randomUUID()) : null,
    });
  }

  const serverNow = new Date();
  const clientCreatedAt = data.clientCreatedAt ? new Date(data.clientCreatedAt) : serverNow;

  await db.insert(saleCorrections).values({
    id: data.id,
    organisationId: auth.organisationId,
    shopId,
    type: 'refund',
    originalSaleId: originalSale.id,
    reason: data.reason,
    returnToStock: data.returnToStock,
    refundTotalMinor,
    taxTotalMinor,
    requestedByUserId: auth.userId,
    approvedByUserId,
    deviceId: auth.deviceId,
    clientCreatedAt,
    createdAt: serverNow,
  });

  for (const item of computedItems) {
    await db.insert(saleCorrectionItems).values({
      id: randomUUID(),
      correctionId: data.id,
      saleItemId: item.saleItemId,
      productId: item.productId,
      productNameSnapshot: item.productNameSnapshot,
      quantity: item.quantity,
      amountMinor: item.amountMinor,
      taxMinor: item.taxMinor,
      movementId: item.movementId,
    });

    if (data.returnToStock && item.movementId) {
      await db
        .insert(stockMovements)
        .values({
          id: item.movementId,
          organisationId: auth.organisationId,
          shopId,
          productId: item.productId,
          type: 'refund',
          quantityDelta: item.quantity,
          reason: `Refund for ${originalSale.receiptNumber}: ${data.reason}`,
          userId: approvedByUserId,
          deviceId: auth.deviceId,
          createdAt: serverNow,
        })
        .onConflictDoNothing({ target: stockMovements.id });
    }
  }

  // Deduct loyalty points proportionally if customer was linked
  if (originalSale.customerId && refundTotalMinor >= 100) {
    const pointsToDeduct = Math.floor(refundTotalMinor / 100);
    await db
      .update(customers)
      .set({
        loyaltyPoints: sql`GREATEST(0, ${customers.loyaltyPoints} - ${pointsToDeduct})`,
        updatedAt: serverNow,
      })
      .where(eq(customers.id, originalSale.customerId));
  }

  await db.insert(auditLogs).values({
    id: randomUUID(),
    organisationId: auth.organisationId,
    shopId,
    actorUserId: approvedByUserId,
    deviceId: auth.deviceId,
    entityType: 'refund',
    entityId: data.id,
    action: 'refund_created',
    fieldName: 'refundTotalMinor',
    oldValue: String(originalSale.grandTotalMinor),
    newValue: String(refundTotalMinor),
    createdAt: serverNow,
  });

  shopEventBus.publish({
    type: 'stock_updated',
    shopId,
    entityId: data.id,
    timestamp: serverNow.toISOString(),
  });

  return { ok: true, correctionId: data.id, refundTotalMinor, deduplicated: false };
}

export async function processVoidInternal(
  db: AppDb,
  params: {
    auth: AuthenticatedContext;
    shopId: string;
    data: CreateVoidRequest;
  },
): Promise<{ ok: true; correctionId: string; deduplicated: boolean }> {
  const { auth, shopId, data } = params;
  const [existing] = await db
    .select({ id: saleCorrections.id })
    .from(saleCorrections)
    .where(eq(saleCorrections.id, data.id))
    .limit(1);

  if (existing) {
    return { ok: true, correctionId: existing.id, deduplicated: true };
  }

  const serverNow = new Date();
  const clientCreatedAt = data.clientCreatedAt ? new Date(data.clientCreatedAt) : serverNow;

  await db.insert(saleCorrections).values({
    id: data.id,
    organisationId: auth.organisationId,
    shopId,
    type: 'void',
    originalSaleId: null,
    reason: `${data.reason}${data.itemsSummary ? ` (${data.itemsSummary})` : ''}`,
    returnToStock: false,
    refundTotalMinor: data.totalMinor,
    taxTotalMinor: 0,
    requestedByUserId: auth.userId,
    approvedByUserId: auth.userId,
    deviceId: auth.deviceId,
    clientCreatedAt,
    createdAt: serverNow,
  });

  await db.insert(auditLogs).values({
    id: randomUUID(),
    organisationId: auth.organisationId,
    shopId,
    actorUserId: auth.userId,
    deviceId: auth.deviceId,
    entityType: 'void',
    entityId: data.id,
    action: 'void_recorded',
    fieldName: 'reason',
    oldValue: null,
    newValue: data.reason,
    createdAt: serverNow,
  });

  return { ok: true, correctionId: data.id, deduplicated: false };
}

export function registerCorrectionRoutes(
  app: FastifyInstance,
  db: AppDb,
  guards: ReturnType<typeof createAuthGuards>,
) {
  app.post(
    '/api/shops/:shopId/refunds',
    {
      preHandler: [
        guards.authenticate,
        guards.requirePermission('pos:sell'),
        guards.requireShopAccess,
      ],
    },
    async (request, reply) => {
      const { shopId } = request.params as { shopId: string };
      const parsed = createRefundRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply
          .code(400)
          .send({ error: 'Validation failed', details: parsed.error.flatten() });
      }

      const result = await processRefundInternal(db, {
        auth: request.auth!,
        shopId,
        data: parsed.data,
      });

      if (!result.ok) {
        return reply.code(result.statusCode).send({ error: result.error });
      }
      return reply.code(result.deduplicated ? 200 : 201).send(result);
    },
  );

  app.post(
    '/api/shops/:shopId/voids',
    {
      preHandler: [
        guards.authenticate,
        guards.requirePermission('pos:sell'),
        guards.requireShopAccess,
      ],
    },
    async (request, reply) => {
      const { shopId } = request.params as { shopId: string };
      const parsed = createVoidRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply
          .code(400)
          .send({ error: 'Validation failed', details: parsed.error.flatten() });
      }

      const result = await processVoidInternal(db, {
        auth: request.auth!,
        shopId,
        data: parsed.data,
      });
      return reply.code(result.deduplicated ? 200 : 201).send(result);
    },
  );

  app.get(
    '/api/shops/:shopId/corrections',
    {
      preHandler: [
        guards.authenticate,
        guards.requirePermission('pos:sell'),
        guards.requireShopAccess,
      ],
    },
    async (request) => {
      const { shopId } = request.params as { shopId: string };
      const [corrRows, orgUsers, shopSales] = await Promise.all([
        db
          .select()
          .from(saleCorrections)
          .where(eq(saleCorrections.shopId, shopId))
          .orderBy(desc(saleCorrections.createdAt))
          .limit(100),
        db.select().from(users).where(eq(users.organisationId, request.auth!.organisationId)),
        db
          .select({ id: sales.id, receiptNumber: sales.receiptNumber })
          .from(sales)
          .where(eq(sales.shopId, shopId)),
      ]);

      const userMap = new Map(orgUsers.map((u) => [u.id, u.fullName]));
      const saleReceiptMap = new Map(shopSales.map((s) => [s.id, s.receiptNumber]));

      const corrIds = corrRows.map((c) => c.id);
      const itemRows =
        corrIds.length > 0
          ? await db
              .select()
              .from(saleCorrectionItems)
              .where(inArray(saleCorrectionItems.correctionId, corrIds))
          : [];

      const itemsByCorr = new Map<string, typeof itemRows>();
      for (const item of itemRows) {
        const arr = itemsByCorr.get(item.correctionId) ?? [];
        arr.push(item);
        itemsByCorr.set(item.correctionId, arr);
      }

      const list: SaleCorrectionDto[] = corrRows.map((c) => ({
        id: c.id,
        shopId: c.shopId,
        type: c.type as 'refund' | 'void',
        originalSaleId: c.originalSaleId ?? null,
        originalReceiptNumber: c.originalSaleId
          ? (saleReceiptMap.get(c.originalSaleId) ?? null)
          : null,
        reason: c.reason,
        returnToStock: c.returnToStock,
        refundTotalMinor: c.refundTotalMinor,
        taxTotalMinor: c.taxTotalMinor,
        requestedByName: userMap.get(c.requestedByUserId) ?? 'Staff',
        approvedByName: userMap.get(c.approvedByUserId) ?? 'Staff',
        clientCreatedAt: c.clientCreatedAt.toISOString(),
        createdAt: c.createdAt.toISOString(),
        items: (itemsByCorr.get(c.id) ?? []).map((i) => ({
          id: i.id,
          saleItemId: i.saleItemId ?? null,
          productId: i.productId,
          productNameSnapshot: i.productNameSnapshot,
          quantity: i.quantity,
          amountMinor: i.amountMinor,
          taxMinor: i.taxMinor,
          movementId: i.movementId ?? null,
        })),
      }));

      return { corrections: list };
    },
  );
}
