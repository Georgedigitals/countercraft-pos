import { useId, type SelectHTMLAttributes } from 'react';
import { AlertCircle, ChevronDown } from 'lucide-react';

export interface SelectOption {
  value: string;
  label: string;
  disabled?: boolean;
}

export interface SelectProps extends SelectHTMLAttributes<HTMLSelectElement> {
  label: string;
  options: readonly SelectOption[];
  helperText?: string;
  error?: string;
}

export function Select({
  label,
  options,
  helperText,
  error,
  disabled,
  id,
  className = '',
  ...rest
}: SelectProps) {
  const generatedId = useId();
  const selectId = id ?? generatedId;
  const descId = `${selectId}-desc`;

  return (
    <div className={`pos-field ${className}`}>
      <label className="pos-field__label" htmlFor={selectId}>
        {label}
      </label>
      <div
        className={[
          'pos-field__control-wrap',
          error ? 'pos-field__control-wrap--error' : '',
          disabled ? 'pos-field__control-wrap--disabled' : '',
        ]
          .filter(Boolean)
          .join(' ')}
      >
        <select
          id={selectId}
          disabled={disabled}
          aria-invalid={Boolean(error) || undefined}
          aria-describedby={error || helperText ? descId : undefined}
          className="pos-field__select"
          {...rest}
        >
          {options.map((opt) => (
            <option key={opt.value} value={opt.value} disabled={opt.disabled}>
              {opt.label}
            </option>
          ))}
        </select>
        <ChevronDown className="pos-field__chevron" size={20} aria-hidden="true" />
      </div>
      {error ? (
        <span id={descId} className="pos-field__error" role="alert">
          <AlertCircle size={15} aria-hidden="true" />
          {error}
        </span>
      ) : helperText ? (
        <span id={descId} className="pos-field__helper">
          {helperText}
        </span>
      ) : null}
    </div>
  );
}
