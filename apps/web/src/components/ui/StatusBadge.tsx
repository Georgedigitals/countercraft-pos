import type { ReactNode } from 'react';
import { AlertTriangle, CheckCircle2, CloudOff, Info, RefreshCw, Wifi } from 'lucide-react';
import type { ConnectionStatus } from '@pos/shared';

export type BadgeTone = 'success' | 'warning' | 'danger' | 'neutral';

export interface StatusBadgeProps {
  connectionStatus?: ConnectionStatus;
  tone?: BadgeTone;
  label?: string;
  icon?: ReactNode;
}

const CONNECTION_PRESETS: Record<
  ConnectionStatus,
  { tone: BadgeTone; label: string; icon: ReactNode }
> = {
  online: {
    tone: 'success',
    label: 'ONLINE',
    icon: <Wifi size={14} aria-hidden="true" />,
  },
  offline: {
    tone: 'warning',
    label: 'OFFLINE (SAVING LOCALLY)',
    icon: <CloudOff size={14} aria-hidden="true" />,
  },
  syncing: {
    tone: 'neutral',
    label: 'SYNCING',
    icon: <RefreshCw size={14} className="pos-btn__spinner" aria-hidden="true" />,
  },
  sync_error: {
    tone: 'danger',
    label: 'SYNC ERROR',
    icon: <AlertTriangle size={14} aria-hidden="true" />,
  },
};

const DEFAULT_TONE_ICONS: Record<BadgeTone, ReactNode> = {
  success: <CheckCircle2 size={14} aria-hidden="true" />,
  warning: <AlertTriangle size={14} aria-hidden="true" />,
  danger: <AlertTriangle size={14} aria-hidden="true" />,
  neutral: <Info size={14} aria-hidden="true" />,
};

export function StatusBadge({ connectionStatus, tone, label, icon }: StatusBadgeProps) {
  const preset = connectionStatus ? CONNECTION_PRESETS[connectionStatus] : undefined;
  const resolvedTone = tone ?? preset?.tone ?? 'neutral';
  const resolvedLabel = label ?? preset?.label ?? 'STATUS';
  const resolvedIcon = icon ?? preset?.icon ?? DEFAULT_TONE_ICONS[resolvedTone];

  return (
    <span className={`pos-badge pos-badge--${resolvedTone}`} role="status">
      {resolvedIcon}
      <span>{resolvedLabel}</span>
    </span>
  );
}
