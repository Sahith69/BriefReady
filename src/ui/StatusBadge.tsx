import type { StatusVisual } from './statusMeta.ts';

interface StatusBadgeProps {
  visual: StatusVisual;
}

export function StatusBadge({ visual }: StatusBadgeProps) {
  return (
    <span className={`badge-pill badge-pill-${visual.variant}`}>
      <span className="badge-pill-icon" aria-hidden="true">
        {visual.symbol}
      </span>
      <span>{visual.label}</span>
    </span>
  );
}
