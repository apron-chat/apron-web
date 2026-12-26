// @vitest-environment jsdom
import { flushSync } from 'svelte';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { ClientSnapshot, RoomSnapshot } from '$lib/protocol/client';
import type { Identity } from '$lib/protocol/types';
import { directory } from '$lib/ui/directory.svelte';
import { blankSnapshot, type SessionView } from '$lib/ui/session.svelte';
import MemberListSidebar from './MemberListSidebar.svelte';
import { addMembersDialog } from './lazy';
import * as dom from '$lib/test/dom';
import { byLabel, queryByText } from '$lib/test/queries';

beforeAll(dom.stubDialog);
// Adding members loads on demand: here before the first click, as the page's prefetch has it. The whole
// on-demand chunk is transformed for it, which can take a while on a busy machine. Nothing is returned: `beforeAll`
// would call the function `load` gives back (the component) as a teardown.
beforeAll(async () => void (await addMembersDialog.load()), 30_000);

afterEach(() => {
	localStorage.clear();
	directory.forget();
});

const ada: Identity = { user_id: 'ada', name: 'Ada', status: 'online' };

/**
 * The CPU time this test's worker, a process of its own, has used so far, in milliseconds: unlike the clock's, it
 * doesn't run on while the worker waits for a CPU on a loaded machine. Node's, without Node's types (the app has none).
 */
function cpuMs(): number {
	const { user, system } = (globalThis as unknown as { process: { cpuUsage(): { user: number; system: number } } }).process.cpuUsage();
	return (user + system) / 1000;
}

/** The member list of a room whose members carry these statuses, signed in as Ada, on a server with `status`. */
function render(users: Identity[], fields: Partial<ClientSnapshot> = {}, canChange = false, client: object = {}, timeline: RoomSnapshot['timeline'] = { order: [], events: {} } as unknown as RoomSnapshot['timeline']) {
	const blank = blankSnapshot();
	const snapshot: ClientSnapshot = {
		...blank,
		capabilities: { ...blank.capabilities, status: true },
		authenticated: true,
		you: ada,
		users: Object.fromEntries(users.map((user) => [user.user_id, user])),
		recordedUsers: {},
		userAliases: {},
		...fields
	};
	directory.apply(snapshot, undefined);
	const room = { id: 'general', title: 'General', joined: true, members: users.map(({ user_id }) => ({ user_id })), timeline } as unknown as RoomSnapshot;
	const session = { snapshot, capabilities: snapshot.capabilities, canManageRooms: true } as unknown as SessionView;
	dom.render(MemberListSidebar, { client: canChange ? (client as never) : undefined, session, room, open: true, canChange, canAdd: canChange });
	return [...document.querySelectorAll<HTMLLIElement>('li.ap-member')];
}

/** Each section's heading and its members' IDs, in order. */
function sections() {
	return [...document.querySelectorAll<HTMLElement>('section.ap-memberlist-section')].map((section) => [
		section.querySelector('h3')?.textContent?.replace('▾', '').trim(),
		[...section.querySelectorAll<HTMLLIElement>('li.ap-member')].map((row) => row.dataset.user)
	]);
}

describe('MemberListSidebar', () => {
	it('offers Direct message to members but an account waiting in a lobby, which a private room couldn’t take', () => {
		const bo: Identity = { user_id: 'bo', name: 'Bo' }, wes: Identity = { user_id: 'wes', name: 'Wes', roles: ['waiting'] };
		/** The choices of the menu a right-click on their row opens, in a list of its own: none where it would offer only Profile, which a click opens. */
		const choicesFor = (user: Identity) => {
			dom.unmount();
			const snapshot = { ...blankSnapshot(), authenticated: true, you: ada, users: { ada, bo, wes } } as ClientSnapshot;
			directory.apply(snapshot, undefined);
			const room = { id: 'general', title: 'General', joined: true, members: [ada, bo, wes].map(({ user_id }) => ({ user_id })), timeline: { order: [], events: {} } } as unknown as RoomSnapshot;
			const session = { snapshot, capabilities: snapshot.capabilities, canManageRooms: true } as unknown as SessionView;
			dom.render(MemberListSidebar, { client: {} as never, session, room, open: true, canChange: false, canAdd: false, canMessage: true, onopenroom: vi.fn() });
			flushSync();
			document.querySelector(`li.ap-member[data-user="${user.user_id}"]`)!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 40, clientY: 60 }));
			flushSync();
			const menu = dom.queryByRole('menu', user.name);
			return menu ? [...menu.querySelectorAll('[role="menuitem"]')].map((item) => item.textContent) : [];
		};
		expect(choicesFor(bo)).toEqual(['Profile', 'Direct message']);
		expect(choicesFor(wes)).toEqual([]);
	});

	it('lists members by status, then by name, under Online and Offline, each with their role badges', () => {
		const rows = render([
			{ user_id: 'zed', name: 'Zed' },
			{ user_id: 'bo', name: 'Bo', status: 'offline', roles: ['admin'] },
			{ user_id: 'cy', name: 'Cy', status: 'dnd', roles: ['bot'] },
			{ user_id: 'di', name: 'Di', status: 'idle' },
			{ user_id: 'eve', name: 'Eve', status: 'away' },
			{ user_id: 'fay', name: 'Fay', status: 'online' },
			{ user_id: 'al', name: 'Al' },
			ada
		]);
		expect(sections()).toEqual([['Online· 7', ['ada', 'fay', 'di', 'cy', 'eve', 'al', 'zed']], ['Offline· 1', ['bo']]]);
		expect(rows.map((row) => row.querySelector('[data-testid="roles"]')?.textContent ?? '')).toEqual(['', '', '', 'bot', '', '', '', 'admin']);
	});

	it('keeps the order from before a resume until its listing, then changes over at once', () => {
		// Bo went offline and Cy came online while away; Cy's fresh status came right after the sign-in, Bo's will
		// with the listing. Meanwhile both show as they were, so the list doesn't reorder twice.
		render([
			{ user_id: 'bo', name: 'Bo' },
			{ user_id: 'cy', name: 'Cy', status: 'online' },
			ada
		], { statusesBeforeResume: { bo: 'online', cy: 'offline' } });
		expect(sections()).toEqual([['Online· 2', ['ada', 'bo']], ['Offline· 1', ['cy']]]);
		dom.unmount();
		// Bo's fresh offline, with when he was last seen, arrives before the listing: he still shows as before, and
		// his row doesn't say both.
		render([
			{ user_id: 'bo', name: 'Bo', status: 'offline', seen: '1793000000000' } as Identity,
			ada
		], { statusesBeforeResume: { bo: 'online' } });
		const title = () => document.querySelector('li.ap-member[data-user="bo"] [title]')?.getAttribute('title') ?? '';
		expect(title()).not.toMatch(/seen/i);
		dom.unmount();
		// Settled, it does.
		render([{ user_id: 'bo', name: 'Bo', status: 'offline', seen: '1793000000000' } as Identity, ada]);
		expect(title()).toMatch(/seen/i);
		dom.unmount();
		render([
			{ user_id: 'bo', name: 'Bo', status: 'offline' },
			{ user_id: 'cy', name: 'Cy', status: 'online' },
			ada
		]);
		expect(sections()).toEqual([['Online· 2', ['ada', 'cy']], ['Offline· 1', ['bo']]]);
	});

	it('skips online and offline on a server without status (§4.5): one list, unheaded, none dimmed', () => {
		const rows = render([
			{ user_id: 'ada', name: 'Ada' },
			{ user_id: 'bo', name: 'Bo', roles: ['admin'] },
			{ user_id: 'cy', name: 'Cy' }
		], { you: { user_id: 'ada', name: 'Ada' }, capabilities: blankSnapshot().capabilities });
		expect(rows.map((row) => row.dataset.user)).toEqual(['ada', 'bo', 'cy']);
		expect(document.querySelector('.ap-memberlist-sectionhead')).toBeNull();
		expect(rows.some((row) => row.classList.contains('ap-member-offline') || row.querySelector('.ap-presence'))).toBe(false);
	});

	it('folds a section from its heading, keeping its count, and remembers it for the next visit', () => {
		const people = [ada, { user_id: 'bo', name: 'Bo', status: 'offline' }, { user_id: 'cy', name: 'Cy', status: 'offline' }];
		render(people);
		const toggle = () => document.querySelector<HTMLButtonElement>('[data-section="offline"] h3 button')!;
		expect(toggle().getAttribute('aria-expanded')).toBe('true');
		toggle().click();
		flushSync();
		expect(toggle().getAttribute('aria-expanded')).toBe('false');
		expect(toggle().textContent).toBe('Offline· 2');
		expect(sections()).toEqual([['Online· 1', ['ada']], ['Offline· 2', []]]);
		expect(localStorage.getItem('apron.memberSections')).toBe('["offline"]');
		dom.unmount();
		render(people);
		expect(sections()).toEqual([['Online· 1', ['ada']], ['Offline· 2', []]]);
		// Its …, as the heading does, shows them again.
		dom.button('Show all Offline').click();
		flushSync();
		expect(sections()).toEqual([['Online· 1', ['ada']], ['Offline· 2', ['bo', 'cy']]]);
	});

	it('shows your own status as you chose it: a pause doesn\'t change it, and invisible is a ring that says so', () => {
		let rows = render([ada, { user_id: 'bo', name: 'Bo', status: 'online' }], { mutedUntil: true });
		expect(rows.find((row) => row.dataset.user === 'ada')?.dataset.status).toBe('online');
		dom.unmount();
		const hidden = { ...ada, status: 'invisible' };
		rows = render([hidden, { user_id: 'bo', name: 'Bo', status: 'online' }], { you: hidden });
		expect(rows.map((row) => row.dataset.user)).toEqual(['bo', 'ada']);
		expect(rows[1].querySelector('.ap-presence-invisible')?.getAttribute('title')).toBe('Invisible · others see you as offline');
		expect(rows[1].querySelector('button')?.title).toBe('@ada · Invisible · others see you as offline');
	});

	it('says when an offline member was last seen in their tooltip (§4.5.2), and nothing of a seen kept once they are back online', () => {
		const now = Date.UTC(2026, 9, 22, 12);
		vi.useFakeTimers({ now, toFake: ['Date'] });
		try {
			const seen = String(now - 15 * 60_000);
			const rows = render([
				ada, { user_id: 'bo', name: 'Bo', status: 'offline', seen }, { user_id: 'cy', name: 'Cy', status: 'online', seen }, { user_id: 'di', name: 'Di', status: 'offline', seen: 'soon' },
				{ user_id: 'ed', name: 'Ed', status: 'offline', seen: String(now - 5 * 60_000) }
			]);
			const row = (id: string) => rows.find((candidate) => candidate.dataset.user === id)!;
			expect(row('bo').querySelector('button')?.title).toBe('@bo · Offline · last seen 15m ago');
			expect(row('bo').querySelector('.ap-presence-offline')?.getAttribute('title')).toBe('Offline · last seen 15m ago');
			expect(row('bo').querySelector('.ap-sr')?.textContent).toBe(', offline · last seen 15m ago');
			expect(row('cy').querySelector('button')?.title).toBe('@cy · Online');
			expect(row('di').querySelector('button')?.title).toBe('@di · Offline');
			// Under ten minutes, recently: a server may record seen coarsely.
			expect(row('ed').querySelector('button')?.title).toBe('@ed · Offline · last seen recently');
			expect(row('ed').querySelector('.ap-presence-offline')?.getAttribute('title')).toBe('Offline · last seen recently');
			expect(row('ed').querySelector('.ap-sr')?.textContent).toBe(', offline · last seen recently');
		} finally {
			vi.useRealTimers();
		}
	});

	it('shows when this page saw a member go offline over an older seen, or none, but never for you', () => {
		const now = Date.UTC(2026, 9, 22, 12);
		vi.useFakeTimers({ now, toFake: ['Date'] });
		try {
			const you = { ...ada, status: 'invisible' };
			const rows = render(
				[you, { user_id: 'bo', name: 'Bo', status: 'offline', seen: String(now - 3 * 60 * 60_000) }, { user_id: 'cy', name: 'Cy', status: 'offline' }, { user_id: 'di', name: 'Di', status: 'offline', seen: String(now - 60 * 60_000) }],
				{ you, sawOffline: { ada: now - 60_000, bo: now - 2 * 60_000, cy: now - 20 * 60_000, di: now - 2 * 60 * 60_000 } }
			);
			const title = (id: string) => rows.find((candidate) => candidate.dataset.user === id)!.querySelector('button')?.title;
			// The floor over an older seen; alone without one; and an older floor leaves a later seen as it is.
			expect([title('bo'), title('cy'), title('di')]).toEqual(['@bo · Offline · last seen recently', '@cy · Offline · last seen 20m ago', '@di · Offline · last seen 1h ago']);
			expect(title('ada')).toBe('@ada · Invisible · others see you as offline');
		} finally {
			vi.useRealTimers();
		}
	});

	it('says nothing of a seen past the last date a Date holds, and goes on updating', () => {
		const now = Date.UTC(2026, 9, 22, 12);
		vi.useFakeTimers({ now, toFake: ['Date'] });
		try {
			const linus = { user_id: 'linus', name: 'Linus', status: 'offline', seen: '9000000000000000' };
			const rows = render([ada, linus, { user_id: 'bo', name: 'Bo', status: 'online' }]);
			const title = (id: string) => document.querySelector<HTMLElement>(`li[data-user="${id}"] button`)?.title;
			expect(rows.map((row) => row.dataset.user)).toEqual(['ada', 'bo', 'linus']);
			expect(title('linus')).toBe('@linus · Offline');
			// The next change still shows.
			const snapshot = { ...blankSnapshot(), capabilities: { ...blankSnapshot().capabilities, status: true }, authenticated: true, you: ada, recordedUsers: {}, userAliases: {} };
			directory.apply({ ...snapshot, users: { ada, linus: { ...linus, seen: String(now - 25 * 60_000) }, bo: { user_id: 'bo', name: 'Bo', status: 'offline', seen: '9007199254740991' } } }, undefined);
			flushSync();
			expect([title('linus'), title('bo')]).toEqual(['@linus · Offline · last seen 25m ago', '@bo · Offline']);
		} finally {
			vi.useRealTimers();
		}
	});

	it('shows no dot for a cleared status, or one dropped at a sign-in, and the dot again once the server sends it', () => {
		const statuses = (rows: HTMLLIElement[]) => rows.map((row) => [row.dataset.user, row.dataset.status ?? '', row.querySelector('.ap-presence') !== null]);
		const before = render([ada, { user_id: 'bo', name: 'Bo', status: 'idle' }, { user_id: 'cy', name: 'Cy', status: '' }]);
		expect(statuses(before)).toEqual([['ada', 'online', true], ['bo', 'idle', true], ['cy', '', false]]);
		// Signed in again: the client dropped Bo's kept status (§4.5). Unknown, not offline.
		const snapshotWith = (bo: Identity) => ({ ...blankSnapshot(), authenticated: true, you: ada, users: { ada, bo, cy: { user_id: 'cy', name: 'Cy' } }, recordedUsers: {}, userAliases: {} });
		directory.apply(snapshotWith({ user_id: 'bo', name: 'Bo' }), undefined);
		flushSync();
		const dropped = [...document.querySelectorAll<HTMLLIElement>('li.ap-member')];
		expect(statuses(dropped)).toEqual([['ada', 'online', true], ['bo', '', false], ['cy', '', false]]);
		expect(dropped[1].classList.contains('ap-member-offline')).toBe(false);
		// The server sends it again after `auth`, for users who are connected.
		directory.apply(snapshotWith({ user_id: 'bo', name: 'Bo', status: 'online' }), undefined);
		flushSync();
		expect(statuses([...document.querySelectorAll<HTMLLIElement>('li.ap-member')])).toEqual([['ada', 'online', true], ['bo', 'online', true], ['cy', '', false]]);
	});

	it('offers Add member, to someone who can change members, as a plus after the header\'s count that opens a people picker', async () => {
		const joinRoom = vi.fn((_room: string, userId: string) => ({ promise: userId === 'cy' ? Promise.reject(new Error('Denied')) : Promise.resolve({}) }));
		// Cy and Di aren't members yet; Bo is.
		render([ada, { user_id: 'bo', name: 'Bo' }], { users: Object.fromEntries([ada, { user_id: 'bo', name: 'Bo' }, { user_id: 'cy', name: 'Cy' }, { user_id: 'di', name: 'Di' }, { user_id: '~server', name: 'Server' }].map((user) => [user.user_id, user])) }, true, { joinRoom });
		const toggle = document.querySelector<HTMLButtonElement>('.ap-memberlist-head .ap-memberlist-addtoggle')!;
		expect(toggle.previousElementSibling?.getAttribute('data-testid')).toBe('member-count');
		expect(toggle.getAttribute('aria-label')).toBe('Add member');
		toggle.click();
		flushSync();
		expect(queryByText('Add people to General')).not.toBeNull();
		const list = document.querySelector('[data-testid="add-people"]')!;
		const names = () => [...list.querySelectorAll('.ap-pick-who-name')].map((name) => name.textContent);
		expect(names()).toEqual(['Cy', 'Di']);
		const field = byLabel('Add');
		// Part of a name the client knows lists them, and no one else.
		dom.type(field, 'c');
		expect(names()).toEqual(['Cy']);
		// A @user_id that no one the client knows matches is offered to add by it.
		dom.type(field, '@grace');
		expect(names()).toEqual(['grace']);
		dom.press(field, 'Enter');
		dom.type(field, 'cy');
		dom.press(field, 'Enter');
		flushSync();
		await dom.submit(document.querySelector<HTMLFormElement>('dialog form')!);
		await vi.waitFor(() => expect(dom.byRole('alert').textContent).toBe('Unable to add Cy: Denied.'));
		expect(joinRoom.mock.calls).toEqual([['general', 'grace'], ['general', 'cy']]);
		// Who couldn't be added stays picked, to try again; who was added is left for the timeline to say.
		expect([...document.querySelectorAll('.ap-pick-chip-name')].map((chip) => chip.textContent)).toEqual(['Cy']);
		expect(dom.queryByRole('status')).toBeNull();
		dom.unmount();
		render([ada]);
		expect(dom.queryByRole('button', 'Add member')).toBeNull();
	});

	it('adds everyone with a role by @role, leaving guests out while Hide guests is ticked, the box shown only with guests to hide, and never offering an account waiting in a lobby or a retired user_id', async () => {
		const joinRoom = vi.fn(() => ({ promise: Promise.resolve({}) }));
		// Guests as a lobby sends them (the guest role) and as servers do otherwise (no roles, a guest_ user_id); Wes
		// waits in the lobby, where the server keeps him until someone welcomes him. Cy was a guest, and Di had another
		// user_id, before a change (§3.3.3): those IDs are theirs, not someone else's.
		const known = [ada, { user_id: 'cy', name: 'Cy', roles: ['mod'] }, { user_id: 'guest_7', name: 'Visitor', roles: ['guest', 'mod'] }, { user_id: 'guest_8', name: 'Drop-in' }, { user_id: 'di', name: 'Di', roles: ['ops_team'] }, { user_id: 'wes', name: 'Wes', roles: ['waiting'] }, { user_id: 'guest_6', name: 'Cy' }, { user_id: 'di_old', name: 'Di' }];
		render([ada], { users: Object.fromEntries(known.map((user) => [user.user_id, user])), userAliases: { guest_6: 'cy', di_old: 'di' } }, true, { joinRoom });
		document.querySelector<HTMLButtonElement>('.ap-memberlist-addtoggle')!.click();
		flushSync();
		const names = () => [...document.querySelectorAll('[data-testid="add-people"] .ap-pick-who-name')].map((name) => name.textContent);
		const chips = () => [...document.querySelectorAll('.ap-pick-chip-name')].map((chip) => chip.textContent);
		const field = byLabel('Add');
		expect(names()).toEqual(['Cy', 'Di']);
		const hide = byLabel('Hide guests') as HTMLInputElement;
		expect(hide.checked).toBe(true);
		// It sits at the footer's start, before Cancel and Add.
		expect(hide.closest('.ap-dialog-foot')?.firstElementChild?.firstElementChild).toBe(hide.closest('label'));
		// @mod's row picks its holders but the guest, together.
		dom.type(field, '@mod');
		expect(names()).toEqual(['@mod']);
		dom.press(field, 'Enter');
		flushSync();
		expect(chips()).toEqual(['Cy']);
		// Shown again, the guest is offered, and picking the role again adds them after.
		hide.click();
		flushSync();
		expect(names()).toEqual(['Cy', 'Di', 'Drop-in', 'Visitor']);
		// Nor as a role's holder.
		dom.type(field, '@wait');
		expect(names()).toEqual(['wait']);
		dom.type(field, '@mod');
		dom.press(field, 'Enter');
		flushSync();
		expect(chips()).toEqual(['Cy', 'Visitor']);
		// A role that starts with what's typed doesn't hide adding someone by that exact @user_id.
		dom.type(field, '@ops');
		expect(names()).toEqual(['@ops_team', 'ops']);
		dom.type(field, '');
		await dom.submit(document.querySelector<HTMLFormElement>('dialog form')!);
		expect(joinRoom.mock.calls).toEqual([['general', 'cy'], ['general', 'guest_7']]);
		dom.unmount();
		render([ada], { users: Object.fromEntries([ada, { user_id: 'cy', name: 'Cy' }].map((user) => [user.user_id, user])) }, true, { joinRoom });
		document.querySelector<HTMLButtonElement>('.ap-memberlist-addtoggle')!.click();
		flushSync();
		expect(queryByText('Hide guests')).toBeNull();
	});

	it('shows remote users as Name (host), and leaves links out (ext:remote)', () => {
		const remote = (server: string, userId?: string) => ({ remote: { server, ...(userId ? { user_id: userId } : {}) } });
		const users: Identity[] = [
			ada,
			{ user_id: 'sam', name: 'Sam', status: 'online' },
			{ user_id: 'sam@a.example', name: 'Sam', status: 'offline', ext: remote('wss://a.example/ws', 'sam') },
			{ user_id: 'link-a', name: 'Link bot for a.example', roles: ['bot'], status: 'online', ext: remote('wss://a.example/ws') }
		];
		const rows = render(users, { server: { apron: 10, auth: ['guest'], capabilities: ['status', 'ext:remote'] } });
		expect(sections()).toEqual([['Online· 2', ['ada', 'sam']], ['Remote· 1', ['sam@a.example']]]);
		const names = rows.map((row) => row.querySelector('.ap-member-name')?.textContent?.trim());
		// No presence for another server's user: no dot, not dimmed as offline, a globe instead.
		expect(names).toEqual(['Ada(you), online', 'Sam, online', 'Sam(a.example)']);
		expect([rows[2].dataset.status, rows[2].classList.contains('ap-member-offline'), rows[2].querySelector('.ap-presence'), rows[2].querySelector('.ap-remote-badge')?.getAttribute('aria-label')])
			.toEqual([undefined, false, null, 'From a.example']);
		// Nor in the count: the room's header says which servers it's shared with.
		expect(document.querySelector('[data-testid="member-count"]')?.textContent).toBe('3');
		dom.unmount();
		// Without the capability, as any members: the two Sams told apart by their @user_id.
		render(users, { server: { apron: 10, auth: ['guest'], capabilities: ['status'] } });
		expect(sections()).toEqual([['Online· 3', ['ada', 'link-a', 'sam']], ['Offline· 1', ['sam@a.example']]]);
		expect(queryByText('@sam@a.example')).not.toBeNull();
	});

	it('lists other servers’ users under Remote, whoever wrote here last first, with when (ext:remote)', () => {
		vi.useFakeTimers({ now: new Date(1_800_000_000_000), toFake: ['Date'] });
		try {
			const remote = (userId: string) => ({ remote: { server: 'wss://a.example/ws', user_id: userId } });
			const users: Identity[] = [
				ada,
				{ user_id: 'bea@a.example', name: 'Bea', ext: remote('bea') },
				{ user_id: 'cal@a.example', name: 'Cal', ext: remote('cal') },
				{ user_id: 'dee@a.example', name: 'Dee', ext: remote('dee') },
				{ user_id: 'eli@a.example', name: 'Eli', ext: remote('eli') }
			];
			const at = (minutesAgo: number) => String(1_800_000_000_000 - minutesAgo * 60_000);
			const message = (id: string, userId: string) => ({ message_id: id, room_id: 'general', from: { user_id: userId }, body: { text: 'hi' } });
			const messages = [message(at(90), 'cal@a.example'), message(at(30), 'dee@a.example'), message(at(5), 'cal@a.example'), message(at(3), 'ada')];
			const timeline = { order: messages.map((entry) => entry.message_id), events: Object.fromEntries(messages.map((entry) => [entry.message_id, entry])) } as unknown as RoomSnapshot['timeline'];
			const rows = render(users, { server: { apron: 10, auth: ['guest'], capabilities: ['status', 'ext:remote'] } }, false, {}, timeline);
			// Cal wrote 5 minutes ago, Dee 30; Bea and Eli, never seen writing, by name.
			expect(sections()).toEqual([['Online· 1', ['ada']], ['Remote· 4', ['cal@a.example', 'dee@a.example', 'bea@a.example', 'eli@a.example']]]);
			const hint = (row: HTMLLIElement) => row.querySelector('.ap-member-hint')?.textContent ?? null;
			expect(rows.slice(1).map(hint)).toEqual(['5m ago', '30m ago', null, null]);
			expect(rows[1].querySelector('.ap-member-who')?.getAttribute('title')).toMatch(/^@cal@a\.example · Last wrote here \d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/);
			// The count stays everyone.
			expect(document.querySelector('[data-testid="member-count"]')?.textContent).toBe('5');
		} finally {
			vi.useRealTimers();
		}
	});

	it('shows the Remote section once the server frame says ext:remote, after the list drew without it (a kept view, then the frame)', () => {
		const sam: Identity = { user_id: 'sam@a.example', name: 'Sam', ext: { remote: { server: 'wss://a.example/ws', user_id: 'sam' } } };
		const users = [ada, sam];
		render(users, { server: { apron: 10, auth: ['guest'], capabilities: ['status'] } });
		expect(sections()).toEqual([['Online· 2', ['ada', 'sam@a.example']]]);
		const blank = blankSnapshot();
		directory.apply({ ...blank, capabilities: { ...blank.capabilities, status: true }, authenticated: true, you: ada, users: { ada, 'sam@a.example': sam }, recordedUsers: {}, userAliases: {}, server: { apron: 10, auth: ['guest'], capabilities: ['status', 'ext:remote'] } }, undefined);
		flushSync();
		expect(sections()).toEqual([['Online· 1', ['ada']], ['Remote· 1', ['sam@a.example']]]);
	});

	it('lists a mirror room’s 200 remote members under Remote, from a long timeline read once, in order', () => {
		vi.useFakeTimers({ now: new Date(1_800_000_000_000), toFake: ['Date'] });
		try {
			const remote = (userId: string) => ({ remote: { server: 'wss://a.example/ws', user_id: userId } });
			const users: Identity[] = [ada, ...Array.from({ length: 200 }, (_, index) => ({ user_id: `u${index}@a.example`, name: `User ${String(index).padStart(3, '0')}`, ext: remote(`u${index}`) }))];
			// 2000 messages, the newest from u199 down to u100; u0–u99 never seen writing.
			const messages = Array.from({ length: 2000 }, (_, index) => ({ message_id: String(1_800_000_000_000 - (2000 - index) * 1000), room_id: 'general', from: { user_id: `u${100 + (index % 100)}@a.example` }, body: { text: 'hi' } }));
			const timeline = { order: messages.map((entry) => entry.message_id), events: Object.fromEntries(messages.map((entry) => [entry.message_id, entry])) } as unknown as RoomSnapshot['timeline'];
			const started = cpuMs();
			const rows = render(users, { server: { apron: 10, auth: ['guest'], capabilities: ['status', 'ext:remote'] } }, false, {}, timeline);
			const took = cpuMs() - started;
			const [[label, ids]] = sections().slice(-1) as [[string, string[]]];
			expect([label, ids.length, rows.length]).toEqual(['Remote· 200', 200, 201]);
			expect(ids.slice(0, 2)).toEqual(['u199@a.example', 'u198@a.example']);
			expect(ids.slice(99, 102)).toEqual(['u100@a.example', 'u0@a.example', 'u1@a.example']);
			expect(rows.filter((row) => row.querySelector('.ap-member-hint')).length).toBe(100);
			// A generous ceiling on the CPU time it takes, about half a second in jsdom: a loaded machine stretched its
			// time on the clock past 5 s.
			expect(took).toBeLessThan(5000);
		} finally {
			vi.useRealTimers();
		}
		// The whole test gets room past the 5 s default too, for the same machine.
	}, 30_000);
});
