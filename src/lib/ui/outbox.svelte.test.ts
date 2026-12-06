import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConnectionLost, type OperationHandle } from '$lib/protocol/client';
import { RateLimitError } from '$lib/protocol/client-types';
import type { Embed } from '$lib/protocol/types';
import { Outbox, lostWithConnection, type OutboxHost } from './outbox.svelte';
import { PaneDrafts } from './pane-drafts.svelte';
import type { QueuedMessage } from './storage';

/** What the outbox would send, as the test plays the server: each send waits for `answer` (or `refuse`, `lose`). */
function host(options: { ready?: boolean; place?: OutboxHost['placeOf']; embeds?: Embed[]; previews?: OutboxHost['previews'] } = {}) {
	const drafts = new PaneDrafts();
	const sends: Array<{ roomId: string; message: QueuedMessage; embeds: Embed[]; resolve: () => void; reject: (cause: unknown) => void }> = [];
	const refused: Array<{ key: string; message: QueuedMessage; cause: unknown }> = [];
	const state = { ready: options.ready ?? true };
	const outbox = new Outbox({
		queuedKeys: () => drafts.queuedKeys,
		queuedIn: (key) => drafts.queuedIn(key),
		replaceQueued: (key, message) => drafts.replaceQueued(key, message),
		unqueue: (key, id) => drafts.unqueue(key, id),
		ready: () => state.ready,
		placeOf: options.place ?? ((key) => ({ room: key })),
		previews: options.previews ?? (async () => options.embeds ?? []),
		send: (roomId, message, embeds) => {
			const promise = new Promise<void>((resolve, reject) => sends.push({ roomId, message, embeds, resolve, reject }));
			return { id: message.id, promise } as unknown as OperationHandle;
		},
		refused: (key, message, cause) => void refused.push({ key, message, cause })
	});
	return { drafts, outbox, sends, refused, state };
}

const message = (id: string, text = id): QueuedMessage => ({ id, text, at: 0 });

/** Lets the outbox's awaits run. */
const settle = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('Outbox', () => {
	it('sends each room’s messages one at a time, in order, as the request each was queued as', async () => {
		const { drafts, outbox, sends } = host({ embeds: [{ url: 'https://a.example/' } as Embed] });
		drafts.queue('lobby', message('q1'));
		drafts.queue('lobby', message('q2'));
		outbox.flush();
		await settle();
		expect(sends.map((each) => each.message.id)).toEqual(['q1']);
		expect(outbox.sending).toBe('q1');
		// Its previews are kept with it before it goes, so going again sends it the same.
		expect(drafts.queuedIn('lobby')[0].sent).toEqual({ embeds: [{ url: 'https://a.example/' }] });
		sends[0].resolve();
		await settle();
		expect(sends.map((each) => each.message.id)).toEqual(['q1', 'q2']);
		sends[1].resolve();
		await settle();
		expect(drafts.queuedKeys).toEqual([]);
		expect(outbox.sentCount).toBe(2);
		expect(outbox.sending).toBeUndefined();
	});

	it('waits for the connection, and stops when it goes, sending the one it lost again as the same request', async () => {
		const { drafts, outbox, sends, state } = host({ ready: false });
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
		expect(outbox.sentCount).toBe(0);
		outbox.flush();
		await settle();
		expect(sends).toHaveLength(2);
		expect(sends[1].message).toEqual(sends[0].message);
		sends[1].resolve();
		await settle();
		expect(outbox.sentCount).toBe(1);
	});

	it('gives back one the server refuses, and goes on to the next', async () => {
		const { drafts, outbox, sends, refused } = host();
		drafts.queue('lobby', message('q1'));
		drafts.queue('lobby', message('q2'));
		outbox.flush();
		await settle();
		sends[0].reject(new Error('Not allowed'));
		await settle();
		expect(refused.map((each) => [each.key, each.message.id])).toEqual([['lobby', 'q1']]);
		expect(sends.map((each) => each.message.id)).toEqual(['q1', 'q2']);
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

	it('leaves another server’s to it, and gives back what was for a room that’s gone', async () => {
		const { drafts, outbox, sends, refused } = host({ place: (key) => (key === 'there' ? 'elsewhere' : key === 'left' ? 'gone' : { room: key }) });
		drafts.queue('there', message('q1'));
		drafts.queue('left', message('q2'));
		outbox.flush();
		await settle();
		expect(sends).toEqual([]);
		expect(refused.map((each) => each.message.id)).toEqual(['q2']);
		expect(drafts.queuedKeys).toEqual(['there']);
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
