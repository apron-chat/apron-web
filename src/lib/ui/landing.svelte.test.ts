import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MessageRecord } from '$lib/protocol/types';
import { Landing, LANDING_MAX_MS } from './landing.svelte';
import type { QueuedAction } from './storage';

const about = { text: 'Hello', who: 'Ada' };
const record = (id: string, extra: Partial<MessageRecord> = {}): MessageRecord => ({ message_id: id, log_id: id, room_id: 'r', from: { user_id: 'me' }, body: { text: 'Hello' }, ...extra });

/** A landing over a store the test fills. */
function made() {
	const store = new Map<string, MessageRecord>();
	const landing = new Landing(() => (id) => store.get(id));
	return { store, landing };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('Landing', () => {
	it('keeps a message answered before the timeline has it, until it does', () => {
		const { store, landing } = made();
		const message: QueuedAction = { kind: 'message', id: 'q1', at: 0, text: 'Hi' };
		landing.landed('lobby', message, { message_id: 'm1' });
		expect(landing.landing.get('lobby')).toEqual([message]);
		landing.settle();
		expect(landing.landing.size).toBe(1);
		store.set('m1', record('m1'));
		landing.settle();
		expect(landing.landing.size).toBe(0);
	});

	it('lands nothing that shows already: a message the timeline has, an edit the message reads, a delete done', () => {
		const { store, landing } = made();
		store.set('m1', record('m1'));
		store.set('m2', record('m2', { body: { text: 'New' } }));
		store.set('m3', record('m3', { deleted: true }));
		landing.landed('lobby', { kind: 'message', id: 'q1', at: 0, text: 'Hi' }, { message_id: 'm1' });
		landing.landed('lobby', { kind: 'edit', id: 'e1', at: 0, target: 'm2', text: 'New', about }, {});
		landing.landed('lobby', { kind: 'delete', id: 'd1', at: 0, target: 'm3', about }, {});
		// A reaction shows on its chip, from the client's own intents: nothing waits.
		landing.landed('lobby', { kind: 'reactions', id: 'r1', at: 0, target: 'm1', emojis: ['👍'], was: [], about }, {});
		expect(landing.landing.size).toBe(0);
	});

	it('gives up waiting after LANDING_MAX_MS, so nothing stays shown that never arrives', () => {
		const { landing } = made();
		landing.landed('lobby', { kind: 'edit', id: 'e1', at: 0, target: 'm9', text: 'x', about }, {});
		expect(landing.landing.size).toBe(0);
		const { store, landing: other } = made();
		store.set('m1', record('m1'));
		other.landed('lobby', { kind: 'edit', id: 'e1', at: 0, target: 'm1', text: 'x', about }, {});
		expect(other.landing.size).toBe(1);
		vi.advanceTimersByTime(LANDING_MAX_MS);
		expect(other.landing.size).toBe(0);
	});

	it('remembers where the room was as a message first went, until it is answered or taken back', () => {
		const { landing } = made();
		landing.going('q1', '100');
		landing.going('q1', '105');
		landing.going('q2', undefined);
		expect(landing.since('q1')).toBe('100');
		expect(landing.since('q2')).toBe('0');
		landing.landed('lobby', { kind: 'message', id: 'q1', at: 0, text: 'Hi' }, {});
		landing.forget('q2');
		expect(landing.since('q1')).toBeUndefined();
		expect(landing.since('q2')).toBeUndefined();
	});
});
