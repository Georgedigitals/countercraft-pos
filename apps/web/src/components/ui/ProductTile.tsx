import { formatMoney, type CurrencyCode, type MinorUnits } from '@pos/shared';
import { StatusBadge } from './StatusBadge';

export type CategoryTone = 'clay' | 'sage' | 'ochre' | 'slate' | 'plum' | 'stone';
export type StockLevel = 'in_stock' | 'low_stock' | 'out_of_stock';

export interface ProductTileProps {
  name: string;
  category: string;
  categoryTone: CategoryTone;
  sku?: string;
  price: MinorUnits;
  currency: CurrencyCode;
  stockCount: number;
  stockLevel: StockLevel;
  inactive?: boolean;
  onSelect?: () => void;
}

export function ProductTile({
  name,
  category,
  categoryTone,
  sku,
  price,
  currency,
  stockCount,
  stockLevel,
  inactive = false,
  onSelect,
}: ProductTileProps) {
  const stockBadge =
    stockLevel === 'out_of_stock' ? (
      <StatusBadge tone="danger" label="OUT OF STOCK" />
    ) : stockLevel === 'low_stock' ? (
      <StatusBadge tone="warning" label={`LOW · ${stockCount}`} />
    ) : (
      <StatusBadge tone="neutral" label={`${stockCount} IN STOCK`} />
    );

  return (
    <button
      type="button"
      className={`pos-product-tile pos-product-tile--${categoryTone}`}
      onClick={onSelect}
      disabled={inactive}
      aria-label={`${name}, ${formatMoney(price, currency)}, ${stockCount} in stock`}
    >
      <div>
        <div className="pos-product-tile__top">
          <span className="pos-product-tile__category">{category}</span>
          {inactive && <StatusBadge tone="neutral" label="INACTIVE" />}
        </div>
        <div className="pos-product-tile__name">{name}</div>
        {sku && <div className="pos-product-tile__meta tabular-nums">SKU {sku}</div>}
      </div>

      <div className="pos-product-tile__footer">
        <span className="pos-product-tile__price tabular-nums">{formatMoney(price, currency)}</span>
        {stockBadge}
      </div>
    </button>
  );
}
