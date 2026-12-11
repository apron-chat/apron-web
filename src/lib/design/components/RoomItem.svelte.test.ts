// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import RoomItem from './RoomItem.svelte';
import * as dom from '$lib/test/dom';

function render(props: Record<string, unknown>) {
	// Straight into the body: a test checks that a bare row has no wrapper.
	dom.render(RoomItem, { room: 'general', name: 'General', ...props }, { target: document.body });
	return document.querySelector<HTMLButtonElement>('button.ap-room')!;
}

describe('RoomItem', () => {
	it('names its actions for what they act on, Leave, the open room’s + for a new thread and the … before it while folded, in a row that makes room for them', () => {
		const onleave = vi.fn();
		const row = render({ title: 'Open it', onleave });
		expect(row.dataset.room).toBe('general');
		expect(row.title).toBe('Open it');
		const leave = document.querySelector<HTMLButtonElement>('.ap-roomrow > .ap-room-exit')!;
		expect([leave.title, leave.getAttribute('aria-label'), leave.dataset.leave]).toEqual(['Leave room', 'Leave General', 'general']);
		leave.click();
		expect(onleave).toHaveBeenCalledOnce();
		dom.unmount();
		// A room with no action is the bare row.
		expect(render({}).parentElement).toBe(document.body);
		dom.unmount();
		// The open room's + for a new thread sits beside its row.
		const onnewthread = vi.fn();
		render({ active: true, onnewthread });
		const add = dom.button('New thread in General');
		expect(add.parentElement!.previousElementSibling).toBe(dom.button('General'));
		add.click();
		expect(onnewthread).toHaveBeenCalledOnce();
		dom.unmount();
		// Folded to its threads with news, a … before the + shows them all.
		const onexpand = vi.fn();
		render({ active: true, onnewthread, onexpand });
		const expand = dom.button('Show all threads in General');
		expect(expand.nextElementSibling).toBe(dom.button('New thread in General'));
		expand.focus();
		expand.click();
		expect(onexpand).toHaveBeenCalledOnce();
		expect(document.activeElement).toBe(dom.button('General'));
	});

	it('ends a row with its unread bubble, and a … while history loads', () => {
		const row = render({ loading: true, unread: 2 });
		expect(row.classList.contains('ap-room-unread')).toBe(true);
		expect(row.querySelector('[aria-label="2 unread messages"]')?.textContent).toBe('2');
		expect(row.querySelector('.ap-room-loading')?.getAttribute('aria-label')).toBe('Loading history');
	});

	it('takes a class beside its own, and a click picks it', () => {
		const onselect = vi.fn();
		const row = render({ active: true, class: 'mine', onselect });
		expect([row.classList.contains('ap-room'), row.classList.contains('ap-room-active'), row.classList.contains('mine')]).toEqual([true, true, true]);
		expect(row.getAttribute('aria-current')).toBe('page');
		row.click();
		expect(onselect).toHaveBeenCalledOnce();
	});

	it('puts who a private room is with before its name', () => {
		let row = render({ room: 'p1', name: 'Bob', faces: [{ user_id: 'bob', name: 'Bob', status: 'idle' }] });
		expect(row.classList.contains('ap-room-faced')).toBe(true);
		expect(row.firstElementChild?.classList.contains('ap-faces')).toBe(true);
		expect(row.querySelector('.ap-room-name')?.textContent).toBe('Bob');
		dom.unmount();
		row = render({});
		expect(row.querySelector('.ap-faces')).toBeNull();
	});

	it('marks a muted room with a bell-off at the end of its row, next to its count, its news quiet: no bold name, and a grey count, but for mentions', () => {
		let row = render({ private: true, muted: true, unread: 3 });
		expect(row.querySelector('.ap-room-name [role="img"]')?.getAttribute('aria-label')).toBe('Private room');
		const bell = row.querySelector('.ap-muted')!;
		expect([bell.parentElement, bell.getAttribute('aria-label'), bell.nextElementSibling?.classList.contains('ap-count')]).toEqual([row, 'Muted', true]);
		expect(row.classList.contains('ap-room-unread')).toBe(false);
		const count = row.querySelector('.ap-count')!;
		expect([count.classList.contains('ap-count-quiet'), count.getAttribute('aria-label')]).toEqual([true, '3 unread messages']);
		dom.unmount();
		// A mention gets through the mute: a bold name and an orange @ count.
		row = render({ muted: true, unread: 3, mentions: 1 });
		expect([row.classList.contains('ap-room-unread'), row.querySelector('.ap-count')?.classList.contains('ap-count-at')]).toEqual([true, true]);
		dom.unmount();
		row = render({ unread: 3 });
		expect([row.querySelector('.ap-muted'), row.classList.contains('ap-room-unread')]).toEqual([null, true]);
	});

	it('names its room in data-room, or in data-join when it is listed to join', () => {
		let row = render({});
		expect([row.dataset.room, row.dataset.join]).toEqual(['general', undefined]);
		dom.unmount();
		row = render({ listed: true, topic: '12 members · Join' });
		expect([row.dataset.room, row.dataset.join]).toEqual([undefined, 'general']);
	});

	it('marks a room shared with other servers with a globe after its name and lock, naming them: shaded for one hosted elsewhere', () => {
		let row = render({ private: true, federation: { text: 'Shared host · with a.example', remote: false } });
		const marks = [...row.querySelectorAll('.ap-room-name [role="img"]')].map((mark) => [mark.getAttribute('aria-label'), mark.getAttribute('title')]);
		expect(marks).toEqual([['Private room', 'Private room'], ['Shared host · with a.example', 'Shared host · with a.example']]);
		const icon = () => [row.querySelector('.ap-shared svg') !== null, row.querySelector('.ap-shared')?.classList.contains('ap-shared-remote')];
		expect(icon()).toEqual([true, false]);
		dom.unmount();
		row = render({ federation: { text: 'Shared remote · hosted by a.example', remote: true } });
		expect(row.querySelector('.ap-shared')?.getAttribute('aria-label')).toBe('Shared remote · hosted by a.example');
		expect(icon()).toEqual([true, true]);
		dom.unmount();
		expect(render({}).querySelector('.ap-shared')).toBeNull();
	});
});
