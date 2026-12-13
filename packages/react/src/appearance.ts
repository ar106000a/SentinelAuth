import type { CSSProperties } from "react";

/**
 * Theme for SentinelAuth's components. Each value becomes a
 * `--sentinel-*` CSS custom property, which inherits through the
 * components' Shadow DOM. Set it once on <SentinelAuthProvider> or per
 * component; component values win.
 */
export interface SentinelAuthAppearance {
  variables?: {
    fontFamily?: string;
    primaryColor?: string;
    primaryHoverColor?: string;
    buttonTextColor?: string;
    textColor?: string;
    mutedTextColor?: string;
    borderColor?: string;
    errorColor?: string;
    successColor?: string;
    /** Form card background. Use "transparent" to sit inside your own card. */
    backgroundColor?: string;
    inputBackground?: string;
    borderRadius?: string;
    spacing?: string;
    /** Inner padding of the form card, e.g. "0" inside your own card. */
    padding?: string;
    /** Max width of forms, e.g. "100%" to fill the container. */
    maxWidth?: string;
    qrSize?: string;
    qrBackground?: string;
    secretBackground?: string;
  };
}

const toKebab = (k: string) =>
  k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);

/** Converts an appearance object to inline style with --sentinel-* variables. */
export function appearanceToStyle(
  appearance?: SentinelAuthAppearance
): CSSProperties {
  const style: Record<string, string> = {};
  for (const [key, value] of Object.entries(appearance?.variables ?? {})) {
    if (value !== undefined && value !== "")
      style[`--sentinel-${toKebab(key)}`] = value;
  }
  return style as CSSProperties;
}

/** Props every SentinelAuth component accepts for styling its host element. */
export interface SentinelAuthElementProps {
  className?: string;
  style?: CSSProperties;
  appearance?: SentinelAuthAppearance;
}

export function hostProps({
  className,
  style,
  appearance,
}: SentinelAuthElementProps): {
  class: string | undefined;
  style: CSSProperties;
} {
  return {
    class: className,
    style: { ...appearanceToStyle(appearance), ...style },
  };
}
