import type { CustomerDto } from '@pos/shared';
import {
  CURRENT_OUTBOX_SCHEMA_VERSION,
  type LocalShiftRecord,
  type OutboxRecord,
  type PosLocalDb,
} from './posDb';

export async function hydrateLocalCustomers(
  db: PosLocalDb,
  shopId: string,
  customers: readonly CustomerDto[],
): Promise<void> {
  await db.transaction('rw', db.customers, async () => {
    await db.customers.where('shopId').equals(shopId).delete();
    if (customers.length > 0) {
      await db.customers.bulkPut([...customers]);
    }
  });
}

export async function getLocalCustomers(db: PosLocalDb, shopId: string): Promise<CustomerDto[]> {
  const rows = await db.customers.where('shopId').equals(shopId).toArray();
  return rows
    .filter((c) => c.status === 'active')
    .sort((a, b) => a.fullName.localeCompare(b.fullName));
}

export async function commitLocalShiftOpen(
  db: PosLocalDb,
  params: {
    shopId: string;
    userId: string;
    userName: string;
    deviceId: string | null;
    openingFloatMinor: number;
    notes: string | null;
  },
): Promise<{ shift: LocalShiftRecord; outboxEntry: OutboxRecord }> {
  const shiftId = crypto.randomUUID();
  const nowIso = new Date().toISOString();

  const shift: LocalShiftRecord = {
    id: shiftId,
    shopId: params.shopId,
    userId: params.userId,
    userName: params.userName,
    deviceId: params.deviceId,
    status: 'open',
    openingFloatMinor: params.openingFloatMinor,
    expectedCashMinor: params.openingFloatMinor,
    countedCashMinor: null,
    varianceMinor: null,
    cashSalesNetMinor: 0,
    salesCount: 0,
    notes: params.notes,
    openedAt: nowIso,
    closedAt: null,
    syncStatus: 'pending',
  };

  const outboxEntry: OutboxRecord = {
    id: crypto.randomUUID(),
    shopId: params.shopId,
    type: 'shift_open',
    schemaVersion: CURRENT_OUTBOX_SCHEMA_VERSION,
    status: 'pending',
    attempts: 0,
    lastError: null,
    createdAt: nowIso,
    payload: {
      id: shiftId,
      openingFloatMinor: params.openingFloatMinor,
      notes: params.notes,
      openedAt: nowIso,
    },
  };

  await db.transaction('rw', [db.shifts, db.outbox], async () => {
    await db.shifts.add(shift);
    await db.outbox.add(outboxEntry);
  });

  return { shift, outboxEntry };
}

export async function commitLocalShiftClose(
  db: PosLocalDb,
  params: {
    shift: LocalShiftRecord;
    countedCashMinor: number;
    notes: string | null;
  },
): Promise<{ shift: LocalShiftRecord; outboxEntry: OutboxRecord }> {
  const nowIso = new Date().toISOString();
  const varianceMinor = params.countedCashMinor - params.shift.expectedCashMinor;

  const updated: LocalShiftRecord = {
    ...params.shift,
    status: 'closed',
    countedCashMinor: params.countedCashMinor,
    varianceMinor,
    notes: params.notes ?? params.shift.notes,
    closedAt: nowIso,
    syncStatus: 'pending',
  };

  const outboxEntry: OutboxRecord = {
    id: crypto.randomUUID(),
    shopId: params.shift.shopId,
    type: 'shift_close',
    schemaVersion: CURRENT_OUTBOX_SCHEMA_VERSION,
    status: 'pending',
    attempts: 0,
    lastError: null,
    createdAt: nowIso,
    payload: {
      id: params.shift.id,
      countedCashMinor: params.countedCashMinor,
      notes: params.notes,
      closedAt: nowIso,
    },
  };

  await db.transaction('rw', [db.shifts, db.outbox], async () => {
    await db.shifts.put(updated);
    await db.outbox.add(outboxEntry);
  });

  return { shift: updated, outboxEntry };
}

export async function getLocalOpenShift(
  db: PosLocalDb,
  shopId: string,
  userId: string,
): Promise<LocalShiftRecord | null> {
  const rows = await db.shifts
    .where('shopId')
    .equals(shopId)
    .filter((s) => s.userId === userId && s.status === 'open')
    .toArray();
  return rows.sort((a, b) => b.openedAt.localeCompare(a.openedAt))[0] ?? null;
}
