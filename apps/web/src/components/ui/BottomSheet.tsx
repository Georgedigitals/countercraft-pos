import { useEffect, useId, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { Button } from './Button';

export interface BottomSheetProps {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  footer?: ReactNode;
}

export function BottomSheet({ open, onClose, title, children, footer }: BottomSheetProps) {
  const titleId = useId();

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="pos-overlay pos-overlay--sheet"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="pos-sheet" role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <div className="pos-sheet__handle" aria-hidden="true" />
        <div className="pos-dialog__header">
          <h2 id={titleId} className="pos-dialog__title">
            {title}
          </h2>
          <Button variant="ghost" size="icon" onClick={onClose} aria-label="Close sheet">
            <X size={20} aria-hidden="true" />
          </Button>
        </div>
        <div className="pos-dialog__body">{children}</div>
        {footer && <div className="pos-dialog__footer">{footer}</div>}
      </div>
    </div>
  );
}
