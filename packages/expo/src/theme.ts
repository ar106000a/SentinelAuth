/** Colours and shape of `<SentinelAuthFlow />`. Names as on the web. */
export interface SentinelAuthTheme {
  primaryColor?: string;
  buttonTextColor?: string;
  textColor?: string;
  mutedTextColor?: string;
  borderColor?: string;
  errorColor?: string;
  /** Behind the form. "transparent" shows your own screen. */
  backgroundColor?: string;
  inputBackground?: string;
  borderRadius?: number;
  /** A font your app has loaded. */
  fontFamily?: string;
}

export type ResolvedTheme = Required<Omit<SentinelAuthTheme, "fontFamily">> &
  Pick<SentinelAuthTheme, "fontFamily">;

const LIGHT: ResolvedTheme = {
  primaryColor: "#4f46e5",
  buttonTextColor: "#ffffff",
  textColor: "#1f2937",
  mutedTextColor: "#6b7280",
  borderColor: "#d1d5db",
  errorColor: "#b91c1c",
  backgroundColor: "#ffffff",
  inputBackground: "#ffffff",
  borderRadius: 8,
};
const DARK: ResolvedTheme = {
  ...LIGHT,
  primaryColor: "#a5b4fc",
  buttonTextColor: "#1e1b4b",
  textColor: "#f3f4f6",
  mutedTextColor: "#9ca3af",
  borderColor: "#4b5563",
  errorColor: "#fca5a5",
  backgroundColor: "#111827",
  inputBackground: "#1f2937",
};

export function resolveTheme(
  dark: boolean,
  theme?: SentinelAuthTheme
): ResolvedTheme {
  return { ...(dark ? DARK : LIGHT), ...theme };
}
