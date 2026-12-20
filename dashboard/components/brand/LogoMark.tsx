/**
 * The SentinelAuth mark: a keyhole inside a risk gauge (brand/README.md).
 * Decorative: always shown next to the name, so screen readers skip it. The
 * gauge uses the risk colour tokens and the keyhole the primary text colour.
 */
export function LogoMark({ className = "h-6 w-6" }: { className?: string }) {
  return (
    <svg
      viewBox="76 96 360 312"
      className={className}
      aria-hidden="true"
      focusable="false"
    >
      <g fill="none" strokeWidth="38" strokeLinecap="round">
        <path
          d="M139.16 382.37 A156 156 0 0 1 139.16 175.63"
          stroke="var(--color-risk-low)"
        />
        <path
          d="M152.63 162.16 A156 156 0 0 1 359.37 162.16"
          stroke="var(--color-risk-mid)"
        />
        <path
          d="M372.84 175.63 A156 156 0 0 1 372.84 382.37"
          stroke="var(--color-risk-high)"
        />
      </g>
      <path
        d="M274 306.14 L291 384 Q291 395 280 395 L232 395 Q221 395 221 384 L238 306.14 A58 58 0 1 1 274 306.14 Z"
        fill="var(--color-text-primary)"
      />
    </svg>
  );
}
