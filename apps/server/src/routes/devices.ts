import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { registerDeviceRequestSchema, updateDeviceRequestSchema } from '@pos/shared';
import type { AppDb } from '../db/client.js';
import { devices, refreshTokens } from '../db/schema.js';
import { generateSecureToken, hashSecret } from '../auth/crypto.js';
import { toDeviceDto } from '../auth/mappers.js';
import type { createAuthGuards } from '../auth/middleware.js';
import { recordAudit } from '../audit/logger.js';

export function registerDeviceRoutes(
  app: FastifyInstance,
  db: AppDb,
  guards: ReturnType<typeof createAuthGuards>,
) {
  app.get(
    '/api/shops/:shopId/devices',
    {
      preHandler: [
        guards.authenticate,
        guards.requirePermission('devices:manage'),
        guards.requireShopAccess,
      ],
    },
    async (request) => {
      const { shopId } = request.params as { shopId: string };
      const rows = await db
        .select()
        .from(devices)
        .where(
          and(eq(devices.shopId, shopId), eq(devices.organisationId, request.auth!.organisationId)),
        );
      return { devices: rows.map(toDeviceDto) };
    },
  );

  app.post(
    '/api/shops/:shopId/devices',
    {
      preHandler: [
        guards.authenticate,
        guards.requirePermission('devices:manage'),
        guards.requireShopAccess,
      ],
    },
    async (request, reply) => {
      const { shopId } = request.params as { shopId: string };
      const parsed = registerDeviceRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply
          .code(400)
          .send({ error: 'Validation failed', details: parsed.error.flatten() });
      }

      const code = parsed.data.deviceCode.toUpperCase();
      const existing = await db
        .select({ id: devices.id })
        .from(devices)
        .where(and(eq(devices.shopId, shopId), eq(devices.deviceCode, code)))
        .limit(1);

      if (existing.length > 0) {
        return reply.code(409).send({ error: 'Device code already exists in this shop' });
      }

      const rawSecret = generateSecureToken();
      const [created] = await db
        .insert(devices)
        .values({
          id: randomUUID(),
          organisationId: request.auth!.organisationId,
          shopId,
          deviceCode: code,
          name: parsed.data.name,
          deviceSecretHash: hashSecret(rawSecret),
          status: 'active',
          registeredByUserId: request.auth!.userId,
        })
        .returning();

      await recordAudit(db, {
        organisationId: request.auth!.organisationId,
        shopId,
        actorUserId: request.auth!.userId,
        deviceId: created!.id,
        entityType: 'device',
        entityId: created!.id,
        action: 'device_registered',
        newValue: `${created!.name} (${created!.deviceCode})`,
      });

      return reply.code(201).send({
        device: toDeviceDto(created!),
        deviceSecret: rawSecret,
      });
    },
  );

  app.patch(
    '/api/shops/:shopId/devices/:deviceId',
    {
      preHandler: [
        guards.authenticate,
        guards.requirePermission('devices:manage'),
        guards.requireShopAccess,
      ],
    },
    async (request, reply) => {
      const { shopId, deviceId } = request.params as { shopId: string; deviceId: string };
      const parsed = updateDeviceRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply
          .code(400)
          .send({ error: 'Validation failed', details: parsed.error.flatten() });
      }

      const isReactivating = parsed.data.status === 'active';
      const newRawSecret = isReactivating ? generateSecureToken() : undefined;

      const [updated] = await db
        .update(devices)
        .set({
          ...parsed.data,
          ...(newRawSecret ? { deviceSecretHash: hashSecret(newRawSecret) } : {}),
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(devices.id, deviceId),
            eq(devices.shopId, shopId),
            eq(devices.organisationId, request.auth!.organisationId),
          ),
        )
        .returning();

      if (!updated) {
        return reply.code(404).send({ error: 'Device not found' });
      }

      if (parsed.data.status === 'revoked') {
        await db
          .update(refreshTokens)
          .set({ revokedAt: new Date() })
          .where(eq(refreshTokens.deviceId, updated.id));

        await recordAudit(db, {
          organisationId: request.auth!.organisationId,
          shopId,
          actorUserId: request.auth!.userId,
          deviceId: updated.id,
          entityType: 'device',
          entityId: updated.id,
          action: 'device_revoked',
          fieldName: 'status',
          oldValue: 'active',
          newValue: 'revoked',
        });
      } else if (isReactivating) {
        await recordAudit(db, {
          organisationId: request.auth!.organisationId,
          shopId,
          actorUserId: request.auth!.userId,
          deviceId: updated.id,
          entityType: 'device',
          entityId: updated.id,
          action: 'device_reactivated',
          fieldName: 'status',
          oldValue: 'revoked',
          newValue: 'active',
        });
      }

      return {
        device: toDeviceDto(updated),
        ...(newRawSecret ? { deviceSecret: newRawSecret } : {}),
      };
    },
  );
}
