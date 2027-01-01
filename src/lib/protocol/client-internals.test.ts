import { describe, expect, it } from 'vitest';
import { CountedMap, KeptUsers, withOwnReactions } from './client-internals';
import type { ReactionSummary } from './reducer';

describe('KeptUsers', () => {
	it('counts a change to what is kept of a user, but not to their status or seen', () => {
		const users = new KeptUsers();
		users.set('ada', { user_id: 'ada', name: 'Ada', roles: ['admin'] });
		const added = users.revision;
		users.set('ada', { user_id: 'ada', name: 'Ada', roles: ['admin'], status: 'online', seen: '1' });
		users.set('ada', { user_id: 'ada', name: 'Ada', roles: ['admin'], status: 'offline' });
		expect(users.revision).toBe(added);
		users.set('ada', { user_id: 'ada', name: 'Ada L', roles: ['admin'] });
		expect(users.revision).toBe(added + 1);
		users.set('ada', { user_id: 'ada', name: 'Ada L' });
		expect(users.revision).toBe(added + 2);
		users.delete('ada');
		users.delete('ada');
		users.clear();
		expect(users.revision).toBe(added + 3);
	});
});

describe('CountedMap', () => {
	it('counts each change, and nothing that changes nothing', () => {
		const aliases = new CountedMap<string, string>();
		aliases.set('guest_1', 'ada');
		aliases.set('guest_1', 'ada');
		aliases.set('guest_1', 'bob');
		aliases.delete('nobody');
		aliases.clear();
		expect(aliases.revision).toBe(3);
	});
});

describe('withOwnReactions', () => {
	const you = { user_id: 'me' };
	const summary = (emoji: string, user_ids: string[]): ReactionSummary => ({ emoji, count: user_ids.length, user_ids, users: user_ids.map((user_id) => ({ user_id })), mine: user_ids.includes('me') });

	it('counts you in last, and a new entry after the rest, as first appearance orders them (§4.7)', () => {
		const shown = withOwnReactions([summary('👍', ['zoe', 'bob']), summary('🎉', ['ada'])], you, ['🎉', '😀']);
		expect(shown.map(({ emoji, user_ids }) => [emoji, user_ids])).toEqual([['👍', ['zoe', 'bob']], ['🎉', ['ada', 'me']], ['😀', ['me']]]);
	});
});
