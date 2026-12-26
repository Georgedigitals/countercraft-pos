import { useEffect, useState, type FormEvent } from 'react';
import { Save } from 'lucide-react';
import { SUPPORTED_CURRENCIES, type CurrencyCode, type TaxMode } from '@pos/shared';
import { Button, EmptyState, Input, Select, Toast } from '../components/ui';
import { useAuth } from '../context/AuthContext';
import { api } from '../lib/api';

const PRESET_COLORS = ['#1E4D3B', '#3B2820', '#1C3557', '#6E2429', '#2E4A2C', '#4A2B52'];

export function ShopSettingsPage() {
  const { activeShop, accessToken, connectionStatus, updateLocalShop, syncOfflineCashierBundle } =
    useAuth();

  const [name, setName] = useState('');
  const [brandName, setBrandName] = useState('');
  const [businessType, setBusinessType] = useState('');
  const [brandPrimaryColor, setBrandPrimaryColor] = useState('#1E4D3B');
  const [address, setAddress] = useState('');
  const [phone, setPhone] = useState('');
  const [currency, setCurrency] = useState<CurrencyCode>('USD');
  const [taxMode, setTaxMode] = useState<TaxMode>('exclusive');
  const [taxPercent, setTaxPercent] = useState('0');
  const [allowPerProductTaxRates, setAllowPerProductTaxRates] = useState(true);
  const [receiptHeader, setReceiptHeader] = useState('');
  const [receiptFooter, setReceiptFooter] = useState('');
  const [logoUrl, setLogoUrl] = useState('');
  const [lowStockDefaultThreshold, setLowStockDefaultThreshold] = useState('5');
  const [allowOverselling, setAllowOverselling] = useState(false);
  const [offlineSessionMaxHours, setOfflineSessionMaxHours] = useState('24');
  const [dataRetentionDays, setDataRetentionDays] = useState('365');

  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ tone: 'success' | 'error'; text: string } | null>(
    null,
  );

  useEffect(() => {
    if (!activeShop) return;
    setName(activeShop.name);
    setBrandName(activeShop.brandName);
    setBusinessType(activeShop.businessType);
    setBrandPrimaryColor(activeShop.brandPrimaryColor);
    setAddress(activeShop.address);
    setPhone(activeShop.phone);
    setCurrency(activeShop.currency);
    setTaxMode(activeShop.taxMode);
    setTaxPercent(String(activeShop.defaultTaxRateBps / 100));
    setAllowPerProductTaxRates(activeShop.allowPerProductTaxRates);
    setReceiptHeader(activeShop.receiptHeader);
    setReceiptFooter(activeShop.receiptFooter);
    setLogoUrl(activeShop.logoUrl ?? '');
    setLowStockDefaultThreshold(String(activeShop.lowStockDefaultThreshold));
    setAllowOverselling(activeShop.allowOverselling);
    setOfflineSessionMaxHours(String(activeShop.offlineSessionMaxHours));
    setDataRetentionDays(String(activeShop.dataRetentionDays ?? 365));
  }, [activeShop]);

  if (!activeShop) {
    return (
      <EmptyState
        mode="empty"
        title="No shop selected"
        description="Select a shop to configure branding, currency, tax rules, and receipts."
      />
    );
  }

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    if (!activeShop || !accessToken) return;
    setSaving(true);
    setStatusMsg(null);
    try {
      const rateNum = Number(taxPercent);
      const defaultTaxRateBps = Number.isFinite(rateNum) ? Math.round(rateNum * 100) : 0;

      const { settings } = await api.updateShopSettings(accessToken, activeShop.id, {
        name,
        brandName,
        businessType,
        brandPrimaryColor,
        address,
        phone,
        currency,
        taxMode,
        defaultTaxRateBps,
        allowPerProductTaxRates,
        receiptHeader,
        receiptFooter,
        logoUrl: logoUrl.trim() ? logoUrl.trim() : null,
        lowStockDefaultThreshold: Number(lowStockDefaultThreshold) || 0,
        allowOverselling,
        offlineSessionMaxHours: Number(offlineSessionMaxHours) || 24,
        dataRetentionDays: Number(dataRetentionDays) || 365,
      });

      updateLocalShop(settings);
      await syncOfflineCashierBundle();
      setStatusMsg({ tone: 'success', text: 'Shop settings saved.' });
    } catch (err) {
      setStatusMsg({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Failed to save shop settings',
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <div className="app-page-head">
        <div>
          <h1 className="app-page-title">Shop Settings</h1>
          <p className="app-page-sub">
            White-label branding, currency, tax rules, receipt text, and offline session policy.
          </p>
        </div>
      </div>

      {connectionStatus === 'offline' && (
        <Toast
          tone="info"
          title="Offline — showing cached settings (read-only)"
          description="You can inspect your store branding, currency, tax rate, and receipt text offline. Reconnect to save changes."
        />
      )}

      {statusMsg && (
        <Toast
          tone={statusMsg.tone}
          title={statusMsg.tone === 'success' ? 'Saved' : 'Could not save'}
          description={statusMsg.text}
          onDismiss={() => setStatusMsg(null)}
        />
      )}

      <form
        onSubmit={handleSave}
        style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-5)' }}
      >
        <section className="app-card">
          <h2 className="font-display" style={{ fontSize: 'var(--text-xl)' }}>
            White-Label Branding &amp; Contact
          </h2>
          <div className="app-form-grid">
            <Input
              label="Shop Name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
            />
            <Input
              label="Brand Display Name"
              value={brandName}
              onChange={(e) => setBrandName(e.target.value)}
              required
            />
            <Input
              label="Business Type"
              value={businessType}
              onChange={(e) => setBusinessType(e.target.value)}
              helperText="e.g. Grocery, Pharmacy, Boutique, Hardware, General Retail"
              required
            />
            <Input
              label="Brand Primary Colour (Hex)"
              value={brandPrimaryColor}
              onChange={(e) => setBrandPrimaryColor(e.target.value)}
              helperText="Applied live across top bar and primary brand buttons."
              required
            />
            <Input label="Phone" value={phone} onChange={(e) => setPhone(e.target.value)} />
            <Input label="Address" value={address} onChange={(e) => setAddress(e.target.value)} />
            <Input
              label="Logo Image URL (Optional)"
              value={logoUrl}
              onChange={(e) => setLogoUrl(e.target.value)}
              placeholder="https://..."
            />
          </div>
          <div className="app-actions-row" role="group" aria-label="Preset brand colours">
            {PRESET_COLORS.map((hex) => (
              <button
                key={hex}
                type="button"
                onClick={() => setBrandPrimaryColor(hex)}
                aria-label={`Select colour ${hex}`}
                style={{
                  width: '3rem',
                  height: '3rem',
                  borderRadius: 'var(--radius-md)',
                  backgroundColor: hex,
                  border:
                    brandPrimaryColor.toUpperCase() === hex
                      ? '3px solid var(--color-ink)'
                      : '2px solid var(--color-border)',
                }}
              />
            ))}
          </div>
        </section>

        <section className="app-card">
          <h2 className="font-display" style={{ fontSize: 'var(--text-xl)' }}>
            Currency &amp; Tax Rules
          </h2>
          <div className="app-form-grid">
            <Select
              label="Currency"
              value={currency}
              onChange={(e) => setCurrency(e.target.value as CurrencyCode)}
              options={SUPPORTED_CURRENCIES.map((c) => ({
                value: c.code,
                label: `${c.code} (${c.symbol}) — ${c.name}`,
              }))}
            />
            <Select
              label="Tax Calculation Mode"
              value={taxMode}
              onChange={(e) => setTaxMode(e.target.value as TaxMode)}
              options={[
                { value: 'exclusive', label: 'Tax Exclusive (added at checkout)' },
                { value: 'inclusive', label: 'Tax Inclusive (built into shelf price)' },
              ]}
            />
            <Input
              label="Default Tax Rate (%)"
              inputMode="decimal"
              tabular
              value={taxPercent}
              onChange={(e) => setTaxPercent(e.target.value)}
              helperText="Stored internally in basis points (e.g. 7.5% = 750 bps)."
            />
            <Input
              label="Default Low-Stock Threshold"
              inputMode="numeric"
              tabular
              value={lowStockDefaultThreshold}
              onChange={(e) => setLowStockDefaultThreshold(e.target.value)}
            />
          </div>

          <label className="app-checkbox-row">
            <input
              type="checkbox"
              checked={allowPerProductTaxRates}
              onChange={(e) => setAllowPerProductTaxRates(e.target.checked)}
            />
            <span>Allow individual products to override the shop default tax rate</span>
          </label>

          <label className="app-checkbox-row">
            <input
              type="checkbox"
              checked={allowOverselling}
              onChange={(e) => setAllowOverselling(e.target.checked)}
            />
            <span>Allow overselling (permit negative stock and flag items for manager review)</span>
          </label>
        </section>

        <section className="app-card">
          <h2 className="font-display" style={{ fontSize: 'var(--text-xl)' }}>
            Receipts &amp; Offline Cashier Sessions
          </h2>
          <div className="app-form-grid">
            <Input
              label="Receipt Header Text"
              value={receiptHeader}
              onChange={(e) => setReceiptHeader(e.target.value)}
            />
            <Input
              label="Receipt Footer Text"
              value={receiptFooter}
              onChange={(e) => setReceiptFooter(e.target.value)}
            />
            <Input
              label="Offline Cashier Session Window (Hours)"
              inputMode="numeric"
              tabular
              value={offlineSessionMaxHours}
              onChange={(e) => setOfflineSessionMaxHours(e.target.value)}
              helperText="How long cashiers can keep unlocking offline after last online sync (1–720 hrs)."
            />
            <Input
              label="Data Retention Policy (Days)"
              inputMode="numeric"
              tabular
              value={dataRetentionDays}
              onChange={(e) => setDataRetentionDays(e.target.value)}
              helperText="Privacy & audit retention window (30–3650 days)."
            />
          </div>
        </section>

        <div>
          <Button
            type="submit"
            variant="accent"
            size="lg"
            loading={saving}
            disabled={connectionStatus === 'offline'}
            leftIcon={<Save size={18} />}
          >
            Save Shop Settings
          </Button>
        </div>
      </form>
    </>
  );
}
