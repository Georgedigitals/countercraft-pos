import { pbkdf2Sync, randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { OfflineCacheBundleDto } from '@pos/shared';
import { matchOfflineCashierPin } from './offline-auth';

function makeBundle(pin: string, expiresAtIso: string): OfflineCacheBundleDto {
  const salt = randomBytes(16).toString('hex');
  const iterations = 100_000;
  const hash = pbkdf2Sync(pin, Buffer.from(salt, 'hex'), iterations, 32, 'sha256').toString('hex');
  return {
    deviceId: '11111111-1111-4111-8111-111111111111',
    shopId: '22222222-2222-4222-8222-222222222222',
    offlineSessionMaxHours: 24,
    issuedAt: new Date().toISOString(),
    expiresAt: expiresAtIso,
    cashiers: [
      {
        userId: '33333333-3333-4333-8333-333333333333',
        fullName: 'Kofi Cashier',
        role: 'cashier',
        pinSalt: salt,
        pinVerifierHash: hash,
        iterations,
      },
    ],
  };
}

describe('offline hashed PIN verification', () => {
  it('accepts a valid PIN when within the offline session window', async () => {
    const future = new Date(Date.now() + 3_600_000).toISOString();
    const bundle = makeBundle('4829', future);

    expect(JSON.stringify(bundle)).not.toContain('4829');

    const result = await matchOfflineCashierPin('4829', bundle);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.cashier.fullName).toBe('Kofi Cashier');
    }
  });

  it('rejects an incorrect PIN', async () => {
    const future = new Date(Date.now() + 3_600_000).toISOString();
    const bundle = makeBundle('4829', future);
    const result = await matchOfflineCashierPin('9999', bundle);
    expect(result).toEqual({ ok: false, reason: 'invalid_pin' });
  });

  it('rejects an expired offline session window even with the right PIN', async () => {
    const past = new Date(Date.now() - 60_000).toISOString();
    const bundle = makeBundle('4829', past);
    const result = await matchOfflineCashierPin('4829', bundle);
    expect(result).toEqual({ ok: false, reason: 'expired' });
  });
});
