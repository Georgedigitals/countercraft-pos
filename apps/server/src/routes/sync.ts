import { randomUUID } from 'node:crypto';
import { and, desc, eq, inArray, like, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import {
  calculatePaymentSummary,
  calculateSaleTotals,
  classifyStockStatus,
  formatReceiptNumber,
  hasPermission,
  syncPushRequestSchema,
  type CategoryDto,
  type CategoryToneDto,
  type ProductDto,
  type ProductUnit,
  type QuarantinedSaleDto,
  type SyncPullResponse,
  type SyncPushItemResult,
  type SyncPushResponse,
  type TaxMode,
} from '@pos/shared';
import type { AppDb } from '../db/client.js';
import {
  categories,
  customers,
  devices,
  processedOutboxEntries,
  products,
  quarantinedSales,
  saleItems,
  salePayments,
  sales,
  shifts,
  shops,
  stockMovements,
  users,
} from '../db/schema.js';
import { toShopDto } from '../auth/mappers.js';
import type { createAuthGuards } from '../auth/middleware.js';
import { flagNegativeStockIfNeeded } from './multidevice.js';
import { processRefundInternal, processVoidInternal } from './corrections.js';
import { shopEventBus } from '../realtime/eventBus.js';

export function registerSyncRoutes(
  app: FastifyInstance,
  db: AppDb,
  guards: ReturnType<typeof createAuthGuards>,
) {
  app.post(
    '/api/shops/:shopId/sync/push',
    {
      preHandler: [
        guards.authenticate,
        guards.requirePermission('pos:sell'),
        guards.requireShopAccess,
      ],
    },
    async (request, reply) => {
      const { shopId } = request.params as { shopId: string };
      const parsed = syncPushRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply
          .code(400)
          .send({ error: 'Validation failed', details: parsed.error.flatten() });
      }

      const auth = request.auth!;
      const [shop] = await db.select().from(shops).where(eq(shops.id, shopId)).limit(1);
      if (!shop) {
        return reply.code(404).send({ error: 'Shop not found' });
      }

      const resolvedDeviceId = parsed.data.deviceId ?? auth.deviceId ?? null;
      let deviceCode = 'POS';
      if (resolvedDeviceId) {
        const [dev] = await db
          .select({ deviceCode: devices.deviceCode })
          .from(devices)
          .where(eq(devices.id, resolvedDeviceId))
          .limit(1);
        if (dev) deviceCode = dev.deviceCode;
      }

      const results: SyncPushItemResult[] = [];

      async function quarantineItem(params: {
        outboxId: string;
        saleId: string;
        reason: string;
        claimedTotalMinor: number;
        expectedTotalMinor: number | null;
        payload: Record<string, unknown>;
        clientCreatedAt: Date;
      }): Promise<SyncPushItemResult> {
        const quarantineId = randomUUID();
        const serverNow = new Date();
        const serverNowIso = serverNow.toISOString();

        await db.insert(quarantinedSales).values({
          id: quarantineId,
          organisationId: auth.organisationId,
          shopId,
          outboxId: params.outboxId,
          saleId: params.saleId,
          userId: auth.userId,
          deviceId: resolvedDeviceId,
          reason: params.reason,
          claimedTotalMinor: params.claimedTotalMinor,
          expectedTotalMinor: params.expectedTotalMinor,
          payloadJson: params.payload,
          status: 'open',
          clientCreatedAt: params.clientCreatedAt,
          serverReceivedAt: serverNow,
        });

        const itemResult: SyncPushItemResult = {
          outboxId: params.outboxId,
          saleId: params.saleId,
          status: 'quarantined',
          quarantineId,
          reason: params.reason,
          serverReceivedAt: serverNowIso,
        };

        await db
          .insert(processedOutboxEntries)
          .values({
            id: params.outboxId,
            organisationId: auth.organisationId,
            shopId,
            saleId: params.saleId,
            status: 'quarantined',
            resultJson: itemResult as unknown as Record<string, unknown>,
            serverReceivedAt: serverNow,
          })
          .onConflictDoNothing({ target: processedOutboxEntries.id });

        return itemResult;
      }

      // Process items strictly in order
      for (const entry of parsed.data.items) {
        const { outboxId } = entry;

        // 1. Idempotency check by outboxId
        const [processed] = await db
          .select()
          .from(processedOutboxEntries)
          .where(eq(processedOutboxEntries.id, outboxId))
          .limit(1);

        if (processed) {
          const prev = processed.resultJson as unknown as SyncPushItemResult;
          results.push({
            ...prev,
            status: prev.status === 'quarantined' ? 'quarantined' : 'deduplicated',
          });
          continue;
        }

        // Handle offline refunds & voids idempotently
        if (entry.type === 'refund') {
          const refRes = await processRefundInternal(db, {
            auth,
            shopId,
            data: entry.payload,
          });
          const serverNow = new Date();
          if (!refRes.ok) {
            results.push(
              await quarantineItem({
                outboxId,
                saleId: entry.payload.id,
                reason: refRes.error,
                claimedTotalMinor: 0,
                expectedTotalMinor: null,
                payload: entry.payload as unknown as Record<string, unknown>,
                clientCreatedAt: new Date(entry.clientCreatedAt),
              }),
            );
          } else {
            const okRes: SyncPushItemResult = {
              outboxId,
              saleId: refRes.correctionId,
              status: refRes.deduplicated ? 'deduplicated' : 'accepted',
              serverReceivedAt: serverNow.toISOString(),
            };
            await db
              .insert(processedOutboxEntries)
              .values({
                id: outboxId,
                organisationId: auth.organisationId,
                shopId,
                saleId: refRes.correctionId,
                status: 'accepted',
                resultJson: okRes as unknown as Record<string, unknown>,
                serverReceivedAt: serverNow,
              })
              .onConflictDoNothing({ target: processedOutboxEntries.id });
            results.push(okRes);
          }
          continue;
        }

        if (entry.type === 'void') {
          const voidRes = await processVoidInternal(db, {
            auth,
            shopId,
            data: entry.payload,
          });
          const serverNow = new Date();
          const okRes: SyncPushItemResult = {
            outboxId,
            saleId: voidRes.correctionId,
            status: voidRes.deduplicated ? 'deduplicated' : 'accepted',
            serverReceivedAt: serverNow.toISOString(),
          };
          await db
            .insert(processedOutboxEntries)
            .values({
              id: outboxId,
              organisationId: auth.organisationId,
              shopId,
              saleId: voidRes.correctionId,
              status: 'accepted',
              resultJson: okRes as unknown as Record<string, unknown>,
              serverReceivedAt: serverNow,
            })
            .onConflictDoNothing({ target: processedOutboxEntries.id });
          results.push(okRes);
          continue;
        }

        if (entry.type === 'shift_open') {
          const serverNow = new Date();
          const { payload } = entry;
          const [existingShift] = await db
            .select({ id: shifts.id })
            .from(shifts)
            .where(eq(shifts.id, payload.id))
            .limit(1);

          if (!existingShift) {
            await db.insert(shifts).values({
              id: payload.id,
              organisationId: auth.organisationId,
              shopId,
              userId: auth.userId,
              deviceId: resolvedDeviceId,
              status: 'open',
              openingFloatMinor: payload.openingFloatMinor,
              expectedCashMinor: payload.openingFloatMinor,
              notes: payload.notes ?? null,
              openedAt: new Date(payload.openedAt),
            });
          }

          const okRes: SyncPushItemResult = {
            outboxId,
            saleId: payload.id,
            status: existingShift ? 'deduplicated' : 'accepted',
            serverReceivedAt: serverNow.toISOString(),
          };
          await db
            .insert(processedOutboxEntries)
            .values({
              id: outboxId,
              organisationId: auth.organisationId,
              shopId,
              saleId: payload.id,
              status: 'accepted',
              resultJson: okRes as unknown as Record<string, unknown>,
              serverReceivedAt: serverNow,
            })
            .onConflictDoNothing({ target: processedOutboxEntries.id });
          results.push(okRes);
          continue;
        }

        if (entry.type === 'shift_close') {
          const serverNow = new Date();
          const { payload } = entry;
          const [shiftRow] = await db
            .select()
            .from(shifts)
            .where(and(eq(shifts.id, payload.id), eq(shifts.shopId, shopId)))
            .limit(1);

          if (shiftRow && shiftRow.status !== 'closed') {
            const shiftSales = await db
              .select({ id: sales.id, changeDueMinor: sales.changeDueMinor })
              .from(sales)
              .where(eq(sales.shiftId, shiftRow.id));
            let cashSalesNet = 0;
            if (shiftSales.length > 0) {
              const totalChange = shiftSales.reduce((a, s) => a + s.changeDueMinor, 0);
              const cashRows = await db
                .select({
                  totalCash: sql<number>`COALESCE(SUM(${salePayments.amountMinor}), 0)::int`,
                })
                .from(salePayments)
                .where(
                  and(
                    inArray(
                      salePayments.saleId,
                      shiftSales.map((s) => s.id),
                    ),
                    eq(salePayments.method, 'cash'),
                  ),
                );
              cashSalesNet = Number(cashRows[0]?.totalCash ?? 0) - totalChange;
            }
            const expectedCashMinor = shiftRow.openingFloatMinor + cashSalesNet;
            await db
              .update(shifts)
              .set({
                status: 'closed',
                expectedCashMinor,
                countedCashMinor: payload.countedCashMinor,
                varianceMinor: payload.countedCashMinor - expectedCashMinor,
                notes: payload.notes ?? shiftRow.notes,
                closedAt: new Date(payload.closedAt),
              })
              .where(eq(shifts.id, shiftRow.id));
          }

          const okRes: SyncPushItemResult = {
            outboxId,
            saleId: payload.id,
            status: shiftRow?.status === 'closed' ? 'deduplicated' : 'accepted',
            serverReceivedAt: serverNow.toISOString(),
          };
          await db
            .insert(processedOutboxEntries)
            .values({
              id: outboxId,
              organisationId: auth.organisationId,
              shopId,
              saleId: payload.id,
              status: 'accepted',
              resultJson: okRes as unknown as Record<string, unknown>,
              serverReceivedAt: serverNow,
            })
            .onConflictDoNothing({ target: processedOutboxEntries.id });
          results.push(okRes);
          continue;
        }

        const { payload } = entry;
        const saleId = payload.id;
        const clientCreatedAt = new Date(payload.clientCreatedAt);

        // 2. Idempotency check by saleId (e.g., retried with a different outboxId)
        const [existingSale] = await db
          .select({ id: sales.id, receiptNumber: sales.receiptNumber, createdAt: sales.createdAt })
          .from(sales)
          .where(eq(sales.id, saleId))
          .limit(1);

        if (existingSale) {
          const dedupResult: SyncPushItemResult = {
            outboxId,
            saleId,
            status: 'deduplicated',
            receiptNumber: existingSale.receiptNumber,
            serverReceivedAt: existingSale.createdAt.toISOString(),
          };
          await db
            .insert(processedOutboxEntries)
            .values({
              id: outboxId,
              organisationId: auth.organisationId,
              shopId,
              saleId,
              status: 'accepted',
              resultJson: dedupResult as unknown as Record<string, unknown>,
            })
            .onConflictDoNothing({ target: processedOutboxEntries.id });
          results.push(dedupResult);
          continue;
        }

        // 3. Permission check
        if (payload.saleDiscountMinor > 0 && !hasPermission(auth.role, 'sales:discount')) {
          results.push(
            await quarantineItem({
              outboxId,
              saleId,
              reason:
                'Unauthorized whole-sale discount attempted by role without sales:discount permission',
              claimedTotalMinor: payload.claimedGrandTotalMinor,
              expectedTotalMinor: null,
              payload: payload as unknown as Record<string, unknown>,
              clientCreatedAt,
            }),
          );
          continue;
        }

        // 4. Load products and verify all product IDs exist in this shop
        const productIds = Array.from(new Set(payload.items.map((i) => i.productId)));
        const prodRows = await db
          .select()
          .from(products)
          .where(and(eq(products.shopId, shopId), inArray(products.id, productIds)));
        const prodMap = new Map(prodRows.map((p) => [p.id, p]));

        const unknownProdId = payload.items.find((i) => !prodMap.has(i.productId))?.productId;
        if (unknownProdId) {
          results.push(
            await quarantineItem({
              outboxId,
              saleId,
              reason: `Unknown product ID in offline sale: ${unknownProdId}`,
              claimedTotalMinor: payload.claimedGrandTotalMinor,
              expectedTotalMinor: null,
              payload: payload as unknown as Record<string, unknown>,
              clientCreatedAt,
            }),
          );
          continue;
        }

        // 5. Server-side authoritative total, tax, and payment verification
        const calcLines = payload.items.map((item) => {
          const prod = prodMap.get(item.productId)!;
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
            saleDiscountMinor: payload.saleDiscountMinor,
            taxMode: shop.taxMode as TaxMode,
            defaultTaxRateBps: shop.defaultTaxRateBps,
          });
          paymentSummary = calculatePaymentSummary(
            totals.grandTotalMinor,
            payload.payments.map((p) => ({ method: p.method, amountMinor: p.amountMinor })),
          );
        } catch (err) {
          results.push(
            await quarantineItem({
              outboxId,
              saleId,
              reason: err instanceof Error ? err.message : 'Invalid sale math or payment payload',
              claimedTotalMinor: payload.claimedGrandTotalMinor,
              expectedTotalMinor: null,
              payload: payload as unknown as Record<string, unknown>,
              clientCreatedAt,
            }),
          );
          continue;
        }

        if (
          payload.claimedGrandTotalMinor !== totals.grandTotalMinor ||
          payload.claimedTaxTotalMinor !== totals.taxTotalMinor
        ) {
          results.push(
            await quarantineItem({
              outboxId,
              saleId,
              reason: `Total mismatch: client claimed ${payload.claimedGrandTotalMinor} (tax ${payload.claimedTaxTotalMinor}) but server computed ${totals.grandTotalMinor} (tax ${totals.taxTotalMinor})`,
              claimedTotalMinor: payload.claimedGrandTotalMinor,
              expectedTotalMinor: totals.grandTotalMinor,
              payload: payload as unknown as Record<string, unknown>,
              clientCreatedAt,
            }),
          );
          continue;
        }

        if (!paymentSummary.isFullyPaid) {
          results.push(
            await quarantineItem({
              outboxId,
              saleId,
              reason: `Underpaid sale: short by ${paymentSummary.remainingMinor} minor units`,
              claimedTotalMinor: payload.claimedGrandTotalMinor,
              expectedTotalMinor: totals.grandTotalMinor,
              payload: payload as unknown as Record<string, unknown>,
              clientCreatedAt,
            }),
          );
          continue;
        }

        // 6. Valid sale — accept with server-received timestamp & idempotent movement UUIDs
        const serverNow = new Date();
        let receiptNumber = payload.receiptNumber;
        if (receiptNumber) {
          const collision = await db
            .select({ id: sales.id })
            .from(sales)
            .where(and(eq(sales.shopId, shopId), eq(sales.receiptNumber, receiptNumber)))
            .limit(1);
          if (collision.length > 0) {
            receiptNumber = undefined;
          }
        }
        if (!receiptNumber) {
          const dayPrefix = formatReceiptNumber(deviceCode, serverNow, 0).slice(0, -4);
          const countRows = await db
            .select({ count: sql<number>`COUNT(*)::int` })
            .from(sales)
            .where(and(eq(sales.shopId, shopId), like(sales.receiptNumber, `${dayPrefix}%`)));
          receiptNumber = formatReceiptNumber(
            deviceCode,
            serverNow,
            Number(countRows[0]?.count ?? 0) + 1,
          );
        }

        await db.insert(sales).values({
          id: saleId,
          organisationId: auth.organisationId,
          shopId,
          shiftId: payload.shiftId ?? null,
          customerId: payload.customerId ?? null,
          deviceId: resolvedDeviceId,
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
          notes: payload.notes ?? null,
          status: 'completed',
          clientCreatedAt,
          createdAt: serverNow,
        });

        for (let i = 0; i < payload.items.length; i++) {
          const reqItem = payload.items[i]!;
          const compLine = totals.lines[i]!;
          const prod = prodMap.get(reqItem.productId)!;

          await db.insert(saleItems).values({
            id: randomUUID(),
            saleId,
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

          // Apply stock movement once per client movementId UUID
          await db
            .insert(stockMovements)
            .values({
              id: reqItem.movementId,
              organisationId: auth.organisationId,
              shopId,
              productId: prod.id,
              type: 'sale',
              quantityDelta: -compLine.quantity,
              quantityDeltaMilli: -compLine.quantityMilli,
              reason: `Sale ${receiptNumber}`,
              userId: auth.userId,
              deviceId: resolvedDeviceId,
              createdAt: serverNow,
            })
            .onConflictDoNothing({ target: stockMovements.id });

          // Phase 7: If merged ledger stock goes negative, keep both sales & flag in manager review queue
          await flagNegativeStockIfNeeded(db, {
            organisationId: auth.organisationId,
            shopId,
            productId: prod.id,
            triggerSaleId: saleId,
          });
        }

        for (const p of payload.payments) {
          await db
            .insert(salePayments)
            .values({
              id: p.id ?? randomUUID(),
              saleId,
              method: p.method,
              amountMinor: p.amountMinor,
              reference: p.reference ?? null,
              createdAt: serverNow,
            })
            .onConflictDoNothing({ target: salePayments.id });
        }

        if (payload.customerId && totals.grandTotalMinor >= 100) {
          const earned = Math.floor(totals.grandTotalMinor / 100);
          await db
            .update(customers)
            .set({
              loyaltyPoints: sql`${customers.loyaltyPoints} + ${earned}`,
              updatedAt: serverNow,
            })
            .where(eq(customers.id, payload.customerId));
        }

        const acceptedResult: SyncPushItemResult = {
          outboxId,
          saleId,
          status: 'accepted',
          receiptNumber,
          serverReceivedAt: serverNow.toISOString(),
        };

        await db
          .insert(processedOutboxEntries)
          .values({
            id: outboxId,
            organisationId: auth.organisationId,
            shopId,
            saleId,
            status: 'accepted',
            resultJson: acceptedResult as unknown as Record<string, unknown>,
            serverReceivedAt: serverNow,
          })
          .onConflictDoNothing({ target: processedOutboxEntries.id });

        results.push(acceptedResult);
        shopEventBus.publish({
          type: 'sale_synced',
          shopId,
          entityId: saleId,
          timestamp: serverNow.toISOString(),
        });
      }

      const response: SyncPushResponse = {
        serverTime: new Date().toISOString(),
        results,
      };
      return response;
    },
  );

  app.get(
    '/api/shops/:shopId/sync/pull',
    {
      preHandler: [
        guards.authenticate,
        guards.requirePermission('pos:sell'),
        guards.requireShopAccess,
      ],
    },
    async (request, reply) => {
      const { shopId } = request.params as { shopId: string };
      const [shop] = await db.select().from(shops).where(eq(shops.id, shopId)).limit(1);
      if (!shop) {
        return reply.code(404).send({ error: 'Shop not found' });
      }

      const [catRows, prodRows, stockRows, customerRows] = await Promise.all([
        db.select().from(categories).where(eq(categories.shopId, shopId)),
        db.select().from(products).where(eq(products.shopId, shopId)),
        db
          .select({
            productId: stockMovements.productId,
            total: sql<number>`COALESCE(SUM(${stockMovements.quantityDelta}), 0)::int`,
          })
          .from(stockMovements)
          .where(eq(stockMovements.shopId, shopId))
          .groupBy(stockMovements.productId),
        db
          .select()
          .from(customers)
          .where(and(eq(customers.shopId, shopId), eq(customers.status, 'active'))),
      ]);

      const catMap = new Map(catRows.map((c) => [c.id, c]));
      const stockMap = new Map(stockRows.map((r) => [r.productId, Number(r.total)]));
      const serverTime = new Date().toISOString();

      const catDtos: CategoryDto[] = catRows.map((c) => ({
        id: c.id,
        shopId: c.shopId,
        name: c.name,
        colorTone: c.colorTone as CategoryToneDto,
        status: c.status as 'active' | 'inactive',
      }));

      const prodDtos: ProductDto[] = prodRows.map((p) => {
        const cat = p.categoryId ? catMap.get(p.categoryId) : undefined;
        const currentStock = stockMap.get(p.id) ?? 0;
        const threshold = p.lowStockThreshold ?? shop.lowStockDefaultThreshold;
        return {
          id: p.id,
          shopId: p.shopId,
          categoryId: p.categoryId ?? null,
          categoryName: cat?.name ?? null,
          categoryTone: (cat?.colorTone as CategoryToneDto | undefined) ?? 'stone',
          name: p.name,
          sku: p.sku,
          barcode: p.barcode ?? null,
          priceMinor: p.priceMinor,
          costPriceMinor: p.costPriceMinor,
          taxRateBps: p.taxRateBps ?? null,
          unit: p.unit as ProductUnit,
          lowStockThreshold: p.lowStockThreshold ?? null,
          effectiveLowStockThreshold: threshold,
          variants: Array.isArray(p.variantsJson) ? p.variantsJson : [],
          status: p.status as 'active' | 'inactive',
          currentStock,
          stockStatus: classifyStockStatus(currentStock, threshold),
          flaggedNegativeStock: currentStock < 0,
        };
      });

      const response: SyncPullResponse = {
        cursor: serverTime,
        serverTime,
        settings: toShopDto(shop),
        categories: catDtos,
        products: prodDtos,
        customers: customerRows.map((c) => ({
          id: c.id,
          shopId: c.shopId,
          fullName: c.fullName,
          phone: c.phone,
          loyaltyPoints: c.loyaltyPoints,
          status: c.status as 'active' | 'inactive',
          createdAt: c.createdAt.toISOString(),
        })),
      };
      return response;
    },
  );

  app.get(
    '/api/shops/:shopId/sync/quarantine',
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
        .select({
          q: quarantinedSales,
          userName: users.fullName,
        })
        .from(quarantinedSales)
        .innerJoin(users, eq(users.id, quarantinedSales.userId))
        .where(eq(quarantinedSales.shopId, shopId))
        .orderBy(desc(quarantinedSales.serverReceivedAt))
        .limit(100);

      const list: QuarantinedSaleDto[] = rows.map(({ q, userName }) => ({
        id: q.id,
        shopId: q.shopId,
        outboxId: q.outboxId,
        saleId: q.saleId,
        userId: q.userId,
        userName,
        deviceId: q.deviceId ?? null,
        reason: q.reason,
        claimedTotalMinor: q.claimedTotalMinor,
        expectedTotalMinor: q.expectedTotalMinor ?? null,
        status: q.status as 'open' | 'resolved',
        clientCreatedAt: q.clientCreatedAt.toISOString(),
        serverReceivedAt: q.serverReceivedAt.toISOString(),
      }));

      return { quarantined: list };
    },
  );
}
