import { describe, expect, it } from 'vitest';
import { canAccessShop, getPermissionsForRole, hasPermission, PERMISSIONS } from './permissions.js';

describe('RBAC permission matrix', () => {
  it('limits cashiers strictly to selling, viewing products, and viewing own shift', () => {
    expect(getPermissionsForRole('cashier')).toEqual([
      'pos:sell',
      'products:read',
      'shift:read_own',
    ]);
    expect(hasPermission('cashier', 'products:write')).toBe(false);
    expect(hasPermission('cashier', 'stock:manage')).toBe(false);
    expect(hasPermission('cashier', 'sales:refund')).toBe(false);
    expect(hasPermission('cashier', 'reports:read')).toBe(false);
    expect(hasPermission('cashier', 'staff:manage')).toBe(false);
    expect(hasPermission('cashier', 'devices:manage')).toBe(false);
    expect(hasPermission('cashier', 'shop_settings:manage')).toBe(false);
    expect(hasPermission('cashier', 'shops:manage')).toBe(false);
  });

  it('grants managers shop operations but not organisation/multi-shop management', () => {
    expect(hasPermission('manager', 'pos:sell')).toBe(true);
    expect(hasPermission('manager', 'products:write')).toBe(true);
    expect(hasPermission('manager', 'stock:manage')).toBe(true);
    expect(hasPermission('manager', 'sales:refund')).toBe(true);
    expect(hasPermission('manager', 'reports:read')).toBe(true);
    expect(hasPermission('manager', 'staff:manage')).toBe(true);
    expect(hasPermission('manager', 'devices:manage')).toBe(true);
    expect(hasPermission('manager', 'shop_settings:manage')).toBe(true);
    expect(hasPermission('manager', 'shops:manage')).toBe(false);
    expect(hasPermission('manager', 'org:manage')).toBe(false);
  });

  it('grants owners every permission across shops', () => {
    for (const permission of PERMISSIONS) {
      expect(hasPermission('owner', permission)).toBe(true);
    }
    expect(canAccessShop({ role: 'owner', shopId: null }, 'shop-a')).toBe(true);
    expect(canAccessShop({ role: 'owner', shopId: 'shop-a' }, 'shop-b')).toBe(true);
  });

  it('restricts managers and cashiers to their assigned shop', () => {
    expect(canAccessShop({ role: 'manager', shopId: 'shop-a' }, 'shop-a')).toBe(true);
    expect(canAccessShop({ role: 'manager', shopId: 'shop-a' }, 'shop-b')).toBe(false);
    expect(canAccessShop({ role: 'cashier', shopId: 'shop-a' }, 'shop-b')).toBe(false);
  });
});
