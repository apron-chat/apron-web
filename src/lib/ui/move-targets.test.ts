import { describe, expect, it } from 'vitest';
import { canMoveElsewhere, canMoveThread, inPrivate, messageDestination, threadDestination } from './move-targets';
import { knownRooms, rankRooms, type KnownRoom } from './room-search';

type Placed = { id: string; parentRoomId?: string; private?: boolean };
const rooms: Placed[] = [
	{ id: 'general' }, { id: 'ops' }, { id: 'secret', private: true },
	{ id: 'deploy', parentRoomId: 'general' },
	// A thread of a private room the server didn't keep private: still under a private room.
	{ id: 'leaky', parentRoomId: 'secret' },
	{ id: 'plans', parentRoomId: 'secret', private: true },
	{ id: 'hidden', parentRoomId: 'general', private: true },
	{ id: 'deeper', parentRoomId: 'leaky' }
];
const byId = (id: string) => rooms.find((room) => room.id === id);
const known: KnownRoom[] = rooms.map((room) => ({ ...room, title: room.id, joined: true }));

describe('who sees what stays the same across a move', () => {
	it('knows a room private or under a private room at any depth, without looping on a cycle', () => {
		expect(['general', 'deploy', 'secret', 'leaky', 'plans', 'hidden', 'deeper'].map((id) => inPrivate(byId(id), byId))).toEqual([false, false, true, true, true, true, true]);
		const loop = [{ id: 'a', parentRoomId: 'b' }, { id: 'b', parentRoomId: 'a' }];
		expect(inPrivate(loop[0], (id) => loop.find((room) => room.id === id))).toBe(false);
	});

	it('offers to move a public thread of a public room, with move_rooms, while rooms can change', () => {
		const allowed = { move_rooms: true };
		expect(canMoveThread(byId('deploy'), byId, allowed, true)).toBe(true);
		expect(canMoveThread(byId('deploy'), byId, { move_rooms: false }, true)).toBe(false);
		expect(canMoveThread(byId('deploy'), byId, allowed, false)).toBe(false);
		// Not a room, nor a private thread, nor any thread under a private room.
		for (const id of ['general', 'hidden', 'plans', 'leaky', 'deeper']) expect(canMoveThread(byId(id), byId, allowed, true)).toBe(false);
		expect(canMoveThread(undefined, byId, allowed, true)).toBe(false);
	});

	it('lists, for a thread, the public top-level rooms but its own', () => {
		expect(known.filter(threadDestination('general')).map((room) => room.id)).toEqual(['ops']);
		expect(rankRooms(knownRooms([], [], []), { text: '', rooms: [] }, undefined, threadDestination('general')).rooms).toEqual([]);
	});

	it('lists, for messages, every room and thread but the pane’s that isn’t private or under a private room', () => {
		expect(known.filter(messageDestination('deploy', byId)).map((room) => room.id)).toEqual(['general', 'ops']);
		expect(known.filter(messageDestination('general', byId)).map((room) => room.id)).toEqual(['ops', 'deploy']);
		expect(canMoveElsewhere(byId('general'), byId)).toBe(true);
		expect(canMoveElsewhere(byId('leaky'), byId)).toBe(false);
		expect(canMoveElsewhere(byId('secret'), byId)).toBe(false);
	});
});
