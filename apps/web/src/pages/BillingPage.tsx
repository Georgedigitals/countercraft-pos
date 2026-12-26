import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, CreditCard, ShieldCheck, Sparkles } from 'lucide-react';
import {
  BILLING_PLANS,
  type BillingPaymentDto,
  type BillingPlanDto,
  type BillingPlanId,
} from '@pos/shared';
import { Button, DataRow, EmptyState, SkeletonLoader, StatusBadge, Toast } from '../components/ui';
import { useAuth } from '../context/AuthContext';
import { api } from '../lib/api';

function formatNgn(kobo: number): string {
  return `₦${(kobo / 100).toLocaleString('en-NG', { maximumFractionDigits: 0 })}`;
}

export function BillingPage() {
  const { accessToken, user, connectionStatus, billing, setBilling } = useAuth();
  const isOwner = user?.role === 'owner';

  const [plans, setPlans] = useState<readonly BillingPlanDto[]>(BILLING_PLANS);
  const [payments, setPayments] = useState<BillingPaymentDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [payingPlan, setPayingPlan] = useState<BillingPlanId | null>(null);
  const [message, setMessage] = useState<{ tone: 'success' | 'error' | 'info'; text: string } | null>(
    null,
  );

  const loadBilling = useCallback(async () => {
    if (!accessToken) return;
    setLoading(true);
    try {
      const res = await api.getBillingStatus(accessToken);
      setBilling(res.billing);
      setPlans(res.plans);
      setPayments(res.payments);
    } catch (err) {
      setMessage({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Failed to load billing details',
      });
    } finally {
      setLoading(false);
    }
  }, [accessToken, setBilling]);

  useEffect(() => {
    void loadBilling();
  }, [loadBilling]);

  // Automatically verify Paystack payment when redirected back with ?reference= or ?trxref=
  useEffect(() => {
    if (!accessToken || !isOwner) return;
    const params = new URLSearchParams(window.location.search);
    const ref = params.get('reference') || params.get('trxref');
    if (!ref) return;

    const verify = async () => {
      setMessage({ tone: 'info', text: 'Verifying your Paystack payment...' });
      try {
        const res = await api.verifyPaystack(accessToken, ref);
        if (res.billing) setBilling(res.billing);
        setMessage({
          tone: 'success',
          text: 'Payment confirmed! Your CounterCraft subscription is now active for 30 days.',
        });
        window.history.replaceState({}, '', window.location.pathname);
        await loadBilling();
      } catch (err) {
        setMessage({
          tone: 'error',
          text: err instanceof Error ? err.message : 'Payment verification failed',
        });
      }
    };
    void verify();
  }, [accessToken, isOwner, loadBilling, setBilling]);

  async function handlePay(planId: BillingPlanId) {
    if (!accessToken) return;
    setPayingPlan(planId);
    setMessage(null);
    try {
      const res = await api.initializePaystack(accessToken, {
        plan: planId,
        callbackUrl: `${window.location.origin}/`,
      });
      window.location.href = res.authorizationUrl;
    } catch (err) {
      setMessage({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Could not start Paystack checkout',
      });
      setPayingPlan(null);
    }
  }

  if (connectionStatus === 'offline') {
    return (
      <EmptyState
        mode="offline"
        title="Offline — Billing unavailable"
        description="Connect to the internet to view your subscription status or pay with Paystack."
      />
    );
  }

  const statusTone =
    billing?.subscriptionStatus === 'active'
      ? 'success'
      : billing?.subscriptionStatus === 'trial'
        ? 'warning'
        : 'danger';

  const statusLabel =
    billing?.subscriptionStatus === 'active'
      ? 'ACTIVE SUBSCRIPTION'
      : billing?.subscriptionStatus === 'trial'
        ? `FREE TRIAL · ${billing.daysRemaining ?? 0} DAY(S) LEFT`
        : 'TRIAL EXPIRED';

  return (
    <>
      <div className="app-page-head">
        <div>
          <h1 className="app-page-title">Subscription &amp; Billing</h1>
          <p className="app-page-sub">
            21-day free trial included. Pay securely online with Paystack (Card, Bank Transfer, or
            USSD).
          </p>
        </div>
        {billing && <StatusBadge tone={statusTone} label={statusLabel} />}
      </div>

      {message && (
        <Toast
          tone={message.tone}
          title={
            message.tone === 'success'
              ? 'Subscription updated'
              : message.tone === 'error'
                ? 'Billing notice'
                : 'Checking payment'
          }
          description={message.text}
          onDismiss={() => setMessage(null)}
        />
      )}

      {billing && !billing.paystackConfigured && (
        <Toast
          tone="warning"
          title="Paystack test/live key not connected yet"
          description="Set PAYSTACK_SECRET_KEY in your Render backend environment variables to enable live Paystack checkout."
        />
      )}

      {loading && !billing ? (
        <SkeletonLoader variant="row" count={3} label="Loading subscription" />
      ) : (
        <>
          {billing && (
            <div className="app-card">
              <div className="dash-section-head">
                <div>
                  <span className="pos-data-row__cell-label">Current Plan</span>
                  <h2
                    className="font-display"
                    style={{ fontSize: 'var(--text-2xl)', margin: '4px 0 0', textTransform: 'capitalize' }}
                  >
                    {billing.plan} Plan
                  </h2>
                </div>
                <div style={{ textAlign: 'right' }}>
                  <span className="pos-data-row__cell-label">
                    {billing.subscriptionStatus === 'trial'
                      ? 'Trial Ends'
                      : billing.currentPeriodEnd
                        ? 'Renews / Expires'
                        : 'Status'}
                  </span>
                  <div style={{ fontWeight: 700, fontSize: 'var(--text-base)', marginTop: 4 }}>
                    {billing.subscriptionStatus === 'trial' && billing.trialEndsAt
                      ? new Date(billing.trialEndsAt).toLocaleDateString()
                      : billing.currentPeriodEnd
                        ? new Date(billing.currentPeriodEnd).toLocaleDateString()
                        : 'Active'}
                  </div>
                </div>
              </div>
              <p className="app-page-sub" style={{ margin: 0 }}>
                Branch limit: <strong>{billing.maxShops >= 999 ? 'Unlimited' : billing.maxShops}</strong>{' '}
                shop(s). Your data is always yours — even if a trial expires, you can export CSV
                reports anytime.
              </p>
            </div>
          )}

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(250px, 1fr))',
              gap: 'var(--space-4)',
            }}
          >
            {plans.map((plan) => {
              const isCurrent =
                billing?.subscriptionStatus === 'active' && billing.plan === plan.id;
              return (
                <div
                  key={plan.id}
                  className="app-card"
                  style={{
                    justifyContent: 'space-between',
                    borderColor: plan.highlighted ? 'var(--color-brand-primary)' : undefined,
                    borderWidth: plan.highlighted ? '2px' : undefined,
                  }}
                >
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-3)' }}>
                    <div className="dash-section-head">
                      <h3 className="font-display" style={{ margin: 0, fontSize: 'var(--text-xl)' }}>
                        {plan.name}
                      </h3>
                      {plan.highlighted && (
                        <StatusBadge tone="success" label="MOST POPULAR" />
                      )}
                    </div>
                    <p className="app-page-sub" style={{ margin: 0 }}>
                      {plan.tagline}
                    </p>
                    <div>
                      <span
                        className="font-display tabular-nums"
                        style={{ fontSize: 'var(--text-3xl)', fontWeight: 800 }}
                      >
                        {formatNgn(plan.amountKobo)}
                      </span>
                      <span className="pos-cart-line__sub">{plan.intervalLabel}</span>
                    </div>
                    <ul
                      style={{
                        listStyle: 'none',
                        padding: 0,
                        margin: 0,
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 'var(--space-2)',
                        fontSize: 'var(--text-sm)',
                      }}
                    >
                      {plan.features.map((feat) => (
                        <li
                          key={feat}
                          style={{ display: 'flex', alignItems: 'flex-start', gap: 'var(--space-2)' }}
                        >
                          <CheckCircle2
                            size={16}
                            style={{ color: 'var(--color-brand-primary)', flexShrink: 0, marginTop: 2 }}
                          />
                          <span>{feat}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  {isOwner ? (
                    <Button
                      variant={plan.highlighted ? 'brand' : 'secondary'}
                      size="lg"
                      fullWidth
                      loading={payingPlan === plan.id}
                      leftIcon={plan.highlighted ? <Sparkles size={16} /> : <CreditCard size={16} />}
                      onClick={() => void handlePay(plan.id)}
                    >
                      {isCurrent ? 'Renew 30 Days (Paystack)' : `Pay ${formatNgn(plan.amountKobo)} with Paystack`}
                    </Button>
                  ) : (
                    <Button variant="secondary" fullWidth disabled>
                      Owner manages billing
                    </Button>
                  )}
                </div>
              );
            })}
          </div>

          <section style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-3)' }}>
            <h2 className="font-display" style={{ fontSize: 'var(--text-xl)' }}>
              Payment History
            </h2>
            {payments.length === 0 ? (
              <EmptyState
                mode="empty"
                title="No payments recorded yet"
                description="Completed Paystack subscription receipts will appear here automatically."
              />
            ) : (
              <div className="pos-data-list">
                {payments.map((p) => (
                  <DataRow
                    key={p.id}
                    title={`${p.plan.toUpperCase()} — ${formatNgn(p.amountKobo)}`}
                    subtitle={`Ref: ${p.reference} · ${new Date(p.createdAt).toLocaleString()}`}
                    cells={[
                      { label: 'Channel', value: p.channel ? p.channel.toUpperCase() : '—' },
                      {
                        label: 'Status',
                        value: (
                          <StatusBadge
                            tone={
                              p.status === 'success'
                                ? 'success'
                                : p.status === 'failed'
                                  ? 'danger'
                                  : 'warning'
                            }
                            label={p.status.toUpperCase()}
                          />
                        ),
                      },
                    ]}
                  />
                ))}
              </div>
            )}
          </section>

          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 'var(--space-2)',
              fontSize: 'var(--text-xs)',
              color: 'var(--color-ink-muted)',
            }}
          >
            <ShieldCheck size={14} />
            <span>Payments verified server-side via Paystack API &amp; HMAC-SHA512 webhooks</span>
          </div>
        </>
      )}
    </>
  );
}
