// @vitest-environment jsdom
import { flushSync } from 'svelte';
import { describe, expect, it, vi } from 'vitest';
import RoomHeader from './RoomHeader.svelte';
import * as dom from '$lib/test/dom';
import { byText } from '$lib/test/queries';

function render(props: Record<string, unknown>) {
	dom.render(RoomHeader, { room: 'ops', name: 'Ops', ...props });
	return document.querySelector('header')!;
}

const sub = () => [...document.querySelectorAll('.ap-roomhead-text .ap-roomhead-sub')].map((line) => line.textContent);

describe('RoomHeader', () => {
	it('says who’s typing, their name isolated, else a thread’s replies, else the topic', () => {
		render({ topic: 'Deploys', topicTitle: 'Deploys and incidents', typing: ['Alice'], replies: { count: 3 } });
		expect(sub()).toEqual(['Alice is typing…']);
		dom.unmount();
		render({ topic: 'Deploys', replies: { count: 12, more: true } });
		expect(sub()).toEqual(['12+ replies']);
		dom.unmount();
		render({ topic: 'Deploys', replies: { count: 1 } });
		expect(sub()).toEqual(['1 reply']);
		dom.unmount();
		render({ topic: 'Deploys', topicTitle: 'Deploys and incidents' });
		expect(sub()).toEqual(['Deploys']);
		expect(byText('Deploys').title).toBe('Deploys and incidents');
		dom.unmount();
		// The name of who is typing is isolated.
		render({ typing: ['محمد'] });
		expect(document.querySelector('.ap-roomhead-typing bdi')?.textContent).toBe('محمد');
		expect(sub()).toEqual(['محمد is typing…']);
	});

	it('runs a line along its foot while something is under way, which says nothing to a screen reader', () => {
		const header = render({});
		expect(header.querySelector('[data-testid="room-updating"]')).toBeNull();
		dom.unmount();
		const updating = render({ updating: true }).querySelector('[data-testid="room-updating"]');
		expect(updating?.getAttribute('aria-hidden')).toBe('true');
	});

	it('puts Edit and Leave in a ⋯ menu named for the room or thread, and Join and the member list beside it', () => {
		const onjoin = vi.fn();
		render({ thread: 'deploy', threadName: 'Deploy', onedit: () => {}, onleave: () => {}, canJoin: true, onjoin, onmemberlist: () => {}, memberListOpen: true, busy: true });
		expect(dom.button('Thread actions').disabled).toBe(true);
		expect(dom.button('Join thread').disabled).toBe(true);
		const members = dom.button('Hide member list');
		expect([members.getAttribute('aria-expanded'), members.classList.contains('ap-iconbtn-on')]).toEqual(['true', true]);
		expect(dom.queryByRole('button', 'Back to room')).not.toBeNull();
		dom.unmount();
		render({ onjoin });
		// Join shows only where it's offered (`canJoin`), not wherever there's an `onjoin`.
		expect([...document.querySelectorAll('button')]).toEqual([]);
	});

	it('offers Copy link first in the ⋯ menu, named for the room or thread', () => {
		const oncopylink = vi.fn();
		render({ oncopylink, onleave: () => {} });
		dom.button('Room actions').click();
		flushSync();
		const items = [...document.querySelectorAll<HTMLButtonElement>('.ap-menu-item')];
		expect(items.map((item) => item.textContent?.trim())).toEqual(['Copy link to room', 'Leave room']);
		items[0].click();
		expect(oncopylink).toHaveBeenCalledOnce();
		dom.unmount();
		render({ thread: 'deploy', threadName: 'Deploy', oncopylink });
		dom.button('Thread actions').click();
		flushSync();
		expect(document.querySelector('.ap-menu-item')?.textContent?.trim()).toBe('Copy link to thread');
	});

	it('offers Move thread to… after Edit in a thread’s ⋯ menu, never in a room’s', () => {
		const onmove = vi.fn();
		render({ thread: 'deploy', threadName: 'Deploy', onedit: () => {}, onleave: () => {}, onmove, moveTestid: 'move-thread' });
		dom.button('Thread actions').click();
		flushSync();
		const items = [...document.querySelectorAll<HTMLButtonElement>('.ap-menu-item')];
		expect(items.map((item) => item.textContent?.trim())).toEqual(['Edit thread', 'Move thread to…', 'Leave thread']);
		items[1].click();
		expect(onmove).toHaveBeenCalledOnce();
		dom.unmount();
		render({ onedit: () => {}, onmove });
		dom.button('Room actions').click();
		flushSync();
		expect([...document.querySelectorAll('.ap-menu-item')].map((item) => item.textContent?.trim())).toEqual(['Edit room']);
	});

	it('asks `canMove` only while the ⋯ menu is open, or when Move would be all it holds', () => {
		let asked = 0;
		let movable = false;
		const canMove = () => {
			asked += 1;
			return movable;
		};
		render({ thread: 'deploy', threadName: 'Deploy', onleave: () => {}, onmove: () => {}, canMove });
		expect(asked).toBe(0);
		dom.button('Thread actions').click();
		flushSync();
		expect(asked).toBeGreaterThan(0);
		expect([...document.querySelectorAll('.ap-menu-item')].map((item) => item.textContent?.trim())).toEqual(['Leave thread']);
		dom.unmount();
		movable = true;
		render({ thread: 'deploy', threadName: 'Deploy', onleave: () => {}, onmove: () => {}, canMove });
		dom.button('Thread actions').click();
		flushSync();
		expect([...document.querySelectorAll('.ap-menu-item')].map((item) => item.textContent?.trim())).toEqual(['Move thread to…', 'Leave thread']);
		dom.unmount();
		// Nothing else in it: the ⋯ shows only where Move is offered.
		render({ thread: 'deploy', threadName: 'Deploy', onmove: () => {}, canMove });
		expect(document.querySelector('[aria-label="Thread actions"]')).not.toBeNull();
		dom.unmount();
		movable = false;
		render({ thread: 'deploy', threadName: 'Deploy', onmove: () => {}, canMove });
		expect(document.querySelector('[aria-label="Thread actions"]')).toBeNull();
	});

	it('offers Mute in the ⋯ menu with how long, worked out as it opens, and while muted offers Unmute, as a bell-off button left of it and in it', async () => {
		const onmute = vi.fn();
		const onunmute = vi.fn();
		let opened = 0;
		const muteChoices = () => {
			opened += 1;
			return [{ value: '1h', label: 'For 1 hour', hint: 'until 14:30' }, { value: 'forever', label: 'Until I unmute' }];
		};
		const header = render({ onleave: () => {}, muteChoices, onmute, onunmute });
		expect(dom.queryByRole('button', 'Unmute room')).toBeNull();
		const before = opened;
		dom.button('Room actions').click();
		flushSync();
		expect(opened).toBeGreaterThan(before);
		const items = () => [...document.querySelectorAll<HTMLButtonElement>('.ap-menu-item')].map((item) => item.textContent?.trim());
		const item = (name: string | RegExp) => dom.byRole<HTMLButtonElement>('menuitem', name);
		expect(items()).toEqual(['Mute room', 'Leave room']);
		item('Mute room').click();
		flushSync();
		await Promise.resolve();
		expect(items()).toEqual(['Mute room', 'For 1 houruntil 14:30', 'Until I unmute', 'Leave room']);
		item(/^For 1 hour/).click();
		flushSync();
		expect(onmute).toHaveBeenCalledWith('1h');
		dom.unmount();
		// Muted: a bell-off button just before the ⋯ menu says until when and unmutes, and Unmute takes Mute's place in the menu.
		const muted = render({ thread: 'deploy', threadName: 'Deploy', muteChoices, onmute, muted: 'until 14:30', onunmute });
		const unmute = dom.button('Unmute thread');
		expect([unmute.title, unmute.nextElementSibling?.classList.contains('ap-menubtn')]).toEqual(['Muted until 14:30. Unmute thread', true]);
		expect(muted.querySelector('h1 svg')).toBeNull();
		unmute.click();
		expect(onunmute).toHaveBeenCalledOnce();
		dom.button('Thread actions').click();
		flushSync();
		expect(items()).toEqual(['Unmute threaduntil 14:30']);
		item(/^Unmute thread/).click();
		flushSync();
		expect([onunmute.mock.calls.length, onmute.mock.calls.length]).toEqual([2, 1]);
	});

	it('in a thread muted only by its room, says so, and Unmute names the room', () => {
		const onunmute = vi.fn();
		render({ thread: 'deploy', threadName: 'Deploy', muted: 'until 14:30', mutedWithRoom: true, onunmute, onleave: () => {} });
		const unmute = dom.button('Unmute room');
		expect(unmute.title).toBe('Muted with its room until 14:30. Unmute room');
		unmute.click();
		expect(onunmute).toHaveBeenCalledOnce();
		dom.button('Thread actions').click();
		flushSync();
		expect([...document.querySelectorAll('.ap-menu-item')].map((item) => item.textContent?.trim())).toEqual(['Unmute roomuntil 14:30', 'Leave thread']);
	});

	it('makes the back arrow a tag with what’s new elsewhere: grey for unread, orange with an @ for mentions, capped at 99+', () => {
		const back = () => dom.button(/^Back to rooms/);
		/** The tag on the back arrow: what it shows, and whether it's the quiet or the @ kind. */
		const tag = () => {
			const shown = back().querySelector('.ap-roomhead-tag');
			return shown && [shown.textContent, shown.classList.contains('ap-roomhead-tag-quiet') ? 'quiet' : shown.classList.contains('ap-roomhead-tag-at') ? 'at' : ''];
		};
		render({ onback: vi.fn() });
		expect([back().getAttribute('aria-label'), back().querySelector('svg') !== null, tag()]).toEqual(['Back to rooms', true, null]);
		dom.unmount();
		render({ onback: vi.fn(), unreadElsewhere: 12 });
		expect([back().getAttribute('aria-label'), tag()]).toEqual(['Back to rooms, 12 unread messages', ['12', 'quiet']]);
		dom.unmount();
		// A mention may be an edit adding you to a message already read: it counts at least once.
		render({ onback: vi.fn(), mentionsElsewhere: 1 });
		expect([back().getAttribute('aria-label'), tag()]).toEqual(['Back to rooms, 1 unread message, a mention of you', ['@\u202f1', 'at']]);
		dom.unmount();
		render({ onback: vi.fn(), unreadElsewhere: 250, mentionsElsewhere: 2 });
		expect([back().getAttribute('aria-label'), tag()]).toEqual(['Back to rooms, 250 unread messages, 2 mentions of you', ['@\u202f99+', 'at']]);
	});

	it('shows who a private room is with before its name, one face with its status or two of a group, not in a thread', () => {
		let header = render({ room: 'p1', name: 'Bob', private: true, faces: [{ user_id: 'bob', name: 'Bob', status: 'online' }], topic: 'Private room – only you and Bob can see this room' });
		const faces = header.querySelector('.ap-faces')!;
		expect(faces.nextElementSibling?.classList.contains('ap-roomhead-text')).toBe(true);
		expect(faces.getAttribute('aria-hidden')).toBe('true');
		expect(faces.querySelector('.ap-presence')).not.toBeNull();
		expect(header.querySelector('h1')?.textContent).toBe('Bob');
		expect(sub()).toEqual(['Private room – only you and Bob can see this room']);
		dom.unmount();
		header = render({ room: 'p2', name: 'Dev, Mira', private: true, faces: [{ user_id: 'dev' }, { user_id: 'mira' }, { user_id: 'bob' }] });
		expect(header.querySelectorAll('.ap-faces-group .ap-avatar')).toHaveLength(2);
		dom.unmount();
		header = render({ room: 'p2', name: 'Dev, Mira', private: true, faces: [{ user_id: 'dev' }], thread: 't1', threadName: 'Plans' });
		expect(header.querySelector('.ap-faces')).toBeNull();
	});

	it('brings the description back from a click anywhere on the name or topic, but not from the thread’s crumb', () => {
		render({ topic: 'Deploys' });
		expect(document.querySelector('.ap-roomhead-text')?.classList.contains('ap-roomhead-text-opens')).toBe(false);
		dom.unmount();
		const ondescription = vi.fn();
		render({ topic: 'Deploys', ondescription });
		const text = document.querySelector<HTMLElement>('.ap-roomhead-text')!;
		expect(text.classList.contains('ap-roomhead-text-opens')).toBe(true);
		document.querySelector<HTMLElement>('.ap-roomhead-name')!.click();
		byText('Deploys').click();
		text.click();
		expect(ondescription).toHaveBeenCalledTimes(3);
		dom.unmount();
		ondescription.mockClear();
		const onroom = vi.fn();
		render({ thread: 'deploy', threadName: 'Deploy', onroom, ondescription });
		dom.button('Back to room').click();
		expect([onroom, ondescription].map((fn) => fn.mock.calls.length)).toEqual([1, 0]);
		document.querySelector<HTMLElement>('.ap-roomhead-name bdi')!.click();
		expect(ondescription).toHaveBeenCalledOnce();
	});

	it('reading the description over the pane, offers Edit and × in place of the room’s own buttons, and marks a draft', () => {
		const onedit = vi.fn();
		const onclose = vi.fn();
		render({ topic: 'Deploys', onmemberlist: () => {}, onleave: () => {}, canJoin: true, onjoin: () => {}, muted: 'until 14:30', onunmute: () => {}, descriptionDraft: true, reading: { onedit, onclose }, ondescription: onclose });
		expect(sub()).toEqual([]);
		// The header holds only the description's own buttons: not the ⋯ menu, Join, Unmute or the member list's toggle.
		expect(['Room actions', 'Join room', 'Unmute room', 'Show member list'].map((name) => dom.queryByRole('button', name))).toEqual([null, null, null, null]);
		dom.button('Edit room, unsaved draft').click();
		dom.button('Close description').click();
		expect([onedit, onclose].map((fn) => fn.mock.calls.length)).toEqual([1, 1]);
		// The name that opened it shuts it again.
		const text = document.querySelector<HTMLElement>('.ap-roomhead-text')!;
		expect([text.classList.contains('ap-roomhead-text-opens'), text.title]).toEqual([true, 'Close the room description']);
		document.querySelector<HTMLElement>('.ap-roomhead-name')!.click();
		expect(onclose).toHaveBeenCalledTimes(2);
		dom.unmount();
		// Without cap `rooms`, × alone.
		render({ reading: { onclose } });
		expect([...document.querySelectorAll('button')].map((button) => button.getAttribute('aria-label'))).toEqual(['Close description']);
	});

	it('editing, makes the title a field (Enter saves, Escape cancels), says it’s a draft or why it didn’t save, and offers Cancel and Save', () => {
		const ontitle = vi.fn();
		const onsave = vi.fn();
		const oncancel = vi.fn();
		const editing = { title: 'Ops', ontitle, draft: true, saving: false, onsave, oncancel };
		render({ onback: () => {}, onmemberlist: () => {}, editing });
		const title = dom.byRole<HTMLInputElement>('textbox', 'Room title');
		expect([title.value, title.maxLength]).toEqual(['Ops', 120]);
		// Out of the way while editing: the back arrow, the member list's toggle, the ⋯ menu.
		expect([dom.queryByRole('button', 'Back to rooms'), dom.queryByRole('button', 'Show member list')]).toEqual([null, null]);
		expect(document.querySelector('.ap-roomhead-draft')?.textContent).toBe('Unsaved draft');
		title.value = 'Ops room';
		title.dispatchEvent(new Event('input', { bubbles: true }));
		expect(ontitle).toHaveBeenLastCalledWith('Ops room');
		dom.press(title, 'Enter');
		dom.press(title, 'Escape');
		dom.button('Save').click();
		dom.button('Cancel').click();
		expect([onsave, oncancel].map((fn) => fn.mock.calls.length)).toEqual([2, 2]);
		dom.unmount();
		render({ thread: 'deploy', threadName: 'Deploy', name: 'Ops', editing: { ...editing, draft: false, saving: true, error: 'Not allowed' } });
		expect(dom.byRole<HTMLInputElement>('textbox', 'Thread title').disabled).toBe(true);
		expect(document.querySelector('[role="alert"]')?.textContent).toBe('Not allowed');
		expect(document.querySelector('.ap-roomhead-draft')).toBeNull();
		expect(dom.button('Saving…').disabled).toBe(true);
		// A thread keeps its room before its title.
		expect(dom.button('Back to room').textContent).toBe('Ops');
	});

	it('takes a class on the header beside its own', () => {
		const header = render({ class: 'mine', private: true });
		expect([header.classList.contains('ap-roomhead'), header.classList.contains('ap-roomhead-private'), header.classList.contains('mine')]).toEqual([true, true, true]);
	});
});
