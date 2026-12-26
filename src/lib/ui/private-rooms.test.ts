import { describe, expect, it, vi } from 'vitest';
import type { ClientSnapshot, OperationHandle, RoomSnapshot } from '$lib/protocol/client';
import { messageRecord, roomSnapshot as room, timelineOf } from '$lib/test/builders';
import { addRoomMembers, aloneIn, ArrivalWatch, directRoomWith, messageUser, NO_PRIVATE_ROOMS, othersIn, postedSinceAdded, privateRoomLine, privateRooms, quietestFirst, recentFirst, startPrivateRoom } from './private-rooms';

const members = (...ids: string[]) => ids.map((user_id) => ({ user_id }));
const dm = (id: string, ...ids: string[]) => room(id, [], { private: true, namedForMembers: true, members: members('ada', ...ids) });

describe('private rooms', () => {
	it('counts the joined top-level private rooms, not their threads, rooms read without joining, or ordinary rooms', () => {
		const rooms = [dm('p1', 'bob'), room('p2', [], { private: true, title: 'Launch' }), room('t1', [], { private: true, parentRoomId: 'p2' }), room('p3', [], { private: true, joined: false }), room('general')];
		expect(privateRooms(rooms).map((entry) => entry.id)).toEqual(['p1', 'p2']);
		expect(othersIn(rooms[0], 'ada')).toEqual([{ user_id: 'bob' }]);
		expect(othersIn(undefined, 'ada')).toEqual([]);
	});

	it('knows you are the last one in a room only when its members say so', () => {
		expect(aloneIn(room('t1', [], { members: members('ada') }), 'ada')).toBe(true);
		expect(aloneIn(room('t1', [], { members: members('ada', 'bob') }), 'ada')).toBe(false);
		// Unknown members, or a truncated listing with others beyond it, aren't alone.
		expect(aloneIn(room('t1'), 'ada')).toBe(false);
		expect(aloneIn(room('t1', [], { members: members('ada'), memberCount: 3 }), 'ada')).toBe(false);
		expect(aloneIn(room('t1', [], { members: members('ada') }), undefined)).toBe(false);
		// A count that says you are the only one agrees with the list.
		expect(aloneIn(room('t1', [], { members: members('ada'), memberCount: 1 }), 'ada')).toBe(true);
	});

	it('finds the conversation you already have with someone: untitled, private, just the two of you', () => {
		const withBob = dm('p1', 'bob');
		const group = dm('p2', 'bob', 'carol');
		const titled = room('p3', [], { private: true, title: 'Bob and me', members: members('ada', 'bob') });
		const truncated = { ...dm('p4', 'carol'), memberCount: 40 };
		const thread = { ...dm('p5', 'dev'), parentRoomId: 'p2' };
		const rooms = [group, titled, withBob, truncated, thread];
		expect(directRoomWith(rooms, 'ada', 'bob')?.id).toBe('p1');
		expect(directRoomWith(rooms, 'ada', 'carol')).toBeUndefined();
		expect(directRoomWith(rooms, 'ada', 'dev')).toBeUndefined();
		expect(directRoomWith(rooms, 'ada', 'ada')).toBeUndefined();
		expect(directRoomWith(rooms, undefined, 'bob')).toBeUndefined();
	});

	it('says who can see a room', () => {
		expect(privateRoomLine(['Bob'])).toBe('Private room – only you and Bob can see this room');
		expect(privateRoomLine(['Bob', 'Carol'])).toBe('Private room – only members can see this room');
		// A server that listed only some of them: not "only you", nor "only you and Bob".
		expect([privateRoomLine([], true), privateRoomLine(['Bob'], true)]).toEqual(Array(2).fill('Private room – only members can see this room'));
		expect(privateRoomLine([])).toBe('Private room – only you can see this room');
	});

	it('puts the quietest first', () => {
		const rooms = [room('a', [], { latestLogId: '30' }), room('b', [], { latestLogId: '10' }), room('c')];
		expect(quietestFirst(rooms).map((entry) => entry.id)).toEqual(['c', 'b', 'a']);
	});

	it('lists the most recently active first, counting joined threads, with quiet ones last in the order given', () => {
		const rooms = [room('a', [], { latestLogId: '9' }), room('b'), room('c', [], { latestLogId: '10' }), room('d', [], { latestLogId: '2' }), room('e')];
		// "10" is newer than "9": log IDs compare as numbers, not strings.
		expect(recentFirst(rooms).map((entry) => entry.id)).toEqual(['c', 'a', 'd', 'b', 'e']);
		// A reply in a joined thread of d is its newest activity; one in a thread you haven't joined isn't counted.
		const threadsOf = new Map([['d', [room('t1', [], { parentRoomId: 'd', latestLogId: '12' })]], ['b', [room('t2', [], { parentRoomId: 'b', joined: false, latestLogId: '20' })]]]);
		expect(recentFirst(rooms, threadsOf).map((entry) => entry.id)).toEqual(['d', 'c', 'a', 'b', 'e']);
	});
});

/** A client whose room_set names `p1` and whose snapshot lists it as `record`, with room_join answered by `joins`. */
function fakeClient(options: { record?: Partial<RoomSnapshot>; create?: Promise<{ room_id: string }>; joins?: Record<string, Error> } = {}) {
	const handle = <T,>(promise: Promise<T>) => ({ id: 'c1', promise }) as unknown as OperationHandle<any>;
	const snapshot = { rooms: [room('p1', [], { private: true, ...options.record })] } as ClientSnapshot;
	return {
		createRoom: vi.fn(() => handle(options.create ?? Promise.resolve({ room_id: 'p1' }))),
		joinRoom: vi.fn((_room: string, userId?: string) => handle(options.joins?.[userId ?? ''] ? Promise.reject(options.joins[userId!]) : Promise.resolve({}))),
		subscribe: vi.fn((listener: (next: ClientSnapshot) => void) => {
			listener(snapshot);
			return () => true;
		})
	};
}

describe('messageUser', () => {
	it('opens the conversation you already have with them, else starts one with them', async () => {
		const client = fakeClient();
		const withBob = dm('d1', 'bob');
		expect(await messageUser(client, [withBob], 'ada', 'bob')).toEqual({ roomId: 'd1', failed: [] });
		expect(client.createRoom).not.toHaveBeenCalled();
		const named = vi.fn();
		expect(await messageUser(client, [withBob], 'ada', 'carol', named)).toEqual({ roomId: 'p1', failed: [] });
		expect([client.joinRoom.mock.calls, named.mock.calls]).toEqual([[['p1', 'carol']], [['p1']]]);
	});
});

describe('startPrivateRoom', () => {
	it('creates the room private, checks its record, then adds each person in turn, keeping the room when one fails', async () => {
		const client = fakeClient({ joins: { carol: new Error('Carol is in too many private rooms') } });
		const named = vi.fn();
		const started = await startPrivateRoom(client, ['bob', 'carol', 'dev'], { title: 'Launch', named });
		expect(client.createRoom).toHaveBeenCalledWith({ private: true, title: 'Launch' });
		expect(named).toHaveBeenCalledWith('p1');
		expect(client.joinRoom.mock.calls).toEqual([['p1', 'bob'], ['p1', 'carol'], ['p1', 'dev']]);
		expect(started).toEqual({ roomId: 'p1', failed: [{ userId: 'carol', message: 'Carol is in too many private rooms' }] });
	});

	it('says a server has no private rooms when it answers unsupported, and shows any other refusal as it is', async () => {
		const unsupported = Object.assign(new Error('Method not found'), { code: -32601 });
		await expect(startPrivateRoom(fakeClient({ create: Promise.reject(unsupported) }), ['bob'])).rejects.toThrow(NO_PRIVATE_ROOMS);
		const denied = Object.assign(new Error('You can start 5 private rooms a day'), { code: -32001 });
		await expect(startPrivateRoom(fakeClient({ create: Promise.reject(denied) }), ['bob'])).rejects.toThrow('You can start 5 private rooms a day');
	});

	it('adds no one to a room that came back without private: true', async () => {
		const client = fakeClient({ record: { private: undefined } });
		await expect(startPrivateRoom(client, ['bob'])).rejects.toThrow(/ordinary room that others can see/);
		expect(client.joinRoom).not.toHaveBeenCalled();
	});
});

describe('ArrivalWatch', () => {
	const snapshot = (rooms: RoomSnapshot[], pending: ClientSnapshot['pending'] = []) =>
		({ you: { user_id: 'ada' }, roomsListed: true, rooms, pending }) as Pick<ClientSnapshot, 'you' | 'rooms' | 'roomsListed' | 'pending'>;

	it('notices a private room someone else added you to, not the ones listed at sign-in or ones you asked for', () => {
		const watch = new ArrivalWatch();
		expect(watch.next({ ...snapshot([dm('p1', 'bob')]), roomsListed: false })).toEqual([]);
		expect(watch.next(snapshot([dm('p1', 'bob')]))).toEqual([]);
		// Added by someone: new, private, and nothing of yours in flight.
		expect(watch.next(snapshot([dm('p1', 'bob'), dm('p2', 'carol')]))).toEqual(['p2']);
		// Created here (a room_set in flight), or joined here, or started here: yours.
		expect(watch.next(snapshot([dm('p1', 'bob'), dm('p2', 'carol'), dm('p3')], [{ id: 'c1', method: 'room_set', createdAt: 0 }]))).toEqual([]);
		expect(watch.next(snapshot([dm('p1', 'bob'), dm('p2', 'carol'), dm('p3'), dm('p4')], [{ id: 'c2', method: 'room_join', room: 'p4', createdAt: 0 }]))).toEqual([]);
		watch.mine('p5');
		expect(watch.next(snapshot([dm('p5'), room('general')]))).toEqual([]);
		// Left and added again: counts again.
		expect(watch.next(snapshot([dm('p5'), room('general'), dm('p2', 'carol')]))).toEqual(['p2']);
		// Another account signing in starts over.
		expect(watch.next({ ...snapshot([dm('p9', 'bob')]), you: { user_id: 'bob' } })).toEqual([]);
	});

	it('says every room someone added you to in added, threads and public rooms too, and only private ones from next', () => {
		const watch = new ArrivalWatch();
		watch.next(snapshot([room('general')]));
		const thread = room('t1', [], { parentRoomId: 'general' });
		expect(watch.next(snapshot([room('general'), thread, dm('p1', 'bob')]))).toEqual(['p1']);
		expect(watch.added).toEqual(['t1', 'p1']);
		// Nothing new: nothing added.
		expect(watch.next(snapshot([room('general'), thread, dm('p1', 'bob')]))).toEqual([]);
		expect(watch.added).toEqual([]);
		// A room you posted in, which a server may join you to, is yours.
		watch.next(snapshot([room('general'), thread, dm('p1', 'bob'), room('t2', [], { parentRoomId: 'general' })], [{ id: 'c3', method: 'message', room: 't2', createdAt: 0 }]));
		expect(watch.added).toEqual([]);
		// Another server, where you have the same user_id: its rooms are the ones you had at sign-in there.
		watch.reset();
		expect(watch.next(snapshot([room('lobby'), dm('p7', 'carol')]))).toEqual([]);
		expect(watch.added).toEqual([]);
	});
});

describe('postedSinceAdded', () => {
	const by = (id: number, roomId: string, user: string) => messageRecord(id, roomId, { from: { user_id: user } });
	const joined = (roomId: string, logId: number, messages: ReturnType<typeof by>[]) =>
		({ ...timelineOf(roomId, messages), memberships: [{ log_id: String(logId), entries: [{ user: { user_id: 'ada' }, joined: true }] }] });

	it('says the rooms you were added to that you posted in since, or in a thread of', () => {
		const rooms = [
			room('p1', [by(10, 'p1', 'bob'), by(11, 'p1', 'ada')]),
			room('p2', [by(20, 'p2', 'bob')]),
			room('p3', [by(30, 'p3', 'bob')]),
			room('t3', [by(31, 't3', 'ada')], { parentRoomId: 'p3' })
		];
		expect(postedSinceAdded(rooms, ['p1', 'p2', 'p3'], 'ada')).toEqual(['p1', 'p3']);
		// Not one you're no longer in, nor without an account to tell.
		expect(postedSinceAdded(rooms, ['p9'], 'ada')).toEqual([]);
		expect(postedSinceAdded(rooms, ['p1'], undefined)).toEqual([]);
	});

	it('counts only what you said after your latest join, as when you left and were added again', () => {
		const before = room('p1', [], { timeline: joined('p1', 50, [by(10, 'p1', 'ada'), by(60, 'p1', 'bob')]) });
		expect(postedSinceAdded([before], ['p1'], 'ada')).toEqual([]);
		const after = room('p1', [], { timeline: joined('p1', 50, [by(10, 'p1', 'ada'), by(60, 'p1', 'bob'), by(70, 'p1', 'ada')]) });
		expect(postedSinceAdded([after], ['p1'], 'ada')).toEqual(['p1']);
	});
});

describe('addRoomMembers', () => {
	it('adds the private room\'s other members to its new thread, saying who could not be added', async () => {
		const client = fakeClient({ joins: { carol: new Error('Carol is in too many private rooms') } });
		const failed = await addRoomMembers(client, 't1', dm('p1', 'bob', 'carol'), 'ada');
		expect(client.joinRoom.mock.calls).toEqual([['t1', 'bob'], ['t1', 'carol']]);
		expect(failed).toEqual([{ userId: 'carol', message: 'Carol is in too many private rooms' }]);
		expect(await addRoomMembers(client, 't2', undefined, 'ada')).toEqual([]);
	});
});
