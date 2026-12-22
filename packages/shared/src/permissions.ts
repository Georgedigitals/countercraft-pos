export const ROLES = ['owner', 'manager', 'cashier'] as const;
export type Role = (typeof ROLES)[number];

export const PERMISSIONS = [
  'pos:sell',
  'products:read',
  'shift:read_own',
  'products:write',
  'stock:manage',
  'sales:discount',
  'sales:refund',
  'reports:read',
  'staff:manage',
  'devices:manage',
  'shop_settings:manage',
  'shops:manage',
  'org:manage',
] as const;

export type Permission = (typeof PERMISSIONS)[number];

const CASHIER_PERMISSIONS: readonly Permission[] = ['pos:sell', 'products:read', 'shift:read_own'];

const MANAGER_PERMISSIONS: readonly Permission[] = [
  ...CASHIER_PERMISSIONS,
  'products:write',
  'stock:manage',
  'sales:discount',
  'sales:refund',
  'reports:read',
  'staff:manage',
  'devices:manage',
  'shop_settings:manage',
];

const OWNER_PERMISSIONS: readonly Permission[] = [
  ...MANAGER_PERMISSIONS,
  'shops:manage',
  'org:manage',
];

export const ROLE_PERMISSIONS: Record<Role, readonly Permission[]> = {
  cashier: CASHIER_PERMISSIONS,
  manager: MANAGER_PERMISSIONS,
  owner: OWNER_PERMISSIONS,
};

export function getPermissionsForRole(role: Role): readonly Permission[] {
  return ROLE_PERMISSIONS[role];
}

export function hasPermission(role: Role, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role].includes(permission);
}

export function canAccessShop(
  actor: { role: Role; shopId: string | null },
  targetShopId: string,
): boolean {
  if (actor.role === 'owner') {
    return true;
  }
  return actor.shopId === targetShopId;
}
