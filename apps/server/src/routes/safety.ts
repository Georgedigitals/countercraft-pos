import { desc, eq, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { recoveryExportBundleSchema } from '@pos/shared';
import type { AppDb } from '../db/client.js';
import { products, sales, stockMovements } from '../db/schema.js';
import type { createAuthGuards } from '../auth/middleware.js';
import { recordAudit } from '../audit/logger.js';

function csvCell(val: unknown): string {
  const s = val === null || val === undefined ? '' : String(val);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function registerSafetyRoutes(
  app: FastifyInstance,
  db: AppDb,
  guards: ReturnType<typeof createAuthGuards>,
) {
  // Full shop data export (CSV) on demand
  app.get(
    '/api/shops/:shopId/export/full-csv',
    {
      preHandler: [
        guards.authenticate,
        guards.requirePermission('reports:read'),
        guards.requireShopAccess,
      ],
    },
    async (request, reply) => {
      const { shopId } = request.params as { shopId: string };

      const [shopProducts, stockRows, shopSales, shopMovements] = await Promise.all([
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
          .from(sales)
          .where(eq(sales.shopId, shopId))
          .orderBy(desc(sales.createdAt))
          .limit(5000),
        db
          .select()
          .from(stockMovements)
          .where(eq(stockMovements.shopId, shopId))
          .orderBy(desc(stockMovements.createdAt))
          .limit(5000),
      ]);

      const stockMap = new Map(stockRows.map((r) => [r.productId, Number(r.total)]));
      const lines: string[] = [
        'record_type,id,code_or_receipt,label_or_reason,qty_or_delta,amount_minor,status,timestamp',
      ];

      for (const p of shopProducts) {
        lines.push(
          [
            'product',
            p.id,
            p.sku,
            p.name,
            stockMap.get(p.id) ?? 0,
            p.priceMinor,
            p.status,
            p.createdAt.toISOString(),
          ]
            .map(csvCell)
            .join(','),
        );
      }

      for (const s of shopSales) {
        lines.push(
          [
            'sale',
            s.id,
            s.receiptNumber,
            s.notes ?? '',
            '',
            s.grandTotalMinor,
            s.status,
            s.createdAt.toISOString(),
          ]
            .map(csvCell)
            .join(','),
        );
      }

      for (const m of shopMovements) {
        lines.push(
          [
            'stock_movement',
            m.id,
            m.type,
            m.reason,
            m.quantityDelta,
            '',
            'recorded',
            m.createdAt.toISOString(),
          ]
            .map(csvCell)
            .join(','),
        );
      }

      await recordAudit(db, {
        organisationId: request.auth!.organisationId,
        shopId,
        actorUserId: request.auth!.userId,
        deviceId: request.auth!.deviceId,
        entityType: 'shop',
        entityId: shopId,
        action: 'full_shop_csv_exported',
        newValue: `${shopProducts.length} products, ${shopSales.length} sales`,
      });

      return reply
        .header('content-type', 'text/csv; charset=utf-8')
        .header('content-disposition', 'attachment; filename="full-shop-export.csv"')
        .send(lines.join('\n'));
    },
  );

  // Recovery import for unsynced local outbox JSON exported from another/offline device
  app.post(
    '/api/shops/:shopId/sync/recovery-import',
    {
      preHandler: [
        guards.authenticate,
        guards.requirePermission('stock:manage'),
        guards.requireShopAccess,
      ],
    },
    async (request, reply) => {
      const { shopId } = request.params as { shopId: string };
      const parsed = recoveryExportBundleSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply
          .code(400)
          .send({ error: 'Invalid recovery bundle format', details: parsed.error.flatten() });
      }

      if (parsed.data.shopId !== shopId) {
        return reply.code(400).send({
          error: 'Recovery bundle belongs to a different shop ID and cannot be imported here.',
        });
      }

      // Delegate in chunks of 50 to the exact same idempotent /sync/push pipeline
      const allResults = [];
      const authHeader = request.headers.authorization;
      for (let i = 0; i < parsed.data.items.length; i += 50) {
        const chunk = parsed.data.items.slice(i, i + 50);
        const pushRes = await app.inject({
          method: 'POST',
          url: `/api/shops/${shopId}/sync/push`,
          headers: authHeader ? { authorization: authHeader } : undefined,
          payload: { deviceId: null, items: chunk },
        });
        if (pushRes.statusCode !== 200) {
          return reply.code(pushRes.statusCode).send(pushRes.json());
        }
        const body = pushRes.json() as { results: unknown[] };
        allResults.push(...body.results);
      }

      await recordAudit(db, {
        organisationId: request.auth!.organisationId,
        shopId,
        actorUserId: request.auth!.userId,
        deviceId: request.auth!.deviceId,
        entityType: 'sync_recovery',
        entityId: shopId,
        action: 'recovery_bundle_imported',
        newValue: `${allResults.length} item(s) processed`,
      });

      return { importedItems: allResults.length, results: allResults };
    },
  );
}
