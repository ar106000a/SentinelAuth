/**
 * Customers' mobile apps. A phone sends no Origin, so an app names itself in
 * this header instead, and the publishable key works for the ids the customer
 * registered.
 *
 * The id isn't proof: whoever writes a client can send any id. It is there so
 * that customers without an app aren't open to such requests, and so that a
 * wrong id gets a clear answer. Never base a decision about trust on it.
 */
export const APP_ID_HEADER = "X-SentinelAuth-App";

export const APP_ID_PATTERN = /^[A-Za-z][\w-]*(\.[\w-]+)+$/;

export const isRegisteredApp = (
  settings: { mobileApps?: string[] } | null,
  appId: string
): boolean =>
  (settings?.mobileApps ?? []).some(
    (id) => id.toLowerCase() === appId.toLowerCase()
  );
