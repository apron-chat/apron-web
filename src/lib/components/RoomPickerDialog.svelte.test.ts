// @vitest-environment jsdom
import { flushSync } from 'svelte';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { ChatClient, RoomListing } from '$lib/protocol/client';
import { roomSnapshot } from '$lib/test/builders';
import RoomPickerDialog from './RoomPickerDialog.svelte';
import * as dom from '$lib/test/dom';

beforeAll(dom.stubDialog);

const listing = (id: string, title: string, fields: Partial<RoomListing> = {}): RoomListing => ({ id, title, joined: false, members: [], record: { room_id: id, title }, ...fields });

function render(canList = true, moving: { kind: 'thread'; parent: string } | { kind: 'messages'; source: string } = { kind: 'thread', parent: 'general' }) {
	const client = { listRooms: vi.fn(() => Promise.resolve([])), storedRooms: () => [{ room_id: 'left', title: 'Left long ago', log_id: '1' }] };
	const onpick = vi.fn();
	const onclose = vi.fn();
	const rooms = [
		roomSnapshot('general', [], { title: 'General' }), roomSnapshot('ops', [], { title: 'Ops' }), roomSnapshot('secret', [], { title: 'Secret', private: true }),
		roomSnapshot('deploy', [], { title: 'Deploy', parentRoomId: 'general' })
	];
	dom.render(RoomPickerDialog, {
		client: client as unknown as ChatClient, moving, byId: (id: string) => rooms.find((room) => room.id === id), rooms,
		listed: [listing('random', 'Random')], canList, onpick, onclose, testid: 'room-picker'
	});
	flushSync();
	return { client, onpick, onclose };
}

const options = () => [...document.querySelectorAll('[data-testid="room-picker"] [role="option"]')].map((option) => option.querySelector('.ap-search-title')?.textContent);

describe('RoomPickerDialog', () => {
	it('lists the rooms it may pick among those you can see, joined first, lists the rooms to join as it opens, and picks one', async () => {
		const { client, onpick, onclose } = render();
		expect(document.querySelector('dialog')?.getAttribute('aria-label') ?? document.querySelector('.ap-dialog-title')?.textContent).toContain('Move thread to');
		// Not its own room, a thread, a private room, nor one known only from a record kept here.
		expect(options()).toEqual(['Ops', 'Random']);
		expect(client.listRooms).toHaveBeenCalledExactlyOnceWith();
		(document.querySelectorAll<HTMLElement>('[data-testid="room-picker"] [role="option"]')[1]).click();
		flushSync();
		expect(onpick).toHaveBeenCalledWith('random');
		await vi.waitFor(() => expect(onclose).toHaveBeenCalled());
	});

	it('for messages, lists the rooms and threads but theirs that aren’t private, and says so', () => {
		render(true, { kind: 'messages', source: 'ops' });
		expect(document.querySelector('dialog')?.getAttribute('aria-label') ?? document.querySelector('.ap-dialog-title')?.textContent).toContain('Move messages to');
		expect(options()).toEqual(['Deploy', 'General', 'Random']);
	});

	it('doesn’t list rooms from a server that lists none', () => {
		const { client } = render(false);
		expect(client.listRooms).not.toHaveBeenCalled();
	});
});
