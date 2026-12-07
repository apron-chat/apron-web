import { describe, expect, it } from 'vitest';
import { scopeQuery } from './filter-field.svelte';
import { moveMessages, moveThread } from './room-picks';
import { knownRooms, rankRooms, type KnownRoom } from './room-search';
import { parseQuery } from './search';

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
const ids = (eligible: (room: KnownRoom) => boolean) => known.filter(eligible).map((room) => room.id);

describe('the room picker’s presets', () => {
	it('moves a thread into a public top-level room but its own, finding rooms alone, from no room in particular', () => {
		const pick = moveThread('general');
		expect(ids(pick.eligible)).toEqual(['ops']);
		expect(pick).toMatchObject({ title: 'Move thread to', threads: false });
		expect(pick.scope).toBeUndefined();
		expect(pick.pinned).toBeUndefined();
		expect(rankRooms(knownRooms([], [], []), { text: '', rooms: [] }, undefined, pick.eligible).rooms).toEqual([]);
	});

	it('moves messages from a room: starts at its threads, the room itself not offered, and else anything not private', () => {
		const pick = moveMessages('general', { id: 'general', title: 'General' }, byId);
		expect(pick).toMatchObject({ title: 'Move messages to', threads: true, scope: 'general', note: 'Rooms and threads that aren’t private.' });
		expect(pick.pinned).toBeUndefined();
		expect(ids(pick.eligible)).toEqual(['ops', 'deploy']);
		// Started where it starts: only the room's threads.
		expect(rankRooms(known, parseQuery(scopeQuery(pick.scope!)), undefined, pick.eligible).rooms.map((room) => room.id)).toEqual(['deploy']);
	});

	it('moves messages from a thread: its room pinned first as where they go back to, and not the thread itself', () => {
		const pick = moveMessages('deploy', { id: 'general', title: 'General' }, byId);
		expect(pick).toMatchObject({ scope: 'general', pinned: { id: 'general', label: 'Back to General', detail: 'Back to the room' } });
		expect(ids(pick.eligible)).toEqual(['general', 'ops']);
	});

	it('moves messages within a private room only: into the room and its threads, whatever they are', () => {
		const fromRoom = moveMessages('secret', { id: 'secret', title: 'Secret' }, byId);
		expect(ids(fromRoom.eligible)).toEqual(['leaky', 'plans']);
		expect(fromRoom.note).toBe('Secret and its threads.');
		const fromThread = moveMessages('plans', { id: 'secret', title: 'Secret' }, byId);
		expect(ids(fromThread.eligible)).toEqual(['secret', 'leaky']);
		expect(fromThread.pinned).toMatchObject({ id: 'secret', label: 'Back to Secret' });
	});
});
