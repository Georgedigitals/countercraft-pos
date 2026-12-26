import { z } from 'zod';
import { currencyCodeSchema } from './schemas.js';

export const TRIAL_DAYS = 21;
export const PAID_PERIOD_DAYS = 30;

export const BILLING_PLAN_IDS = ['starter', 'growth', 'business'] as const;
export type BillingPlanId = (typeof BILLING_PLAN_IDS)[number];
export type SubscriptionStatus = 'trial' | 'active' | 'expired';

export interface BillingPlanDto {
  id: BillingPlanId;
  name: string;
  tagline: string;
  amountKobo: number;
  amountNgn: number;
  currency: 'NGN';
  intervalLabel: string;
  maxShops: number;
  features: readonly string[];
  highlighted?: boolean;
}

export const BILLING_PLANS: readonly BillingPlanDto[] = [
  {
    id: 'starter',
    name: 'Starter',
    tagline: 'Perfect for a single retail shop or pharmacy.',
    amountKobo: 15_000_00,
    amountNgn: 15_000,
    currency: 'NGN',
    intervalLabel: '/month',
    maxShops: 1,
    features: [
      '1 shop branch with unlimited products',
      'Offline-first checkout & IndexedDB sync',
      '58mm / 80mm receipts & barcode labels',
      'Daily, weekly, monthly & yearly reports',
    ],
  },
  {
    id: 'growth',
    name: 'Growth',
    tagline: 'Built for growing multi-branch businesses.',
    amountKobo: 35_000_00,
    amountNgn: 35_000,
    currency: 'NGN',
    intervalLabel: '/month',
    maxShops: 5,
    highlighted: true,
    features: [
      'Up to 5 shop branches + Owner HQ dashboard',
      'Stock transfers between branches',
      'Suppliers, purchase orders & expiry tracking',
      'WhatsApp EOD summaries & accounting CSVs',
    ],
  },
  {
    id: 'business',
    name: 'Business',
    tagline: 'Unlimited branches for retail chains.',
    amountKobo: 75_000_00,
    amountNgn: 75_000,
    currency: 'NGN',
    intervalLabel: '/month',
    maxShops: 999,
    features: [
      'Unlimited branches & registered terminals',
      'Full Owner / Manager / Cashier RBAC & audit log',
      'Fractional weight (kg / litre) pricing',
      'Priority onboarding & WhatsApp support',
    ],
  },
];

export function getBillingPlan(id: string): BillingPlanDto {
  return BILLING_PLANS.find((p) => p.id === id) ?? BILLING_PLANS[0]!;
}

export const registerTrialRequestSchema = z.object({
  organisationName: z.string().trim().min(2).max(120),
  shopName: z.string().trim().min(2).max(120),
  businessType: z.string().trim().min(2).max(80).default('General Retail'),
  brandName: z.string().trim().min(2).max(120).optional(),
  currency: currencyCodeSchema.default('NGN'),
  ownerName: z.string().trim().min(2).max(120),
  ownerEmail: z.string().trim().email().max(180),
  ownerPassword: z.string().min(8, 'Password must be at least 8 characters').max(128),
});

export type RegisterTrialRequest = z.infer<typeof registerTrialRequestSchema>;

export const initializePaystackRequestSchema = z.object({
  plan: z.enum(BILLING_PLAN_IDS),
  callbackUrl: z.string().url().optional(),
});

export const verifyPaystackRequestSchema = z.object({
  reference: z.string().trim().min(6).max(120),
});

export interface BillingPaymentDto {
  id: string;
  reference: string;
  plan: BillingPlanId;
  amountKobo: number;
  currency: string;
  status: 'pending' | 'success' | 'failed';
  channel: string | null;
  paidAt: string | null;
  createdAt: string;
}

export interface BillingStatusDto {
  plan: string;
  subscriptionStatus: SubscriptionStatus;
  trialEndsAt: string | null;
  currentPeriodEnd: string | null;
  daysRemaining: number | null;
  isAccessAllowed: boolean;
  maxShops: number;
  paystackConfigured: boolean;
}

export interface BillingStatusResponse {
  billing: BillingStatusDto;
  plans: readonly BillingPlanDto[];
  payments: BillingPaymentDto[];
}
