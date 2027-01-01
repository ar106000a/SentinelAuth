/**
 * A name for a device that people recognise in a list of their sessions, such
 * as "Chrome on macOS". Only for show: anyone can send any user agent.
 */
const BROWSERS: [RegExp, string][] = [
  // Most call themselves Chrome and Safari too, so these come last.
  [/\bEdg(e|A|iOS)?\//, "Edge"],
  [/\bOPR\//, "Opera"],
  [/\bSamsungBrowser\//, "Samsung Internet"],
  [/\b(Firefox|FxiOS)\//, "Firefox"],
  [/\b(Chrome|CriOS)\//, "Chrome"],
  [/\bSafari\//, "Safari"],
  // What apps send when they call the API themselves.
  [/\b(okhttp|CFNetwork|Expo)\//i, "App"],
];

const SYSTEMS: [RegExp, string][] = [
  [/\biPhone\b/, "iPhone"],
  [/\biPad\b/, "iPad"],
  [/\b(Android|okhttp)\b/i, "Android"],
  [/\bWindows\b/, "Windows"],
  [/\bCrOS\b/, "ChromeOS"],
  [/\b(Macintosh|Mac OS X)\b/, "macOS"],
  [/\bLinux\b/, "Linux"],
  [/\bDarwin\//, "iOS"],
];

const firstMatch = (list: [RegExp, string][], text: string) =>
  list.find(([pattern]) => pattern.test(text))?.[1];

export function deviceName(userAgent: string | null): string {
  const browser = userAgent && firstMatch(BROWSERS, userAgent);
  const system = userAgent && firstMatch(SYSTEMS, userAgent);
  if (browser && system) return `${browser} on ${system}`;
  return browser || system || "Unknown device";
}
