import type { ReactNode } from 'react';
import { AlertTriangle, Inbox, WifiOff } from 'lucide-react';

export type EmptyStateMode = 'empty' | 'error' | 'offline';

export interface EmptyStateProps {
  mode?: EmptyStateMode;
  title: string;
  description: string;
  icon?: ReactNode;
  action?: ReactNode;
}

const DEFAULT_ICONS: Record<EmptyStateMode, ReactNode> = {
  empty: <Inbox size={24} aria-hidden="true" />,
  error: <AlertTriangle size={24} aria-hidden="true" />,
  offline: <WifiOff size={24} aria-hidden="true" />,
};

export function EmptyState({ mode = 'empty', title, description, icon, action }: EmptyStateProps) {
  return (
    <div
      className={`pos-empty ${mode !== 'empty' ? `pos-empty--${mode}` : ''}`}
      role={mode === 'error' ? 'alert' : 'status'}
    >
      <div className="pos-empty__icon">{icon ?? DEFAULT_ICONS[mode]}</div>
      <div>
        <h3 className="pos-empty__title">{title}</h3>
        <p className="pos-empty__desc">{description}</p>
      </div>
      {action}
    </div>
  );
}
