import type {
  OfflineCacheBundleDto,
  OfflineCashierCredentialEntry,
  ShopSettingsDto,
} from '@pos/shared';

const DEVICE_STORAGE_KEY = 'pos.registeredDevice.v1';
const OFFLINE_BUNDLE_KEY = 'pos.offlineCashierBundle.v1';
const OFFLINE_SHOP_KEY = 'pos.cachedShopSettings.v1';

export interface LocalRegisteredDevice {
  deviceId: string;
  deviceSecret: string;
  deviceCode: string;
  deviceName: string;
  shopId: string;
}

export function loadRegisteredDevice(): LocalRegisteredDevice | null {
  try {
    const raw = localStorage.getItem(DEVICE_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as LocalRegisteredDevice) : null;
  } catch {
    return null;
  }
}

export function saveRegisteredDevice(device: LocalRegisteredDevice): void {
  localStorage.setItem(DEVICE_STORAGE_KEY, JSON.stringify(device));
}

export function clearRegisteredDevice(): void {
  localStorage.removeItem(DEVICE_STORAGE_KEY);
  localStorage.removeItem(OFFLINE_BUNDLE_KEY);
}

export function saveOfflineBundle(bundle: OfflineCacheBundleDto, shop?: ShopSettingsDto): void {
  localStorage.setItem(OFFLINE_BUNDLE_KEY, JSON.stringify(bundle));
  if (shop) {
    localStorage.setItem(OFFLINE_SHOP_KEY, JSON.stringify(shop));
  }
}

export function loadOfflineBundle(): OfflineCacheBundleDto | null {
  try {
    const raw = localStorage.getItem(OFFLINE_BUNDLE_KEY);
    return raw ? (JSON.parse(raw) as OfflineCacheBundleDto) : null;
  } catch {
    return null;
  }
}

export function loadCachedShop(): ShopSettingsDto | null {
  try {
    const raw = localStorage.getItem(OFFLINE_SHOP_KEY);
    return raw ? (JSON.parse(raw) as ShopSettingsDto) : null;
  } catch {
    return null;
  }
}

function hexToBytes(hex: string): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(new ArrayBuffer(hex.length / 2));
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/**
 * Verifies a cashier PIN offline using WebCrypto PBKDF2-SHA256 against
 * salted verifier hashes. Plain-text PINs are never persisted.
 */
export async function verifyOfflinePinAgainstEntry(
  pin: string,
  entry: OfflineCashierCredentialEntry,
): Promise<boolean> {
  const encoder = new TextEncoder();
  const baseKey = await globalThis.crypto.subtle.importKey(
    'raw',
    encoder.encode(pin),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  const derivedBits = await globalThis.crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: hexToBytes(entry.pinSalt),
      iterations: entry.iterations,
      hash: 'SHA-256',
    },
    baseKey,
    256,
  );
  const derivedHex = bytesToHex(new Uint8Array(derivedBits));
  return derivedHex === entry.pinVerifierHash;
}

export async function matchOfflineCashierPin(
  pin: string,
  bundle: OfflineCacheBundleDto,
  nowMs = Date.now(),
): Promise<
  | { ok: true; cashier: OfflineCashierCredentialEntry }
  | { ok: false; reason: 'expired' | 'invalid_pin' }
> {
  if (new Date(bundle.expiresAt).getTime() <= nowMs) {
    return { ok: false, reason: 'expired' };
  }
  for (const cashier of bundle.cashiers) {
    const matches = await verifyOfflinePinAgainstEntry(pin, cashier);
    if (matches) {
      return { ok: true, cashier };
    }
  }
  return { ok: false, reason: 'invalid_pin' };
}
