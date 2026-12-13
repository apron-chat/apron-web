import { describe, expect, it } from 'vitest';
import type { MessageRecord } from '$lib/protocol/types';
import type { QueuedAction } from './storage';
import { sentBefore, yourSent } from './recall-sent';

const me = { user_id: 'me' };
const message = (id: string, from: string, text: string, extra: Partial<MessageRecord> = {}): MessageRecord =>
	({ message_id: id, log_id: id, room_id: 'general', from: { user_id: from }, body: { text, format: 'markdown' }, ...extra });

function timeline(...messages: MessageRecord[]) {
	return { order: messages.map((each) => each.message_id), events: Object.fromEntries(messages.map((each) => [each.message_id, each])) };
}

describe('yourSent', () => {
	it('lists yours with text, oldest first, then those still queued, leaving out others\', deleted and empty ones', () => {
		const log = timeline(
			message('1', 'me', 'first'),
			message('2', 'ada', 'not mine'),
			message('3', 'me', 'gone', { deleted: true }),
			message('4', 'me', '', { body: { text: '', embeds: [{ kind: 'upload' }] } }),
			message('5', 'me', 'second')
		);
		const queued: QueuedAction[] = [
			{ kind: 'message', id: 'q1', at: 1, text: 'waiting', failed: 'refused' },
			{ kind: 'delete', id: 'q2', at: 2, target: '1', about: { text: 'first' } },
			{ kind: 'message', id: 'q3', at: 3, text: '  ' }
		];
		expect(yourSent(log, me, queued)).toEqual([{ id: '1', text: 'first' }, { id: '5', text: 'second' }, { id: 'q1', text: 'waiting' }]);
		expect(yourSent(log, undefined, queued)).toEqual([]);
	});
});

describe('sentBefore', () => {
	const sent = [{ id: '1', text: 'first' }, { id: '3', text: 'second' }, { id: '6', text: 'second' }, { id: '7', text: 'third' }];
	const step = (from: string | undefined, older: boolean) => sentBefore(sent, from, older)?.id;

	it('starts from the newest, and steps back past a repeat of the same text, to none past the oldest', () => {
		expect(step(undefined, true)).toBe('7');
		expect(step('7', true)).toBe('6');
		expect(step('6', true)).toBe('1');
		expect(step('1', true)).toBeUndefined();
	});

	it('steps forward toward the newest, then none', () => {
		expect(step('1', false)).toBe('3');
		expect(step('6', false)).toBe('7');
		expect(step('7', false)).toBeUndefined();
	});

	it('brings nothing newer without a start, and starts over when the start has gone', () => {
		expect(step(undefined, false)).toBeUndefined();
		expect(step('99', true)).toBe('7');
		expect(sentBefore([], undefined, true)).toBeUndefined();
	});
});
