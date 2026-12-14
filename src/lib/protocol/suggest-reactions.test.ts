import { describe, expect, it } from 'vitest';
import { SUGGESTIONS_MAX, suggestedReactions } from './suggest-reactions';
import type { JsonObject, MessageRecord } from './types';

const message = (suggest: unknown, fields: JsonObject = {}): MessageRecord =>
	({ message_id: '1', log_id: '1', room_id: 'general', from: { user_id: 'pub' }, body: { text: '@bob answer', mentions: ['bob'] }, ext: { suggest_reactions: suggest }, ...fields }) as MessageRecord;

describe('suggestedReactions (ext:suggest_reactions)', () => {
	it('offers the entries in order, to everyone by default, each with its label', () => {
		const record = message({ emojis: ['👍', '👎', '🥷'], labels: { '🥷': 'Publish without my name', '👍': 42 } });
		expect(suggestedReactions(record, 'carol')).toEqual([{ emoji: '👍' }, { emoji: '👎' }, { emoji: '🥷', label: 'Publish without my name' }]);
		expect(suggestedReactions(record, undefined)).toHaveLength(3);
	});

	it('offers "mentioned" suggestions only to the users the message mentions', () => {
		const record = message({ emojis: ['👍'], scope: 'mentioned' });
		expect(suggestedReactions(record, 'bob')).toEqual([{ emoji: '👍' }]);
		expect(suggestedReactions(record, 'carol')).toEqual([]);
		expect(suggestedReactions(record, undefined)).toEqual([]);
		// A mention of another of your ids counts, as it does for a ping.
		expect(suggestedReactions(record, 'robert', (id) => id === 'bob')).toEqual([{ emoji: '👍' }]);
	});

	it('offers nothing for a scope it does not know, on a tombstone, or without a list', () => {
		expect(suggestedReactions(message({ emojis: ['👍'], scope: ['bob'] }), 'bob')).toEqual([]);
		expect(suggestedReactions(message({ emojis: ['👍'], scope: 'someone' }), 'bob')).toEqual([]);
		expect(suggestedReactions(message({ emojis: ['👍'] }, { deleted: true }), 'bob')).toEqual([]);
		expect(suggestedReactions(message({ emojis: '👍' }), 'bob')).toEqual([]);
		expect(suggestedReactions(message('👍'), 'bob')).toEqual([]);
		expect(suggestedReactions({ ...message({}), ext: undefined } as MessageRecord, 'bob')).toEqual([]);
	});

	it('ignores entries that are not strings, collapses U+FE0F, and matches labels without it', () => {
		const record = message({ emojis: [1, '', '❤', '❤️', null, ':party:'], labels: { '❤️': 'Love it' } });
		expect(suggestedReactions(record, 'bob')).toEqual([{ emoji: '❤', label: 'Love it' }, { emoji: ':party:' }]);
	});

	it('drops bidi overrides from labels, folds their spaces, and keeps a few', () => {
		const record = message({ emojis: ['👍'], labels: { '👍': ' ‮Yes\n  please ' } });
		expect(suggestedReactions(record, 'bob')).toEqual([{ emoji: '👍', label: 'Yes please' }]);
		const many = message({ emojis: Array.from({ length: 30 }, (_, n) => `:e${n}:`) });
		expect(suggestedReactions(many, 'bob')).toHaveLength(SUGGESTIONS_MAX);
		// A long label is cut by characters, never inside a surrogate pair.
		const [cut] = suggestedReactions(message({ emojis: ['👍'], labels: { '👍': '🥷'.repeat(200) } }), 'bob');
		expect(cut.label).toBe(`${'🥷'.repeat(119)}…`);
	});
});
