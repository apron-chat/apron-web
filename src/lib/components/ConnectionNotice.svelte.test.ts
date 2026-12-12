// @vitest-environment jsdom
import { flushSync } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ClientSnapshot } from '$lib/protocol/client';
import type { SessionView } from '$lib/ui/session.svelte';
import { render } from '$lib/test/dom';
import ConnectionNotice from './ConnectionNotice.svelte';

afterEach(() => {
	vi.useRealTimers();
});

/** A session reconnecting with the server's error and its wait (`retry_after`), as the client last emitted it. */
function limited(retryAfterMs: number) {
	const session = $state({
		connection: 'reconnecting',
		reconnectNeedsAttention: true,
		reconnectQuiet: false,
		waitingToReconnect: false,
		starting: false,
		stalled: false,
		snapshot: { status: 'reconnecting', authenticated: false, disconnectedAt: 1, error: 'Too many connections', retryAfterMs } as unknown as ClientSnapshot
	});
	return session;
}

const text = () => document.querySelector('[data-testid="connection-pill"]')?.textContent;
const heard = () => document.querySelector('[data-testid="connection-status"]')?.textContent;
const button = (name: string) => document.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`)!;
const tryAgain = () => button('Try Again');

describe('ConnectionNotice', () => {
	it('counts the server’s wait down while nothing is emitted, and offers Try Again once it is over', () => {
		vi.useFakeTimers({ now: 1_000_000 });
		const session = limited(3_000);
		render(ConnectionNotice, { session: session as unknown as SessionView, onretry: () => undefined });
		expect(text()).toBe('Too many connections. Retrying in 3s…');
		expect(tryAgain().disabled).toBe(true);
		vi.advanceTimersByTime(1_000);
		flushSync();
		expect(text()).toBe('Too many connections. Retrying in 2s…');
		// A screen reader hears the wait as it came, not every second of it.
		expect(heard()).toBe('Too many connections. Retrying in 3s…');
		vi.advanceTimersByTime(2_000);
		flushSync();
		expect(text()).toBe('Too many connections');
		expect(tryAgain().disabled).toBe(false);
		// Nothing ticks once it's over.
		expect(vi.getTimerCount()).toBe(0);
	});

	it('counts from when the wait ends, as each snapshot says it', () => {
		vi.useFakeTimers({ now: 1_000_000 });
		const session = limited(90_000);
		render(ConnectionNotice, { session: session as unknown as SessionView, onretry: () => undefined });
		expect(text()).toBe('Too many connections. Retrying in 2m…');
		vi.advanceTimersByTime(40_000);
		flushSync();
		expect(text()).toBe('Too many connections. Retrying in 50s…');
		// Another emit meanwhile says what is left then.
		session.snapshot = { ...session.snapshot, retryAfterMs: 50_000 };
		flushSync();
		expect(text()).toBe('Too many connections. Retrying in 50s…');
	});

	it('puts the pill away with its × until the connection’s state changes, still saying it to screen readers', () => {
		vi.useFakeTimers({ now: 1_000_000 });
		const session = limited(0);
		const dismissed = vi.fn();
		render(ConnectionNotice, { session: session as unknown as SessionView, onretry: () => undefined, ondismiss: dismissed });
		expect(document.querySelector('.ap-connection-pill')).not.toBeNull();
		button('Dismiss').click();
		flushSync();
		expect(dismissed).toHaveBeenCalledOnce();
		expect(document.querySelector('.ap-connection-pill')).toBeNull();
		expect(heard()).toBe('Too many connections');
		// Held, it asks you to sign in instead: something new to say, so it shows again, with Sign in in place of Try Again.
		session.snapshot = { ...session.snapshot, held: true } as unknown as ClientSnapshot;
		flushSync();
		expect(document.querySelector('.ap-connection-pill')).not.toBeNull();
		expect(button('Sign in')).not.toBeNull();
		// A new connection that found no way to sign in by itself (a lobby closed to guests): still Sign in.
		session.snapshot = { ...session.snapshot, held: undefined, signInDeclined: true } as unknown as ClientSnapshot;
		flushSync();
		expect(button('Sign in')).not.toBeNull();
	});

	it('shows the pill again the next time the connection needs you, once it was back in between', () => {
		const session = limited(0);
		render(ConnectionNotice, { session: session as unknown as SessionView, onretry: () => undefined });
		button('Dismiss').click();
		flushSync();
		expect(document.querySelector('.ap-connection-pill')).toBeNull();
		// Back, then down again: the client starts the new outage's clock.
		session.connection = 'connected';
		session.reconnectNeedsAttention = false;
		session.snapshot = { ...session.snapshot, status: 'connected', disconnectedAt: undefined } as unknown as ClientSnapshot;
		flushSync();
		session.connection = 'reconnecting';
		session.reconnectNeedsAttention = true;
		session.snapshot = { ...session.snapshot, status: 'reconnecting', disconnectedAt: 2 } as unknown as ClientSnapshot;
		flushSync();
		expect(document.querySelector('.ap-connection-pill')).not.toBeNull();
	});
	it('says nothing coming back from a way down it didn’t say, and “Connected” after one it did, in one live region', () => {
		const session = limited(0);
		Object.assign(session, { connection: 'connected', reconnectNeedsAttention: false });
		session.snapshot = { ...session.snapshot, status: 'connected', authenticated: true, disconnectedAt: undefined, error: undefined, retryAfterMs: undefined } as unknown as ClientSnapshot;
		render(ConnectionNotice, { session: session as unknown as SessionView, onretry: () => undefined });
		const region = document.querySelector('[data-testid="connection-status"]');
		expect(heard()).toBe('Connected');
		// Down, and back within its quiet first moments.
		Object.assign(session, { connection: 'reconnecting', reconnectQuiet: true });
		session.snapshot = { ...session.snapshot, status: 'reconnecting', authenticated: false, disconnectedAt: 1 } as unknown as ClientSnapshot;
		flushSync();
		expect(heard()).toBe('');
		session.connection = 'connected';
		session.reconnectQuiet = false;
		session.snapshot = { ...session.snapshot, status: 'connected', authenticated: true, disconnectedAt: undefined } as unknown as ClientSnapshot;
		flushSync();
		expect(heard()).toBe('');
		// Down past its first moments: said, then its way back is too.
		session.connection = 'reconnecting';
		session.snapshot = { ...session.snapshot, status: 'reconnecting', authenticated: false, disconnectedAt: 2 } as unknown as ClientSnapshot;
		flushSync();
		expect(heard()).toBe('Reconnecting…');
		// It stalls: the pill comes, and the same region says it.
		session.stalled = true;
		session.reconnectNeedsAttention = true;
		flushSync();
		expect(text()).toBe('Still trying to reconnect…');
		expect(document.querySelector('.ap-connection-pill [role="note"]')).not.toBeNull();
		expect(document.querySelector('[data-testid="connection-status"]')).toBe(region);
		expect(heard()).toBe('Still trying to reconnect…');
		session.connection = 'connected';
		session.stalled = false;
		session.reconnectNeedsAttention = false;
		session.snapshot = { ...session.snapshot, status: 'connected', authenticated: true, disconnectedAt: undefined } as unknown as ClientSnapshot;
		flushSync();
		expect(document.querySelector('.ap-connection-pill')).toBeNull();
		expect(heard()).toBe('Connected');
	});

	it('says a long check of the socket, and offers Try Again once it outlasts the stall', () => {
		const session = $state({
			connection: 'connected',
			reconnectNeedsAttention: false,
			reconnectQuiet: false,
			waitingToReconnect: false,
			starting: false,
			stalled: false,
			offlineShown: false,
			connectionWords: undefined as string | undefined,
			snapshot: { status: 'connected', authenticated: true, you: { user_id: 'u' }, checkingConnection: true } as unknown as ClientSnapshot
		});
		const retry = vi.fn();
		render(ConnectionNotice, { session: session as unknown as SessionView, onretry: retry });
		expect(heard()).toBe('Connected');
		session.connectionWords = 'Connecting…';
		flushSync();
		expect(heard()).toBe('Connecting…');
		expect(document.querySelector('.ap-connection-pill')).toBeNull();
		session.stalled = true;
		session.reconnectNeedsAttention = true;
		flushSync();
		expect(text()).toBe('Still trying to reconnect…');
		expect(heard()).toBe('Still trying to reconnect…');
		tryAgain().click();
		expect(retry).toHaveBeenCalledOnce();
	});
	it('says “Connected” after a way down it said, however quiet its last moments were', () => {
		const session = limited(0);
		Object.assign(session, { reconnectNeedsAttention: false, offlineShown: true });
		session.snapshot = { ...session.snapshot, error: undefined, retryAfterMs: undefined } as unknown as ClientSnapshot;
		render(ConnectionNotice, { session: session as unknown as SessionView, onretry: () => undefined });
		expect(heard()).toBe('Offline – Showing local history');
		// The network back: its first moments quiet, and back within them.
		Object.assign(session, { offlineShown: false, reconnectQuiet: true });
		flushSync();
		expect(heard()).toBe('');
		session.connection = 'connected';
		session.reconnectQuiet = false;
		session.snapshot = { ...session.snapshot, status: 'connected', authenticated: true, disconnectedAt: undefined } as unknown as ClientSnapshot;
		flushSync();
		expect(heard()).toBe('Connected');
	});

	it('shows the next stalled check’s pill, once one was put away', () => {
		const session = $state({
			connection: 'connected',
			reconnectNeedsAttention: true,
			reconnectQuiet: false,
			waitingToReconnect: false,
			starting: false,
			stalled: true,
			offlineShown: false,
			doubtStart: 1_000,
			connectionWords: 'Connecting…' as string | undefined,
			snapshot: { status: 'connected', authenticated: true, you: { user_id: 'u' }, checkingConnection: true } as unknown as ClientSnapshot
		});
		render(ConnectionNotice, { session: session as unknown as SessionView, onretry: () => undefined });
		button('Dismiss').click();
		flushSync();
		expect(document.querySelector('.ap-connection-pill')).toBeNull();
		// It answers; a while later another check stalls.
		Object.assign(session, { reconnectNeedsAttention: false, stalled: false, doubtStart: undefined, connectionWords: undefined });
		flushSync();
		Object.assign(session, { reconnectNeedsAttention: true, stalled: true, doubtStart: 90_000, connectionWords: 'Connecting…' });
		flushSync();
		expect(document.querySelector('.ap-connection-pill')).not.toBeNull();
	});
});
