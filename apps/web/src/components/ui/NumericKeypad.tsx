import { Delete } from 'lucide-react';

export interface NumericKeypadProps {
  onDigit: (digit: string) => void;
  onBackspace: () => void;
  onClear: () => void;
  onConfirm?: () => void;
  confirmLabel?: string;
  allowDecimal?: boolean;
  disabled?: boolean;
}

const DIGITS = ['1', '2', '3', '4', '5', '6', '7', '8', '9'] as const;

export function NumericKeypad({
  onDigit,
  onBackspace,
  onClear,
  onConfirm,
  confirmLabel = 'Confirm',
  allowDecimal = true,
  disabled = false,
}: NumericKeypadProps) {
  return (
    <div className="pos-keypad" role="group" aria-label="Numeric keypad">
      {DIGITS.map((digit) => (
        <button
          key={digit}
          type="button"
          className="pos-keypad__key tabular-nums"
          onClick={() => onDigit(digit)}
          disabled={disabled}
        >
          {digit}
        </button>
      ))}

      <button
        type="button"
        className="pos-keypad__key pos-keypad__key--utility"
        onClick={allowDecimal ? () => onDigit('.') : onClear}
        disabled={disabled}
        aria-label={allowDecimal ? 'Decimal point' : 'Clear'}
      >
        {allowDecimal ? '.' : 'CLR'}
      </button>

      <button
        type="button"
        className="pos-keypad__key tabular-nums"
        onClick={() => onDigit('0')}
        disabled={disabled}
      >
        0
      </button>

      <button
        type="button"
        className="pos-keypad__key pos-keypad__key--utility"
        onClick={onBackspace}
        disabled={disabled}
        aria-label="Backspace"
      >
        <Delete size={22} aria-hidden="true" />
      </button>

      {allowDecimal && (
        <button
          type="button"
          className="pos-keypad__key pos-keypad__key--utility"
          style={{ gridColumn: 'span 3' }}
          onClick={onClear}
          disabled={disabled}
        >
          Clear
        </button>
      )}

      {onConfirm && (
        <button
          type="button"
          className="pos-keypad__key pos-keypad__key--confirm"
          onClick={onConfirm}
          disabled={disabled}
        >
          {confirmLabel}
        </button>
      )}
    </div>
  );
}
