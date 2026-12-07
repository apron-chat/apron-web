import { describe, expect, it } from 'vitest';
import { canMoveThread, inPrivate } from './move-targets';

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
});
