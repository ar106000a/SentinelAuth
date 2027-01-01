const n = (value: number) => value.toLocaleString("en-US");

/** How much of a limit is used: amber from 80%, red at 100%. */
export function Meter({
  label,
  used,
  limit,
}: {
  label: string;
  used: number;
  limit: number;
}) {
  const share = Math.min(used / limit, 1);
  const color =
    share >= 1
      ? "var(--color-danger)"
      : share >= 0.8
        ? "var(--color-risk-mid)"
        : "var(--color-text-primary)";
  return (
    <div>
      <p className="text-caption">{label}</p>
      <p className="mt-0.5 tabular-nums">
        <span className="font-display text-xl font-semibold tracking-[-0.02em]">
          {n(used)}
        </span>{" "}
        <span className="text-caption">of {n(limit)}</span>
      </p>
      <div
        role="meter"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={limit}
        aria-valuenow={Math.min(used, limit)}
        aria-valuetext={`${n(used)} of ${n(limit)}`}
        className="mt-2 h-1.5 overflow-hidden rounded-[var(--radius-full)] bg-[var(--color-surface-raised)]"
      >
        <div
          className="h-full rounded-[var(--radius-full)]"
          style={{ width: `${share * 100}%`, backgroundColor: color }}
        />
      </div>
    </div>
  );
}
