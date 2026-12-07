// @vitest-environment jsdom
import { flushSync } from 'svelte';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { ChatClient, RoomListing } from '$lib/protocol/client';
import { roomSnapshot } from '$lib/test/builders';
import { moveMessages, moveThread, type RoomPick } from '$lib/ui/room-picks';
import RoomPickerDialog from './RoomPickerDialog.svelte';
import * as dom from '$lib/test/dom';
import { byLabel } from '$lib/test/queries';

beforeAll(dom.stubDialog);

const listing = (id: string, title: string, fields: Partial<RoomListing> = {}): RoomListing => ({ id, title, joined: false, members: [], record: { room_id: id, title }, ...fields });

const rooms = [
	roomSnapshot('general', [], { title: 'General' }), roomSnapshot('ops', [], { title: 'Ops' }), roomSnapshot('secret', [], { title: 'Secret', private: true }),
	roomSnapshot('deploy', [], { title: 'Deploy', parentRoomId: 'general' }), roomSnapshot('logo', [], { title: 'Logo', parentRoomId: 'general' })
];
const byId = (id: string) => rooms.find((room) => room.id === id);

function render(preset: RoomPick = moveThread('general'), canList = true) {
	const client = { listRooms: vi.fn(() => Promise.resolve([])), storedRooms: () => [{ room_id: 'left', title: 'Left long ago', log_id: '1' }] };
	const onpick = vi.fn();
	const onclose = vi.fn();
	dom.render(RoomPickerDialog, {
		client: client as unknown as ChatClient, preset, rooms, listed: [listing('random', 'Random')],
		threadsListed: { general: [listing('offsite', 'Offsite', { parentRoomId: 'general' })] },
		roomSuggestions: rooms.map(({ id, title }) => ({ id, title })), canList, onpick, onclose, testid: 'room-picker'
	});
	flushSync();
	return { client, onpick, onclose, field: byLabel('Search for') as HTMLInputElement };
}

const options = () => [...document.querySelectorAll('[data-testid="room-picker"] [role="option"]')];
const names = () => options().map(dom.nameOf);
const title = () => document.querySelector('dialog')?.getAttribute('aria-label') ?? document.querySelector('.ap-dialog-title')?.textContent;

describe('RoomPickerDialog', () => {
	it('moving a thread, lists the rooms it may pick among those you can see, joined first, lists the rooms to join as it opens, and picks one', async () => {
		const { client, onpick, onclose, field } = render();
		expect(title()).toContain('Move thread to');
		expect(field.value).toBe('');
		// Not its own room, a thread, a private room, nor one known only from a record kept here.
		expect(names()).toEqual(['Ops', 'Random']);
		expect(client.listRooms).toHaveBeenCalledExactlyOnceWith();
		(options()[1] as HTMLElement).click();
		flushSync();
		expect(onpick).toHaveBeenCalledWith('random');
		await vi.waitFor(() => expect(onclose).toHaveBeenCalled());
	});

	it('moving a thread, doesn’t go to a room’s threads with →', () => {
		const { field } = render();
		dom.press(field, 'ArrowRight');
		flushSync();
		expect(field.value).toBe('');
	});

	it('moving messages from a thread, starts at its room’s threads, the room first by its own name, and lists those you haven’t joined', () => {
		const { client, field, onpick } = render(moveMessages('deploy', { id: 'general', title: 'General' }, byId));
		expect(title()).toContain('Move messages to');
		expect(field.value).toBe('room:#general ');
		expect(client.listRooms).toHaveBeenCalledWith('general');
		// The thread they're in isn't offered.
		expect(names()).toEqual(['Back to General', 'Logo', 'Offsite']);
		expect(options()[0].querySelector('.ap-search-detail')!.textContent).toBe('Back to the room');
		dom.press(field, 'Enter');
		flushSync();
		expect(onpick).toHaveBeenCalledWith('general');
	});

	it('moving messages from a room, starts at its threads without the room, and Backspace finds every room and thread instead', () => {
		const { field } = render(moveMessages('general', { id: 'general', title: 'General' }, byId));
		expect(names()).toEqual(['Deploy', 'Logo', 'Offsite']);
		field.setSelectionRange(field.value.length, field.value.length);
		dom.press(field, 'Backspace');
		flushSync();
		expect(field.value).toBe('');
		// Every room and thread that isn't private, but the one they're in.
		expect(names()).toEqual(['Deploy', 'Logo', 'Ops', 'Offsite', 'Random']);
	});

	it('moving messages, goes to a room’s threads with → on it, and suggests rooms for room:', () => {
		const { field } = render(moveMessages('deploy', { id: 'general', title: 'General' }, byId));
		dom.type(field, 'room:op');
		flushSync();
		expect(document.querySelector('[data-testid="room-picker-suggestions"]')).not.toBeNull();
		dom.type(field, 'ops');
		flushSync();
		expect(names()).toEqual(['Ops']);
		field.setSelectionRange(3, 3);
		dom.press(field, 'ArrowRight');
		flushSync();
		expect(field.value).toBe('room:#ops ');
		// Ops has no threads, and isn't the room pinned.
		expect(names()).toEqual([]);
	});

	it('doesn’t list rooms from a server that lists none', () => {
		const { client } = render(moveThread('general'), false);
		expect(client.listRooms).not.toHaveBeenCalled();
	});
});
