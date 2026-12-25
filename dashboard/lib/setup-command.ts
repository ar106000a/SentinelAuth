import { API_URL as HOSTED } from "./quickstart-files";

/** An app's address for the API: the public one, which the JWKS URL starts with. */
export const publicApiUrl = (jwksUrl: string) => jwksUrl.split("/tenants/")[0];

/**
 * `npm create sentinelauth`, with the key filled in. Without the `--`, npm
 * would take --api for one of its own options.
 *
 * The address comes from the app's JWKS URL, not from lib/env: those addresses
 * are for the dashboard itself and may not work from anywhere else.
 */
export function setupCommand(publishableKey: string, jwksUrl?: string) {
  const command = `npm create sentinelauth@latest ${publishableKey}`;
  const api = jwksUrl ? publicApiUrl(jwksUrl) : HOSTED;
  return api === HOSTED ? command : `${command} -- --api ${api}`;
}
