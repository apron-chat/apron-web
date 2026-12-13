import { describe, expect, it } from 'vitest';
import type { MessageRecord } from '$lib/protocol/types';
import { sentBefore } from './recall-sent';

const me = { user_id: 'me' };
const message = (id: string, from: string, text: string, extra: Partial<MessageRecord> = {}): MessageRecord =>
	({ message_id: id, log_id: id, room_id: 'general', from: { user_id: from }, body: { text, format: 'markdown' }, ...extra });

function timeline(...messages: MessageRecord[]) {
	return { order: messages.map((each) => each.message_id), events: Object.fromEntries(messages.map((each) => [each.message_id, each])) };
}

describe('sentBefore', () => {
	const log = timeline(
		message('1', 'me', 'first'),
		message('2', 'ada', 'not mine'),
		message('3', 'me', 'second'),
		message('4', 'me', 'gone', { deleted: true }),
		message('5', 'me', '', { body: { text: '', embeds: [{ kind: 'upload' }] } }),
		message('6', 'me', 'second'),
		message('7', 'me', 'third'),
		message('8', 'ada', 'newest, not mine')
	);
	const step = (from: string | undefined, older: boolean) => sentBefore(log, me, from, older)?.message_id;

	it('starts from your newest message with text', () => {
		expect(step(undefined, true)).toBe('7');
	});

	it('steps back past others\', deleted, empty and repeated ones, to none past the oldest', () => {
		expect(step('7', true)).toBe('6');
		// 3 reads as 6 did: skipped, as are 5 (no text) and 4 (deleted).
		expect(step('6', true)).toBe('1');
		expect(step('1', true)).toBeUndefined();
	});

	it('steps forward toward the newest, then none', () => {
		expect(step('1', false)).toBe('3');
		expect(step('6', false)).toBe('7');
		expect(step('7', false)).toBeUndefined();
	});

	it('brings nothing newer without a start, nothing for a guest, and starts over when the start has gone', () => {
		expect(step(undefined, false)).toBeUndefined();
		expect(sentBefore(log, undefined, undefined, true)).toBeUndefined();
		expect(step('99', true)).toBe('7');
	});
});
