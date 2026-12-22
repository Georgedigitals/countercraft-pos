import { randomUUID } from 'node:crypto';
import { and, desc, eq, inArray, like, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import {
  calculatePaymentSummary,
  calculateSaleTotals,
  closeShiftRequestSchema,
  createSaleRequestSchema,
  formatReceiptNumber,
  hasPermission,
  openShiftRequestSchema,
  reprintReceiptRequestSchema,
  type CurrencyCode,
  type PaymentMethod,
  type SaleDto,
  type ShiftDto,
  type TaxMode,
} from '@pos/shared';
import type { AppDb } from '../db/client.js';
import {
  customers,
  devices,
  products,
  receiptReprints,
  saleItems,
  salePayments,
  sales,
  shifts,
  shops,
  stockMovements,
  users,
  type ShiftRow,
} from '../db/schema.js';
import type { createAuthGuards } from '../auth/middleware.js';
import { recordAudit } from '../audit/logger.js';

export function registerSalesRoutes(
  app: FastifyInstance,
  db: AppDb,
  guards: ReturnType<typeof createAuthGuards>,
) {
  async function loadSaleDto(saleId: string): Promise<SaleDto | null> {
    const [saleRow] = await db
      .select({
        sale: sales,
        cashierName: users.fullName,
      })
      .from(sales)
      .innerJoin(users, eq(users.id, sales.userId))
      .where(eq(sales.id, saleId))
      .limit(1);

    if (!saleRow) return null;

    const [items, payments, reprintRows] = await Promise.all([
      db.select().from(saleItems).where(eq(saleItems.saleId, saleId)),
      db.select().from(salePayments).where(eq(salePayments.saleId, saleId)),
      db
        .select({ count: sql<number>`COUNT(*)::int` })
        .from(receiptReprints)
        .where(eq(receiptReprints.saleId, saleId)),
    ]);

    const s = saleRow.sale;
    return {
      id: s.id,
      shopId: s.shopId,
      shiftId: s.shiftId ?? null,
      deviceId: s.deviceId ?? null,
      userId: s.userId,
      cashierName: saleRow.cashierName,
      receiptNumber: s.receiptNumber,
      currency: s.currency as CurrencyCode,
      taxMode: s.taxMode as TaxMode,
      subtotalMinor: s.subtotalMinor,
      lineDiscountTotalMinor: s.lineDiscountTotalMinor,
      saleDiscountMinor: s.saleDiscountMinor,
      taxTotalMinor: s.taxTotalMinor,
      grandTotalMinor: s.grandTotalMinor,
      totalTenderedMinor: s.totalTenderedMinor,
      changeDueMinor: s.changeDueMinor,
      notes: s.notes ?? null,
      status: s.status as 'completed',
      reprintCount: Number(reprintRows[0]?.count ?? 0),
      clientCreatedAt: s.clientCreatedAt.toISOString(),
      createdAt: s.createdAt.toISOString(),
      items: items.map((i) => ({
        id: i.id,
        productId: i.productId,
        productNameSnapshot: i.productNameSnapshot,
        skuSnapshot: i.skuSnapshot,
        unitSnapshot: i.unitSnapshot,
        variantLabel: i.variantLabel ?? null,
        quantity: i.quantity,
        unitPriceMinorSnapshot: i.unitPriceMinorSnapshot,
        taxRateBpsSnapshot: i.taxRateBpsSnapshot,
        lineDiscountMinor: i.lineDiscountMinor,
        lineNetMinor: i.lineNetMinor,
        lineTaxMinor: i.lineTaxMinor,
        lineTotalMinor: i.lineTotalMinor,
        note: i.note ?? null,
      })),
      payments: payments.map((p) => ({
        id: p.id,
        method: p.method as PaymentMethod,
        amountMinor: p.amountMinor,
        reference: p.reference ?? null,
      })),
    };
  }

  async function computeShiftCashStats(shiftId: string): Promise<{
    cashSalesNetMinor: number;
    salesCount: number;
  }> {
    const shiftSales = await db
      .select({ id: sales.id, changeDueMinor: sales.changeDueMinor })
      .from(sales)
      .where(eq(sales.shiftId, shiftId));

    if (shiftSales.length === 0) {
      return { cashSalesNetMinor: 0, salesCount: 0 };
    }

    const saleIds = shiftSales.map((s) => s.id);
    const totalChange = shiftSales.reduce((acc, s) => acc + s.changeDueMinor, 0);

    const cashRows = await db
      .select({ totalCash: sql<number>`COALESCE(SUM(${salePayments.amountMinor}), 0)::int` })
      .from(salePayments)
      .where(and(inArray(salePayments.saleId, saleIds), eq(salePayments.method, 'cash')));

    const totalCashTendered = Number(cashRows[0]?.totalCash ?? 0);
    return {
      cashSalesNetMinor: totalCashTendered - totalChange,
      salesCount: shiftSales.length,
    };
  }

  async function toShiftDto(row: ShiftRow, userName: string): Promise<ShiftDto> {
    const stats = await computeShiftCashStats(row.id);
    const expectedCashMinor =
      row.status === 'closed'
        ? row.expectedCashMinor
        : row.openingFloatMinor + stats.cashSalesNetMinor;

    return {
      id: row.id,
      shopId: row.shopId,
      userId: row.userId,
      userName,
      deviceId: row.deviceId ?? null,
      status: row.status as 'open' | 'closed',
      openingFloatMinor: row.openingFloatMinor,
      expectedCashMinor,
      countedCashMinor: row.countedCashMinor ?? null,
      varianceMinor: row.varianceMinor ?? null,
      cashSalesNetMinor: stats.cashSalesNetMinor,
      salesCount: stats.salesCount,
      notes: row.notes ?? null,
      openedAt: row.openedAt.toISOString(),
      closedAt: row.closedAt ? row.closedAt.toISOString() : null,
    };
  }

  // ---- Sales ----
  app.post(
    '/api/shops/:shopId/sales',
    {
      preHandler: [
        guards.authenticate,
        guards.requirePermission('pos:sell'),
        guards.requireShopAccess,
      ],
    },
    async (request, reply) => {
      const { shopId } = request.params as { shopId: string };
      const parsed = createSaleRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply
          .code(400)
          .send({ error: 'Validation failed', details: parsed.error.flatten() });
      }

      const data = parsed.data;
      const auth = request.auth!;

      // Idempotency: if sale UUID already exists, return the original sale unchanged
      const existing = await loadSaleDto(data.id);
      if (existing) {
        if (existing.shopId !== shopId) {
          return reply.code(409).send({ error: 'Sale ID conflict' });
        }
        return reply.code(200).send({ sale: existing, deduplicated: true });
      }

      // Whole-sale discount requires sales:discount permission
      if (data.saleDiscountMinor > 0 && !hasPermission(auth.role, 'sales:discount')) {
        return reply.code(403).send({
          error: 'Forbidden: whole-sale discounts require manager or owner permission',
        });
      }

      const [shop] = await db.select().from(shops).where(eq(shops.id, shopId)).limit(1);
      if (!shop) {
        return reply.code(404).send({ error: 'Shop not found' });
      }

      // Load authoritative product records from DB
      const productIds = Array.from(new Set(data.items.map((i) => i.productId)));
      const productRows = await db
        .select()
        .from(products)
        .where(and(eq(products.shopId, shopId), inArray(products.id, productIds)));

      const productMap = new Map(productRows.map((p) => [p.id, p]));
      for (const item of data.items) {
        const prod = productMap.get(item.productId);
        if (!prod || prod.status !== 'active') {
          return reply.code(400).send({
            error: `Product not available for sale: ${item.productId}`,
          });
        }
      }

      // Check overselling if disallowed by shop settings
      if (!shop.allowOverselling) {
        const qtyNeeded = new Map<string, number>();
        for (const item of data.items) {
          qtyNeeded.set(item.productId, (qtyNeeded.get(item.productId) ?? 0) + item.quantity);
        }

        const stockRows = await db
          .select({
            productId: stockMovements.productId,
            total: sql<number>`COALESCE(SUM(${stockMovements.quantityDelta}), 0)::int`,
          })
          .from(stockMovements)
          .where(
            and(eq(stockMovements.shopId, shopId), inArray(stockMovements.productId, productIds)),
          )
          .groupBy(stockMovements.productId);
        const stockMap = new Map(stockRows.map((r) => [r.productId, Number(r.total)]));

        for (const [pid, needed] of qtyNeeded.entries()) {
          const available = stockMap.get(pid) ?? 0;
          if (available < needed) {
            const p = productMap.get(pid)!;
            return reply.code(409).send({
              error: `Insufficient stock for "${p.name}" (available: ${available}, requested: ${needed}).`,
            });
          }
        }
      }

      // Authoritative server-side totals & tax snapshot calculation
      const calcLines = data.items.map((item) => {
        const prod = productMap.get(item.productId)!;
        const variant = item.variantLabel
          ? (prod.variantsJson ?? []).find((v) => v.label === item.variantLabel)
          : undefined;
        const unitPriceMinor = prod.priceMinor + (variant?.priceDeltaMinor ?? 0);
        const taxRateBps = shop.allowPerProductTaxRates
          ? (prod.taxRateBps ?? shop.defaultTaxRateBps)
          : shop.defaultTaxRateBps;
        return {
          unitPriceMinor,
          quantity: item.quantity,
          quantityMilli: item.quantityMilli,
          lineDiscountMinor: item.lineDiscountMinor,
          taxRateBps,
        };
      });

      let totals;
      let paymentSummary;
      try {
        totals = calculateSaleTotals({
          lines: calcLines,
          saleDiscountMinor: data.saleDiscountMinor,
          taxMode: shop.taxMode as TaxMode,
          defaultTaxRateBps: shop.defaultTaxRateBps,
        });
        paymentSummary = calculatePaymentSummary(
          totals.grandTotalMinor,
          data.payments.map((p) => ({ method: p.method, amountMinor: p.amountMinor })),
        );
      } catch (err) {
        return reply
          .code(400)
          .send({ error: err instanceof Error ? err.message : 'Invalid sale totals or payments' });
      }

      if (!paymentSummary.isFullyPaid) {
        return reply.code(400).send({
          error: `Payment is short by ${paymentSummary.remainingMinor} minor units`,
        });
      }

      // Resolve device code for human-readable receipt number
      let deviceCode = 'POS';
      if (auth.deviceId) {
        const [dev] = await db
          .select({ deviceCode: devices.deviceCode })
          .from(devices)
          .where(eq(devices.id, auth.deviceId))
          .limit(1);
        if (dev) deviceCode = dev.deviceCode;
      }

      const now = new Date();
      const dayPrefix = formatReceiptNumber(deviceCode, now, 0).slice(0, -4);
      const countRows = await db
        .select({ count: sql<number>`COUNT(*)::int` })
        .from(sales)
        .where(and(eq(sales.shopId, shopId), like(sales.receiptNumber, `${dayPrefix}%`)));
      const nextSeq = Number(countRows[0]?.count ?? 0) + 1;
      const receiptNumber = formatReceiptNumber(deviceCode, now, nextSeq);

      // Resolve active shift (either explicitly passed or user's open shift in this shop)
      let resolvedShiftId: string | null = data.shiftId ?? null;
      if (!resolvedShiftId) {
        const [openShift] = await db
          .select({ id: shifts.id })
          .from(shifts)
          .where(
            and(
              eq(shifts.shopId, shopId),
              eq(shifts.userId, auth.userId),
              eq(shifts.status, 'open'),
            ),
          )
          .limit(1);
        resolvedShiftId = openShift?.id ?? null;
      }

      const clientCreatedAt = data.clientCreatedAt ? new Date(data.clientCreatedAt) : now;

      await db.insert(sales).values({
        id: data.id,
        organisationId: auth.organisationId,
        shopId,
        shiftId: resolvedShiftId,
        customerId: data.customerId ?? null,
        deviceId: auth.deviceId,
        userId: auth.userId,
        receiptNumber,
        currency: shop.currency,
        taxMode: shop.taxMode,
        subtotalMinor: totals.netSubtotalMinor,
        lineDiscountTotalMinor: totals.lineDiscountTotalMinor,
        saleDiscountMinor: totals.saleDiscountMinor,
        taxTotalMinor: totals.taxTotalMinor,
        grandTotalMinor: totals.grandTotalMinor,
        totalTenderedMinor: paymentSummary.totalTenderedMinor,
        changeDueMinor: paymentSummary.changeDueMinor,
        notes: data.notes ?? null,
        status: 'completed',
        clientCreatedAt,
      });

      for (let i = 0; i < data.items.length; i++) {
        const reqItem = data.items[i]!;
        const compLine = totals.lines[i]!;
        const prod = productMap.get(reqItem.productId)!;

        await db.insert(saleItems).values({
          id: randomUUID(),
          saleId: data.id,
          productId: prod.id,
          productNameSnapshot: prod.name,
          skuSnapshot: prod.sku,
          unitSnapshot: prod.unit,
          variantLabel: reqItem.variantLabel ?? null,
          quantity: compLine.quantity,
          quantityMilli: compLine.quantityMilli,
          unitPriceMinorSnapshot: compLine.unitPriceMinor,
          taxRateBpsSnapshot: compLine.taxRateBps,
          lineDiscountMinor: compLine.lineDiscountMinor,
          lineNetMinor: compLine.lineNetMinor,
          lineTaxMinor: compLine.lineTaxMinor,
          lineTotalMinor: compLine.lineTotalMinor,
          note: reqItem.note ?? null,
        });

        await db.insert(stockMovements).values({
          id: randomUUID(),
          organisationId: auth.organisationId,
          shopId,
          productId: prod.id,
          type: 'sale',
          quantityDelta: -compLine.quantity,
          quantityDeltaMilli: -compLine.quantityMilli,
          reason: `Sale ${receiptNumber}`,
          userId: auth.userId,
          deviceId: auth.deviceId,
        });
      }

      for (const p of data.payments) {
        await db.insert(salePayments).values({
          id: p.id ?? randomUUID(),
          saleId: data.id,
          method: p.method,
          amountMinor: p.amountMinor,
          reference: p.reference ?? null,
        });
      }

      if (data.customerId && totals.grandTotalMinor >= 100) {
        const earned = Math.floor(totals.grandTotalMinor / 100);
        await db
          .update(customers)
          .set({
            loyaltyPoints: sql`${customers.loyaltyPoints} + ${earned}`,
            updatedAt: now,
          })
          .where(eq(customers.id, data.customerId));
      }

      if (totals.saleDiscountMinor > 0) {
        await recordAudit(db, {
          organisationId: auth.organisationId,
          shopId,
          actorUserId: auth.userId,
          deviceId: auth.deviceId,
          entityType: 'sale',
          entityId: data.id,
          action: 'sale_discount_applied',
          fieldName: 'saleDiscountMinor',
          oldValue: String(totals.subtotalBeforeDiscountsMinor),
          newValue: String(totals.saleDiscountMinor),
        });
      }

      const createdSale = await loadSaleDto(data.id);
      return reply.code(201).send({ sale: createdSale });
    },
  );

  app.get(
    '/api/shops/:shopId/sales',
    {
      preHandler: [
        guards.authenticate,
        guards.requirePermission('pos:sell'),
        guards.requireShopAccess,
      ],
    },
    async (request) => {
      const { shopId } = request.params as { shopId: string };
      const query = request.query as { limit?: string };
      const limit = Math.min(Math.max(Number(query.limit) || 25, 1), 100);

      const rows = await db
        .select({ id: sales.id })
        .from(sales)
        .where(eq(sales.shopId, shopId))
        .orderBy(desc(sales.createdAt))
        .limit(limit);

      const loaded = await Promise.all(rows.map((r) => loadSaleDto(r.id)));
      return { sales: loaded.filter((s): s is SaleDto => Boolean(s)) };
    },
  );

  app.get(
    '/api/shops/:shopId/sales/:saleId',
    {
      preHandler: [
        guards.authenticate,
        guards.requirePermission('pos:sell'),
        guards.requireShopAccess,
      ],
    },
    async (request, reply) => {
      const { shopId, saleId } = request.params as { shopId: string; saleId: string };
      const sale = await loadSaleDto(saleId);
      if (!sale || sale.shopId !== shopId) {
        return reply.code(404).send({ error: 'Sale not found' });
      }
      return { sale };
    },
  );

  app.post(
    '/api/shops/:shopId/sales/:saleId/reprint',
    {
      preHandler: [
        guards.authenticate,
        guards.requirePermission('pos:sell'),
        guards.requireShopAccess,
      ],
    },
    async (request, reply) => {
      const { shopId, saleId } = request.params as { shopId: string; saleId: string };
      const parsed = reprintReceiptRequestSchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        return reply
          .code(400)
          .send({ error: 'Validation failed', details: parsed.error.flatten() });
      }

      const [existing] = await db
        .select({ id: sales.id })
        .from(sales)
        .where(and(eq(sales.id, saleId), eq(sales.shopId, shopId)))
        .limit(1);
      if (!existing) {
        return reply.code(404).send({ error: 'Sale not found' });
      }

      await db.insert(receiptReprints).values({
        id: randomUUID(),
        saleId,
        shopId,
        userId: request.auth!.userId,
        deviceId: request.auth!.deviceId,
        paperWidthMm: parsed.data.paperWidthMm,
        channel: parsed.data.channel,
      });

      const [countRow] = await db
        .select({ count: sql<number>`COUNT(*)::int` })
        .from(receiptReprints)
        .where(eq(receiptReprints.saleId, saleId));

      await recordAudit(db, {
        organisationId: request.auth!.organisationId,
        shopId,
        actorUserId: request.auth!.userId,
        deviceId: request.auth!.deviceId,
        entityType: 'sale',
        entityId: saleId,
        action: 'receipt_reprinted',
        fieldName: 'channel',
        newValue: `${parsed.data.channel} (${parsed.data.paperWidthMm}mm)`,
      });

      return reply.code(201).send({ reprintCount: Number(countRow?.count ?? 1) });
    },
  );

  // ---- Shifts & Cash Drawer ----
  app.get(
    '/api/shops/:shopId/shifts/current',
    {
      preHandler: [
        guards.authenticate,
        guards.requirePermission('shift:read_own'),
        guards.requireShopAccess,
      ],
    },
    async (request) => {
      const { shopId } = request.params as { shopId: string };
      const auth = request.auth!;

      const [row] = await db
        .select()
        .from(shifts)
        .where(
          and(eq(shifts.shopId, shopId), eq(shifts.userId, auth.userId), eq(shifts.status, 'open')),
        )
        .orderBy(desc(shifts.openedAt))
        .limit(1);

      if (!row) {
        return { shift: null };
      }

      return { shift: await toShiftDto(row, auth.fullName) };
    },
  );

  app.post(
    '/api/shops/:shopId/shifts/open',
    {
      preHandler: [
        guards.authenticate,
        guards.requirePermission('pos:sell'),
        guards.requireShopAccess,
      ],
    },
    async (request, reply) => {
      const { shopId } = request.params as { shopId: string };
      const parsed = openShiftRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply
          .code(400)
          .send({ error: 'Validation failed', details: parsed.error.flatten() });
      }

      const auth = request.auth!;
      const existingOpen = await db
        .select({ id: shifts.id })
        .from(shifts)
        .where(
          and(eq(shifts.shopId, shopId), eq(shifts.userId, auth.userId), eq(shifts.status, 'open')),
        )
        .limit(1);

      if (existingOpen.length > 0) {
        return reply.code(409).send({ error: 'You already have an open shift in this shop' });
      }

      const [created] = await db
        .insert(shifts)
        .values({
          id: parsed.data.id ?? randomUUID(),
          organisationId: auth.organisationId,
          shopId,
          userId: auth.userId,
          deviceId: auth.deviceId,
          status: 'open',
          openingFloatMinor: parsed.data.openingFloatMinor,
          expectedCashMinor: parsed.data.openingFloatMinor,
          notes: parsed.data.notes ?? null,
        })
        .returning();

      return reply.code(201).send({ shift: await toShiftDto(created!, auth.fullName) });
    },
  );

  app.post(
    '/api/shops/:shopId/shifts/:shiftId/close',
    {
      preHandler: [
        guards.authenticate,
        guards.requirePermission('pos:sell'),
        guards.requireShopAccess,
      ],
    },
    async (request, reply) => {
      const { shopId, shiftId } = request.params as { shopId: string; shiftId: string };
      const parsed = closeShiftRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply
          .code(400)
          .send({ error: 'Validation failed', details: parsed.error.flatten() });
      }

      const auth = request.auth!;
      const [row] = await db
        .select()
        .from(shifts)
        .where(and(eq(shifts.id, shiftId), eq(shifts.shopId, shopId)))
        .limit(1);

      if (!row) {
        return reply.code(404).send({ error: 'Shift not found' });
      }
      if (row.userId !== auth.userId && auth.role === 'cashier') {
        return reply
          .code(403)
          .send({ error: 'Forbidden: cashiers may only close their own shift' });
      }
      if (row.status === 'closed') {
        return reply.code(409).send({ error: 'Shift is already closed' });
      }

      const stats = await computeShiftCashStats(row.id);
      const expectedCashMinor = row.openingFloatMinor + stats.cashSalesNetMinor;
      const varianceMinor = parsed.data.countedCashMinor - expectedCashMinor;

      const [updated] = await db
        .update(shifts)
        .set({
          status: 'closed',
          expectedCashMinor,
          countedCashMinor: parsed.data.countedCashMinor,
          varianceMinor,
          notes: parsed.data.notes ?? row.notes,
          closedAt: new Date(),
        })
        .where(eq(shifts.id, row.id))
        .returning();

      const [ownerUser] = await db
        .select({ fullName: users.fullName })
        .from(users)
        .where(eq(users.id, row.userId))
        .limit(1);

      return { shift: await toShiftDto(updated!, ownerUser?.fullName ?? auth.fullName) };
    },
  );

  app.get(
    '/api/shops/:shopId/shifts',
    {
      preHandler: [
        guards.authenticate,
        guards.requirePermission('shift:read_own'),
        guards.requireShopAccess,
      ],
    },
    async (request) => {
      const { shopId } = request.params as { shopId: string };
      const auth = request.auth!;

      const conditions = [eq(shifts.shopId, shopId)];
      if (auth.role === 'cashier') {
        conditions.push(eq(shifts.userId, auth.userId));
      }

      const rows = await db
        .select({ shift: shifts, userName: users.fullName })
        .from(shifts)
        .innerJoin(users, eq(users.id, shifts.userId))
        .where(and(...conditions))
        .orderBy(desc(shifts.openedAt))
        .limit(30);

      const list = await Promise.all(rows.map((r) => toShiftDto(r.shift, r.userName)));
      return { shifts: list };
    },
  );
}
