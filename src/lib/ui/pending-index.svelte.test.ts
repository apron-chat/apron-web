import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { COUNT_AFTER_MS, PendingIndex, type PendingInput } from './pending-index.svelte';
import type { QueuedAction } from './storage';

const about = { text: 'Hello', who: 'Ada' };
const input = (queues: Record<string, QueuedAction[]>, extra: Partial<PendingInput> = {}): PendingInput => ({
	queues: new Map(Object.entries(queues)), landing: new Map(), holds: new Map(),
	place: (key) => (key === 'elsewhere' ? undefined : { roomId: key, sidebarRoom: key.startsWith('thread') ? 'lobby' : key }), ...extra
});

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

/** An index on the fake timers' clock. */
const made = () => new PendingIndex(() => Date.now());

/** Updates `index`, then lets what goes by itself wait long enough to be counted. */
function counted(index: PendingIndex, given: PendingInput): void {
	index.update(given);
	vi.advanceTimersByTime(COUNT_AFTER_MS);
}

describe('PendingIndex', () => {
	it('puts each action where it shows: marks on the message it changes, messages in the tail, adds by pane', () => {
		const index = made();
		const edit: QueuedAction = { kind: 'edit', id: 'e', at: 1, target: 'm1', text: 'x', about };
		const message: QueuedAction = { kind: 'message', id: 'q', at: 2, text: 'hi' };
		const members: QueuedAction = { kind: 'members', id: 'a', at: 0, userIds: ['u'], names: ['Bo'] };
		index.update(input({ lobby: [members, edit, message], elsewhere: [{ kind: 'message', id: 'z', at: 0, text: 'no' }] }));
		expect(index.marks('m1').map((each) => each.action)).toEqual([edit]);
		expect(index.marks('m2')).toEqual([]);
		expect(index.tail('lobby').map((each) => each.action)).toEqual([message]);
		expect(index.adding.get('lobby')?.map((each) => each.action)).toEqual([members]);
		expect(index.targets).toEqual(new Set(['m1']));
	});

	it('gives what waits in other rooms the wait the server asked of every room', () => {
		const index = made();
		const limit = { id: 'l', until: 1, why: 'The server asked to wait', rateLimited: true };
		index.update(input({ lobby: [{ kind: 'message', id: 'l', at: 0, text: 'a' }], kitchen: [{ kind: 'message', id: 'k', at: 0, text: 'b' }] }, { holds: new Map([['lobby', limit]]) }));
		expect(index.item('l')).toMatchObject({ state: 'retrying', hold: limit });
		expect(index.item('k')).toMatchObject({ state: 'waiting', hold: limit });
	});

	it('says once what was refused after it waited, not what was refused before it was seen', () => {
		const index = made();
		const message: QueuedAction = { kind: 'message', id: 'q', at: 2, text: 'hi' };
		index.update(input({ lobby: [{ ...message, id: 'old', failed: 'No' }, message] }));
		expect(index.refused).toBeUndefined();
		index.update(input({ lobby: [{ ...message, id: 'old', failed: 'No' }, { ...message, failed: 'No' }] }));
		expect(index.refused?.action.id).toBe('q');
		expect(index.said).toBe('');
		vi.advanceTimersByTime(100);
		expect(index.said).toBe('Message: couldn’t send');
		vi.advanceTimersByTime(10_000);
		expect(index.said).toBe('');
		index.close();
	});

	it('counts a thread’s under its room too, apart from what needs you; finds the oldest of each', () => {
		const index = made();
		const failed: QueuedAction = { kind: 'message', id: 'f', at: 3, text: 'no', failed: 'Too long' };
		const later: QueuedAction = { kind: 'message', id: 'b', at: 5, text: 'b' };
		const earlier: QueuedAction = { kind: 'delete', id: 'd', at: 1, target: 'm', about };
		counted(index, input({ lobby: [failed, later], thread1: [earlier] }));
		expect(index.counts).toEqual({ lobby: { waiting: 2, failed: 1 }, thread1: { waiting: 1, failed: 0 } });
		expect(index.oldest('lobby', false)?.action).toBe(earlier);
		expect(index.oldest('lobby', true)?.action).toBe(failed);
		expect(index.oldest('thread1', true)).toBeUndefined();
	});

	it('shows what the hold is on as retrying; what landed shows uncounted', () => {
		const index = made();
		const message: QueuedAction = { kind: 'message', id: 'q', at: 2, text: 'hi' };
		const went: QueuedAction = { kind: 'message', id: 'w', at: 1, text: 'went' };
		counted(index, input({ lobby: [message] }, { holds: new Map([['lobby', { id: 'q', until: 1, why: 'x', rateLimited: false }]]), landing: new Map([['lobby', [went]]]) }));
		expect(index.tail('lobby').map((each) => [each.action.id, each.state, each.landed ?? false])).toEqual([['w', 'waiting', true], ['q', 'retrying', false]]);
		expect(index.counts).toEqual({ lobby: { waiting: 1, failed: 0 } });
	});

	it('keeps what is the same the same object, and empties a message’s marks once they go', () => {
		const index = made();
		const edit: QueuedAction = { kind: 'edit', id: 'e', at: 1, target: 'm1', text: 'x', about };
		const queues = { lobby: [edit, { kind: 'message', id: 'q', at: 2, text: 'hi' } as QueuedAction] };
		counted(index, input(queues));
		const [marks, tails, counts, targets] = [index.marks('m1'), index.tails, index.counts, index.targets];
		index.update(input({ lobby: [...queues.lobby] }));
		expect(index.marks('m1')).toBe(marks);
		expect(index.tails).toBe(tails);
		expect(index.counts).toBe(counts);
		expect(index.targets).toBe(targets);
		index.update(input({}));
		expect(index.marks('m1')).toEqual([]);
		expect(index.targets.size).toBe(0);
		expect(index.counts).toEqual({});
	});

	it('counts what goes by itself only once it has waited a moment, as its mark shows only then', () => {
		const index = made();
		const message: QueuedAction = { kind: 'message', id: 'q', at: 2, text: 'hi' };
		const failed: QueuedAction = { kind: 'message', id: 'f', at: 1, text: 'no', failed: 'Refused' };
		index.update(input({ lobby: [failed, message] }));
		expect(index.counts).toEqual({ lobby: { waiting: 0, failed: 1 } });
		vi.advanceTimersByTime(COUNT_AFTER_MS - 1);
		expect(index.counts.lobby.waiting).toBe(0);
		vi.advanceTimersByTime(1);
		expect(index.counts.lobby.waiting).toBe(1);
		// Gone before then, it's never counted.
		index.update(input({ lobby: [failed, message, { kind: 'message', id: 'r', at: 3, text: 'quick' }] }));
		index.update(input({ lobby: [failed, message] }));
		vi.advanceTimersByTime(COUNT_AFTER_MS);
		expect(index.counts.lobby.waiting).toBe(1);
	});
});
