import { describe, expect, it } from 'vitest';
import { canTakeBack, joinQueue, queuedEdit, queuedReactions, reappliedReactions } from './send-queue';
import type { QueuedAction, QueuedEdit, QueuedReactions } from './storage';

const about = { text: 'Hello', who: 'Ada' };
const reactions = (id: string, emojis: string[], was: string[], extra: Partial<QueuedReactions> = {}): QueuedReactions => ({ kind: 'reactions', id, at: 0, target: 'm1', emojis, was, about, ...extra });
const edit = (id: string, text: string, extra: Partial<QueuedEdit> = {}): QueuedEdit => ({ kind: 'edit', id, at: 0, target: 'm1', text, about, ...extra });
const message = (id: string): QueuedAction => ({ kind: 'message', id, at: 0, text: id });
const ids = (queue: readonly QueuedAction[]) => queue.map((each) => each.id);

describe('joinQueue', () => {
	it('keeps one reaction set per message, counted from before the first, and none once it is back to that', () => {
		let queue = joinQueue([], reactions('r1', ['👍'], []));
		queue = joinQueue(queue, message('q1'));
		queue = joinQueue(queue, reactions('r2', ['👍', '❤️'], ['👍']));
		expect(queue).toEqual([message('q1'), reactions('r2', ['👍', '❤️'], [])]);
		expect(queuedReactions(queue, 'm1')).toEqual(['👍', '❤️']);
		queue = joinQueue(queue, reactions('r3', [], ['👍', '❤️']));
		expect(ids(queue)).toEqual(['q1']);
		expect(queuedReactions(queue, 'm1')).toBeUndefined();
	});

	it('leaves one that went, or was refused, as it is', () => {
		const sent = reactions('r1', ['👍'], [], { sent: true });
		const failed = reactions('r2', ['❤️'], [], { failed: 'No' });
		expect(ids(joinQueue([sent], reactions('r3', [], ['👍'])))).toEqual(['r1', 'r3']);
		expect(ids(joinQueue([failed], reactions('r3', [], ['❤️'])))).toEqual(['r2', 'r3']);
	});

	it('puts a second edit in the place of the first, keeping both’s embed changes and the mentions it had', () => {
		let queue = joinQueue([], edit('e1', 'one', { mentions: ['ada'], edits: { removed: [{ kind: 'link', url: 'https://a.example/' }] } }));
		queue = joinQueue(queue, message('q1'));
		queue = joinQueue(queue, edit('e2', 'two', { edits: { renamed: [{ embed: { kind: 'link', url: 'https://b.example/' }, title: 'B' }] } }));
		expect(ids(queue)).toEqual(['e2', 'q1']);
		expect(queue[0]).toMatchObject({ text: 'two', mentions: ['ada'], edits: { removed: [{ kind: 'link', url: 'https://a.example/' }], renamed: [{ embed: { kind: 'link', url: 'https://b.example/' }, title: 'B' }] } });
	});

	it('a second edit keeps the files the first attached, before its own', () => {
		const file = (key: string) => ({ key, title: `${key}.png`, type: 'image/png', size: 1 });
		const queue = joinQueue([edit('e1', 'one', { files: [file('e1/0')] })], edit('e2', 'two', { files: [file('e2/0')] }));
		expect(queue).toEqual([edit('e2', 'two', { files: [file('e1/0'), file('e2/0')] })]);
		expect(joinQueue([edit('e1', 'one', { files: [file('e1/0')] })], edit('e2', 'two'))).toEqual([edit('e2', 'two', { files: [file('e1/0')] })]);
	});

	it('drops what waited to change a message it deletes', () => {
		let queue = joinQueue([], reactions('r1', ['👍'], []));
		queue = joinQueue(queue, edit('e1', 'one'));
		queue = joinQueue(queue, message('q1'));
		queue = joinQueue(queue, { kind: 'delete', id: 'd1', at: 0, target: 'm1', about });
		expect(ids(queue)).toEqual(['q1', 'd1']);
	});

	it('takes over a refused edit, and a delete drops what was refused on its message', () => {
		const refused = edit('e1', 'one', { failed: 'No', sent: true, edits: { removed: [{ kind: 'link', url: 'https://a.example/' }] } });
		const queue = joinQueue([refused, message('q1')], edit('e2', 'two'));
		expect(queue).toEqual([edit('e2', 'two', { edits: { removed: [{ kind: 'link', url: 'https://a.example/' }] } }), message('q1')]);
		const failed = reactions('r1', ['❤️'], [], { failed: 'No' });
		expect(ids(joinQueue([refused, failed, edit('e3', 'x', { sent: true })], { kind: 'delete', id: 'd1', at: 0, target: 'm1', about }))).toEqual(['e3', 'd1']);
	});

	it('puts messages on the end', () => {
		expect(ids(joinQueue([message('q1')], message('q2')))).toEqual(['q1', 'q2']);
	});
});

describe('canTakeBack', () => {
	it('lets Edit or Discard take back one that waits, or was refused, but not one that has gone once', () => {
		expect(canTakeBack(message('q1'))).toBe(true);
		expect(canTakeBack({ kind: 'message', id: 'q2', at: 0, text: 'q2', sent: { embeds: [] } })).toBe(false);
		expect(canTakeBack(reactions('r1', ['👍'], [], { sent: true }))).toBe(false);
		expect(canTakeBack(reactions('r2', ['👍'], [], { sent: true, failed: 'No' }))).toBe(true);
		expect(canTakeBack(edit('e1', 'Hi'))).toBe(true);
	});

	it('keeps a message posted with its files still to write: refused, it can only go again or be discarded', () => {
		const posted = { message: 'm1', request: 'q1', embeds: ['e1'], at: 1 };
		expect(canTakeBack({ kind: 'message', id: 'q1', at: 0, text: '', files: [], posted, failed: 'The file didn’t upload' })).toBe(false);
		expect(canTakeBack(edit('e1', 'Hi', { files: [], posted, failed: 'The file didn’t upload' }))).toBe(false);
	});
});

describe('queuedEdit', () => {
	it('finds the edit queued last for a message, gone once or not, for editing it again to start from', () => {
		expect(queuedEdit([message('q1')], 'm1')).toBeUndefined();
		const queue = joinQueue([edit('e1', 'hello wrld', { sent: true })], edit('e2', 'hello world'));
		expect(queuedEdit(queue, 'm1')?.text).toBe('hello world');
		expect(queuedEdit([edit('e1', 'hello wrld', { sent: true })], 'm1')?.text).toBe('hello wrld');
	});
});

describe('refused reaction sets', () => {
	it('are not built on, and Retry makes their change again onto the set as it is now', () => {
		const refused = reactions('r1', ['👍', 'X'], ['👍'], { failed: 'No' });
		expect(queuedReactions([refused], 'm1')).toBeUndefined();
		// Since: 🎉 added, 👍 taken away. Retry adds X back onto that, and nothing else.
		expect(reappliedReactions(refused, ['🎉'])).toEqual(['🎉', 'X']);
		// One that took away 👍, made again where 👍 is back.
		expect(reappliedReactions(reactions('r2', [], ['👍']), ['👍', '🎉'])).toEqual(['🎉']);
	});
});
