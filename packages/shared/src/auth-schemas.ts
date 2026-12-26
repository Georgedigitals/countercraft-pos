import { z } from 'zod';
import { ROLES, type Permission, type Role } from './permissions.js';
import { currencyCodeSchema, taxModeSchema, uuidSchema } from './schemas.js';
import type { BillingStatusDto } from './billing-schemas.js';

export const roleSchema = z.enum(ROLES);
export const recordStatusSchema = z.enum(['active', 'inactive']);
export const deviceStatusSchema = z.enum(['active', 'revoked']);

export const hexColorSchema = z
  .string()
  .regex(/^#[0-9A-Fa-f]{6}$/, 'Must be a 6-digit hex colour such as #1E4D3B');

export const pinSchema = z.string().regex(/^\d{4,6}$/, 'PIN must be 4 to 6 numeric digits');

export const setupRequestSchema = z.object({
  organisationName: z.string().trim().min(2).max(120),
  shopName: z.string().trim().min(2).max(120),
  businessType: z.string().trim().min(2).max(80).default('General Retail'),
  brandName: z.string().trim().min(2).max(120).optional(),
  currency: currencyCodeSchema.default('USD'),
  ownerName: z.string().trim().min(2).max(120),
  ownerEmail: z.string().trim().email().max(180),
  ownerPassword: z.string().min(8, 'Password must be at least 8 characters').max(128),
});

export const emailLoginRequestSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(1),
});

export const pinLoginRequestSchema = z.object({
  deviceId: uuidSchema,
  deviceSecret: z.string().min(16),
  pin: pinSchema,
});

export const refreshTokenRequestSchema = z.object({
  refreshToken: z.string().min(20),
});

export const createShopRequestSchema = z.object({
  name: z.string().trim().min(2).max(120),
  businessType: z.string().trim().min(2).max(80).default('General Retail'),
  brandName: z.string().trim().min(2).max(120).optional(),
  brandPrimaryColor: hexColorSchema.default('#1E4D3B'),
  address: z.string().trim().max(300).default(''),
  phone: z.string().trim().max(40).default(''),
  currency: currencyCodeSchema.default('USD'),
});

export const updateShopSettingsRequestSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  businessType: z.string().trim().min(2).max(80).optional(),
  brandName: z.string().trim().min(2).max(120).optional(),
  brandPrimaryColor: hexColorSchema.optional(),
  address: z.string().trim().max(300).optional(),
  phone: z.string().trim().max(40).optional(),
  currency: currencyCodeSchema.optional(),
  taxMode: taxModeSchema.optional(),
  defaultTaxRateBps: z.number().int().min(0).max(50_000).optional(),
  allowPerProductTaxRates: z.boolean().optional(),
  receiptHeader: z.string().trim().max(300).optional(),
  receiptFooter: z.string().trim().max(300).optional(),
  logoUrl: z.string().trim().max(250_000).nullable().optional(),
  lowStockDefaultThreshold: z.number().int().min(0).max(100_000).optional(),
  allowOverselling: z.boolean().optional(),
  offlineSessionMaxHours: z.number().int().min(1).max(720).optional(),
  dataRetentionDays: z.number().int().min(30).max(3650).optional(),
});

export const createStaffRequestSchema = z
  .object({
    fullName: z.string().trim().min(2).max(120),
    role: z.enum(['manager', 'cashier']),
    email: z.string().trim().email().max(180).optional(),
    password: z.string().min(8).max(128).optional(),
    pin: pinSchema.optional(),
  })
  .superRefine((val, ctx) => {
    if (val.role === 'manager') {
      if (!val.email) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['email'],
          message: 'Managers require an email address',
        });
      }
      if (!val.password) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['password'],
          message: 'Managers require a password (min 8 characters)',
        });
      }
    }
    if (val.role === 'cashier' && !val.pin) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['pin'],
        message: 'Cashiers require a 4 to 6 digit PIN',
      });
    }
  });

export const updateStaffRequestSchema = z.object({
  fullName: z.string().trim().min(2).max(120).optional(),
  status: recordStatusSchema.optional(),
  pin: pinSchema.optional(),
  password: z.string().min(8).max(128).optional(),
});

export const registerDeviceRequestSchema = z.object({
  name: z.string().trim().min(2).max(100),
  deviceCode: z
    .string()
    .trim()
    .min(2)
    .max(24)
    .regex(/^[A-Za-z0-9_-]+$/, 'Device code may only contain letters, numbers, - and _'),
});

export const updateDeviceRequestSchema = z.object({
  name: z.string().trim().min(2).max(100).optional(),
  status: deviceStatusSchema.optional(),
});

export interface ShopSettingsDto {
  id: string;
  organisationId: string;
  name: string;
  businessType: string;
  brandName: string;
  brandPrimaryColor: string;
  address: string;
  phone: string;
  currency: z.infer<typeof currencyCodeSchema>;
  taxMode: z.infer<typeof taxModeSchema>;
  defaultTaxRateBps: number;
  allowPerProductTaxRates: boolean;
  receiptHeader: string;
  receiptFooter: string;
  logoUrl: string | null;
  lowStockDefaultThreshold: number;
  allowOverselling: boolean;
  offlineSessionMaxHours: number;
  dataRetentionDays: number;
  status: 'active' | 'inactive';
}

export interface AuthUserDto {
  id: string;
  organisationId: string;
  shopId: string | null;
  role: Role;
  fullName: string;
  email: string | null;
  status: 'active' | 'inactive';
  permissions: readonly Permission[];
}

export interface AuthSessionResponse {
  accessToken: string;
  refreshToken: string;
  expiresInSeconds: number;
  user: AuthUserDto;
  shops: ShopSettingsDto[];
  billing?: BillingStatusDto;
}

export interface StaffMemberDto {
  id: string;
  shopId: string | null;
  role: Role;
  fullName: string;
  email: string | null;
  hasPin: boolean;
  status: 'active' | 'inactive';
  lockedUntil: string | null;
  createdAt: string;
}

export interface RegisteredDeviceDto {
  id: string;
  shopId: string;
  deviceCode: string;
  name: string;
  status: 'active' | 'revoked';
  lastSeenAt: string | null;
  createdAt: string;
}

export interface OfflineCashierCredentialEntry {
  userId: string;
  fullName: string;
  role: 'cashier';
  pinSalt: string;
  pinVerifierHash: string;
  iterations: number;
}

export interface OfflineCacheBundleDto {
  deviceId: string;
  shopId: string;
  offlineSessionMaxHours: number;
  issuedAt: string;
  expiresAt: string;
  cashiers: OfflineCashierCredentialEntry[];
}
