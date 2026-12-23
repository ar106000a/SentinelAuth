/** Keep in step with package.json: a test compares them. */
export const SDK_VERSION = "0.4.0";

/**
 * Tells the API which version the app uses, so that the dashboard can warn
 * before the owner turns on something this version can't handle. In the address
 * and not in a header: an older API would refuse an unknown header.
 */
export const withVersion = (path: string): string =>
  `${path}?sdk=${SDK_VERSION}`;
