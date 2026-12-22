import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react';
import { Button } from './Button';

export type ToastTone = 'success' | 'warning' | 'error' | 'info';

export interface ToastProps {
  tone: ToastTone;
  title: string;
  description?: string;
  onDismiss?: () => void;
}

const ICONS: Record<ToastTone, typeof Info> = {
  success: CheckCircle2,
  warning: AlertTriangle,
  error: XCircle,
  info: Info,
};

export function Toast({ tone, title, description, onDismiss }: ToastProps) {
  const Icon = ICONS[tone];
  return (
    <div className={`pos-toast pos-toast--${tone}`} role="status" aria-live="polite">
      <Icon size={20} style={{ flexShrink: 0, marginTop: 2 }} aria-hidden="true" />
      <div className="pos-toast__content">
        <p className="pos-toast__title">{title}</p>
        {description && <p className="pos-toast__desc">{description}</p>}
      </div>
      {onDismiss && (
        <Button variant="ghost" size="icon" onClick={onDismiss} aria-label="Dismiss notification">
          <X size={18} aria-hidden="true" />
        </Button>
      )}
    </div>
  );
}
