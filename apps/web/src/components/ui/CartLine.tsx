import { Trash2 } from 'lucide-react';
import { formatMoney, multiplyMoneyByInt, type CurrencyCode, type MinorUnits } from '@pos/shared';
import { Button } from './Button';
import { QuantityStepper } from './QuantityStepper';

export interface CartLineProps {
  name: string;
  unitPrice: MinorUnits;
  quantity: number;
  currency: CurrencyCode;
  note?: string;
  onQuantityChange: (next: number) => void;
  onRemove: () => void;
}

export function CartLine({
  name,
  unitPrice,
  quantity,
  currency,
  note,
  onQuantityChange,
  onRemove,
}: CartLineProps) {
  const lineTotal = multiplyMoneyByInt(unitPrice, quantity);

  return (
    <div className="pos-cart-line">
      <div className="pos-cart-line__header">
        <div>
          <p className="pos-cart-line__title">{name}</p>
          <p className="pos-cart-line__sub tabular-nums">{formatMoney(unitPrice, currency)} each</p>
          {note && <span className="pos-cart-line__note">{note}</span>}
        </div>
        <p className="pos-cart-line__total tabular-nums">{formatMoney(lineTotal, currency)}</p>
      </div>

      <div className="pos-cart-line__controls">
        <QuantityStepper
          value={quantity}
          min={1}
          onChange={onQuantityChange}
          label={`Quantity for ${name}`}
        />
        <Button
          variant="ghost"
          size="icon"
          onClick={onRemove}
          aria-label={`Remove ${name} from cart`}
        >
          <Trash2 size={18} aria-hidden="true" />
        </Button>
      </div>
    </div>
  );
}
