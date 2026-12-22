import { useEffect, useState } from 'react';
import { Minus, Plus } from 'lucide-react';

export interface QuantityStepperProps {
  value: number;
  min?: number;
  max?: number;
  onChange: (next: number) => void;
  disabled?: boolean;
  label?: string;
}

export function QuantityStepper({
  value,
  min = 0,
  max = 999,
  onChange,
  disabled = false,
  label = 'Quantity',
}: QuantityStepperProps) {
  const [bumping, setBumping] = useState(false);

  useEffect(() => {
    setBumping(true);
    const id = window.setTimeout(() => setBumping(false), 180);
    return () => window.clearTimeout(id);
  }, [value]);

  return (
    <div className="pos-stepper" role="group" aria-label={label}>
      <button
        type="button"
        className="pos-stepper__btn"
        onClick={() => onChange(Math.max(min, value - 1))}
        disabled={disabled || value <= min}
        aria-label={`Decrease ${label.toLowerCase()}`}
      >
        <Minus size={18} aria-hidden="true" />
      </button>
      <span
        className={`pos-stepper__value tabular-nums ${bumping ? 'pos-stepper__value--bump' : ''}`}
        aria-live="polite"
      >
        {value}
      </span>
      <button
        type="button"
        className="pos-stepper__btn"
        onClick={() => onChange(Math.min(max, value + 1))}
        disabled={disabled || value >= max}
        aria-label={`Increase ${label.toLowerCase()}`}
      >
        <Plus size={18} aria-hidden="true" />
      </button>
    </div>
  );
}
