export type SkeletonVariant = 'text' | 'tile' | 'row';

export interface SkeletonLoaderProps {
  variant?: SkeletonVariant;
  count?: number;
  label?: string;
}

export function SkeletonLoader({
  variant = 'text',
  count = 1,
  label = 'Loading content',
}: SkeletonLoaderProps) {
  return (
    <div
      role="status"
      aria-label={label}
      style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-3)', width: '100%' }}
    >
      {Array.from({ length: count }).map((_, index) => (
        <span key={index} className={`pos-skeleton pos-skeleton--${variant}`} aria-hidden="true" />
      ))}
      <span className="sr-only">{label}</span>
    </div>
  );
}
