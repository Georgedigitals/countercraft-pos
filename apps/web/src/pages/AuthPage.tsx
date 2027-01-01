import { useState, type FormEvent } from 'react';
import { Building2, Lock, ShieldCheck, Sparkles, Store, WifiOff } from 'lucide-react';
import { SUPPORTED_CURRENCIES, type CurrencyCode } from '@pos/shared';
import {
  Button,
  EmptyState,
  Input,
  NumericKeypad,
  Select,
  SkeletonLoader,
  StatusBadge,
  Toast,
} from '../components/ui';
import { useAuth } from '../context/AuthContext';
import './AppShell.css';

export function AuthPage(_props: { onOpenStyleGuide?: () => void }) {
  const {
    loading,
    initialized,
    connectionStatus,
    registeredDevice,
    setup,
    registerTrial,
    loginWithEmail,
    loginWithPin,
  } = useAuth();

  const [mode, setMode] = useState<'email' | 'pin' | 'trial'>(() =>
    registeredDevice ? 'pin' : 'email',
  );
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Setup / Trial signup state
  const [organisationName, setOrganisationName] = useState('');
  const [shopName, setShopName] = useState('');
  const [businessType, setBusinessType] = useState('General Retail');
  const [currency, setCurrency] = useState<CurrencyCode>('NGN');
  const [ownerName, setOwnerName] = useState('');
  const [ownerEmail, setOwnerEmail] = useState('');
  const [ownerPassword, setOwnerPassword] = useState('');

  // Email login state
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  // Cashier PIN state
  const [pin, setPin] = useState('');

  async function handleSetup(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const fn = initialized ? registerTrial : setup;
      await fn({
        organisationName,
        shopName,
        businessType,
        brandName: shopName,
        currency,
        ownerName,
        ownerEmail,
        ownerPassword,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : initialized ? 'Signup failed' : 'Setup failed');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleEmailLogin(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await loginWithEmail(email, password);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in failed');
    } finally {
      setSubmitting(false);
    }
  }

  async function handlePinSubmit() {
    if (pin.length < 4) {
      setError('Enter your 4 to 6 digit PIN');
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      await loginWithPin(pin);
      setPin('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'PIN login failed');
      setPin('');
    } finally {
      setSubmitting(false);
    }
  }

  if (loading) {
    return (
      <div className="auth-page">
        <div className="auth-card">
          <SkeletonLoader variant="text" count={3} label="Checking shop connection" />
          <SkeletonLoader variant="row" count={2} label="Loading sign-in screen" />
        </div>
      </div>
    );
  }

  if (initialized === null) {
    return (
      <div className="auth-page auth-page--offline">
        <section className="offline-recovery-card" aria-labelledby="offline-recovery-title">
          <div className="offline-recovery-card__topline">
            <div className="offline-recovery-card__icon" aria-hidden="true">
              <WifiOff size={24} />
            </div>
            <span className="offline-recovery-card__status">
              <span aria-hidden="true" /> OFFLINE MODE
            </span>
          </div>
          <div className="offline-recovery-card__copy">
            <p className="offline-recovery-card__eyebrow">COUNTERCRAFT POS</p>
            <h1 id="offline-recovery-title">Your counter is waiting to reconnect.</h1>
            <p>
              This browser has no saved sign-in yet. Connect once to set up the shop and prepare
              this device for offline access.
            </p>
          </div>
          <div className="offline-recovery-card__steps" aria-label="How to enable offline access">
            <div>
              <span>01</span>
              <p>Sign in while connected</p>
            </div>
            <div>
              <span>02</span>
              <p>Register this counter device</p>
            </div>
            <div>
              <span>03</span>
              <p>Use saved owner login or cashier PIN offline</p>
            </div>
          </div>
          <div className="offline-recovery-card__footer">
            <Button variant="brand" onClick={() => window.location.reload()}>
              Retry connection
            </Button>
            <span>Saved sales remain on this device.</span>
          </div>
        </section>
      </div>
    );
  }

  return (
    <div className="auth-page auth-page--split">
      <aside className="auth-hero" aria-label="CounterCraft Enterprise Overview">
        <div className="auth-hero__top">
          <div className="auth-hero__brand">
            <div className="auth-hero__logo" aria-hidden="true">
              <Store size={22} />
            </div>
            <div>
              <div className="auth-hero__brand-name font-display">CounterCraft</div>
              <div className="auth-hero__brand-sub">Enterprise Retail OS</div>
            </div>
          </div>
          <span className="auth-hero__tier-pill">OFFLINE-FIRST · MULTI-BRANCH</span>
        </div>

        <div className="auth-hero__body">
          <h1 className="auth-hero__headline font-display">
            {initialized
              ? 'Keep selling when the internet dies.'
              : 'Launch your multi-branch retail engine.'}
          </h1>
          <p className="auth-hero__lead">
            Local-first IndexedDB checkout, immutable stock ledgers, hardware thermal printing, and
            consolidated Owner HQ analytics — engineered for zero lost sales.
          </p>

          <div className="auth-hero__features">
            <div className="auth-feature-card">
              <div className="auth-feature-card__icon" aria-hidden="true">
                <WifiOff size={18} />
              </div>
              <div>
                <div className="auth-feature-card__title">Zero-Downtime Offline Engine</div>
                <div className="auth-feature-card__desc">
                  Instant local checkout &amp; cashier PIN unlock with idempotent background sync.
                </div>
              </div>
            </div>

            <div className="auth-feature-card">
              <div className="auth-feature-card__icon" aria-hidden="true">
                <Building2 size={18} />
              </div>
              <div>
                <div className="auth-feature-card__title">Multi-Branch Owner HQ</div>
                <div className="auth-feature-card__desc">
                  Real-time branch revenue comparisons, supplier POs, and batch expiry tracking.
                </div>
              </div>
            </div>

            <div className="auth-feature-card">
              <div className="auth-feature-card__icon" aria-hidden="true">
                <ShieldCheck size={18} />
              </div>
              <div>
                <div className="auth-feature-card__title">Audit-Grade Ledger &amp; Controls</div>
                <div className="auth-feature-card__desc">
                  Append-only stock movements, role permissions, and double-entry accounting exports.
                </div>
              </div>
            </div>
          </div>
        </div>

        <div className="auth-hero__footer">
          <span className="auth-hero__dot" aria-hidden="true" />
          <span>
            {registeredDevice
              ? `Registered Terminal: ${registeredDevice.deviceName} (${registeredDevice.deviceCode})`
              : 'HttpOnly Session Security · PWA Offline Ready'}
          </span>
        </div>
      </aside>

      <main className="auth-panel">
        <div className="auth-card">
          <div className="auth-card__header">
            <div>
              <h2 className="font-display" style={{ fontSize: 'var(--text-2xl)', margin: 0 }}>
                {!initialized
                  ? 'Initial Shop Setup'
                  : mode === 'trial'
                    ? 'Start 21-day free trial'
                    : 'Welcome back'}
              </h2>
              <p className="app-page-sub" style={{ marginTop: 'var(--space-1)' }}>
                {!initialized
                  ? 'Create your organisation, first shop, and owner account'
                  : mode === 'trial'
                    ? 'Create your own isolated POS store — no card required'
                    : 'Sign in to your CounterCraft register or Owner HQ'}
              </p>
            </div>
            <StatusBadge connectionStatus={connectionStatus} />
          </div>

        {error && (
          <Toast
            tone="error"
            title="Authentication error"
            description={error}
            onDismiss={() => setError(null)}
          />
        )}

        {!initialized || mode === 'trial' ? (
          <form
            onSubmit={handleSetup}
            style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-3)' }}
          >
            {connectionStatus === 'offline' && (
              <Toast
                tone="warning"
                title="Offline"
                description="Creating a new store requires an internet connection."
              />
            )}
            <Input
              label="Business / Organisation Name"
              value={organisationName}
              onChange={(e) => setOrganisationName(e.target.value)}
              placeholder="e.g. Harbour Retail Group"
              required
            />
            <Input
              label="First Shop Name"
              value={shopName}
              onChange={(e) => setShopName(e.target.value)}
              placeholder="e.g. Main Street Store"
              required
            />
            <div className="auth-two-col">
              <Input
                label="Business Type"
                value={businessType}
                onChange={(e) => setBusinessType(e.target.value)}
                placeholder="e.g. Supermarket"
                required
              />
              <Select
                label="Currency"
                value={currency}
                onChange={(e) => setCurrency(e.target.value as CurrencyCode)}
                options={SUPPORTED_CURRENCIES.map((c) => ({
                  value: c.code,
                  label: `${c.code} (${c.symbol})`,
                }))}
              />
            </div>
            <Input
              label="Owner Full Name"
              value={ownerName}
              onChange={(e) => setOwnerName(e.target.value)}
              required
            />
            <Input
              label="Owner Email"
              type="email"
              value={ownerEmail}
              onChange={(e) => setOwnerEmail(e.target.value)}
              required
            />
            <Input
              label="Owner Password"
              type="password"
              value={ownerPassword}
              onChange={(e) => setOwnerPassword(e.target.value)}
              helperText="Minimum 8 characters."
              minLength={8}
              required
            />
            <Button
              type="submit"
              variant="accent"
              size="lg"
              fullWidth
              loading={submitting}
              leftIcon={<Sparkles size={18} />}
            >
              {initialized ? 'Launch My 21-Day Free Trial' : 'Create Shop & Continue'}
            </Button>
            {initialized && (
              <Button
                type="button"
                variant="ghost"
                fullWidth
                onClick={() => {
                  setMode('email');
                  setError(null);
                }}
              >
                Already have a store? Sign in
              </Button>
            )}
          </form>
        ) : (
          <>
            <div className="auth-tabs" role="tablist" aria-label="Sign in method">
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'pin'}
                className={`auth-tab ${mode === 'pin' ? 'auth-tab--active' : ''}`}
                onClick={() => {
                  setMode('pin');
                  setError(null);
                }}
              >
                Cashier PIN
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'email'}
                className={`auth-tab ${mode === 'email' ? 'auth-tab--active' : ''}`}
                onClick={() => {
                  setMode('email');
                  setError(null);
                }}
              >
                Owner / Manager
              </button>
            </div>

            {mode === 'email' ? (
              <form
                onSubmit={handleEmailLogin}
                style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-4)' }}
              >
                {connectionStatus === 'offline' && (
                  <Toast
                    tone="warning"
                    title="Offline"
                    description="Owners can sign in offline with the same email and password after a successful online sign-in on this browser, while the offline session window is valid. Managers still need an internet connection."
                  />
                )}
                <Input
                  label="Email Address"
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                />
                <Input
                  label="Password"
                  type="password"
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                />
                <Button
                  type="submit"
                  variant="brand"
                  size="lg"
                  fullWidth
                  loading={submitting}
                  leftIcon={<Lock size={18} />}
                >
                  Sign In
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  fullWidth
                  leftIcon={<Sparkles size={16} />}
                  onClick={() => {
                    setMode('trial');
                    setError(null);
                  }}
                >
                  New store? Start 21-Day Free Trial
                </Button>
              </form>
            ) : !registeredDevice ? (
              <EmptyState
                mode="empty"
                title="Device not registered"
                description="Sign in as an Owner or Manager on this device and register it in Devices to enable Cashier PIN login."
                action={
                  <Button variant="brand" onClick={() => setMode('email')}>
                    Sign In as Manager
                  </Button>
                }
              />
            ) : (
              <div
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  gap: 'var(--space-3)',
                }}
              >
                <p className="app-page-sub" style={{ textAlign: 'center' }}>
                  Terminal <strong>{registeredDevice.deviceCode}</strong> (
                  {registeredDevice.deviceName})
                </p>
                <div className="pin-dots" aria-label={`${pin.length} PIN digits entered`}>
                  {[0, 1, 2, 3, 4, 5].map((idx) => (
                    <span
                      key={idx}
                      className={`pin-dot ${idx < pin.length ? 'pin-dot--filled' : ''}`}
                    />
                  ))}
                </div>
                <NumericKeypad
                  allowDecimal={false}
                  disabled={submitting}
                  onDigit={(d) => setPin((p) => (p.length < 6 ? `${p}${d}` : p))}
                  onBackspace={() => setPin((p) => p.slice(0, -1))}
                  onClear={() => setPin('')}
                  onConfirm={handlePinSubmit}
                  confirmLabel={submitting ? 'Verifying...' : 'Unlock Counter'}
                />
              </div>
            )}
          </>
        )}

          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 'var(--space-2)',
              paddingTop: '0.75rem',
              borderTop: '1px solid var(--color-border)',
              fontSize: 'var(--text-xs)',
              color: 'var(--color-ink-muted)',
            }}
          >
            <ShieldCheck size={14} />
            <span>Encrypted session · Offline-ready local ledger</span>
          </div>
        </div>
      </main>
    </div>
  );
}
