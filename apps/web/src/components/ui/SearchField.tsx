import { useId, type ReactNode } from 'react';
import { Search, X } from 'lucide-react';

export interface SearchFieldProps {
  label?: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  trailingAction?: ReactNode;
  disabled?: boolean;
}

export function SearchField({
  label = 'Search',
  value,
  onChange,
  placeholder = 'Search by name, SKU or barcode...',
  trailingAction,
  disabled = false,
}: SearchFieldProps) {
  const inputId = useId();

  return (
    <div className="pos-field">
      <label className="sr-only" htmlFor={inputId}>
        {label}
      </label>
      <div
        className={['pos-field__control-wrap', disabled ? 'pos-field__control-wrap--disabled' : '']
          .filter(Boolean)
          .join(' ')}
      >
        <span className="pos-field__affix pos-field__affix--left" aria-hidden="true">
          <Search size={20} />
        </span>
        <input
          id={inputId}
          type="search"
          value={value}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          className="pos-field__input"
        />
        {value && !disabled && (
          <button
            type="button"
            className="pos-search__clear"
            onClick={() => onChange('')}
            aria-label="Clear search"
          >
            <X size={18} aria-hidden="true" />
          </button>
        )}
        {trailingAction && (
          <span className="pos-field__affix pos-field__affix--right">{trailingAction}</span>
        )}
      </div>
    </div>
  );
}
