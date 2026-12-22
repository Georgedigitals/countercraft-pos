import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { createStaffRequestSchema, updateStaffRequestSchema } from '@pos/shared';
import type { AppDb } from '../db/client.js';
import { users } from '../db/schema.js';
import { deriveOfflinePinVerifier, hashSecret } from '../auth/crypto.js';
import { toStaffDto } from '../auth/mappers.js';
import type { createAuthGuards } from '../auth/middleware.js';
import { recordAudit } from '../audit/logger.js';

export function registerStaffRoutes(
  app: FastifyInstance,
  db: AppDb,
  guards: ReturnType<typeof createAuthGuards>,
) {
  app.get(
    '/api/shops/:shopId/staff',
    {
      preHandler: [
        guards.authenticate,
        guards.requirePermission('staff:manage'),
        guards.requireShopAccess,
      ],
    },
    async (request) => {
      const { shopId } = request.params as { shopId: string };
      const rows = await db
        .select()
        .from(users)
        .where(
          and(eq(users.shopId, shopId), eq(users.organisationId, request.auth!.organisationId)),
        );
      return { staff: rows.map(toStaffDto) };
    },
  );

  app.post(
    '/api/shops/:shopId/staff',
    {
      preHandler: [
        guards.authenticate,
        guards.requirePermission('staff:manage'),
        guards.requireShopAccess,
      ],
    },
    async (request, reply) => {
      const { shopId } = request.params as { shopId: string };
      const parsed = createStaffRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply
          .code(400)
          .send({ error: 'Validation failed', details: parsed.error.flatten() });
      }

      const data = parsed.data;
      if (data.role === 'manager' && request.auth!.role !== 'owner') {
        return reply.code(403).send({ error: 'Only owners may create manager accounts' });
      }

      if (data.email) {
        const existingEmail = await db
          .select({ id: users.id })
          .from(users)
          .where(eq(users.email, data.email.toLowerCase()))
          .limit(1);
        if (existingEmail.length > 0) {
          return reply.code(409).send({ error: 'An account with this email already exists' });
        }
      }

      const offlinePin = data.pin ? deriveOfflinePinVerifier(data.pin) : null;

      const [created] = await db
        .insert(users)
        .values({
          id: randomUUID(),
          organisationId: request.auth!.organisationId,
          shopId,
          role: data.role,
          fullName: data.fullName,
          email: data.email ? data.email.toLowerCase() : null,
          passwordHash: data.password ? hashSecret(data.password) : null,
          pinHash: data.pin ? hashSecret(data.pin) : null,
          offlinePinSalt: offlinePin?.salt ?? null,
          offlinePinVerifierHash: offlinePin?.verifierHash ?? null,
          status: 'active',
        })
        .returning();

      await recordAudit(db, {
        organisationId: request.auth!.organisationId,
        shopId,
        actorUserId: request.auth!.userId,
        deviceId: request.auth!.deviceId,
        entityType: 'staff',
        entityId: created!.id,
        action: 'staff_created',
        fieldName: 'role',
        newValue: `${created!.fullName} (${created!.role})`,
      });

      return reply.code(201).send({ staffMember: toStaffDto(created!) });
    },
  );

  app.patch(
    '/api/shops/:shopId/staff/:userId',
    {
      preHandler: [
        guards.authenticate,
        guards.requirePermission('staff:manage'),
        guards.requireShopAccess,
      ],
    },
    async (request, reply) => {
      const { shopId, userId } = request.params as { shopId: string; userId: string };
      const parsed = updateStaffRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply
          .code(400)
          .send({ error: 'Validation failed', details: parsed.error.flatten() });
      }

      const [target] = await db
        .select()
        .from(users)
        .where(
          and(
            eq(users.id, userId),
            eq(users.shopId, shopId),
            eq(users.organisationId, request.auth!.organisationId),
          ),
        )
        .limit(1);

      if (!target) {
        return reply.code(404).send({ error: 'Staff member not found' });
      }

      if (
        target.role === 'owner' ||
        (target.role === 'manager' && request.auth!.role !== 'owner')
      ) {
        return reply.code(403).send({ error: 'Forbidden: cannot modify this account role' });
      }

      const updates: Partial<typeof users.$inferInsert> = {
        updatedAt: new Date(),
      };
      if (parsed.data.fullName !== undefined) updates.fullName = parsed.data.fullName;
      if (parsed.data.status !== undefined) updates.status = parsed.data.status;
      if (parsed.data.password !== undefined) {
        updates.passwordHash = hashSecret(parsed.data.password);
        updates.failedLoginAttempts = 0;
        updates.lockedUntil = null;
      }
      if (parsed.data.pin !== undefined) {
        const offlinePin = deriveOfflinePinVerifier(parsed.data.pin);
        updates.pinHash = hashSecret(parsed.data.pin);
        updates.offlinePinSalt = offlinePin.salt;
        updates.offlinePinVerifierHash = offlinePin.verifierHash;
        updates.failedLoginAttempts = 0;
        updates.lockedUntil = null;
      }

      const [updated] = await db
        .update(users)
        .set(updates)
        .where(eq(users.id, target.id))
        .returning();

      if (parsed.data.status !== undefined && parsed.data.status !== target.status) {
        await recordAudit(db, {
          organisationId: request.auth!.organisationId,
          shopId,
          actorUserId: request.auth!.userId,
          deviceId: request.auth!.deviceId,
          entityType: 'staff',
          entityId: updated!.id,
          action: 'staff_status_changed',
          fieldName: 'status',
          oldValue: target.status,
          newValue: parsed.data.status,
        });
      }

      return { staffMember: toStaffDto(updated!) };
    },
  );
}
