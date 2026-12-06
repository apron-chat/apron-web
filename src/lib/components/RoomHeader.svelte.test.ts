// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import type { RoomSnapshot } from '$lib/protocol/client';
import RoomHeader from './RoomHeader.svelte';
import * as dom from '$lib/test/dom';
import { byTestid } from '$lib/test/queries';

/** The header of a joined room, offering the member list's toggle or not. */
function render(memberListToggle?: boolean, elsewhere: { unreadElsewhere?: number; mentionsElsewhere?: number; showTopic?: boolean; ondescription?: () => void; descriptionUpdated?: boolean } = {}) {
	const room = { id: 'general', title: 'General', description: 'Say **hello**.', joined: true } as unknown as RoomSnapshot;
	const noop = () => {};
	dom.render(RoomHeader, {
		room, pane: room, typing: [], canEdit: false, editDisabled: false, canLeave: false, memberListOpen: false,
		...(memberListToggle === undefined ? {} : { memberListToggle }),
		...elsewhere,
		onback: noop, onroom: noop, onedit: noop, onleave: noop, onmemberlist: noop
	});
	return dom.queryByRole<HTMLButtonElement>('button', 'Show member list');
}

describe('RoomHeader', () => {
	it('offers the member list’s toggle where the list overlays the conversation, and leaves it to the corner where the list has a column of its own', () => {
		expect(render()?.getAttribute('aria-label')).toBe('Show member list');
		dom.unmount();
		expect(render(false)).toBeNull();
	});

	it('shows the room’s description under its title, unless it’s pinned, and offers Description once that is put away', () => {
		render();
		expect(document.querySelector('[data-testid="room-description"]')?.textContent).toBe('Say hello.');
		dom.unmount();
		render(undefined, { showTopic: false });
		expect(document.querySelector('[data-testid="room-description"]')).toBeNull();
		dom.unmount();
		// Description is offered once the pinned description is put away.
		render();
		expect(document.querySelector('[data-testid="show-description"]')).toBeNull();
		dom.unmount();
		const ondescription = vi.fn();
		render(undefined, { ondescription });
		const button = document.querySelector<HTMLButtonElement>('[data-testid="show-description"]');
		expect(button?.getAttribute('aria-label')).toBe('Show the room description');
		button?.click();
		expect(ondescription).toHaveBeenCalledOnce();
	});

	it('marks Description once the description put away has been edited since, in its name and with a class that draws it blue', () => {
		render(undefined, { ondescription: () => {} });
		expect(byTestid('show-description')?.classList.contains('ap-roomhead-description-updated')).toBe(false);
		dom.unmount();
		render(undefined, { ondescription: () => {}, descriptionUpdated: true });
		const button = byTestid('show-description');
		expect(button?.classList.contains('ap-roomhead-description-updated')).toBe(true);
		expect(button?.getAttribute('aria-label')).toBe('Show the room description, updated since you hid it');
	});

	it('tags the back arrow with what the rooms list counts as new elsewhere', () => {
		const back = () => dom.button(/^Back to rooms/);
		render();
		expect([back().getAttribute('aria-label'), byTestid('back-unread')]).toEqual(['Back to rooms', null]);
		dom.unmount();
		render(undefined, { unreadElsewhere: 12, mentionsElsewhere: 1 });
		expect(back().getAttribute('aria-label')).toBe('Back to rooms, 12 unread messages, a mention of you');
		expect(byTestid('back-unread')?.textContent).toBe('@\u202f12');
	});

	it('unmutes the pane’s own mute, or in a thread muted only by its room, the room', () => {
		const onmute = vi.fn();
		const noop = () => {};
		const show = (room: Partial<RoomSnapshot>, pane: Partial<RoomSnapshot>) => dom.render(RoomHeader, {
			room: { id: 'general', title: 'General', joined: true, ...room } as unknown as RoomSnapshot,
			pane: { id: 'deploy', title: 'Deploy', joined: true, ...pane } as unknown as RoomSnapshot,
			threadTitle: 'Deploy', typing: [], canEdit: false, editDisabled: false, canLeave: false, memberListOpen: false,
			onback: noop, onroom: noop, onedit: noop, onleave: noop, onmemberlist: noop, onmute
		});
		show({ mutedUntil: true }, {});
		dom.button('Unmute room').click();
		expect(onmute).toHaveBeenLastCalledWith(false, 'general');
		dom.unmount();
		// Its own mute comes first: unmuting it leaves the room's.
		show({ mutedUntil: true }, { mutedUntil: true });
		dom.button('Unmute thread').click();
		expect(onmute).toHaveBeenLastCalledWith(false, 'deploy');
		dom.unmount();
		show({}, {});
		expect(dom.queryByRole('button', /^Unmute/)).toBeNull();
	});

	it('says which servers a room is shared with, or hosted by (ext:remote), before its description', async () => {
		const { directory } = await import('$lib/ui/directory.svelte');
		const { blankSnapshot } = await import('$lib/ui/session.svelte');
		const link = { user_id: 'link-a', name: 'Link bot', roles: ['bot'], ext: { remote: { server: 'wss://a.example/ws' } } };
		const carol = { user_id: 'carol@a.example', name: 'Carol', ext: { remote: { server: 'wss://a.example/ws', user_id: 'carol' } } };
		const shared = { room_id: 'ops', ext: { remote: { links: ['wss://a.example/ws', 'ircs://irc.libera.chat:6697'] } } };
		const show = (capabilities: string[], description?: string, record?: object) => {
			directory.apply({ ...blankSnapshot(), authenticated: true, users: { 'link-a': link, 'carol@a.example': carol }, server: { apron: 11, auth: ['guest'], capabilities } }, undefined);
			const room = { id: 'ops', title: 'ops', ...(description ? { description } : {}), ...(record ? { record } : {}), joined: true, members: [link, carol] } as unknown as RoomSnapshot;
			const noop = () => {};
			dom.render(RoomHeader, { room, pane: room, typing: [], canEdit: false, editDisabled: false, canLeave: false, memberListOpen: false, onback: noop, onroom: noop, onedit: noop, onleave: noop, onmemberlist: noop });
			const line = document.querySelector('[data-testid="room-description"]');
			const text = [line?.textContent, line?.getAttribute('title')];
			dom.unmount();
			return text;
		};
		// From the room's `remote.links`, not from a link or remote users among its members.
		expect(show(['ext:remote'])).toEqual([undefined, undefined]);
		expect(show(['ext:remote'], undefined, shared)).toEqual(['Shared host · with a.example, irc.libera.chat', 'This room lives here; people on a.example, irc.libera.chat read and write in it too']);
		expect(show(['ext:remote'], 'Deploys', shared)).toEqual(['Shared host · with a.example, irc.libera.chat · Deploys', 'Deploys']);
		// A mirror, whose record names where the room it mirrors lives: hosted there.
		const mirror = { room_id: 'ops', ext: { remote: { server: 'wss://a.example/ws', room_id: 'ops-a' } } };
		expect(show(['ext:remote'], undefined, mirror)).toEqual(['Shared remote · hosted by a.example', 'This room lives on a.example: what you write here goes there first']);
		// A thread says what its own record does, after its count of replies; with none counted yet, as a room's line.
		const thread = (record: object, replyCount?: number) => {
			const room = { id: 'ops', title: 'ops', record: mirror, joined: true, members: [] } as unknown as RoomSnapshot;
			const pane = { id: 't1', title: 'Postmortem', parentRoomId: 'ops', record, joined: true, members: [] } as unknown as RoomSnapshot;
			const noop = () => {};
			dom.render(RoomHeader, { room, pane, threadTitle: 'Postmortem', ...(replyCount !== undefined ? { replyCount } : {}), typing: [], canEdit: false, editDisabled: false, canLeave: false, memberListOpen: false, onback: noop, onroom: noop, onedit: noop, onleave: noop, onmemberlist: noop });
			const text = document.querySelector('.ap-roomhead-sub')?.textContent;
			dom.unmount();
			return text;
		};
		const mirrorThread = { room_id: 't1', parent_room_id: 'ops', ext: { remote: { server: 'wss://a.example/ws', room_id: 't1-a' } } };
		expect([thread(mirrorThread, 2), thread(mirrorThread)]).toEqual(['2 replies · Shared remote · hosted by a.example', 'Shared remote · hosted by a.example']);
		// One its record doesn't say is shared, such as a private thread, isn't, whatever its room is.
		expect(thread({ room_id: 't1', parent_room_id: 'ops', private: true }, 2)).toBe('2 replies');
		// Without the capability, nothing.
		expect(show([], 'Deploys', shared)).toEqual(['Deploys', 'Deploys']);
		directory.forget();
	});
});
