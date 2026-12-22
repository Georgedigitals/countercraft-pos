import { useMemo, useState } from 'react';
import { Banknote, CheckCircle2, CreditCard, Plus, Smartphone, Trash2 } from 'lucide-react';
import {
  calculatePaymentSummary,
  formatMoney,
  parseMajorToMinor,
  type CurrencyCode,
  type PaymentMethod,
} from '@pos/shared';
import { Button, Input, Modal, NumericKeypad, Toast } from './ui';

export interface PaymentLegDraft {
  id: string;
  method: PaymentMethod;
  amountMinor: number;
  reference: string | null;
}

export interface CheckoutModalProps {
  open: boolean;
  onClose: () => void;
  grandTotalMinor: number;
  currency: CurrencyCode;
  submitting: boolean;
  error: string | null;
  onComplete: (payments: PaymentLegDraft[]) => Promise<void>;
}

export function CheckoutModal({
  open,
  onClose,
  grandTotalMinor,
  currency,
  submitting,
  error,
  onComplete,
}: CheckoutModalProps) {
  const [method, setMethod] = useState<PaymentMethod>('cash');
  const [amountInput, setAmountInput] = useState('');
  const [reference, setReference] = useState('');
  const [legs, setLegs] = useState<PaymentLegDraft[]>([]);
  const [localError, setLocalError] = useState<string | null>(null);

  const summary = useMemo(() => {
    try {
      return calculatePaymentSummary(grandTotalMinor, legs);
    } catch {
      return {
        totalTenderedMinor: 0,
        cashTenderedMinor: 0,
        nonCashTenderedMinor: 0,
        remainingMinor: grandTotalMinor,
        changeDueMinor: 0,
        isFullyPaid: false,
      };
    }
  }, [grandTotalMinor, legs]);

  const effectiveRemaining = summary.remainingMinor;

  function resetAndClose() {
    setLegs([]);
    setAmountInput('');
    setReference('');
    setLocalError(null);
    onClose();
  }

  function addLeg(overrideAmountMinor?: number) {
    setLocalError(null);
    let amtMinor = overrideAmountMinor;
    if (amtMinor === undefined) {
      if (!amountInput.trim()) {
        amtMinor = effectiveRemaining;
      } else {
        try {
          amtMinor = parseMajorToMinor(amountInput, currency);
        } catch (err) {
          setLocalError(err instanceof Error ? err.message : 'Invalid payment amount');
          return;
        }
      }
    }

    if (amtMinor <= 0) {
      setLocalError('Amount must be greater than 0');
      return;
    }
    if (method !== 'cash' && reference.trim().length < 2) {
      setLocalError('External card or mobile money payments require a reference number');
      return;
    }

    const nextLegs: PaymentLegDraft[] = [
      ...legs,
      {
        id: crypto.randomUUID(),
        method,
        amountMinor: amtMinor,
        reference: method === 'cash' ? null : reference.trim(),
      },
    ];

    try {
      calculatePaymentSummary(grandTotalMinor, nextLegs);
      setLegs(nextLegs);
      setAmountInput('');
      setReference('');
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Invalid split payment');
    }
  }

  async function handleFinish() {
    setLocalError(null);
    // Fast 1-tap exact cash completion when no split legs have been added yet
    if (legs.length === 0 && method === 'cash') {
      let tenderedMinor = grandTotalMinor;
      if (amountInput.trim()) {
        try {
          tenderedMinor = parseMajorToMinor(amountInput, currency);
        } catch (err) {
          setLocalError(err instanceof Error ? err.message : 'Invalid cash amount');
          return;
        }
      }
      if (tenderedMinor < grandTotalMinor) {
        setLocalError(
          'Cash tendered is less than the sale total. Use "+ Add Payment" for split payments.',
        );
        return;
      }
      await onComplete([
        { id: crypto.randomUUID(), method: 'cash', amountMinor: tenderedMinor, reference: null },
      ]);
      setLegs([]);
      setAmountInput('');
      setReference('');
      return;
    }

    if (!summary.isFullyPaid) {
      setLocalError(
        `Remaining balance is ${formatMoney(summary.remainingMinor, currency)}. Add another payment leg.`,
      );
      return;
    }

    await onComplete(legs);
    setLegs([]);
    setAmountInput('');
    setReference('');
  }

  function handleKeypadDigit(d: string) {
    setAmountInput((prev) => {
      if (d === '.' && prev.includes('.')) return prev;
      return prev.length < 10 ? `${prev}${d}` : prev;
    });
  }

  const methodLabel = (m: PaymentMethod) =>
    m === 'cash' ? 'Cash' : m === 'card_external' ? 'Card (Ext)' : 'Mobile Money (Ext)';

  return (
    <Modal
      open={open}
      onClose={resetAndClose}
      title="Checkout & Payment"
      footer={
        <>
          <Button variant="secondary" onClick={resetAndClose} disabled={submitting}>
            Cancel
          </Button>
          <Button
            variant="accent"
            size="lg"
            loading={submitting}
            leftIcon={<CheckCircle2 size={20} />}
            onClick={() => void handleFinish()}
          >
            {legs.length === 0 && method === 'cash' && !amountInput.trim()
              ? `Exact Cash · ${formatMoney(grandTotalMinor, currency)}`
              : 'Complete Sale'}
          </Button>
        </>
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-4)' }}>
        {(error || localError) && (
          <Toast
            tone="error"
            title="Payment error"
            description={error ?? localError ?? ''}
            onDismiss={() => setLocalError(null)}
          />
        )}

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
            gap: 'var(--space-2)',
            padding: 'var(--space-3)',
            borderRadius: 'var(--radius-lg)',
            backgroundColor: 'var(--color-highlight)',
            border: '1.5px solid var(--color-highlight-border)',
          }}
        >
          <div>
            <div className="pos-data-row__cell-label">Total</div>
            <div
              className="font-display tabular-nums"
              style={{ fontSize: 'var(--text-xl)', fontWeight: 800 }}
            >
              {formatMoney(grandTotalMinor, currency)}
            </div>
          </div>
          <div>
            <div className="pos-data-row__cell-label">Remaining</div>
            <div
              className="font-display tabular-nums"
              style={{ fontSize: 'var(--text-xl)', fontWeight: 800 }}
            >
              {formatMoney(effectiveRemaining, currency)}
            </div>
          </div>
          <div>
            <div className="pos-data-row__cell-label">Change Due</div>
            <div
              className="font-display tabular-nums"
              style={{ fontSize: 'var(--text-xl)', fontWeight: 800 }}
            >
              {formatMoney(summary.changeDueMinor, currency)}
            </div>
          </div>
        </div>

        {/* Payment method selector */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
            gap: 'var(--space-2)',
          }}
        >
          <Button
            variant={method === 'cash' ? 'brand' : 'secondary'}
            leftIcon={<Banknote size={16} />}
            onClick={() => setMethod('cash')}
          >
            Cash
          </Button>
          <Button
            variant={method === 'card_external' ? 'brand' : 'secondary'}
            leftIcon={<CreditCard size={16} />}
            onClick={() => setMethod('card_external')}
          >
            Card
          </Button>
          <Button
            variant={method === 'mobile_money_external' ? 'brand' : 'secondary'}
            leftIcon={<Smartphone size={16} />}
            onClick={() => setMethod('mobile_money_external')}
          >
            Mobile
          </Button>
        </div>

        {/* Recorded split payment legs */}
        {legs.length > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-2)' }}>
            {legs.map((leg) => (
              <div
                key={leg.id}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: 'var(--space-2) var(--space-3)',
                  borderRadius: 'var(--radius-md)',
                  backgroundColor: 'var(--color-surface)',
                  border: '1.5px solid var(--color-border)',
                }}
              >
                <div>
                  <strong>{methodLabel(leg.method)}</strong>
                  {leg.reference && (
                    <span className="pos-cart-line__sub"> · Ref: {leg.reference}</span>
                  )}
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)' }}>
                  <span className="tabular-nums" style={{ fontWeight: 700 }}>
                    {formatMoney(leg.amountMinor, currency)}
                  </span>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label="Remove payment leg"
                    onClick={() => setLegs((prev) => prev.filter((l) => l.id !== leg.id))}
                  >
                    <Trash2 size={16} />
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}

        <Input
          label={method === 'cash' ? `Cash Tendered (${currency})` : `Payment Amount (${currency})`}
          inputMode="decimal"
          tabular
          value={amountInput}
          onChange={(e) => setAmountInput(e.target.value)}
          placeholder={formatMoney(effectiveRemaining, currency).replace(/[^0-9.]/g, '')}
        />

        {method !== 'cash' && (
          <Input
            label="External Reference Number (Required)"
            value={reference}
            onChange={(e) => setReference(e.target.value)}
            placeholder="e.g. Terminal auth code or MoMo Tx ID"
            required
          />
        )}

        <div className="app-actions-row">
          <Button
            variant="secondary"
            leftIcon={<Plus size={16} />}
            onClick={() => addLeg()}
            disabled={effectiveRemaining === 0}
          >
            Add Split Payment
          </Button>
          {method === 'cash' && (
            <Button
              variant="secondary"
              onClick={() => addLeg(effectiveRemaining)}
              disabled={effectiveRemaining === 0}
            >
              Exact Remaining
            </Button>
          )}
        </div>

        <div style={{ display: 'flex', justifyContent: 'center' }}>
          <NumericKeypad
            allowDecimal
            onDigit={handleKeypadDigit}
            onBackspace={() => setAmountInput((v) => v.slice(0, -1))}
            onClear={() => setAmountInput('')}
          />
        </div>
      </div>
    </Modal>
  );
}
