"use client";

export interface RiskThresholdSliderProps {
  /** For its <label>. */
  id: string;
  value: number;
  onChange: (value: number) => void;
  disabled?: boolean;
}

export function RiskThresholdSlider({
  id,
  value,
  onChange,
  disabled,
}: RiskThresholdSliderProps) {
  return (
    <div className="space-y-2">
      <div className="flex items-baseline justify-between gap-4">
        <span className="text-caption">
          Lower it to challenge more logins; raise it to challenge fewer.
        </span>
        <output
          htmlFor={id}
          className="font-display text-lg font-semibold tabular-nums"
        >
          {value.toFixed(2)}
        </output>
      </div>
      <input
        id={id}
        type="range"
        min={0}
        max={1}
        step={0.01}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(parseFloat(e.target.value))}
        aria-valuetext={value.toFixed(2)}
        className="risk-slider"
      />
    </div>
  );
}
