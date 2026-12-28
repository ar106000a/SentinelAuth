import { SITE_URL } from "@/lib/env";

export type Theme = "dark" | "light";

/**
 * The chosen theme, in a cookie and not in local storage: the website and the
 * dashboard have different addresses, and only a cookie can cover both. It is
 * written when someone uses the switch, never before.
 */
const COOKIE = "sentinel_theme";
const ONE_YEAR = 365 * 24 * 60 * 60;

/**
 * Runs in <head>, before anything is drawn, so a light page never flashes
 * dark. Pages stay the same for everyone on the server and can be cached.
 */
export const THEME_SCRIPT = `/(?:^|; )${COOKIE}=light(?:;|$)/.test(document.cookie)&&(document.documentElement.dataset.theme="light")`;

export function currentTheme(): Theme {
  return document.documentElement.dataset.theme === "light" ? "light" : "dark";
}

export function savedTheme(): Theme {
  return document.cookie.split("; ").includes(`${COOKIE}=light`)
    ? "light"
    : "dark";
}

export function applyTheme(theme: Theme) {
  if (theme === "light") document.documentElement.dataset.theme = "light";
  else delete document.documentElement.dataset.theme;
}

export function saveTheme(theme: Theme) {
  const site = new URL(SITE_URL).hostname;
  // The website's domain also covers dashboard.<domain>. Left out anywhere
  // else, such as localhost, where the cookie stays with the one address.
  const shared =
    site.includes(".") &&
    (location.hostname === site || location.hostname.endsWith(`.${site}`));
  document.cookie = [
    `${COOKIE}=${theme}`,
    "Path=/",
    `Max-Age=${ONE_YEAR}`,
    "SameSite=Lax",
    ...(shared ? [`Domain=${site}`] : []),
    ...(location.protocol === "https:" ? ["Secure"] : []),
  ].join("; ");
}
