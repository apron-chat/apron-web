/**
 * How long the history kept on this device waits, in a module with no imports, so the end-to-end tests can
 * import these as they are and never keep copies of their own.
 */

/** The longest a batch of changes waits to be written. */
export const FLUSH_MS = 2000;

/**
 * How long a write that failed for a passing reason (`AbortError`, `UnknownError`: the browser gave up on the
 * transaction, not the disk on the data) waits before it is tried again, each time; after the last, keeping stops.
 */
export const WRITE_RETRY_MS = [2000, 10_000, 30_000];

/** How often a page left open (an installed app, a tab kept for days) prunes what has aged past the retention. */
export const PRUNE_MS = 6 * 60 * 60 * 1000;
