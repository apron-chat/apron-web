import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConnectionLost } from '$lib/protocol/client';
import { RequestTimeout } from '$lib/protocol/client-internals';
import { RateLimitError } from '$lib/protocol/client-types';
import type { Embed } from '$lib/protocol/types';
import { AGAIN_TRIES, INTERNAL_AGAIN_MS, Outbox, TIMED_OUT_AGAIN_MS, type OutboxHost } from './outbox.svelte';
import { lostWithConnection } from './outcome';
import { PaneDrafts } from './pane-drafts.svelte';
import type { QueuedAction, QueuedMessage } from './storage';

/** What the outbox would send, as the test plays the server: each send waits for `answer` (or `refuse`, `lose`). */
function host(options: { ready?: boolean; place?: OutboxHost['placeOf']; embeds?: Embed[]; previews?: OutboxHost['previews'] } = {}) {
	const drafts = new PaneDrafts();
	const sends: Array<{ roomId: string; message: QueuedAction; resolve: () => void; reject: (cause: unknown) => void }> = [];
	const sent: string[] = [];
	const state = { ready: options.ready ?? true };
	const outbox = new Outbox({
		queuedKeys: () => drafts.queuedKeys,
		queuedIn: (key) => drafts.queuedIn(key),
		replaceQueued: (key, action, id) => drafts.replaceQueued(key, action, id),
		unqueue: (key, id) => drafts.unqueue(key, id),
		ready: () => state.ready,
		placeOf: options.place ?? ((key) => ({ room: key })),
		previews: options.previews ?? (async () => options.embeds ?? []),
		newest: (roomId) => (roomId === 'lobby' ? '100' : undefined),
		send: (roomId, message) => new Promise<void>((resolve, reject) => sends.push({ roomId, message, resolve, reject })),
		sent: (_key, action) => sent.push(action.id)
	});
	return { drafts, outbox, sends, state, sent };
}

const message = (id: string, text = id): QueuedMessage => ({ kind: 'message', id, text, at: 0 });
const about = { text: 'Hello', who: 'Ada' };

/** Lets the outbox's awaits run. */
const settle = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('Outbox', () => {
	it('sends each room’s messages one at a time, in order, as the request each was queued as', async () => {
		const { drafts, outbox, sends, sent } = host({ embeds: [{ url: 'https://a.example/' } as Embed] });
		drafts.queue('lobby', message('q1'));
		drafts.queue('lobby', message('q2'));
		outbox.flush();
		await settle();
		expect(sends.map((each) => each.message.id)).toEqual(['q1']);
		expect(outbox.sending).toEqual(new Set(['q1']));
		// Its previews are kept with it before it goes, so going again sends it the same; and where the room was.
		expect(drafts.queuedIn('lobby')[0]).toMatchObject({ sent: { embeds: [{ url: 'https://a.example/' }], since: '100' } });
		sends[0].resolve();
		await settle();
		expect(sends.map((each) => each.message.id)).toEqual(['q1', 'q2']);
		sends[1].resolve();
		await settle();
		expect(drafts.queuedKeys).toEqual([]);
		expect(sent).toEqual(['q1', 'q2']);
		expect(outbox.sending.size).toBe(0);
	});

	it('sends a message with no previews on their way at once, as it is queued', () => {
		const { drafts, outbox, sends } = host({ previews: () => [] });
		drafts.queue('lobby', message('q1'));
		outbox.flush();
		expect(sends.map((each) => each.message.id)).toEqual(['q1']);
	});

	it('waits for the connection, and stops when it goes, sending the one it lost again as the same request', async () => {
		const { drafts, outbox, sends, state, sent } = host({ ready: false });
		drafts.queue('lobby', message('q1'));
		outbox.flush();
		await settle();
		expect(sends).toEqual([]);
		state.ready = true;
		outbox.flush();
		await settle();
		sends[0].reject(new ConnectionLost('Connection closed', true));
		await settle();
		expect(drafts.queuedIn('lobby').map((each) => each.id)).toEqual(['q1']);
		expect(sent).toEqual([]);
		outbox.flush();
		await settle();
		expect(sends).toHaveLength(2);
		expect(sends[1].message).toEqual(sends[0].message);
		sends[1].resolve();
		await settle();
		expect(sent).toEqual(['q1']);
	});

	it('sends one the server didn’t answer in time again in a moment, as the same request, while still connected', async () => {
		const { drafts, outbox, sends } = host();
		drafts.queue('lobby', message('q1'));
		outbox.flush();
		await settle();
		sends[0].reject(new RequestTimeout('message'));
		await settle();
		expect(sends).toHaveLength(1);
		expect(drafts.queuedIn('lobby')[0].failed).toBeUndefined();
		await vi.advanceTimersByTimeAsync(TIMED_OUT_AGAIN_MS);
		expect(sends).toHaveLength(2);
		expect(sends[1].message).toEqual(sends[0].message);
	});

	it('keeps one whose request failed as the connection went (Disconnect), to go again as the same request', async () => {
		const { drafts, outbox, sends, state } = host();
		drafts.queue('lobby', message('q1'));
		outbox.flush();
		await settle();
		state.ready = false;
		sends[0].reject(new Error('Connection stopped'));
		await settle();
		expect(drafts.queuedIn('lobby')[0]).toMatchObject({ id: 'q1', sent: { embeds: [] } });
		expect(drafts.queuedIn('lobby')[0].failed).toBeUndefined();
	});

	it('keeps one the server refuses, saying why, and goes on to the next; Retry sends it again as a new request', async () => {
		const { drafts, outbox, sends } = host();
		drafts.queue('lobby', message('q1'));
		drafts.queue('lobby', message('q2'));
		outbox.flush();
		await settle();
		sends[0].reject(new Error('Not allowed'));
		await settle();
		expect(drafts.queuedIn('lobby')[0]).toMatchObject({ id: 'q1', failed: 'Not allowed' });
		expect(sends.map((each) => each.message.id)).toEqual(['q1', 'q2']);
		sends[1].resolve();
		await settle();
		// Refused, it waits for an answer: nothing more goes by itself.
		outbox.flush();
		await settle();
		expect(sends).toHaveLength(2);
		outbox.retry('lobby', 'q1');
		await settle();
		expect(sends).toHaveLength(3);
		const again = sends[2].message;
		expect(again.id).not.toBe('q1');
		expect(again).toMatchObject({ kind: 'message', text: 'q1' });
		expect(again.failed).toBeUndefined();
		sends[2].resolve();
		await settle();
		expect(drafts.queuedKeys).toEqual([]);
	});

	it('marks a reaction, an edit or a delete as gone before it goes, so it goes again unmerged', async () => {
		const { drafts, outbox, sends } = host();
		drafts.queue('lobby', { kind: 'reactions', id: 'r1', at: 0, target: 'm1', emojis: ['👍'], was: [], about });
		outbox.flush();
		await settle();
		expect(drafts.queuedIn('lobby')[0]).toMatchObject({ id: 'r1', sent: true });
		// A change made meanwhile goes after it, not in its place.
		drafts.queue('lobby', { kind: 'reactions', id: 'r2', at: 0, target: 'm1', emojis: [], was: ['👍'], about });
		expect(drafts.queuedIn('lobby').map((each) => each.id)).toEqual(['r1', 'r2']);
		sends[0].resolve();
		await settle();
		expect(sends.map((each) => each.message.id)).toEqual(['r1', 'r2']);
	});

	it('waits out a rate limit, then sends again', async () => {
		const { drafts, outbox, sends } = host();
		drafts.queue('lobby', message('q1'));
		outbox.flush();
		await settle();
		sends[0].reject(new RateLimitError('Slow down', 'Slow down', Date.now() + 2000));
		await settle();
		outbox.flush();
		await settle();
		expect(sends).toHaveLength(1);
		await vi.advanceTimersByTimeAsync(2000);
		expect(sends).toHaveLength(2);
		sends[1].resolve();
		await settle();
		expect(drafts.queuedKeys).toEqual([]);
	});

	it('says what holds it back: a wait the server asked for can’t be cut short', async () => {
		const { drafts, outbox, sends } = host();
		drafts.queue('lobby', message('q1'));
		outbox.flush();
		await settle();
		sends[0].reject(new RateLimitError('Slow down', 'Slow down', Date.now() + 2000));
		await settle();
		expect(outbox.holds.get('lobby')).toMatchObject({ id: 'q1', rateLimited: true, until: Date.now() + 2000 });
		outbox.retryNow('lobby');
		await settle();
		expect(sends).toHaveLength(1);
		await vi.advanceTimersByTimeAsync(2000);
		expect(outbox.holds.size).toBe(0);
		expect(sends).toHaveLength(2);
	});

	it('sends one the server failed on again by itself, as the same request, waiting longer each time; Retry now goes at once', async () => {
		const { drafts, outbox, sends } = host();
		drafts.queue('lobby', message('q1'));
		outbox.flush();
		await settle();
		const internal = () => Object.assign(new Error('Oops'), { code: -32603 });
		sends[0].reject(internal());
		await settle();
		expect(outbox.holds.get('lobby')).toMatchObject({ id: 'q1', rateLimited: false, until: Date.now() + INTERNAL_AGAIN_MS });
		expect(drafts.queuedIn('lobby')[0].failed).toBeUndefined();
		await vi.advanceTimersByTimeAsync(INTERNAL_AGAIN_MS);
		expect(sends.map((each) => each.message.id)).toEqual(['q1', 'q1']);
		sends[1].reject(internal());
		await settle();
		expect(outbox.holds.get('lobby')?.until).toBe(Date.now() + 2 * INTERNAL_AGAIN_MS);
		outbox.retryNow('lobby');
		await settle();
		expect(outbox.holds.size).toBe(0);
		expect(sends).toHaveLength(3);
		sends[2].resolve();
		await settle();
		expect(drafts.queuedKeys).toEqual([]);
	});

	it('holds back only the room the server failed on, or didn’t answer in time: the others go on', async () => {
		const { drafts, outbox, sends } = host();
		drafts.queue('lobby', message('l1'));
		drafts.queue('lobby', message('l2'));
		drafts.queue('kitchen', message('k1'));
		outbox.flush();
		await settle();
		sends[0].reject(Object.assign(new Error('Oops'), { code: -32603 }));
		await settle();
		expect(sends.map((each) => each.message.id)).toEqual(['l1', 'k1']);
		sends[1].reject(new RequestTimeout('message'));
		await settle();
		expect([...outbox.holds.keys()]).toEqual(['lobby', 'kitchen']);
		// A room's own Retry now ends only its wait.
		outbox.retryNow('kitchen');
		await settle();
		expect(sends.map((each) => each.message.id)).toEqual(['l1', 'k1', 'k1']);
		expect([...outbox.holds.keys()]).toEqual(['lobby']);
		sends[2].resolve();
		await vi.advanceTimersByTimeAsync(INTERNAL_AGAIN_MS);
		expect(sends.map((each) => each.message.id)).toEqual(['l1', 'k1', 'k1', 'l1']);
	});

	it('holds back every room while the server asks to wait', async () => {
		const { drafts, outbox, sends } = host();
		drafts.queue('lobby', message('l1'));
		drafts.queue('kitchen', message('k1'));
		drafts.queue('kitchen', message('k2'));
		outbox.flush();
		await settle();
		expect(sends.map((each) => each.message.id)).toEqual(['l1', 'k1']);
		sends[0].reject(new RateLimitError('Slow down', 'Slow down', Date.now() + 2000));
		await settle();
		// What went already is answered; nothing more goes until the wait is over.
		sends[1].resolve();
		await settle();
		outbox.flush();
		await settle();
		expect(sends).toHaveLength(2);
		await vi.advanceTimersByTimeAsync(2000);
		expect(sends.map((each) => each.message.id)).toEqual(['l1', 'k1', 'l1', 'k2']);
	});

	it('holds back only its own room while the server asks to wait on uploads: the others go on', async () => {
		const { drafts, outbox, sends } = host();
		drafts.queue('lobby', message('l1'));
		drafts.queue('lobby', message('l2'));
		drafts.queue('kitchen', message('k1'));
		drafts.queue('kitchen', message('k2'));
		outbox.flush();
		await settle();
		sends[0].reject(new RateLimitError('Slow down', 'Slow down', Date.now() + 2000, 'upload'));
		await settle();
		expect(outbox.holds.get('lobby')).toMatchObject({ id: 'l1', rateLimited: true, ownRoom: true });
		sends[1].resolve();
		await settle();
		expect(sends.map((each) => each.message.id)).toEqual(['l1', 'k1', 'k2']);
		await vi.advanceTimersByTimeAsync(2000);
		expect(sends.map((each) => each.message.id)).toEqual(['l1', 'k1', 'k2', 'l1']);
	});

	it('keeps where a message got to as it went (its files, `posted`) when it fails', async () => {
		const { drafts, outbox, sends } = host();
		drafts.queue('lobby', { ...message('q1'), files: [{ key: 'q1/0', title: 'a.png', type: 'image/png', size: 3 }] });
		outbox.flush();
		await settle();
		const posted = { message: 'm1', request: 'q1', embeds: ['e1'], at: 1, reattached: 3 };
		drafts.replaceQueued('lobby', { ...(drafts.queuedIn('lobby')[0] as QueuedMessage), posted });
		sends[0].reject(new Error('The file didn’t upload'));
		await settle();
		expect(drafts.queuedIn('lobby')[0]).toMatchObject({ id: 'q1', posted, failed: 'The file didn’t upload' });
		// Retry: its files may be attached again as many times again.
		outbox.retry('lobby', 'q1');
		await settle();
		expect((sends[1].message as QueuedMessage).posted).toEqual({ message: 'm1', request: 'q1', embeds: ['e1'], at: 1 });
	});

	it('sends rooms side by side: one waiting for its link previews or its answer holds up no other', async () => {
		let release: (embeds: Embed[]) => void = () => {};
		const { drafts, outbox, sends } = host({ previews: (queued) => (queued.id === 'l1' ? new Promise<Embed[]>((resolve) => (release = resolve)) : []) });
		drafts.queue('lobby', message('l1'));
		drafts.queue('kitchen', message('k1'));
		drafts.queue('kitchen', message('k2'));
		outbox.flush();
		await settle();
		expect(sends.map((each) => each.message.id)).toEqual(['k1']);
		expect(outbox.sending).toEqual(new Set(['l1', 'k1']));
		sends[0].resolve();
		await settle();
		expect(sends.map((each) => each.message.id)).toEqual(['k1', 'k2']);
		release([]);
		await settle();
		expect(sends.map((each) => each.message.id)).toEqual(['k1', 'k2', 'l1']);
	});

	it('waits for you once it has gone AGAIN_TRIES times unanswered or failed on, saying it may have gone through', async () => {
		const { drafts, outbox, sends } = host();
		drafts.queue('lobby', message('q1'));
		drafts.queue('lobby', message('q2'));
		outbox.flush();
		for (let tries = 1; tries <= AGAIN_TRIES; tries++) {
			await settle();
			sends.at(-1)!.reject(Object.assign(new Error('Busy'), { code: -32603 }));
			await settle();
			if (tries < AGAIN_TRIES) {
				expect(outbox.holds.get('lobby')?.until).toBe(Date.now() + INTERNAL_AGAIN_MS * 2 ** (tries - 1));
				await vi.advanceTimersByTimeAsync(INTERNAL_AGAIN_MS * 2 ** (tries - 1));
			}
		}
		expect(sends.filter((each) => each.message.id === 'q1')).toHaveLength(AGAIN_TRIES);
		// Red, kept as gone once (it may have gone through), and what follows goes on.
		expect(drafts.queuedIn('lobby')[0]).toMatchObject({ id: 'q1', failed: 'Busy', sent: { embeds: [] } });
		expect(outbox.holds.size).toBe(0);
		expect(sends.at(-1)!.message.id).toBe('q2');
			// Retry sends it again as the same request, which the server doesn't do twice.
		sends.at(-1)!.resolve();
		await settle();
		outbox.retry('lobby', 'q1');
		await settle();
		expect(sends.at(-1)!.message).toMatchObject({ id: 'q1', sent: { embeds: [] } });
		expect(drafts.queuedIn('lobby')[0]).not.toHaveProperty('failed');
	});

	it('a refusal isn’t gone once: the server didn’t do it', async () => {
		const { drafts, outbox, sends } = host();
		drafts.queue('lobby', message('q1'));
		outbox.flush();
		await settle();
		sends[0].reject(Object.assign(new Error('Too large'), { code: -32003 }));
		await settle();
		expect(drafts.queuedIn('lobby')).toEqual([{ ...message('q1'), failed: 'Too large' }]);
	});

	it('ends the wait an action held its room for once it is taken out (Discard)', async () => {
		const { drafts, outbox, sends } = host();
		drafts.queue('lobby', message('a1'));
		drafts.queue('lobby', message('q1'));
		outbox.flush();
		await settle();
		sends[0].reject(Object.assign(new Error('Busy'), { code: -32603 }));
		await settle();
		expect(outbox.holds.has('lobby')).toBe(true);
		drafts.unqueue('lobby', 'a1');
		outbox.taken('lobby', 'a1');
		await settle();
		expect(outbox.holds.size).toBe(0);
		expect(sends.map((each) => each.message.id)).toEqual(['a1', 'q1']);
	});

	it('keeps a wait the server asked for when what it held for is taken out: it holds every room', async () => {
		const { drafts, outbox, sends } = host();
		drafts.queue('lobby', message('a1'));
		drafts.queue('lobby', message('q1'));
		outbox.flush();
		await settle();
		sends[0].reject(new RateLimitError('Slow down', 'Slow down', Date.now() + 2000));
		await settle();
		drafts.unqueue('lobby', 'a1');
		outbox.taken('lobby', 'a1');
		await settle();
		expect(sends).toHaveLength(1);
		await vi.advanceTimersByTimeAsync(2000);
		expect(sends.map((each) => each.message.id)).toEqual(['a1', 'q1']);
	});

	it('tells the host what went, with the server’s answer', async () => {
		const drafts = new PaneDrafts();
		const went: unknown[] = [];
		const outbox = new Outbox({
			queuedKeys: () => drafts.queuedKeys, queuedIn: (key) => drafts.queuedIn(key), replaceQueued: (key, action, id) => drafts.replaceQueued(key, action, id),
			unqueue: (key, id) => drafts.unqueue(key, id), ready: () => true, placeOf: (key) => ({ room: key }), previews: async () => [], newest: () => undefined,
			send: async () => ({ message_id: 'm1' }), sent: (key, action, result) => went.push([key, action.id, result])
		});
		drafts.queue('lobby', message('q1'));
		outbox.flush();
		await settle();
		expect(went).toEqual([['lobby', 'q1', { message_id: 'm1' }]]);
	});

	it('leaves another server’s to it, and keeps what was for a room that’s gone, saying so', async () => {
		const { drafts, outbox, sends } = host({ place: (key) => (key === 'there' ? 'later' : key === 'left' ? 'gone' : { room: key }) });
		drafts.queue('there', message('q1'));
		drafts.queue('left', message('q2'));
		outbox.flush();
		await settle();
		expect(sends).toEqual([]);
		expect(drafts.queuedIn('left')).toMatchObject([{ id: 'q2', failed: 'That room is no longer here' }]);
		expect(drafts.queuedIn('there').map((each) => each.id)).toEqual(['q1']);
	});

	it('sends nothing taken back while its previews were coming', async () => {
		let arrive: (embeds: Embed[]) => void = () => {};
		const previews = new Promise<Embed[]>((resolve) => (arrive = resolve));
		const { drafts, outbox, sends } = host({ previews: () => previews });
		drafts.queue('lobby', message('q1'));
		outbox.flush();
		await settle();
		drafts.unqueue('lobby', 'q1');
		arrive([]);
		await settle();
		expect(sends).toEqual([]);
	});

	it('knows a request lost with the connection from one refused', () => {
		expect(lostWithConnection(new ConnectionLost('gone', false))).toBe(true);
		expect(lostWithConnection(new Error('refused'))).toBe(false);
	});
});
