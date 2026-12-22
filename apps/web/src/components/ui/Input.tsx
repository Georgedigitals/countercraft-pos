import { useId, type InputHTMLAttributes, type ReactNode } from 'react';
import { AlertCircle } from 'lucide-react';

export interface InputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'prefix'> {
  label: string;
  helperText?: string;
  error?: string;
  prefix?: ReactNode;
  suffix?: ReactNode;
  tabular?: boolean;
}

export function Input({
  label,
  helperText,
  error,
  prefix,
  suffix,
  tabular = false,
  disabled,
  id,
  className = '',
  ...rest
}: InputProps) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const descId = `${inputId}-desc`;

  return (
    <div className={`pos-field ${className}`}>
      <label className="pos-field__label" htmlFor={inputId}>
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
        {prefix && <span className="pos-field__affix pos-field__affix--left">{prefix}</span>}
        <input
          id={inputId}
          disabled={disabled}
          aria-invalid={Boolean(error) || undefined}
          aria-describedby={error || helperText ? descId : undefined}
          className={`pos-field__input ${tabular ? 'tabular-nums' : ''}`}
          {...rest}
        />
        {suffix && <span className="pos-field__affix pos-field__affix--right">{suffix}</span>}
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
