// @vitest-environment jsdom
import { flushSync } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RoomListing } from '$lib/protocol/client';
import type { MessageRecord } from '$lib/protocol/types';
import type { ThreadEntry } from '$lib/ui/timeline';
import ThreadList from './ThreadList.svelte';
import * as dom from '$lib/test/dom';

afterEach(() => {
	localStorage.clear();
});

const joined = (id: string, title: string): ThreadEntry => ({ id, parentRoomId: 'general', title, loaded: false, participants: [], joined: true });
const listed = (id: string, title: string): RoomListing => ({ id, title, parentRoomId: 'general', record: { room_id: id, title, parent_room_id: 'general' }, members: [], joined: false } as RoomListing);

function render(props: Record<string, unknown> = {}) {
	const handlers = { onthread: vi.fn(), onopen: vi.fn(), onjoin: vi.fn(), onleave: vi.fn() };
	dom.render(ThreadList, {
		roomId: 'general', roomTitle: 'General',
		threads: [joined('deploy', 'Deploy'), joined('cert', 'Expired cert')],
		others: [listed('offsite', 'Offsite'), listed('logo', 'Logo')],
		mentions: {}, unread: {}, canJoin: true,
		...handlers, ...props
	});
	return handlers;
}

const one = <T extends Element = HTMLButtonElement>(selector: string) => document.querySelector<T>(selector);
const titles = (selector: string) => [...document.querySelectorAll(selector)].map((row) => row.querySelector('.ap-room-name')?.textContent);

describe('ThreadList', () => {
	it('shows a thread’s description and its latest message under its title, each marked by an icon', () => {
		const latest = { message_id: 'm1', room_id: 'deploy', from: { user_id: 'grace', name: 'Grace' }, body: { text: 'Flags are\nflipped' } } as unknown as MessageRecord;
		render({ threads: [
			{ ...joined('deploy', 'Deploy'), description: 'What to check:\n**flags**, rollback', latestMessage: latest },
			{ ...joined('cert', 'Expired cert'), latestMessage: latest },
			{ ...joined('roadmap', 'Roadmap'), description: 'Ship threads, then search' }
		] });
		const lines = (id: string) => [...one(`button[data-thread="${id}"]`)!.querySelectorAll('.ap-tline')]
			.map((line) => [line.querySelector('[role="img"]')?.getAttribute('aria-label'), line.textContent]);
		expect(lines('deploy')).toEqual([['Description', 'What to check: flags, rollback'], ['Latest message', 'Grace Flags are flipped']]);
		expect(lines('cert')).toEqual([['Latest message', 'Grace Flags are flipped']]);
		expect(lines('roadmap')).toEqual([['Description', 'Ship threads, then search']]);
		expect(one('button[data-thread="cert"] .ap-tline-sender')?.textContent).toBe('Grace');
	});

	it('lists joined threads, each with Leave, then the others under a heading that folds and stays folded, each with Join', () => {
		const { onthread, onleave, onopen, onjoin } = render();
		expect(titles('button[data-thread]')).toEqual(['Deploy', 'Expired cert']);
		expect(titles('button[data-other-thread]')).toEqual(['Offsite', 'Logo']);
		const heading = one('[data-testid="other-threads"]')!;
		expect(heading.textContent).toContain('Other Threads');
		expect(heading.textContent).toContain('2');
		expect(heading.getAttribute('aria-expanded')).toBe('true');

		one('button[data-thread="deploy"]')!.click();
		expect(onthread).toHaveBeenCalledWith('deploy');
		one('button[data-leave="cert"]')!.click();
		expect(onleave).toHaveBeenCalledWith('cert');
		// Picking one you haven't joined reads it; Join is its own button.
		one('button[data-other-thread="offsite"]')!.click();
		expect(onopen).toHaveBeenCalledWith('offsite');
		expect(onjoin).not.toHaveBeenCalled();
		one('button[data-join="logo"]')!.click();
		expect(onjoin).toHaveBeenCalledWith('logo');
		// Folded, it stays folded, also the next time.
		one('[data-testid="other-threads"]')!.click();
		flushSync();
		expect(one('[data-testid="other-threads"]')!.getAttribute('aria-expanded')).toBe('false');
		expect(one('button[data-other-thread]')).toBeNull();
		expect(dom.button('Show all Other Threads')).toBeTruthy();
		dom.unmount();
		render();
		expect(one('[data-testid="other-threads"]')!.getAttribute('aria-expanded')).toBe('false');
		expect(one('button[data-other-thread]')).toBeNull();
		dom.unmount();
		// Folded, the one being read stays; its … shows the rest, handing focus to the heading, and stays unfolded.
		render({ activeThread: 'logo' });
		expect(titles('button[data-other-thread]')).toEqual(['Logo']);
		dom.button('Show all Other Threads').click();
		flushSync();
		expect([titles('button[data-other-thread]'), document.activeElement]).toEqual([['Offsite', 'Logo'], one('[data-testid="other-threads"]')]);
		expect(dom.queryByRole('button', 'Show all Other Threads')).toBeNull();
		expect(localStorage.getItem('apron.otherThreads')).toBe('open');
	});

	it('sets apart what’s new: unread replies counted, unread mentions tinted, the open thread marked, the rest stepping back', () => {
		render({
			threads: [{ ...joined('deploy', 'Deploy'), count: 18 }, { ...joined('cert', 'Expired cert'), count: 6 }, joined('roadmap', 'Roadmap'), joined('hiring', 'Hiring')],
			unread: { deploy: 2, roadmap: 1 }, mentions: { roadmap: 3 }, activeThread: 'hiring'
		});
		const row = (id: string) => one(`button[data-thread="${id}"]`)!;
		const state = (id: string) => ['ap-room-unread', 'ap-room-mention', 'ap-room-quiet', 'ap-room-active'].filter((name) => row(id).classList.contains(name));
		expect(state('deploy')).toEqual(['ap-room-unread']);
		expect(state('roadmap')).toEqual(['ap-room-unread', 'ap-room-mention']);
		expect(state('cert')).toEqual(['ap-room-quiet']);
		expect(state('hiring')).toEqual(['ap-room-active']);
		// Only what's new is counted, in one bubble; no totals.
		const bubble = (id: string) => row(id).querySelector('[data-testid="thread-unread"]')?.getAttribute('aria-label');
		expect([bubble('deploy'), bubble('roadmap'), bubble('cert')]).toEqual(['2 unread replies', '3 unread replies, 3 mentions of you', undefined]);
		expect(row('cert').textContent).not.toContain('6');
	});

	it('shows each other thread’s description and when it was last active, with Join as a door in', () => {
		const offsite = { ...listed('offsite', 'Offsite'), latestLogId: String(Date.now() - 2 * 60 * 60 * 1000), record: { room_id: 'offsite', title: 'Offsite', parent_room_id: 'general', description: 'Dates, *venue*,\nand travel' } } as RoomListing;
		render({ others: [offsite, listed('logo', 'Logo')] });
		const row = (id: string) => one(`button[data-other-thread="${id}"]`)!;
		expect(row('offsite').querySelector('[data-testid="other-thread-description"]')?.textContent).toBe('Dates, venue, and travel');
		expect(row('offsite').querySelector('[data-testid="other-thread-description"] [role="img"]')?.getAttribute('aria-label')).toBe('Description');
		expect(row('offsite').querySelector('[data-testid="other-thread-ago"]')?.textContent).toBe('2h');
		expect(row('offsite').querySelector('time')?.getAttribute('datetime')).toBe(new Date(Number(offsite.latestLogId)).toISOString());
		// Nothing listed, nothing shown.
		expect(row('logo').querySelector('.ap-tline, [data-testid="other-thread-ago"]')).toBeNull();
		const join = one('button[data-join="offsite"]')!;
		expect(join.getAttribute('aria-label')).toBe('Join Offsite');
		expect(join.title).toBe('Join thread');
		expect(join.querySelector('svg')).not.toBeNull();
	});

	it('keeps the last-active times current, a minute at a time', () => {
		vi.useFakeTimers();
		try {
			const offsite = { ...listed('offsite', 'Offsite'), latestLogId: String(Date.now() - 4 * 60 * 1000) } as RoomListing;
			render({ others: [offsite] });
			const ago = () => one('[data-testid="other-thread-ago"]')?.textContent;
			expect(ago()).toBe('4m');
			vi.advanceTimersByTime(60_000);
			flushSync();
			expect(ago()).toBe('5m');
		} finally {
			vi.useRealTimers();
		}
	});

	it('shows the three most active others, and the rest on "N more…"', () => {
		render({ others: ['a', 'b', 'c', 'd', 'e'].map((id) => listed(id, id.toUpperCase())) });
		expect(titles('button[data-other-thread]')).toEqual(['A', 'B', 'C']);
		const more = one('[data-testid="more-threads"]')!;
		expect(more.textContent).toBe('2 more…');
		more.click();
		flushSync();
		expect(titles('button[data-other-thread]')).toEqual(['A', 'B', 'C', 'D', 'E']);
		expect(one('[data-testid="more-threads"]')).toBeNull();
	});

	it('offers no Join or Leave where you only read, and no heading with nothing else to list', () => {
		render({ canJoin: false, others: [] });
		expect(titles('button[data-thread]')).toEqual(['Deploy', 'Expired cert']);
		expect(one('[data-leave]')).toBeNull();
		expect(one('[data-testid="other-threads"]')).toBeNull();
		dom.unmount();
		render({ canJoin: false });
		expect(titles('button[data-other-thread]')).toEqual(['Offsite', 'Logo']);
		expect(one('[data-join]')).toBeNull();
	});

	it('keeps a thread open without joining among the others, picked out, with Join and no Leave', () => {
		const { onthread, onopen } = render({ threads: [joined('deploy', 'Deploy'), { ...joined('logo', 'Logo'), joined: false, loaded: true, count: 3 }], activeThread: 'logo' });
		expect(titles('.ap-threads-joined button[data-thread]')).toEqual(['Deploy']);
		expect(titles('button[data-other-thread]')).toEqual(['Offsite', 'Logo']);
		const row = one('button[data-other-thread="logo"]')!;
		expect(row.dataset.thread).toBe('logo');
		expect(row.getAttribute('aria-current')).toBe('page');
		expect(one('[data-leave="logo"]')).toBeNull();
		expect(one('[data-join="logo"]')).not.toBeNull();
		// Its history is loaded while it's read, so its count shows; the others have none.
		expect(row.querySelector('small')?.textContent).toBe('3');
		expect(one('button[data-other-thread="offsite"] small')).toBeNull();
		expect(one('button[data-other-thread="offsite"]')!.dataset.thread).toBeUndefined();
		row.click();
		expect(onthread).toHaveBeenCalledWith('logo');
		expect(onopen).not.toHaveBeenCalled();
	});

	it('holds the joined threads’ order while the pointer is on the list, and takes the new one once it leaves', () => {
		const props = $state({
			roomId: 'general', roomTitle: 'General',
			threads: [joined('deploy', 'Deploy'), joined('cert', 'Expired cert')],
			others: [] as RoomListing[], mentions: {}, unread: {}, canJoin: true,
			onthread: vi.fn(), onopen: vi.fn(), onjoin: vi.fn(), onleave: vi.fn()
		});
		dom.render(ThreadList, props);
		const list = one<HTMLElement>('[data-testid="thread-list"]')!.parentElement!;
		list.dispatchEvent(new Event('pointerenter'));
		// A reply in Expired cert moves it up, and a new thread leads, but the rows under the pointer stay put.
		props.threads = [joined('roadmap', 'Roadmap'), joined('cert', 'Expired cert'), joined('deploy', 'Deploy')];
		flushSync();
		expect(titles('button[data-thread]')).toEqual(['Roadmap', 'Deploy', 'Expired cert']);
		// One left drops out at once.
		props.threads = [joined('roadmap', 'Roadmap'), joined('cert', 'Expired cert')];
		flushSync();
		expect(titles('button[data-thread]')).toEqual(['Roadmap', 'Expired cert']);
		props.threads = [joined('roadmap', 'Roadmap'), joined('cert', 'Expired cert'), joined('deploy', 'Deploy')];
		flushSync();
		list.dispatchEvent(new Event('pointerleave'));
		flushSync();
		expect(titles('button[data-thread]')).toEqual(['Roadmap', 'Expired cert', 'Deploy']);
	});

	it('shows the open one past the first few, while folded, and when the listing left it out', () => {
		const others = ['a', 'b', 'c', 'd', 'e'].map((id) => listed(id, id.toUpperCase()));
		render({ others, threads: [{ ...joined('e', 'E'), joined: false }], activeThread: 'e' });
		expect(titles('button[data-other-thread]')).toEqual(['A', 'B', 'C', 'E']);
		expect(one('[data-testid="more-threads"]')!.textContent).toBe('1 more…');
		one('[data-testid="other-threads"]')!.click();
		flushSync();
		expect(titles('button[data-other-thread]')).toEqual(['E']);
		expect(one('[data-testid="more-threads"]')).toBeNull();
		dom.unmount();
		localStorage.clear();
		render({ others: [listed('offsite', 'Offsite')], threads: [{ ...joined('linked', 'Linked'), joined: false }], activeThread: 'linked' });
		expect(titles('button[data-other-thread]')).toEqual(['Linked', 'Offsite']);
		expect(one('[data-testid="other-threads"]')!.textContent).toContain('2');
	});

	describe('Inactive', () => {
		const ago = (days: number) => String(Date.now() - days * 24 * 60 * 60 * 1000);
		/** Five joined threads active today, and the quiet ones after them. */
		const busy = ['a', 'b', 'c', 'd', 'e'].map((id) => ({ ...joined(id, id.toUpperCase()), activeId: ago(0.1) }));
		const up = () => titles('.ap-threads-joined:not(.ap-threads-inactive) button[data-thread]');
		const away = () => titles('.ap-threads-inactive button[data-thread]');

		it('puts away joined threads quiet three days past the five most recent, folded until opened, keeping news and the open one in view', () => {
			const threads = [
				...busy,
				{ ...joined('cert', 'Expired cert'), activeId: ago(4) },
				{ ...joined('retro', 'Retro'), activeId: ago(10) },
				{ ...joined('hiring', 'Hiring'), activeId: ago(5) },
				{ ...joined('recent', 'Recent'), activeId: ago(2) },
				joined('unknown', 'Unknown')
			];
			const { onleave } = render({ threads, foldInactive: true, unread: { hiring: 2 } });
			// News keeps one up top however old; so does a recent one past the five, and one with no known time.
			expect(up()).toEqual(['A', 'B', 'C', 'D', 'E', 'Hiring', 'Recent', 'Unknown']);
			const heading = one('[data-testid="inactive-threads"]')!;
			expect(heading.textContent).toContain('Inactive');
			expect(heading.textContent).toContain('2');
			expect(heading.getAttribute('aria-expanded')).toBe('false');
			expect(away()).toEqual([]);
			// Its … shows them, still yours, with Leave; and it stays open, and shut again once folded.
			dom.button('Show all Inactive').click();
			flushSync();
			expect(away()).toEqual(['Expired cert', 'Retro']);
			one('.ap-threads-inactive button[data-leave="retro"]')!.click();
			expect(onleave).toHaveBeenCalledWith('retro');
			expect(localStorage.getItem('apron.inactiveThreads')).toBe('open');
			heading.click();
			flushSync();
			expect(localStorage.getItem('apron.inactiveThreads')).toBe('shut');
			dom.unmount();
			localStorage.clear();
			// Folded, the open one stays in view.
			render({ threads, foldInactive: true, activeThread: 'retro' });
			expect(away()).toEqual(['Retro']);
		});

		it('keeps every thread up top in a room of five or fewer, and in a list folded to those with news', () => {
			const quiet = ['a', 'b', 'c', 'd', 'e'].map((id) => ({ ...joined(id, id.toUpperCase()), activeId: ago(30) }));
			render({ threads: quiet, foldInactive: true });
			expect(up()).toEqual(['A', 'B', 'C', 'D', 'E']);
			expect(one('[data-testid="inactive-threads"]')).toBeNull();
			dom.unmount();
			// A room folded to its threads with news and the open one (`foldInactive` unset) lists them as they are.
			render({ threads: [...busy, { ...joined('old', 'Old'), activeId: ago(9) }], activeThread: 'old', others: [] });
			expect(one('[data-testid="inactive-threads"]')).toBeNull();
			expect(titles('button[data-thread]')).toEqual(['A', 'B', 'C', 'D', 'E', 'Old']);
		});

		it('keeps a thread on its side while the list is held, and the open one where it was opened', () => {
			const old = ago(5);
			const props = $state({
				roomId: 'general', roomTitle: 'General', foldInactive: true,
				threads: [...busy, { ...joined('cert', 'Expired cert'), activeId: old }, { ...joined('retro', 'Retro'), activeId: old }],
				others: [] as RoomListing[], mentions: {} as Record<string, number>, unread: { cert: 1 } as Record<string, number>, canJoin: true,
				activeThread: undefined as string | undefined,
				onthread: vi.fn(), onopen: vi.fn(), onjoin: vi.fn(), onleave: vi.fn()
			});
			dom.render(ThreadList, props);
			expect(up()).toEqual(['A', 'B', 'C', 'D', 'E', 'Expired cert']);
			const list = one<HTMLElement>('[data-testid="thread-list"]')!.parentElement!;
			list.dispatchEvent(new Event('pointerenter'));
			// Reading Expired cert clears its news.
			props.activeThread = 'cert';
			props.unread = {};
			// A mention in a held-away one shows, though Inactive is folded.
			props.mentions = { retro: 1 };
			flushSync();
			expect(up()).toEqual(['A', 'B', 'C', 'D', 'E', 'Expired cert']);
			expect(away()).toEqual(['Retro']);
			list.dispatchEvent(new Event('pointerleave'));
			props.mentions = {};
			flushSync();
			// Open, it stays where it was opened; once another is open, it goes away.
			expect(up()).toEqual(['A', 'B', 'C', 'D', 'E', 'Expired cert']);
			props.activeThread = 'a';
			flushSync();
			expect(up()).toEqual(['A', 'B', 'C', 'D', 'E']);
			expect(one('[data-testid="inactive-threads"]')!.textContent).toContain('2');
		});

		it('keeps an inactive thread opened by a link under Inactive while it’s read', () => {
			const props = $state({
				roomId: 'general', roomTitle: 'General', foldInactive: true,
				threads: [...busy, { ...joined('retro', 'Retro'), activeId: ago(10) }],
				others: [] as RoomListing[], mentions: {}, unread: {}, canJoin: true, activeThread: undefined as string | undefined,
				onthread: vi.fn(), onopen: vi.fn(), onjoin: vi.fn(), onleave: vi.fn()
			});
			dom.render(ThreadList, props);
			props.activeThread = 'retro';
			flushSync();
			expect(away()).toEqual(['Retro']);
			// A reply of yours there doesn't move it while it's open.
			props.threads = [...busy, { ...joined('retro', 'Retro'), activeId: String(Date.now()) }];
			flushSync();
			expect(away()).toEqual(['Retro']);
			props.activeThread = undefined;
			flushSync();
			expect(up()).toEqual(['A', 'B', 'C', 'D', 'E', 'Retro']);
		});
	});

	it('marks each thread shared or hosted as its own record says (ext:remote), not as its room is', async () => {
		const { directory } = await import('$lib/ui/directory.svelte');
		const { blankSnapshot } = await import('$lib/ui/session.svelte');
		directory.apply({ ...blankSnapshot(), authenticated: true, server: { apron: 11, auth: ['guest'], capabilities: ['ext:remote'] } }, undefined);
		const shared = (id: string) => one(`button[data-thread="${id}"], button[data-other-thread="${id}"]`)?.querySelector('.ap-shared')?.getAttribute('aria-label');
		// Joined threads: each entry's words (`ThreadEntry.federation`), by its own record; one without (a private thread) has no globe.
		const hosted = { text: 'Shared remote · hosted by a.example', title: 'This room lives on a.example', remote: true };
		render({ threads: [{ ...joined('deploy', 'Deploy'), federation: hosted }, joined('cert', 'Expired cert')] });
		expect(['deploy', 'cert', 'offsite'].map(shared)).toEqual(['Shared remote · hosted by a.example', undefined, undefined]);
		dom.unmount();
		// Other threads: their listings' records.
		const own = { ...listed('offsite', 'Offsite'), record: { room_id: 'offsite', title: 'Offsite', parent_room_id: 'general', ext: { remote: { links: ['wss://b.example/ws'] } } } } as RoomListing;
		render({ others: [own, listed('logo', 'Logo')] });
		expect(['deploy', 'offsite', 'logo'].map(shared)).toEqual([undefined, 'Shared host · with b.example', undefined]);
		directory.forget();
	});
});
