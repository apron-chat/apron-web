/**
 * What became of a queued action the server didn't do, from how its request ended (`cause`): the one place the outbox
 * tells a wait from a refusal, so each way a request ends is decided here once, and tested here.
 *
 * - `lost`: gone with the connection; it goes again, as the same request, once connected.
 * - `timeout`: unanswered on a connection still up; it goes again, as the same request, in a moment.
 * - `rate`: the server asked to wait (`retry_after`) until `until`; going sooner is refused again, so it waits for every room.
 * - `internal`: the server failed on it (-32603), rather than refused it; it goes again, waiting longer each time.
 * - `refused`: anything else, an answer this client doesn't know included: it waits for you (Retry, Edit, Discard).
 *
 * Clients tell errors apart by their code only (PROTOCOL.md): a refusal keeps it (`refusedAs` too).
 */
import { ConnectionLost } from '$lib/protocol/client';
import { RequestTimeout } from '$lib/protocol/client-internals';
import { RateLimitError } from '$lib/protocol/client-types';

/** JSON-RPC's internal error: the server failed, rather than refused. */
export const INTERNAL_ERROR = -32603;

export type Outcome =
	| { readonly kind: 'lost' }
	| { readonly kind: 'timeout' }
	| { readonly kind: 'rate'; readonly until: number }
	| { readonly kind: 'internal'; readonly why: string }
	| { readonly kind: 'refused'; readonly why: string; readonly code?: number };

/** The connection went before the request was answered: it may go again as the same request. */
export function lostWithConnection(cause: unknown): boolean {
	return cause instanceof ConnectionLost || cause instanceof RequestTimeout;
}

/** An error's JSON-RPC code, if it carries one. */
export function codeOf(cause: unknown): number | undefined {
	const code = (cause as { code?: unknown } | null | undefined)?.code;
	return typeof code === 'number' ? code : undefined;
}

/** What became of an action whose request ended with `cause`, `connected` saying whether the connection is ready now. */
export function outcomeOf(cause: unknown, connected: boolean): Outcome {
	if (cause instanceof RequestTimeout && connected) return { kind: 'timeout' };
	if (lostWithConnection(cause) || !connected) return { kind: 'lost' };
	if (cause instanceof RateLimitError) return { kind: 'rate', until: cause.retryAt };
	const message = cause instanceof Error && cause.message ? cause.message : undefined;
	const code = codeOf(cause);
	if (code === INTERNAL_ERROR) return { kind: 'internal', why: message ? `The server had a problem: ${message}` : 'The server had a problem' };
	return { kind: 'refused', why: message ?? 'The server refused it', ...(code === undefined ? {} : { code }) };
}
