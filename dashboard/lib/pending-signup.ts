/**
 * What someone typed on the sign-up form, kept in memory only while they go
 * to the page that asks for the emailed code. Gone after a page reload; the
 * code still works then, and signing in sends a new one.
 */
export interface PendingSignup {
  email: string;
  password: string;
  name: string;
}

let pending: PendingSignup | null = null;

export function setPendingSignup(value: PendingSignup | null) {
  pending = value;
}

export function getPendingSignup(email: string): PendingSignup | null {
  return pending?.email === email ? pending : null;
}
