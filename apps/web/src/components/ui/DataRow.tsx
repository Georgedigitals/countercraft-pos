import type { ReactNode } from 'react';

export interface DataRowCell {
  label: string;
  value: ReactNode;
  tabular?: boolean;
}

export interface DataRowProps {
  title: string;
  subtitle?: string;
  cells: readonly DataRowCell[];
  trailing?: ReactNode;
}

export function DataRow({ title, subtitle, cells, trailing }: DataRowProps) {
  return (
    <div className="pos-data-row">
      <div className="pos-data-row__primary">
        <span className="pos-data-row__title">{title}</span>
        {subtitle && <span className="pos-data-row__subtitle tabular-nums">{subtitle}</span>}
      </div>

      <div className="pos-data-row__cells">
        {cells.map((cell) => (
          <div key={cell.label} className="pos-data-row__cell">
            <span className="pos-data-row__cell-label">{cell.label}</span>
            <span className={`pos-data-row__cell-value ${cell.tabular ? 'tabular-nums' : ''}`}>
              {cell.value}
            </span>
          </div>
        ))}
      </div>

      {trailing && <div className="pos-data-row__trailing">{trailing}</div>}
    </div>
  );
}
