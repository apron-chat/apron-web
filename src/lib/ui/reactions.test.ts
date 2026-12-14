import { describe, expect, it } from 'vitest';
import type { ReactionSummary } from '$lib/protocol/client';
import { QUICK_REACTIONS_DEFAULT, quickReactions, reactedWith, reactionChips, reactorsOf, rememberReaction, whoReacted, withSuggestions } from './reactions';
import { media } from '$lib/test/media';

/** The words as read, without the isolates around each name. */
const read = (text: string) => text.replace(/[\u2068\u2069]/g, '');

const summary = (emoji: string, users: string[], mine = false): ReactionSummary => ({
	emoji,
	count: users.length,
	user_ids: [...users].sort(),
	users: [...users].sort().map((user_id) => ({ user_id, name: user_id[0].toUpperCase() + user_id.slice(1) })),
	mine
});

describe('reaction chips', () => {
	it('shows one chip per emoji with its count and whether you reacted, and none on tombstones or messages nobody reacted to', () => {
		const chips = reactionChips([summary('👍', ['ada', 'bob', 'you'], true), summary('🎉', ['bob'])], 'you');
		expect(chips.map(({ emoji, count, mine }) => [emoji, count, mine])).toEqual([['👍', 3, true], ['🎉', 1, false]]);
		expect(read(chips[0].title)).toBe('You, Ada and Bob reacted with 👍');
		expect(chips[0].label).toBe('👍 3 reactions, including yours. Remove yours');
		expect(read(chips[1].title)).toBe('Bob reacted with 🎉');
		expect(chips[1].label).toBe('🎉 1 reaction. Add yours');
		// None on tombstones, or for messages nobody reacted to.
		expect(reactionChips([summary('👍', ['ada'])], 'you', true)).toEqual([]);
		expect(reactionChips(undefined, 'you')).toEqual([]);
		expect(reactionChips([summary('👍', [])], 'you')).toEqual([]);
	});

	it('names who reacted, you first, summing up a long list, and lists them all', () => {
		expect(read(whoReacted(summary('👍', ['you'], true), 'you'))).toBe('You');
		expect(read(whoReacted(summary('👍', ['ada', 'bob']), 'you'))).toBe('Ada and Bob');
		const crowd = summary('👍', ['a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7', 'a8', 'a9', 'you'], true);
		expect(read(whoReacted(crowd, 'you'))).toBe('You, A1, A2, A3, A4, A5, A6 and 3 others');
		const unnamed: ReactionSummary = { emoji: '👀', count: 1, user_ids: ['guest_1'], users: [{ user_id: 'guest_1' }], mine: false };
		expect(read(whoReacted(unnamed, undefined))).toBe('guest_1');
		// Callers render reactors through the kept user objects (§3.3).
		expect(read(whoReacted(summary('👍', ['ada', 'bob']), 'you', (user) => `${user.user_id}!`))).toBe('ada! and bob!');
		expect(reactionChips([summary('👍', ['ada'])], 'you', false, () => 'Kept')[0].title).toBe('\u2068Kept\u2069 reacted with 👍');
		// And lists them all, you first.
		expect(reactionChips([summary('👍', ['ada', 'bob', 'you'], true)], 'you')[0].reactors.map((user) => user.user_id)).toEqual(['you', 'ada', 'bob']);
		expect(reactorsOf(summary('👍', ['bob', 'ada']), 'you').map((user) => user.name)).toEqual(['Ada', 'Bob']);
		// Your own set counts before its echo names you.
		expect(reactorsOf({ ...summary('👍', ['ada']), mine: true }, 'you')).toEqual([{ user_id: 'you' }, { user_id: 'ada', name: 'Ada' }]);
		expect(reactorsOf(summary('👍', ['ada']), undefined).map((user) => user.user_id)).toEqual(['ada']);
	});
});

describe('suggested reactions (ext:suggest_reactions)', () => {
	it('puts the suggestions first, in order: one reacted with stays itself with its label, others are 0-count suggested chips', () => {
		const made = reactionChips([summary('🎉', ['ada']), summary('👎', ['bob'])], 'you');
		const chips = withSuggestions(made, [{ emoji: '👍', label: 'Publish' }, { emoji: '👎', label: 'Don’t publish' }, { emoji: '🥷' }]);
		expect(chips.map(({ emoji, count, suggested }) => [emoji, count, suggested ?? false])).toEqual([['👍', 0, true], ['👎', 1, false], ['🥷', 0, true], ['🎉', 1, false]]);
		expect(chips[0]).toMatchObject({ mine: false, hint: 'Publish', title: 'Publish · React with 👍', reactors: [] });
		expect(chips[0].label).toBe('👍, Publish, suggested, no reactions yet. React');
		expect(read(chips[1].title)).toBe('Don’t publish · Bob reacted with 👎');
		expect(chips[1].hint).toBe('Don’t publish');
		expect(chips[2].title).toBe('React with 🥷');
		expect(chips[3]).toBe(made[0]);
		// Nothing to suggest: the same chips.
		expect(withSuggestions(made, [])).toBe(made);
	});

	it('matches entries without U+FE0F, and shows a key as its image or a placeholder', () => {
		const made = reactionChips([summary('❤️', ['ada'])], 'you');
		const image = { src: media('https://x.test/p.png'), alt: 'Party' };
		const chips = withSuggestions(made, [{ emoji: '❤' }, { emoji: ':party:' }, { emoji: ':nope:' }], (key) => (key === ':party:' ? image : undefined));
		expect(chips.map((chip) => chip.emoji)).toEqual(['❤️', ':party:', ':nope:']);
		expect(chips[1]).toMatchObject({ image, title: 'React with Party' });
		expect(chips[2].placeholder).toBe(true);
	});
});

describe('reaction keys (§4.7, ext:emoji)', () => {
	const image = { src: media('https://chat.example/e/parrot.gif'), alt: 'Party parrot' };
	const keyImage = (key: string) => (key === ':partyparrot:' ? image : undefined);

	it('shows a key the catalog has as its image, its alt in the tooltip, and any other :name: key as a placeholder with the key there', () => {
		const chips = reactionChips([summary(':partyparrot:', ['ada']), summary(':blob:', ['bob']), summary('👍🏽', ['ada'])], 'you', false, undefined, keyImage);
		expect(chips.map(({ emoji, image, placeholder }) => [emoji, image, placeholder])).toEqual([
			[':partyparrot:', image, undefined], [':blob:', undefined, true], ['👍🏽', undefined, undefined]
		]);
		expect(read(chips[0].title)).toBe('Ada reacted with Party parrot');
		expect(read(chips[1].title)).toBe('Bob reacted with :blob:');
		expect(chips[1].label).toBe(':blob: 1 reaction. Add yours');
		// Without a catalog, every :name: key is a placeholder.
		expect(reactionChips([summary(':partyparrot:', ['ada'])], 'you')[0].placeholder).toBe(true);
	});

	it('shows a text reaction as its text, any other plain key as written, on one line and without bidi overrides', () => {
		const chips = reactionChips([summary('[Accept]', ['ada']), summary(' lgtm\n ok ', ['bob']), summary('\u202e\u202c', ['bob']), summary('[a[b]', ['bob']), summary('[ ]', ['ada']), summary('[ Accept]', ['ada']), summary('[A]', ['ada']), summary('<Accept>', ['ada'])], 'you');
		// A text reaction `[text]` (ext:text_reactions) without its brackets; any other key, one with spaces at an end inside its brackets or in other brackets too, as written.
		expect(chips.map(({ text, placeholder }) => [text, placeholder])).toEqual([['Accept', undefined], ['lgtm ok', undefined], [undefined, true], ['[a[b]', undefined], ['[ ]', undefined], ['[ Accept]', undefined], ['A', undefined], ['<Accept>', undefined]]);
		expect(read(chips[0].title)).toBe('Ada reacted with Accept');
		// Control characters are not text: a text reaction with one is any other key, and a key of nothing to see is a placeholder.
		const hidden = reactionChips([summary('[a\u0007b]', ['ada']), summary('\u200b', ['ada']), summary('\u0007', ['ada'])], 'you');
		expect(hidden.map(({ text, placeholder }) => [text, placeholder])).toEqual([['[ab]', undefined], [undefined, true], [undefined, true]]);
		expect(chips[0].label).toBe('Accept 1 reaction. Add yours');
		// A suggestion of one too, with its label in the tooltip only, reacting with the whole key.
		const suggested = withSuggestions([], [{ emoji: '[Accept]', label: 'Publish' }]);
		expect(suggested[0]).toMatchObject({ emoji: '[Accept]', text: 'Accept', suggested: true, title: 'Publish · React with Accept' });
	});
});

describe('quick reactions', () => {
	it('start as the defaults, then take your latest first, each once, as many as the toolbar offers', () => {
		expect(quickReactions([])).toEqual(QUICK_REACTIONS_DEFAULT);
		let recent: string[] = [];
		recent = rememberReaction(recent, '🎉');
		expect(quickReactions(recent)).toEqual(['🎉', '👍', '❤️']);
		recent = rememberReaction(recent, '❤'); // ❤ and ❤️ are one
		expect(quickReactions(recent)).toEqual(['❤', '🎉', '👍']);
		recent = rememberReaction(rememberReaction(recent, '🔥'), '🎉');
		expect(recent).toEqual(['🎉', '🔥', '❤']);
		expect(quickReactions(recent)).toEqual(['🎉', '🔥', '❤']);
	});

	it('remember only emoji, not keys, whose image a quick reaction couldn’t show', () => {
		expect(rememberReaction(['🎉'], ':party:')).toEqual(['🎉']);
		expect(quickReactions([':party:', 'not emoji'])).toEqual(QUICK_REACTIONS_DEFAULT);
	});

	it('know whether a reaction is already yours, ❤ and ❤️ as one', () => {
		const chips = reactionChips([summary('❤️', ['me', 'bob'], true), summary('👍', ['bob'])], 'me', false);
		expect(reactedWith(chips, '❤')).toBe(true);
		expect(reactedWith(chips, '👍')).toBe(false);
		expect(reactedWith(chips, '🎉')).toBe(false);
	});
});
