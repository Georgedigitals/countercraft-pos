import { formatMoney, type CurrencyCode } from '@pos/shared';

export interface BarDatum {
  label: string;
  valueMinor: number;
  sublabel?: string;
  tone?: 'brand' | 'accent' | 'muted';
}

export function SalesBarChart({
  title,
  items,
  currency,
}: {
  title: string;
  items: readonly BarDatum[];
  currency: CurrencyCode;
}) {
  if (items.length === 0) return null;
  const maxVal = Math.max(1, ...items.map((i) => Math.max(0, i.valueMinor)));

  return (
    <div className="app-card" style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-3)' }}>
      <h3 className="font-display" style={{ fontSize: 'var(--text-lg)', margin: 0 }}>
        {title}
      </h3>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-2)' }}>
        {items.map((item) => {
          const pct = Math.max(2, Math.round((Math.max(0, item.valueMinor) / maxVal) * 100));
          const fill =
            item.tone === 'accent'
              ? 'var(--color-accent)'
              : item.tone === 'muted'
                ? 'var(--color-text-muted)'
                : 'var(--color-brand-primary)';
          return (
            <div key={item.label} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'baseline',
                  gap: 'var(--space-2)',
                  fontSize: 'var(--text-sm)',
                }}
              >
                <span style={{ fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {item.label}
                  {item.sublabel ? (
                    <span style={{ color: 'var(--color-text-muted)', fontWeight: 400 }}>
                      {' '}
                      · {item.sublabel}
                    </span>
                  ) : null}
                </span>
                <strong className="tabular-nums" style={{ flexShrink: 0 }}>
                  {formatMoney(item.valueMinor, currency)}
                </strong>
              </div>
              <div
                style={{
                  height: 12,
                  borderRadius: 'var(--radius-pill)',
                  backgroundColor: 'var(--color-surface-subtle)',
                  overflow: 'hidden',
                }}
              >
                <div
                  style={{
                    width: `${pct}%`,
                    height: '100%',
                    borderRadius: 'var(--radius-pill)',
                    backgroundColor: fill,
                    transition: 'width 240ms ease',
                  }}
                />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export interface DonutSlice {
  label: string;
  valueMinor: number;
  color: string;
}

export function PaymentDonutChart({
  title,
  slices,
  currency,
}: {
  title: string;
  slices: readonly DonutSlice[];
  currency: CurrencyCode;
}) {
  const positive = slices.filter((s) => s.valueMinor > 0);
  const total = positive.reduce((acc, s) => acc + s.valueMinor, 0);
  if (total <= 0) return null;

  const radius = 52;
  const circumference = 2 * Math.PI * radius;
  let offset = 0;

  return (
    <div className="app-card" style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-3)' }}>
      <h3 className="font-display" style={{ fontSize: 'var(--text-lg)', margin: 0 }}>
        {title}
      </h3>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 'var(--space-5)',
          flexWrap: 'wrap',
        }}
      >
        <svg
          width="140"
          height="140"
          viewBox="0 0 140 140"
          role="img"
          aria-label={title}
          style={{ flexShrink: 0 }}
        >
          <circle
            cx="70"
            cy="70"
            r={radius}
            fill="none"
            stroke="var(--color-surface-subtle)"
            strokeWidth="22"
          />
          {positive.map((slice) => {
            const frac = slice.valueMinor / total;
            const dash = frac * circumference;
            const currentOffset = offset;
            offset += dash;
            return (
              <circle
                key={slice.label}
                cx="70"
                cy="70"
                r={radius}
                fill="none"
                stroke={slice.color}
                strokeWidth="22"
                strokeDasharray={`${dash} ${circumference - dash}`}
                strokeDashoffset={-currentOffset}
                transform="rotate(-90 70 70)"
              />
            );
          })}
          <text
            x="70"
            y="66"
            textAnchor="middle"
            fontSize="10"
            fill="var(--color-text-muted)"
            fontWeight="600"
          >
            TOTAL
          </text>
          <text
            x="70"
            y="82"
            textAnchor="middle"
            fontSize="13"
            fill="var(--color-text)"
            fontWeight="800"
          >
            {formatMoney(total, currency)}
          </text>
        </svg>

        <div style={{ flex: 1, minWidth: '10rem', display: 'flex', flexDirection: 'column', gap: 'var(--space-2)' }}>
          {positive.map((slice) => {
            const pct = Math.round((slice.valueMinor / total) * 100);
            return (
              <div
                key={slice.label}
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: 'var(--space-2)',
                  fontSize: 'var(--text-sm)',
                }}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                  <span
                    style={{
                      width: 10,
                      height: 10,
                      borderRadius: '50%',
                      backgroundColor: slice.color,
                      display: 'inline-block',
                    }}
                  />
                  {slice.label} ({pct}%)
                </span>
                <strong className="tabular-nums">{formatMoney(slice.valueMinor, currency)}</strong>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
