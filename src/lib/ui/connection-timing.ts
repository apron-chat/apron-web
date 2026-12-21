/**
 * How the page times what it says of the connection (`SessionView`). Kept apart, with no imports, so the end-to-end
 * tests read the same values rather than copies of them.
 */

/** How long a reconnect may run quietly before the UI escalates and offers a manual retry. */
export const RECONNECT_STALL_MS = 10_000;
/**
 * How long the way back from a dropped connection shows nothing at all: no "Reconnecting…" or "Checking for new
 * messages…" pill, no loading marks on the rooms. A reconnect that's done by then (most are) goes unseen.
 */
export const RECONNECT_QUIET_MS = 1_500;
/**
 * How long the connection has to be in doubt before the room header's line says something is under way: a check
 * of a socket that may have died while the page was away, or the way back from one that did. A live socket answers
 * well within it, even on a phone's network just woken, so a check that finds it alive shows nothing; nor does a
 * quick way back, as switching apps on a phone often brings. Past the reconnect's quiet moments (`RECONNECT_QUIET_MS`).
 */
export const CONNECTION_LINE_AFTER_MS = 2_000;
/**
 * How long the connection has to be in doubt before it's said in words outside the account bar (the start screen, and
 * to screen readers): "Connecting…" or "Reconnecting…".
 */
export const CONNECTION_WORDS_AFTER_MS = 5_000;
