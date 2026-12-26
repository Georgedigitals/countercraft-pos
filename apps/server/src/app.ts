import { sql } from 'drizzle-orm';
import Fastify, { type FastifyInstance } from 'fastify';
import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import { healthResponseSchema, type HealthResponse } from '@pos/shared';
import type { AppDb } from './db/client.js';
import type { ServerEnv } from './env.js';
import { createAuthGuards } from './auth/middleware.js';
import { registerAuthRoutes } from './routes/auth.js';
import { registerShopRoutes } from './routes/shops.js';
import { registerStaffRoutes } from './routes/staff.js';
import { registerDeviceRoutes } from './routes/devices.js';
import { registerCatalogueRoutes } from './routes/catalogue.js';
import { registerSalesRoutes } from './routes/sales.js';
import { registerSyncRoutes } from './routes/sync.js';
import { registerMultiDeviceRoutes } from './routes/multidevice.js';
import { registerCorrectionRoutes } from './routes/corrections.js';
import { registerCustomerRoutes } from './routes/customers.js';
import { registerReportRoutes } from './routes/reports.js';
import { registerSafetyRoutes } from './routes/safety.js';
import { registerPurchasingRoutes } from './routes/purchasing.js';
import { registerBillingRoutes } from './routes/billing.js';

export function buildServer(env: ServerEnv, db: AppDb): FastifyInstance {
  const app = Fastify({
    logger:
      env.NODE_ENV === 'test'
        ? false
        : {
            level: env.NODE_ENV === 'production' ? 'info' : 'debug',
            redact: ['req.headers.authorization', 'req.headers["x-device-secret"]'],
          },
    trustProxy: env.NODE_ENV === 'production',
  });

  const allowedOrigins = env.CORS_ORIGIN.split(',')
    .map((o) => o.trim())
    .filter(Boolean);

  app.register(cookie);

  app.register(helmet, {
    contentSecurityPolicy: false, // Managed at reverse proxy / PWA manifest compatibility
    frameguard: { action: 'deny' },
    hsts: env.NODE_ENV === 'production' ? { maxAge: 31536000, includeSubDomains: true } : false,
  });

  app.register(cors, {
    origin: (origin, cb) => {
      if (!origin || allowedOrigins.includes(origin)) {
        cb(null, true);
        return;
      }
      cb(new Error('Origin not allowed by CORS'), false);
    },
    credentials: true,
  });

  app.register(rateLimit, {
    max: env.NODE_ENV === 'test' ? 1000 : 120,
    timeWindow: '1 minute',
  });

  app.setErrorHandler((error, request, reply) => {
    request.log.error({ err: error, url: request.url, method: request.method }, 'Unhandled error');
    const statusCode =
      typeof (error as { statusCode?: number }).statusCode === 'number'
        ? (error as { statusCode: number }).statusCode
        : 500;
    const message =
      env.NODE_ENV === 'production' && statusCode >= 500
        ? 'Internal server error'
        : error instanceof Error
          ? error.message
          : 'Unexpected error';
    return reply.code(statusCode).send({ error: message });
  });

  app.get('/health', async (): Promise<HealthResponse> => {
    const payload: HealthResponse = {
      status: 'ok',
      service: 'pos-inventory-server',
      timestamp: new Date().toISOString(),
    };
    return healthResponseSchema.parse(payload);
  });

  app.get('/ready', async (_request, reply) => {
    try {
      await db.execute(sql`SELECT 1`);
      return { status: 'ready', timestamp: new Date().toISOString() };
    } catch {
      return reply.code(503).send({ status: 'not_ready' });
    }
  });

  const guards = createAuthGuards(db, env);
  registerAuthRoutes(app, db, env, guards);
  registerShopRoutes(app, db, guards);
  registerStaffRoutes(app, db, guards);
  registerDeviceRoutes(app, db, guards);
  registerCatalogueRoutes(app, db, guards);
  registerSalesRoutes(app, db, guards);
  registerSyncRoutes(app, db, guards);
  registerMultiDeviceRoutes(app, db, env, guards);
  registerCorrectionRoutes(app, db, guards);
  registerCustomerRoutes(app, db, guards);
  registerReportRoutes(app, db, guards);
  registerSafetyRoutes(app, db, guards);
  registerPurchasingRoutes(app, db, guards);
  registerBillingRoutes(app, db, env, guards);

  return app;
}
