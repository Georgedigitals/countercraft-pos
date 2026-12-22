import {
  getPermissionsForRole,
  type AuthUserDto,
  type CurrencyCode,
  type RegisteredDeviceDto,
  type Role,
  type ShopSettingsDto,
  type StaffMemberDto,
  type TaxMode,
} from '@pos/shared';
import type { DeviceRow, ShopRow, UserRow } from '../db/schema.js';

export function toShopDto(row: ShopRow): ShopSettingsDto {
  return {
    id: row.id,
    organisationId: row.organisationId,
    name: row.name,
    businessType: row.businessType,
    brandName: row.brandName,
    brandPrimaryColor: row.brandPrimaryColor,
    address: row.address,
    phone: row.phone,
    currency: row.currency as CurrencyCode,
    taxMode: row.taxMode as TaxMode,
    defaultTaxRateBps: row.defaultTaxRateBps,
    allowPerProductTaxRates: row.allowPerProductTaxRates,
    receiptHeader: row.receiptHeader,
    receiptFooter: row.receiptFooter,
    logoUrl: row.logoUrl ?? null,
    lowStockDefaultThreshold: row.lowStockDefaultThreshold,
    allowOverselling: row.allowOverselling,
    offlineSessionMaxHours: row.offlineSessionMaxHours,
    dataRetentionDays: row.dataRetentionDays,
    status: row.status as 'active' | 'inactive',
  };
}

export function toAuthUserDto(row: UserRow): AuthUserDto {
  const role = row.role as Role;
  return {
    id: row.id,
    organisationId: row.organisationId,
    shopId: row.shopId ?? null,
    role,
    fullName: row.fullName,
    email: row.email ?? null,
    status: row.status as 'active' | 'inactive',
    permissions: getPermissionsForRole(role),
  };
}

export function toStaffDto(row: UserRow): StaffMemberDto {
  return {
    id: row.id,
    shopId: row.shopId ?? null,
    role: row.role as Role,
    fullName: row.fullName,
    email: row.email ?? null,
    hasPin: Boolean(row.pinHash),
    status: row.status as 'active' | 'inactive',
    lockedUntil: row.lockedUntil ? row.lockedUntil.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
  };
}

export function toDeviceDto(row: DeviceRow): RegisteredDeviceDto {
  return {
    id: row.id,
    shopId: row.shopId,
    deviceCode: row.deviceCode,
    name: row.name,
    status: row.status as 'active' | 'revoked',
    lastSeenAt: row.lastSeenAt ? row.lastSeenAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
  };
}
