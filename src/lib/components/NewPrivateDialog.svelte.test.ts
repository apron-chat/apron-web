// @vitest-environment jsdom
import { flushSync } from 'svelte';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { ChatClient, ClientSnapshot, RoomSnapshot } from '$lib/protocol/client';
import type { Identity } from '$lib/protocol/types';
import { directory } from '$lib/ui/directory.svelte';
import { blankSnapshot, type SessionView } from '$lib/ui/session.svelte';
import NewPrivateDialog from './NewPrivateDialog.svelte';
import * as dom from '$lib/test/dom';
import { byLabel } from '$lib/test/queries';

beforeAll(dom.stubDialog);
afterEach(() => directory.forget());

const ada: Identity = { user_id: 'ada', name: 'Ada' };
const people: Identity[] = [
	ada, { user_id: 'bob', name: 'Bob' }, { user_id: 'carol', name: 'Carol' }, { user_id: '~server', name: 'Server' },
	// An account waiting in a server's lobby: no room takes it until a /welcome.
	{ user_id: 'wes', name: 'Wes', roles: ['waiting'] },
	// A guest, by its ID where the server gives no roles.
	{ user_id: 'guest_4', name: 'Drop-in' }
];
const members = (...ids: string[]) => ids.map((user_id) => ({ user_id }));
const dm = (id: string, other: string, latestLogId?: string) =>
	({ id, title: other, joined: true, private: true, namedForMembers: true, members: members('ada', other), ...(latestLogId ? { latestLogId } : {}) }) as unknown as RoomSnapshot;

function render(rooms: RoomSnapshot[] = [], limit?: number) {
	const server = { apron: 11, auth: ['guest'], capabilities: ['rooms', 'ext:settings'], ...(limit !== undefined ? { ext: { settings: { private_rooms: limit } } } : {}) };
	const snapshot: ClientSnapshot = { ...blankSnapshot(), authenticated: true, you: ada, rooms, server, users: Object.fromEntries(people.map((user) => [user.user_id, user])) };
	directory.apply(snapshot, undefined);
	const session = { snapshot, rooms, you: ada, server } as unknown as SessionView;
	const client = {
		leaveRoom: vi.fn(() => ({ id: 'c1', promise: Promise.resolve({}) })),
		createRoom: vi.fn(() => ({ id: 'c2', promise: Promise.resolve({ room_id: 'p9' }) })),
		joinRoom: vi.fn((_room: string, userId: string) => ({ id: 'c3', promise: userId === 'carol' ? Promise.reject(new Error('carol is limited to other rooms')) : Promise.resolve({}) })),
		// The started room's record, as it arrives.
		subscribe: vi.fn((listener: (snapshot: Pick<ClientSnapshot, 'rooms'>) => void) => {
			listener({ rooms: [{ id: 'p9', joined: true, private: true } as unknown as RoomSnapshot] });
			return () => undefined;
		})
	};
	const onopen = vi.fn();
	dom.render(NewPrivateDialog, { client: client as unknown as ChatClient, session, enabled: true, onopen, onclose: vi.fn() });
	flushSync();
	return { client, onopen, list: () => document.querySelector('[data-testid="private-people"]')!, field: byLabel('To') };
}

/** Picks the people listed under these names. */
function pickNamed(list: Element, ...picked: string[]): void {
	for (const option of list.querySelectorAll<HTMLElement>('[role="option"]')) if (picked.includes(option.querySelector('.ap-pick-who-name')!.textContent!)) option.click();
	flushSync();
}

const names = (list: Element) => [...list.querySelectorAll('.ap-pick-who-name')].map((name) => name.textContent);

describe('NewPrivateDialog', () => {
	it('is New private room: the people the session knows but you and the system, narrowed by a name or @user_id typed, and guests once Hide guests is unticked, as Add people has it', () => {
		const { list, field } = render();
		expect(dom.byRole('heading', 'New private room')).toBeTruthy();
		// Not an account waiting in a lobby, whom no room takes yet; nor, to start with, a guest.
		expect(names(list())).toEqual(['Bob', 'Carol']);
		const hide = byLabel<HTMLInputElement>('Hide guests');
		expect(hide.checked).toBe(true);
		hide.click();
		flushSync();
		expect(names(list())).toEqual(['Bob', 'Carol', 'Drop-in']);
		dom.type(field, '@car');
		expect(names(list())).toEqual(['Carol']);
	});

	it('opens the conversation you already have with the one person picked', () => {
		const { list, onopen } = render([dm('p1', 'bob')]);
		const bob = list().querySelector<HTMLElement>('[role="option"]')!;
		expect(bob.textContent).toContain('Already talking · Open');
		bob.click();
		expect(onopen).toHaveBeenCalledWith('p1');
	});

	it('opens the room it started with whoever could be added, saying who couldn’t; one no one could be added to stays shut, kept, and says why', async () => {
		const some = render();
		pickNamed(some.list(), 'Bob', 'Carol');
		dom.button('Start conversation').click();
		await vi.waitFor(() => expect(some.onopen).toHaveBeenCalledWith('p9', 'Unable to add Carol: carol is limited to other rooms.'));
		dom.cleanup();

		const none = render();
		pickNamed(none.list(), 'Carol');
		dom.button('Message Carol').click();
		await vi.waitFor(() => expect(dom.byRole('alert').textContent).toBe('Unable to add Carol: carol is limited to other rooms. The room is kept under Private.'));
		expect(none.client.joinRoom).toHaveBeenCalledWith('p9', 'carol');
		// You stay where you were, rather than in a room of no one but you.
		expect(none.onopen).not.toHaveBeenCalled();
	});

	it('counts your private rooms against the limit, and at it offers them to leave, the quietest first', () => {
		const { client } = render([dm('p1', 'bob', '1720000000000'), dm('p2', 'carol', '1710000000000')], 2);
		expect(document.querySelector('.ap-quota')?.textContent?.trim()).toBe('2 of 2');
		expect(document.querySelector('[data-testid="private-people"]')).toBeNull();
		expect([...document.querySelectorAll('.ap-pick-rooms .ap-pick-who-name')].map((name) => name.textContent)).toEqual(['carol', 'bob']);
		dom.button('Leave carol').click();
		expect(client.leaveRoom).toHaveBeenCalledWith('p2');
	});
});
