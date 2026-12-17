/**
 * The wall clock for api/ and src/services/, the one place there that reads it
 * (src/__tests__/sourceRules.test.ts checks). These stamp when this code fetched or built
 * something; a time a provider left out stays null instead.
 */

/** Now, as an ISO 8601 UTC string. */
export function nowIso(): string {
  return new Date().toISOString();
}

/** Now, in milliseconds since the epoch: for cache ages. */
export function nowMs(): number {
  return Date.now();
}
