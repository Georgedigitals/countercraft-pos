import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { desc, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import {
  BILLING_PLANS,
  getBillingPlan,
  initializePaystackRequestSchema,
  PAID_PERIOD_DAYS,
  verifyPaystackRequestSchema,
  type BillingPaymentDto,
  type BillingPlanId,
  type BillingStatusDto,
  type BillingStatusResponse,
  type SubscriptionStatus,
} from '@pos/shared';
import type { AppDb } from '../db/client.js';
import {
  billingPayments,
  organisations,
  type BillingPaymentRow,
  type OrganisationRow,
} from '../db/schema.js';
import type { ServerEnv } from '../env.js';
import type { createAuthGuards } from '../auth/middleware.js';
import { recordAudit } from '../audit/logger.js';

export function computeBillingStatus(
  org: OrganisationRow,
  paystackSecretKey: string,
  nowMs: number = Date.now(),
): BillingStatusDto {
  const paystackConfigured = Boolean(paystackSecretKey && paystackSecretKey.trim().length > 0);
  const rawStatus = org.subscriptionStatus as SubscriptionStatus;

  const trialEndsMs = org.trialEndsAt ? org.trialEndsAt.getTime() : null;
  const periodEndMs = org.currentPeriodEnd ? org.currentPeriodEnd.getTime() : null;

  let subscriptionStatus: SubscriptionStatus = rawStatus;
  let daysRemaining: number | null = null;

  if (rawStatus === 'trial' && trialEndsMs !== null) {
    const diffMs = trialEndsMs - nowMs;
    if (diffMs <= 0) {
      subscriptionStatus = 'expired';
      daysRemaining = 0;
    } else {
      daysRemaining = Math.ceil(diffMs / 86_400_000);
    }
  } else if (rawStatus === 'active' && periodEndMs !== null) {
    const diffMs = periodEndMs - nowMs;
    if (diffMs <= 0) {
      subscriptionStatus = 'expired';
      daysRemaining = 0;
    } else {
      daysRemaining = Math.ceil(diffMs / 86_400_000);
    }
  }

  return {
    plan: org.plan,
    subscriptionStatus,
    trialEndsAt: org.trialEndsAt ? org.trialEndsAt.toISOString() : null,
    currentPeriodEnd: org.currentPeriodEnd ? org.currentPeriodEnd.toISOString() : null,
    daysRemaining,
    isAccessAllowed: subscriptionStatus !== 'expired',
    maxShops: org.maxShops,
    paystackConfigured,
  };
}

function toPaymentDto(row: BillingPaymentRow): BillingPaymentDto {
  return {
    id: row.id,
    reference: row.reference,
    plan: row.plan as BillingPlanId,
    amountKobo: row.amountKobo,
    currency: row.currency,
    status: row.status as 'pending' | 'success' | 'failed',
    channel: row.channel ?? null,
    paidAt: row.paidAt ? row.paidAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
  };
}

export async function activatePaidSubscription(
  db: AppDb,
  params: {
    reference: string;
    channel?: string | null;
    customerCode?: string | null;
    paidAt?: Date;
    actorUserId?: string;
  },
): Promise<{ ok: boolean; alreadyProcessed?: boolean; organisationId?: string; plan?: string }> {
  const [payment] = await db
    .select()
    .from(billingPayments)
    .where(eq(billingPayments.reference, params.reference))
    .limit(1);

  if (!payment) {
    return { ok: false };
  }

  if (payment.status === 'success') {
    return {
      ok: true,
      alreadyProcessed: true,
      organisationId: payment.organisationId,
      plan: payment.plan,
    };
  }

  const plan = getBillingPlan(payment.plan);
  const [org] = await db
    .select()
    .from(organisations)
    .where(eq(organisations.id, payment.organisationId))
    .limit(1);

  if (!org) return { ok: false };

  const now = new Date();
  const baseMs =
    org.currentPeriodEnd && org.currentPeriodEnd.getTime() > now.getTime()
      ? org.currentPeriodEnd.getTime()
      : now.getTime();
  const newPeriodEnd = new Date(baseMs + PAID_PERIOD_DAYS * 86_400_000);

  await db
    .update(billingPayments)
    .set({
      status: 'success',
      channel: params.channel ?? null,
      paidAt: params.paidAt ?? now,
    })
    .where(eq(billingPayments.id, payment.id));

  await db
    .update(organisations)
    .set({
      plan: plan.id,
      subscriptionStatus: 'active',
      currentPeriodEnd: newPeriodEnd,
      maxShops: plan.maxShops,
      ...(params.customerCode ? { paystackCustomerCode: params.customerCode } : {}),
      updatedAt: now,
    })
    .where(eq(organisations.id, org.id));

  if (params.actorUserId) {
    await recordAudit(db, {
      organisationId: org.id,
      shopId: null,
      actorUserId: params.actorUserId,
      entityType: 'billing',
      entityId: payment.id,
      action: 'subscription_paid',
      newValue: `${plan.id} (${payment.reference})`,
    });
  }

  return { ok: true, alreadyProcessed: false, organisationId: org.id, plan: plan.id };
}

export function verifyPaystackSignature(
  rawBody: string,
  signatureHeader: string | undefined,
  secretKey: string,
): boolean {
  if (!signatureHeader || !secretKey) return false;
  const computed = createHmac('sha512', secretKey).update(rawBody).digest('hex');
  const a = Buffer.from(computed, 'utf8');
  const b = Buffer.from(signatureHeader.trim().toLowerCase(), 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export function registerBillingRoutes(
  app: FastifyInstance,
  db: AppDb,
  env: ServerEnv,
  guards: ReturnType<typeof createAuthGuards>,
) {
  app.get('/api/billing/plans', async () => {
    return { plans: BILLING_PLANS };
  });

  app.get(
    '/api/billing/status',
    { preHandler: [guards.authenticate] },
    async (request, reply): Promise<BillingStatusResponse | void> => {
      const [org] = await db
        .select()
        .from(organisations)
        .where(eq(organisations.id, request.auth!.organisationId))
        .limit(1);

      if (!org) {
        return reply.code(404).send({ error: 'Organisation not found' });
      }

      const payments = await db
        .select()
        .from(billingPayments)
        .where(eq(billingPayments.organisationId, org.id))
        .orderBy(desc(billingPayments.createdAt))
        .limit(20);

      return {
        billing: computeBillingStatus(org, env.PAYSTACK_SECRET_KEY),
        plans: BILLING_PLANS,
        payments: payments.map(toPaymentDto),
      };
    },
  );

  app.post(
    '/api/billing/paystack/initialize',
    { preHandler: [guards.authenticate] },
    async (request, reply) => {
      if (request.auth!.role !== 'owner') {
        return reply
          .code(403)
          .send({ error: 'Only the organisation owner can manage subscription billing' });
      }
      if (!env.PAYSTACK_SECRET_KEY) {
        return reply.code(503).send({
          error:
            'Paystack is not configured on the server yet. Add PAYSTACK_SECRET_KEY in Render environment variables.',
        });
      }

      const parsed = initializePaystackRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply
          .code(400)
          .send({ error: 'Validation failed', details: parsed.error.flatten() });
      }

      const plan = getBillingPlan(parsed.data.plan);
      const email = request.auth!.email;
      if (!email) {
        return reply.code(400).send({ error: 'Owner account requires a valid email address' });
      }

      const reference = `CC-${Date.now()}-${randomUUID().slice(0, 8).toUpperCase()}`;
      const callbackUrl =
        parsed.data.callbackUrl ||
        (env.APP_PUBLIC_URL ? `${env.APP_PUBLIC_URL.replace(/\/$/, '')}/` : undefined);

      await db.insert(billingPayments).values({
        id: randomUUID(),
        organisationId: request.auth!.organisationId,
        reference,
        plan: plan.id,
        amountKobo: plan.amountKobo,
        currency: plan.currency,
        status: 'pending',
      });

      const paystackRes = await fetch('https://api.paystack.co/transaction/initialize', {
        method: 'POST',
        headers: {
          authorization: `Bearer ${env.PAYSTACK_SECRET_KEY}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          email,
          amount: plan.amountKobo,
          currency: plan.currency,
          reference,
          ...(callbackUrl ? { callback_url: callbackUrl } : {}),
          metadata: {
            organisationId: request.auth!.organisationId,
            plan: plan.id,
            ownerUserId: request.auth!.userId,
          },
        }),
      });

      const data = (await paystackRes.json().catch(() => ({}))) as {
        status?: boolean;
        message?: string;
        data?: { authorization_url?: string; access_code?: string; reference?: string };
      };

      if (!paystackRes.ok || !data.status || !data.data?.authorization_url) {
        await db
          .update(billingPayments)
          .set({ status: 'failed' })
          .where(eq(billingPayments.reference, reference));
        return reply.code(502).send({
          error: data.message ?? 'Could not initialize Paystack checkout session',
        });
      }

      return {
        authorizationUrl: data.data.authorization_url,
        accessCode: data.data.access_code ?? '',
        reference: data.data.reference ?? reference,
      };
    },
  );

  app.post(
    '/api/billing/paystack/verify',
    { preHandler: [guards.authenticate] },
    async (request, reply) => {
      if (request.auth!.role !== 'owner') {
        return reply
          .code(403)
          .send({ error: 'Only the organisation owner can verify subscription payments' });
      }
      if (!env.PAYSTACK_SECRET_KEY) {
        return reply.code(503).send({ error: 'Paystack is not configured on this server' });
      }

      const parsed = verifyPaystackRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply
          .code(400)
          .send({ error: 'Validation failed', details: parsed.error.flatten() });
      }

      const { reference } = parsed.data;
      const [localPayment] = await db
        .select()
        .from(billingPayments)
        .where(eq(billingPayments.reference, reference))
        .limit(1);

      if (!localPayment || localPayment.organisationId !== request.auth!.organisationId) {
        return reply.code(404).send({ error: 'Payment reference not found for this account' });
      }

      const verifyRes = await fetch(
        `https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`,
        {
          headers: { authorization: `Bearer ${env.PAYSTACK_SECRET_KEY}` },
        },
      );

      const data = (await verifyRes.json().catch(() => ({}))) as {
        status?: boolean;
        message?: string;
        data?: {
          status?: string;
          amount?: number;
          channel?: string;
          paid_at?: string;
          customer?: { customer_code?: string };
        };
      };

      if (!verifyRes.ok || !data.status || data.data?.status !== 'success') {
        return reply.code(400).send({
          error: data.message ?? 'Payment has not been completed yet',
          paymentStatus: data.data?.status ?? 'pending',
        });
      }

      if (typeof data.data.amount === 'number' && data.data.amount < localPayment.amountKobo) {
        return reply.code(400).send({ error: 'Paid amount does not match selected plan price' });
      }

      await activatePaidSubscription(db, {
        reference,
        channel: data.data.channel ?? null,
        customerCode: data.data.customer?.customer_code ?? null,
        paidAt: data.data.paid_at ? new Date(data.data.paid_at) : new Date(),
        actorUserId: request.auth!.userId,
      });

      const [updatedOrg] = await db
        .select()
        .from(organisations)
        .where(eq(organisations.id, request.auth!.organisationId))
        .limit(1);

      return {
        verified: true,
        billing: updatedOrg
          ? computeBillingStatus(updatedOrg, env.PAYSTACK_SECRET_KEY)
          : undefined,
      };
    },
  );

  // Scoped webhook route using raw body string for exact HMAC-SHA512 signature verification
  app.register(async (webhookApp) => {
    webhookApp.addContentTypeParser(
      'application/json',
      { parseAs: 'string' },
      (_req, body, done) => {
        done(null, body);
      },
    );

    webhookApp.post('/api/billing/paystack/webhook', async (request, reply) => {
      const rawBody = typeof request.body === 'string' ? request.body : JSON.stringify(request.body);
      const signature = request.headers['x-paystack-signature'] as string | undefined;

      if (!verifyPaystackSignature(rawBody, signature, env.PAYSTACK_SECRET_KEY)) {
        return reply.code(401).send({ error: 'Invalid Paystack webhook signature' });
      }

      let event: {
        event?: string;
        data?: {
          reference?: string;
          status?: string;
          channel?: string;
          paid_at?: string;
          customer?: { customer_code?: string };
        };
      };
      try {
        event = JSON.parse(rawBody);
      } catch {
        return reply.code(400).send({ error: 'Invalid JSON payload' });
      }

      if (event.event === 'charge.success' && event.data?.reference) {
        await activatePaidSubscription(db, {
          reference: event.data.reference,
          channel: event.data.channel ?? null,
          customerCode: event.data.customer?.customer_code ?? null,
          paidAt: event.data.paid_at ? new Date(event.data.paid_at) : new Date(),
        });
      }

      return reply.code(200).send({ received: true });
    });
  });
}
