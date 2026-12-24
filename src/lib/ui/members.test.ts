import { describe, expect, it, vi } from 'vitest';
import { absentInMessages, absentMentions, absentMentionsCss, addMembers, byLastWrote, knownMemberIds, couldNotAdd, isGuest, isWaiting, lastWrote, memberSections, roleSets, unheldRoleHolders, userIdToAdd, outsidersOf } from './members';

describe('adding a member', () => {
	it('takes exactly the user_id typed, with or without @, and never a display name, which isn’t unique', () => {
		expect(userIdToAdd(' @bob ')).toBe('bob');
		expect(userIdToAdd('guest_1234')).toBe('guest_1234');
		expect(userIdToAdd('@@bob')).toBe('@bob');
		expect(userIdToAdd('@ada+chat@example.com')).toBe('ada+chat@example.com');
		expect(userIdToAdd('Bob Smith')).toBeUndefined();
		expect(userIdToAdd('  ')).toBeUndefined();
		expect(userIdToAdd('@')).toBeUndefined();
		// Nor anything with a control character, which no ID has (§2.4).
		expect(userIdToAdd('bob\u0007')).toBeUndefined();
	});

	it('adds each person in turn, past any the server refuses, and says who and why', async () => {
		const joinRoom = vi.fn((_room: string, userId: string) => ({ id: userId, promise: userId === 'carol' ? Promise.reject(new Error('In too many private rooms.')) : Promise.resolve({}) }));
		const refused = await addMembers({ joinRoom }, 'r1', ['bob', 'carol', 'dev']);
		expect(joinRoom.mock.calls).toEqual([['r1', 'bob'], ['r1', 'carol'], ['r1', 'dev']]);
		expect(refused).toEqual([{ userId: 'carol', message: 'In too many private rooms.' }]);
		expect(couldNotAdd([...refused, { userId: 'dev', message: 'Unknown user' }], (id) => id.toUpperCase()))
			.toBe('Unable to add CAROL: In too many private rooms. Unable to add DEV: Unknown user.');
	});
});

describe('who is offered to add', () => {
	it('leaves out guests: the guest role, or without roles a guest_ user_id (§3.2)', () => {
		// As servers send a guest outside a lobby: no roles at all.
		expect(isGuest({ user_id: 'guest_1234' })).toBe(true);
		// In a lobby (recipes/welcome_lobby.md), welcomed or not.
		expect(isGuest({ user_id: 'ada', roles: ['guest'] })).toBe(true);
		expect(isGuest({ user_id: 'guest_3', roles: ['guest', 'welcomed'] })).toBe(true);
		expect(isGuest({ user_id: 'ada', roles: ['admin'] })).toBe(false);
		expect(isGuest({ user_id: 'guestbook' })).toBe(false);
		expect(isGuest({ user_id: 'preview_guest' })).toBe(false);
		// Roles given decide it: an account that kept a guest's ID (the Go server's sign-up) is no guest.
		expect(isGuest({ user_id: 'guest_5', roles: [] })).toBe(false);
	});

	it('leaves out accounts waiting in a lobby: the waiting role, which a welcome clears', () => {
		expect(isWaiting({ user_id: 'wanda', roles: ['waiting'] })).toBe(true);
		expect(isWaiting({ user_id: 'wanda', roles: [] })).toBe(false);
		expect(isWaiting({ user_id: 'wanda' })).toBe(false);
		// A guest in the lobby is a guest (`isGuest`), not an account waiting.
		expect(isWaiting({ user_id: 'guest_1', roles: ['guest'] })).toBe(false);
	});

	it('offers everyone with a role an @ names, the role named exactly first, then the most held', () => {
		const people = [
			{ user_id: 'ada', roles: ['mod', 'admin'] },
			{ user_id: 'bob', roles: ['moderator', 'mod', 'mod'] },
			{ user_id: 'cy', roles: ['moderator', 'night shift'] },
			{ user_id: 'dee', roles: ['moderator'] },
			{ user_id: 'eve' }
		];
		expect(roleSets(people, '@mod', 5)).toEqual([{ role: 'mod', userIds: ['ada', 'bob'] }, { role: 'moderator', userIds: ['bob', 'cy', 'dee'] }]);
		expect(roleSets(people, '@MO', 5)).toEqual([{ role: 'moderator', userIds: ['bob', 'cy', 'dee'] }, { role: 'mod', userIds: ['ada', 'bob'] }]);
		expect(roleSets(people, '@&admin', 5)).toEqual([{ role: 'admin', userIds: ['ada'] }]);
		expect(roleSets(people, ' &admin ', 5)).toEqual([{ role: 'admin', userIds: ['ada'] }]);
		expect(roleSets(people, '@mod', 1)).toEqual([{ role: 'mod', userIds: ['ada', 'bob'] }]);
		// A name without an @ names no role; nor does a bare @, and one with a space can't be written @&role.
		expect(roleSets(people, 'mod', 5)).toEqual([]);
		expect(roleSets(people, '@', 5)).toEqual([]);
		expect(roleSets(people, '@night', 5)).toEqual([]);
	});
});

describe('mentioning someone who isn’t in the room', () => {
	const room = { members: [{ user_id: 'me' }, { user_id: 'ada' }] };
	const skip = (userId: string) => userId === 'me' || userId.startsWith('guest_');


	it('asks about a role’s holders only when no one else here holds it', () => {
		const users = [{ user_id: 'me', roles: ['ops'] }, { user_id: 'ada', roles: ['admin'] }, { user_id: 'bob', roles: ['mod', 'admin'] }, { user_id: 'cy', roles: ['mod', 'ops'] }, { user_id: 'dee' }];
		const isMe = (userId: string) => userId === 'me';
		// Ada here holds admin, so it mentions her alone; no one here holds mod, so everyone with it is asked about.
		expect(unheldRoleHolders(['admin', 'mod'], users, new Set(['me', 'ada']), isMe)).toEqual(['bob', 'cy']);
		// Holding it yourself doesn't count: the mention leaves you out.
		expect(unheldRoleHolders(['ops'], users, new Set(['me', 'ada']), isMe)).toEqual(['me', 'cy']);
		expect(unheldRoleHolders([], users, new Set(), isMe)).toEqual([]);
	});

	it('names who isn’t a member, once each, as mentioned, but those skipped; no one while the members aren’t all known', () => {
		expect(absentMentions(['bob', 'ada', 'me', 'guest_9', 'carol', 'bob'], room, skip)).toEqual(['bob', 'carol']);
		expect(absentMentions(['ada'], room, skip)).toEqual([]);
		expect(absentMentions(['bob'], {}, skip)).toEqual([]);
		expect(absentMentions(['bob'], { ...room, memberCount: 40 }, skip)).toEqual([]);
		expect(absentMentions(['bob'], { ...room, memberCount: 2 }, skip)).toEqual(['bob']);
	});

	it('finds whom the messages mention who isn’t a member, for their chips in the timeline', () => {
		const messages = [{ body: { mentions: ['bob', 'ada'] } }, {}, { body: { mentions: ['carol', 'bob', 'me'] } }];
		const memberIds = knownMemberIds(room.members, undefined);
		expect(absentInMessages(messages, memberIds)).toEqual(['bob', 'carol']);
		expect(knownMemberIds(room.members, 40)).toBeUndefined();
		expect(knownMemberIds(undefined, undefined)).toBeUndefined();
		expect(absentInMessages(messages, undefined)).toEqual([]);
		expect(absentInMessages([{ body: {} }], memberIds)).toEqual([]);
		// Anyone may send a `mentions` that isn't a list: it names no one, and nothing throws.
		expect(absentInMessages([{ body: { mentions: 5 } }, { body: { mentions: { bob: 1 } } }, { body: { mentions: 'bob' } }, { body: { mentions: ['bob'] } }], memberIds)).toEqual(['bob']);
		// An ID written before Ada's changed (§3.3) is hers: she's here, under the one she has now.
		expect(absentInMessages([{ body: { mentions: ['guest_1', 'bob'] } }], memberIds, (id) => (id === 'guest_1' ? 'ada' : id))).toEqual(['bob']);
	});

	it('greys those chips with a rule that no ID can break out of', () => {
		expect(absentMentionsCss([])).toBe('');
		const css = absentMentionsCss(['bob', 'x"]</style><b>']);
		expect(css).toContain('.ap-mention[data-user-id="bob"]');
		expect(css).toContain('[data-user-id="x\\22 \\5d \\3c \\2f style\\3e \\3c b\\3e "]');
		expect(css).not.toMatch(/[<>]/);
	});
});

describe('member sections', () => {
	type Person = { id: string; status?: string };
	const sections = (people: Person[], presence = true) => memberSections(people, (person) => person.status, presence).map(({ label, people }) => [label, people.map((person) => person.id)]);

	it('puts offline and invisible members under Offline, everyone else under Online, keeping the order they came in, and leaves out an empty section', () => {
		expect(sections([
			{ id: 'a', status: 'offline' },
			{ id: 'b', status: 'idle' },
			{ id: 'c', status: 'invisible' },
			{ id: 'd' },
			{ id: 'e', status: 'dnd' },
			{ id: 'f', status: 'brb' }
		])).toEqual([['Online', ['b', 'd', 'e', 'f']], ['Offline', ['a', 'c']]]);
		// An empty section is left out.
		expect(sections([{ id: 'a', status: 'offline' }])).toEqual([['Offline', ['a']]]);
		expect(sections([{ id: 'a', status: 'online' }])).toEqual([['Online', ['a']]]);
		expect(sections([])).toEqual([]);
	});

	it('has one Members section without presence, or where nobody has a status, even for a status kept from before', () => {
		expect(sections([{ id: 'a', status: 'offline' }, { id: 'b', status: 'online' }], false)).toEqual([['Members', ['a', 'b']]]);
		expect(sections([{ id: 'a' }, { id: 'b', status: '' }])).toEqual([['Members', ['a', 'b']]]);
	});
});

describe('people to mention who aren’t here', () => {
	const skip = (user: { user_id: string }) => user.user_id === 'me' || user.user_id.startsWith('guest_');
	const known = [{ user_id: 'ada', name: 'Ada' }, { user_id: 'bob', name: 'Bob', roles: ['mod'] }, { user_id: 'me' }, { user_id: 'guest_3' }];

	it('are everyone else the session knows, marked outside, but you and guests', () => {
		expect(outsidersOf(known, [{ user_id: 'ada' }], undefined, skip)).toEqual([{ id: 'bob', name: 'Bob', roles: ['mod'], outside: true }]);
	});

	it('are no one while the members aren’t all known, nor when everyone is here', () => {
		expect(outsidersOf(known, undefined, undefined, skip)).toEqual([]);
		expect(outsidersOf(known, [{ user_id: 'ada' }], 9, skip)).toEqual([]);
		expect(outsidersOf(known, [{ user_id: 'ada' }, { user_id: 'bob' }], undefined, skip)).toEqual([]);
	});
});

describe('lastWrote and byLastWrote', () => {
	const message = (id: string, userId: string) => ({ message_id: id, room_id: 'r', from: { user_id: userId } });
	const messages = [message('10', 'bea'), message('20', 'cal'), message('30', 'bea'), message('9', 'dee')];
	const timeline = { order: ['9', '10', '20', '30'], events: Object.fromEntries(messages.map((entry) => [entry.message_id, entry])) } as never;

	it('takes each user’s newest message in one pass, newest first', () => {
		expect([...lastWrote(timeline)]).toEqual([['bea', '30'], ['cal', '20'], ['dee', '9']]);
	});

	it('orders whoever wrote last first, and those never seen writing after, as given', () => {
		const people = ['eli', 'dee', 'bea', 'ann', 'cal'].map((user_id) => ({ user_id }));
		expect(byLastWrote(people, lastWrote(timeline)).map((person) => person.user_id)).toEqual(['bea', 'cal', 'dee', 'eli', 'ann']);
	});
});
