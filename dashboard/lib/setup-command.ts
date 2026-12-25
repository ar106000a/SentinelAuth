import { API_URL } from "./env";
import { API_URL as HOSTED } from "./quickstart-files";

/**
 * `npm create sentinelauth`, with the key filled in. Without the `--`, npm
 * would take --api for one of its own options.
 */
export const setupCommand = (publishableKey: string) =>
  `npm create sentinelauth@latest ${publishableKey}${
    API_URL === HOSTED ? "" : ` -- --api ${API_URL}`
  }`;
