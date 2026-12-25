/** Escapes the wildcards of LIKE, for text that people type in a search. */
export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (m) => `\\${m}`);
}

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Postgres refuses to compare an ID with anything else. */
export function isUuid(value: string): boolean {
  return UUID_PATTERN.test(value);
}
