/**
 * Why a WebSocket handshake failed, as far as a browser can tell: it hides the handshake's answer from the page, so
 * the client asks over plain HTTP instead (EXT.md §5).
 */
import { RETRY_AFTER_MAX_MS } from './client-internals';
import { isJsonObject } from './types';

/** How long the questions may take, together, before the client gives up on them and reconnects as before. */
export const DIAGNOSE_MS = 4_000;

/** Why the handshake failed: in the server's words, or the client's best guess; `until`, the wait the server asked for. */
export interface HandshakeRefusal {
	message: string;
	until?: number;
}

/**
 * What the client says when the server answered over HTTP but its handshake failed, and the server's answers can't
 * be read from this page (no CORS headers): most often, the server doesn't let web clients from this page's origin
 * connect. Its other causes look the same from here (a proxy that drops the upgrade or answers for a backend that is
 * down, a redirect the socket can't follow, a wrong path), so the client says this only where they are less likely:
 * of a server it hasn't connected to, at an address with a path (`diagnoseHandshake`).
 */
export function originRefused(origin = globalThis.location?.origin): string {
	return `Connection refused by server: Check if ${hostOf(origin) ?? 'this app'} is an allowed origin.`;
}

/** The host of `origin`, as people know the site: none outside a browser, or for an opaque origin (`null`), as an app's own page may have. */
function hostOf(origin: string | undefined): string | undefined {
	try {
		return origin && origin !== 'null' ? new URL(origin).host || undefined : undefined;
	} catch {
		return undefined;
	}
}

/**
 * After a handshake to `wsUrl` that failed, asks the server why (EXT.md §5): `GET` its URL over HTTP with
 * `?apron_connection_status=1`. A reply marked `Apron-Connection-Status: 1`, with status 403, 429 or 503 and a JSON
 * `{error}`, is the server's refusal, with any `Retry-After`. Any other reply says nothing.
 *
 * With `guess`, a request the browser blocked (it answered without CORS headers, or not at all) is asked again
 * without CORS: an answer there, which the page can't read, means something answers at the address, and the guess
 * is that it turns this page's origin away (`originRefused`). Not at a server's root: a bare host typed for a server
 * reads as its root, which, where the server is elsewhere (such as aprond's `/ws`), is likely a website that answers.
 *
 * Resolves undefined when nothing can be said, `signal` aborted, or the questions outlast `DIAGNOSE_MS`.
 */
export async function diagnoseHandshake(wsUrl: string, { signal, guess = false, fetcher = (...args) => fetch(...args) }: {
	signal?: AbortSignal;
	guess?: boolean;
	fetcher?: typeof fetch;
} = {}): Promise<HandshakeRefusal | undefined> {
	let url: URL;
	try {
		url = new URL(wsUrl);
	} catch {
		return undefined;
	}
	// Timers rather than `AbortSignal.timeout` and `.any`, which older browsers lack (and fake timers don't run).
	const controller = new AbortController();
	const abort = () => controller.abort();
	const timer = setTimeout(abort, DIAGNOSE_MS);
	if (signal?.aborted) abort();
	signal?.addEventListener('abort', abort, { once: true });
	try {
		return await ask(url, controller.signal, guess && url.pathname !== '/', fetcher);
	} finally {
		clearTimeout(timer);
		signal?.removeEventListener('abort', abort);
	}
}

async function ask(url: URL, aborted: AbortSignal, guess: boolean, fetcher: typeof fetch): Promise<HandshakeRefusal | undefined> {
	url.protocol = url.protocol === 'wss:' ? 'https:' : 'http:';
	url.searchParams.set('apron_connection_status', '1');
	let response: Response;
	try {
		response = await fetcher(url, { credentials: 'omit', cache: 'no-store', redirect: 'error', signal: aborted });
	} catch (cause) {
		// Blocked, rather than given up on: asked again where it may be a guess.
		if (!guess || aborted.aborted || !(cause instanceof TypeError)) return undefined;
		return await answers(url, aborted, fetcher) ? { message: originRefused() } : undefined;
	}
	try {
		// Any server answers the GET; only the marker says the reply is a connection status.
		if (response.headers.get('Apron-Connection-Status') !== '1') return undefined;
		if (![403, 429, 503].includes(response.status) || !response.headers.get('content-type')?.includes('application/json')) return undefined;
		const body: unknown = await response.json();
		if (aborted.aborted || !isJsonObject(body) || typeof body.error !== 'string' || !body.error.trim()) return undefined;
		let until: number | undefined;
		const retry = response.headers.get('Retry-After');
		if (retry) {
			const delay = /^\d+$/.test(retry) ? Number(retry) * 1_000 : Date.parse(retry) - Date.now();
			if (Number.isFinite(delay) && delay > 0) until = Date.now() + Math.min(delay, RETRY_AFTER_MAX_MS);
		}
		return { message: body.error.slice(0, 300), until };
	} catch {
		return undefined;
	}
}

/**
 * Whether `url` answers at all, CORS aside: a `no-cors` request resolves with an opaque response the page can't
 * read, whatever its status, where the server answered; it fails where the server is down or unreachable from here
 * (offline, DNS, TLS, mixed content). Redirects are followed, which `no-cors` requires.
 */
async function answers(url: URL, signal: AbortSignal, fetcher: typeof fetch): Promise<boolean> {
	try {
		await fetcher(url, { mode: 'no-cors', credentials: 'omit', cache: 'no-store', signal });
		return !signal.aborted;
	} catch {
		return false;
	}
}
