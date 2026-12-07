import { describe, expect, it } from 'vitest';
import { PendingIndex, type PendingInput } from './pending-index.svelte';
import type { QueuedAction } from './storage';

const about = { text: 'Hello', who: 'Ada' };
const input = (queues: Record<string, QueuedAction[]>, extra: Partial<PendingInput> = {}): PendingInput => ({
	queues: new Map(Object.entries(queues)), landing: new Map(), hold: undefined,
	place: (key) => (key === 'elsewhere' ? undefined : { roomId: key, sidebarRoom: key.startsWith('thread') ? 'lobby' : key }), ...extra
});

describe('PendingIndex', () => {
	it('puts each action where it shows: marks on the message it changes, messages in the tail, adds by pane', () => {
		const index = new PendingIndex();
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

	it('counts a thread’s under its room too, apart from what needs you; finds the oldest of each', () => {
		const index = new PendingIndex();
		const failed: QueuedAction = { kind: 'message', id: 'f', at: 3, text: 'no', failed: 'Too long' };
		const later: QueuedAction = { kind: 'message', id: 'b', at: 5, text: 'b' };
		const earlier: QueuedAction = { kind: 'delete', id: 'd', at: 1, target: 'm', about };
		index.update(input({ lobby: [failed, later], thread1: [earlier] }));
		expect(index.counts).toEqual({ lobby: { waiting: 2, failed: 1 }, thread1: { waiting: 1, failed: 0 } });
		expect(index.oldest('lobby', false)?.action).toBe(earlier);
		expect(index.oldest('lobby', true)?.action).toBe(failed);
		expect(index.oldest('thread1', true)).toBeUndefined();
	});

	it('shows what the hold is on as retrying; what landed shows uncounted', () => {
		const index = new PendingIndex();
		const message: QueuedAction = { kind: 'message', id: 'q', at: 2, text: 'hi' };
		const went: QueuedAction = { kind: 'message', id: 'w', at: 1, text: 'went' };
		index.update(input({ lobby: [message] }, { hold: { id: 'q', until: 1, why: 'x', rateLimited: false }, landing: new Map([['lobby', [went]]]) }));
		expect(index.tail('lobby').map((each) => [each.action.id, each.state, each.landed ?? false])).toEqual([['w', 'waiting', true], ['q', 'retrying', false]]);
		expect(index.counts).toEqual({ lobby: { waiting: 1, failed: 0 } });
	});

	it('keeps what is the same the same object, and empties a message’s marks once they go', () => {
		const index = new PendingIndex();
		const edit: QueuedAction = { kind: 'edit', id: 'e', at: 1, target: 'm1', text: 'x', about };
		const queues = { lobby: [edit, { kind: 'message', id: 'q', at: 2, text: 'hi' } as QueuedAction] };
		index.update(input(queues));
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
});
