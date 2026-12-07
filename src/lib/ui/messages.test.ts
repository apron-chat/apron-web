import { afterEach, describe, expect, it } from 'vitest';
import type { Identity, MessageRecord } from '$lib/protocol/types';
import { directory } from './directory.svelte';
import { avatarHue, isOwn, mayMove, mentionsMe, mentionsOf, messageSnippet, ownBy, peopleIn, plainTextOf } from './messages';
import { blankSnapshot } from './session.svelte';
import { isGrouped } from './time';

describe('avatarHue', () => {
	it('gives each user_id one stable hue and spreads different IDs apart, even ones a character apart', () => {
		expect(avatarHue('guest_1')).toBe(avatarHue('guest_1'));
		const hues = new Set(Array.from({ length: 50 }, (_, index) => avatarHue(`guest_${index}`)));
		expect(hues.size).toBeGreaterThan(40);
		for (const hue of hues) expect(hue).toBeGreaterThanOrEqual(0);
		for (const hue of hues) expect(hue).toBeLessThan(360);
		// Even IDs that differ in one character land across the wheel.
		const buckets = new Set(Array.from({ length: 12 }, (_, index) => Math.floor(avatarHue(`guest_${index + 1}`) / 30)));
		expect(buckets.size).toBeGreaterThanOrEqual(7);
	});
});

describe('mentionsMe', () => {
	const me = { user_id: 'guest_me', name: 'Sam' };
	const event = (body: MessageRecord['body'], from = 'ada'): MessageRecord => ({ message_id: '10', log_id: '10', room_id: 'general', from: { user_id: from }, body });

	it('reads body.mentions only, never the text, and never your own messages or tombstones', () => {
		expect(mentionsMe(event({ text: '@guest_me look' }), me)).toBe(false);
		expect(mentionsMe(event({ text: 'look', mentions: ['guest_me'] }), me)).toBe(true);
		expect(mentionsMe(event({ text: '@guest_me', mentions: ['bob'] }), me)).toBe(false);
		expect(mentionsOf(event({ text: '', mentions: ['bob', 7 as unknown as string, 'carol'] }))).toEqual(['bob', 'carol']);
		// Never your own messages or tombstones.
		expect(mentionsMe(event({ text: 'hi', mentions: ['guest_me'] }, 'guest_me'), me)).toBe(false);
		expect(mentionsMe({ ...event(undefined), deleted: true }, me)).toBe(false);
	});
});

describe('mayMove', () => {
	const event = (user_id: string) => ({ message_id: '1', log_id: '1', room_id: 'general', from: { user_id } }) as MessageRecord;
	it('allows your own messages, and anyone\'s where the server lets you move any', () => {
		expect(mayMove(event('alice'), { user_id: 'alice' })).toBe(true);
		expect(mayMove(event('bob'), { user_id: 'alice' })).toBe(false);
		// Roles are for display only (§3.3): they grant nothing.
		expect(mayMove(event('bob'), { user_id: 'alice', roles: ['admin'] })).toBe(false);
		expect(mayMove(event('bob'), { user_id: 'alice' }, true)).toBe(true);
		expect(mayMove(event('bob'), undefined, true)).toBe(false);
	});
});

describe('messageSnippet', () => {
	const event = (body: MessageRecord['body']): MessageRecord => ({ message_id: '10', log_id: '10', room_id: 'general', from: { user_id: 'ada' }, body });
	const markdown = (text: string) => event({ text, format: 'markdown' });

	it('quotes a markdown message as plain text: code kept, emphasis dropped, a link by its text, mentions as written', () => {
		expect(messageSnippet(markdown('Tabulated `log₁₀` to 7 places. **0 errors**, 4,000 gears turned.'))).toBe('Tabulated log₁₀ to 7 places. 0 errors, 4,000 gears turned.');
		expect(messageSnippet(markdown('_see_ [the notes](https://example.com/notes) for **@bob**, a < b & c'))).toBe('see the notes for @bob, a < b & c');
		// Its first lines, past any block syntax.
		expect(messageSnippet(markdown('# Plan\n\n- ~~one~~ first\n- two\n\n```\nx = 1\n```'), 3, 280)).toBe('Plan\none first\ntwo');
		expect(plainTextOf(markdown('> quoted *line*'))).toBe('quoted line');
	});

	it('quotes a plain message as written', () => {
		expect(messageSnippet(event({ text: 'Tabulated `log₁₀`, **as typed**' }))).toBe('Tabulated `log₁₀`, **as typed**');
		expect(messageSnippet(markdown(''))).toBe('Empty message');
	});
});

describe('a user_id retired into another (§3.3.3: a rename, or an account merged into another)', () => {
	const bo: Identity = { user_id: 'bo', name: 'Bo' };
	const posted = (from: string, id: string): MessageRecord => ({ message_id: id, log_id: id, room_id: 'general', from: { user_id: from, name: from === 'ann' ? 'Ann' : 'Bo' }, body: { text: 'hi' } });
	const signedInAs = (you: Identity) => directory.apply({ ...blankSnapshot(), authenticated: true, you, users: { bo, cy: { user_id: 'cy', name: 'Cy' } }, recordedUsers: {}, userAliases: { ann: 'bo' } }, undefined);
	afterEach(() => directory.forget());

	it('counts its messages as yours when it was retired into you', () => {
		signedInAs(bo);
		expect(isOwn(posted('ann', '10'), bo)).toBe(true);
		expect(isOwn(posted('bo', '11'), bo)).toBe(true);
		expect(isOwn(posted('cy', '12'), bo)).toBe(false);
		// The same over many messages, as unread counts and read positions ask.
		const own = ownBy(bo);
		expect(['ann', 'bo', 'cy'].map((from, index) => own(posted(from, `${10 + index}`)))).toEqual([true, true, false]);
		expect(ownBy(undefined)(posted('bo', '11'))).toBe(false);
		expect(mayMove(posted('ann', '10'), bo)).toBe(true);
		// Never by a mention of yourself: your own messages don't ping you.
		expect(mentionsMe({ ...posted('ann', '10'), body: { text: 'hi', mentions: ['bo'] } }, bo)).toBe(false);
	});

	it('groups its messages with those of the account that replaced it', () => {
		signedInAs({ user_id: 'cy', name: 'Cy' });
		expect(isGrouped(posted('ann', '10'), posted('bo', '11'), directory.aliases)).toBe(true);
		expect(isGrouped(posted('bo', '10'), posted('ann', '11'), directory.aliases)).toBe(true);
		expect(isGrouped(posted('ann', '10'), posted('bo', '11'))).toBe(false);
		expect(isGrouped(posted('cy', '10'), posted('bo', '11'), directory.aliases)).toBe(false);
	});

	it('lists the account once to mention, by its current user_id', () => {
		const cy = { user_id: 'cy', name: 'Cy' };
		signedInAs(cy);
		const people = peopleIn([posted('bo', '11'), posted('ann', '10')], cy);
		expect(people.map((person) => person.id)).toEqual(['bo', 'cy']);
		// A member list that still names the old ID lets it through, as the account it is now.
		expect(peopleIn([posted('ann', '10')], cy, [{ user_id: 'ann' }]).map((person) => person.id)).toEqual(['bo', 'cy']);
	});
});
