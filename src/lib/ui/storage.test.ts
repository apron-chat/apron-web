import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pushIdFor, loadLastSignIn, saveLastSignIn, loadLastAccount, saveLastAccount, forgetLastAccount, loadRecentServers, refreshRecentServer, rememberServer, starServer, forgetServer, hideDescription, showDescription, loadAppearance, loadClosedTerminals, saveTerminalClosed, loadShutMemberSections, saveShutMemberSections, loadSidebarFolds, saveSidebarFolds, loadHiddenDescriptions, loadAddedRooms, saveAddedRooms, loadThreadFolds, saveThreadFolds, loadRoomOrder, saveRoomOrder, descriptionHidden, descriptionUpdated, loadNotificationsEnabled, loadNotifyScopes, loadWebPushAccounts, notificationsChosen, loadWebPushOwner, saveAppearance, saveNotificationsEnabled, saveNotifyScopes, saveWebPushEnabled, saveWebPushOwner, loadDraft, UNADDED } from './storage';
import { notifyAccount } from './notify-scopes';
import { memoryStorage } from '$lib/test/storage';

const values = new Map<string, string>();

beforeEach(() => {
	vi.stubGlobal('localStorage', memoryStorage(values));
});

afterEach(() => {
	values.clear();
	vi.unstubAllGlobals();
});

describe('recent servers', () => {
	it('keys each by its normalized address (§1), folding older entries for the same server into the newest', () => {
		values.set('apron.recentServers', JSON.stringify([
			{ url: 'wss://Chat.Example:443', label: 'chat.example' },
			{ url: 'wss://chat.example/', title: 'Old title' },
			{ url: 'ws://chat.example/', title: 'Plain' },
			{ url: 'not a url' },
			{ url: 7 },
			{ url: 'wss://other.example/%7eada', title: 'Other', avatar: 'https://other.example/a.png' }
		]));
		expect(loadRecentServers()).toEqual([
			{ url: 'wss://chat.example/' },
			{ url: 'ws://chat.example/', title: 'Plain' },
			{ url: 'wss://other.example/~ada', title: 'Other', avatar: 'https://other.example/a.png' }
		]);
	});

	it('folds an entry saved with a fragment into its address without one', () => {
		values.set('apron.recentServers', JSON.stringify([
			{ url: 'wss://chat.example/ws#team', title: 'Team' },
			{ url: 'wss://chat.example/ws', title: 'Older' }
		]));
		expect(loadRecentServers()).toEqual([{ url: 'wss://chat.example/ws', title: 'Team' }]);
		expect(rememberServer(loadRecentServers(), 'wss://chat.example/ws#other', { title: 'Team' })).toEqual([{ url: 'wss://chat.example/ws', title: 'Team' }]);
	});

	it('remembers how a server looked, never finding it by its title', () => {
		let recent = rememberServer([], 'wss://chat.example', { title: 'Chat', avatar: 'https://chat.example/icon.png' });
		recent = rememberServer(recent, 'wss://evil.example/', { title: 'Chat' });
		expect(recent.map((server) => server.url)).toEqual(['wss://evil.example/', 'wss://chat.example/']);
		// A new server frame updates its entry in place; a server not listed isn't added.
		recent = refreshRecentServer(recent, 'WSS://CHAT.EXAMPLE:443/', { title: 'Chat, renamed' });
		expect(recent[1]).toEqual({ url: 'wss://chat.example/', title: 'Chat, renamed' });
		expect(refreshRecentServer(recent, 'wss://new.example/', { title: 'New' })).toBe(recent);
		expect(JSON.parse(values.get('apron.recentServers')!)).toEqual(recent);
	});

	const urls = (recent: { url: string }[]) => recent.map((server) => server.url.replace(/^wss:\/\/|\/$/g, ''));
	const connectTo = (recent: ReturnType<typeof loadRecentServers>, ...hosts: string[]) => hosts.reduce((list, host) => rememberServer(list, `wss://${host}/`), recent);

	it('keeps five servers, newest first, and every starred one besides at the top, in the order they were starred', () => {
		let recent = connectTo([], 'a', 'b', 'c');
		recent = starServer(recent, 'wss://a/', true);
		recent = starServer(recent, 'wss://c/', true);
		expect(urls(recent)).toEqual(['a', 'c', 'b']);
		expect(recent[0]).toEqual({ url: 'wss://a/', starred: true });
		// Connecting to a starred server keeps its place; the others push the oldest unstarred out past five.
		recent = connectTo(recent, 'd', 'e', 'f', 'g', 'h', 'c');
		expect(urls(recent)).toEqual(['a', 'c', 'h', 'g', 'f', 'e', 'd']);
		expect(urls(loadRecentServers())).toEqual(urls(recent));
		// Unstarred, it is the newest of the rest, and the oldest of those goes.
		recent = starServer(recent, 'wss://a/', false);
		expect(urls(recent)).toEqual(['c', 'a', 'h', 'g', 'f', 'e']);
		// A new look keeps the star.
		recent = refreshRecentServer(recent, 'wss://c/', { title: 'C' });
		expect(recent[0]).toEqual({ url: 'wss://c/', title: 'C', starred: true });
		// Starring what isn't listed, or again, changes nothing.
		expect(starServer(recent, 'wss://zzz/', true)).toBe(recent);
		expect(starServer(recent, 'wss://c/', true)).toBe(recent);
	});

	it('forgets a server, starred or not', () => {
		let recent = starServer(connectTo([], 'a', 'b'), 'wss://a/', true);
		recent = forgetServer(recent, 'wss://a/');
		expect(urls(recent)).toEqual(['b']);
		recent = forgetServer(recent, 'WSS://B:443/');
		expect(recent).toEqual([]);
		expect(loadRecentServers()).toEqual([]);
		expect(forgetServer(recent, 'wss://b/')).toBe(recent);
	});

	it('loads starred servers first, past the five kept', () => {
		values.set('apron.recentServers', JSON.stringify([
			...['a', 'b', 'c', 'd', 'e', 'f'].map((host) => ({ url: `wss://${host}/` })),
			{ url: 'wss://s/', starred: true },
			{ url: 'wss://t/', starred: 'yes' }
		]));
		expect(urls(loadRecentServers())).toEqual(['s', 'a', 'b', 'c', 'd', 'e']);
	});
});

describe('preference storage', () => {
	it('keeps the member list\'s and the sidebar\'s folded sections, open until folded, and ignores what isn\'t a list of keys', () => {
		expect(loadShutMemberSections()).toEqual([]);
		saveShutMemberSections(['offline']);
		expect(values.get('apron.memberSections')).toBe('["offline"]');
		expect(loadShutMemberSections()).toEqual(['offline']);
		// The sidebar's sections folded to what has news, the same way.
		expect(loadSidebarFolds()).toEqual([]);
		saveSidebarFolds(['rooms', 'otherRooms']);
		expect(loadSidebarFolds()).toEqual(['rooms', 'otherRooms']);
		values.set('apron.sidebarFolds', '{');
		expect(loadSidebarFolds()).toEqual([]);
		values.set('apron.memberSections', '{"offline":true}');
		expect(loadShutMemberSections()).toEqual([]);
		values.set('apron.memberSections', 'not json');
		expect(loadShutMemberSections()).toEqual([]);
	});


	it('keeps how each server was last signed in to, by its address, the newest last, and ignores what isn’t a scheme', () => {
		expect(loadLastSignIn('wss://chat.example/')).toBeUndefined();
		saveLastSignIn('WSS://Chat.Example:443', 'email');
		expect(loadLastSignIn('wss://chat.example/')).toBe('email');
		saveLastSignIn('wss://other.example/', 'guest');
		saveLastSignIn('wss://chat.example/', 'webauthn');
		expect(JSON.parse(values.get('apron.lastSignIn')!)).toEqual({ 'wss://other.example/': 'guest', 'wss://chat.example/': 'webauthn' });
		values.set('apron.lastSignIn', '{"wss://chat.example/":7}');
		expect(loadLastSignIn('wss://chat.example/')).toBeUndefined();
		values.set('apron.lastSignIn', 'not json');
		expect(loadLastSignIn('wss://chat.example/')).toBeUndefined();
	});

	it('keeps the account each server was last signed in to as, by its address, until its history is forgotten', () => {
		expect(loadLastAccount('wss://chat.example/')).toBeUndefined();
		saveLastAccount('WSS://Chat.Example:443', 'ada');
		expect(loadLastAccount('wss://chat.example/')).toBe('ada');
		saveLastAccount('wss://other.example/', 'bob');
		saveLastAccount('wss://chat.example/', 'grace');
		expect(JSON.parse(values.get('apron.lastAccount')!)).toEqual({ 'wss://other.example/': 'bob', 'wss://chat.example/': 'grace' });
		// Another account's forgetting leaves it; its own takes it.
		forgetLastAccount('wss://chat.example/', 'ada');
		expect(loadLastAccount('wss://chat.example/')).toBe('grace');
		forgetLastAccount('wss://chat.example/', 'grace');
		expect(loadLastAccount('wss://chat.example/')).toBeUndefined();
		expect(loadLastAccount('wss://other.example/')).toBe('bob');
		forgetLastAccount();
		expect(loadLastAccount('wss://other.example/')).toBeUndefined();
		values.set('apron.lastAccount', '{"wss://chat.example/":7}');
		expect(loadLastAccount('wss://chat.example/')).toBeUndefined();
		values.set('apron.lastAccount', 'not json');
		expect(loadLastAccount('wss://chat.example/')).toBeUndefined();
	});

	it('keeps notifications off until chosen', () => {
		expect(loadNotificationsEnabled()).toBe(false);
		expect(notificationsChosen()).toBe(false);
		saveNotificationsEnabled(true);
		expect(notificationsChosen()).toBe(true);
		expect(loadNotificationsEnabled()).toBe(true);
		saveNotificationsEnabled(false);
		expect(loadNotificationsEnabled()).toBe(false);
	});

	it('keeps push on per account, and which account the subscription is for', () => {
		expect(loadWebPushAccounts()).toEqual([]);
		const ada = 'wss://a.example/\nada';
		const bob = 'wss://a.example/\nbob';
		let accounts = saveWebPushEnabled([], ada, true);
		accounts = saveWebPushEnabled(accounts, bob, true);
		accounts = saveWebPushEnabled(accounts, ada, true);
		expect(accounts).toEqual([bob, ada]);
		expect(saveWebPushEnabled(accounts, bob, false)).toEqual([ada]);
		expect(loadWebPushAccounts()).toEqual([ada]);
		values.set('apron.webPushAccounts', '{broken');
		expect(loadWebPushAccounts()).toEqual([]);
		saveWebPushOwner({ account: ada, key: 'BNcR' });
		expect(loadWebPushOwner()).toEqual({ account: ada, key: 'BNcR' });
		values.set('apron.webPushOwner', 'wss://a.example/\nada');
		expect(loadWebPushOwner()).toBeUndefined();
		saveWebPushOwner(undefined);
		expect(loadWebPushOwner()).toBeUndefined();
	});

	it('keeps what to notify about per account, and one choice for a server\'s guests', () => {
		const ada = notifyAccount('wss://a.example/', 'ada');
		const bob = notifyAccount('wss://a.example/', 'bob');
		const guests = notifyAccount('wss://a.example/', undefined);
		expect(guests).toBe('wss://a.example/\n~guest');
		expect(loadNotifyScopes(ada)).toBeUndefined();
		saveNotifyScopes(ada, ['mentions', 'private']);
		saveNotifyScopes(bob, ['joined']);
		saveNotifyScopes(guests, ['joined', 'mentions']);
		expect(loadNotifyScopes(ada)).toEqual(['mentions', 'private']);
		expect(loadNotifyScopes(bob)).toEqual(['joined']);
		expect(loadNotifyScopes(guests)).toEqual(['joined', 'mentions']);
		expect(loadNotifyScopes(notifyAccount('wss://b.example/', 'ada'))).toBeUndefined();
		values.set('apron.notifyScopes', '{broken');
		expect(loadNotifyScopes(ada)).toBeUndefined();
	});

	it('keeps the rooms someone added each account to, until there are none left', () => {
		const ada = notifyAccount('wss://a.example/', 'ada');
		const bob = notifyAccount('wss://a.example/', 'bob');
		expect(loadAddedRooms(ada)).toEqual([]);
		saveAddedRooms(ada, ['p1', 'p2']);
		saveAddedRooms(bob, ['p3']);
		expect([loadAddedRooms(ada), loadAddedRooms(bob)]).toEqual([['p1', 'p2'], ['p3']]);
		saveAddedRooms(ada, []);
		expect(loadAddedRooms(ada)).toEqual([]);
		expect(JSON.parse(values.get('apron.addedRooms')!)).toEqual({ [bob]: ['p3'] });
	});

	it('keeps the rooms each account folded, the most recent ones when there are too many', () => {
		const ada = notifyAccount('wss://a.example/', 'ada');
		const bob = notifyAccount('wss://b.example/', 'ada');
		expect(loadThreadFolds(ada)).toEqual([]);
		saveThreadFolds(ada, ['general']);
		saveThreadFolds(bob, ['random']);
		expect([loadThreadFolds(ada), loadThreadFolds(bob)]).toEqual([['general'], ['random']]);
		saveThreadFolds(ada, Array.from({ length: 250 }, (_, i) => `r${i}`));
		expect(loadThreadFolds(ada)).toHaveLength(200);
		expect(loadThreadFolds(ada)[0]).toBe('r50');
		saveThreadFolds(ada, []);
		expect(JSON.parse(values.get('apron.threadFolds')!)).toEqual({ [bob]: ['random'] });
	});

	it('keeps each account’s room order, dropping an account’s when it has none', () => {
		const ada = notifyAccount('wss://a.example/', 'ada');
		const bob = notifyAccount('wss://b.example/', 'ada');
		expect(loadRoomOrder(ada)).toEqual([]);
		saveRoomOrder(ada, ['b', 'a']);
		saveRoomOrder(bob, ['x']);
		expect([loadRoomOrder(ada), loadRoomOrder(bob)]).toEqual([['b', 'a'], ['x']]);
		saveRoomOrder(ada, []);
		expect(JSON.parse(values.get('apron.roomOrder')!)).toEqual({ [bob]: ['x'] });
	});

	it('makes each account a random push_id once, and keeps it', () => {
		let made = 0;
		const make = () => `random${++made}`;
		const ada = notifyAccount('wss://a.example/', 'ada');
		expect(pushIdFor(ada, make)).toBe('random1');
		expect(pushIdFor(ada, make)).toBe('random1');
		expect(pushIdFor(notifyAccount('wss://a.example/', 'bob'), make)).toBe('random2');
		expect(JSON.parse(values.get('apron.pushIds')!)).toEqual({ [ada]: 'random1', 'wss://a.example/\nbob': 'random2' });
		// Made with the browser's randomness by default: 16 base64url characters.
		expect(pushIdFor(notifyAccount('wss://c.example/', 'cy'))).toMatch(/^[A-Za-z0-9_-]{16}$/);
	});

	it('round-trips appearance, and reads nothing from a missing or broken entry', () => {
		expect(loadAppearance()).toBeNull();
		const preferences = { mode: 'dark', theme: 'custom', customCss: '--font-sans: Inter;', vars: [['--font-sans', 'Inter']] } satisfies Parameters<typeof saveAppearance>[0];
		saveAppearance(preferences);
		expect(loadAppearance()).toEqual(preferences);
		values.set('apron.appearance', '{broken');
		expect(loadAppearance()).toBeUndefined();
	});

	it('keeps a description put away until it is brought back, marks it edited since, and forgets the oldest past the limit', () => {
		expect(loadHiddenDescriptions()).toEqual({});
		let hidden = hideDescription({}, 'general', 'Say hello.');
		expect(descriptionHidden(hidden, 'general')).toBe(true);
		expect(descriptionHidden(hidden, 'random')).toBe(false);
		expect(descriptionUpdated(hidden, 'general', 'Say hello.')).toBe(false);
		// Edited since: still put away, and marked.
		expect(descriptionUpdated(hidden, 'general', 'Say hello, and read the rules.')).toBe(true);
		expect(descriptionUpdated(hidden, 'random', 'Say hello, and read the rules.')).toBe(false);
		expect(descriptionHidden(loadHiddenDescriptions(), 'general')).toBe(true);
		// Read whole (or put away again, or acknowledged), it's recorded as it now reads: no longer marked.
		hidden = hideDescription(hidden, 'general', 'Say hello, and read the rules.');
		expect(descriptionUpdated(loadHiddenDescriptions(), 'general', 'Say hello, and read the rules.')).toBe(false);
		// Past the most kept, the ones put away longest ago show again first.
		for (let i = 0; i < 200; i++) hidden = hideDescription(hidden, `room${i}`, 'Description');
		expect(Object.keys(hidden)).toHaveLength(200);
		expect(descriptionHidden(loadHiddenDescriptions(), 'general')).toBe(false);
		expect(descriptionHidden(loadHiddenDescriptions(), 'room199')).toBe(true);
		values.set('apron.hiddenSummaries', '{broken');
		expect(loadHiddenDescriptions()).toEqual({});
	});

	it('brings a description put away back, as another tab left the rest', () => {
		const here = hideDescription({}, 'general', 'Say hello.');
		hideDescription(loadHiddenDescriptions(), 'design', 'Critiques.');
		const hidden = showDescription(here, 'general');
		expect(descriptionHidden(hidden, 'general')).toBe(false);
		expect(descriptionHidden(loadHiddenDescriptions(), 'general')).toBe(false);
		expect(descriptionHidden(loadHiddenDescriptions(), 'design')).toBe(true);
	});

	it('keeps terminals closed as saved by any tab, forgets the oldest past the limit, and reads nothing from a broken entry', () => {
		const here = loadClosedTerminals();
		saveTerminalClosed(loadClosedTerminals(), 'a', true);
		expect(saveTerminalClosed(here, 'b', true)).toEqual(['a', 'b']);
		expect(saveTerminalClosed(loadClosedTerminals(), 'a', false)).toEqual(['b']);
		for (let i = 0; i < 500; i++) saveTerminalClosed([], `${i}`, true);
		expect(loadClosedTerminals()[0]).toBe('0');
		expect(loadClosedTerminals()).toHaveLength(500);
		values.set('apron.closedTerminals', '{broken');
		expect(loadClosedTerminals()).toEqual([]);
	});

	it('keeps the descriptions another tab put away since this one loaded them', () => {
		const here = loadHiddenDescriptions();
		hideDescription(loadHiddenDescriptions(), 'general', 'Say hello.');
		hideDescription(loadHiddenDescriptions(), 'design', 'Critiques.');
		const hidden = hideDescription(here, 'random', 'Anything goes.');
		expect(descriptionHidden(hidden, 'general')).toBe(true);
		expect(descriptionHidden(loadHiddenDescriptions(), 'general')).toBe(true);
		expect(descriptionHidden(loadHiddenDescriptions(), 'random')).toBe(true);
		expect(Object.keys(loadHiddenDescriptions())).toEqual(['general', 'design', 'random']);
	});
});

describe('kept drafts', () => {
	it('keeps a queued message’s files, and where it got to posting them', () => {
		const files = [{ key: 'q1/0', title: 'a.png', type: 'image/png', size: 3, width: 4, height: 3 }];
		const posted = { message: 'm1', request: 'q1', embeds: ['e1'], at: 5, reattached: 1 };
		values.set('apron.draft:room', JSON.stringify({ text: '', queued: [{ kind: 'message', id: 'q1', at: 1, text: '', files, posted }] }));
		expect(loadDraft('room')?.draft.queued).toEqual([{ kind: 'message', id: 'q1', at: 1, text: '', files, posted }]);
	});

	it('keeps a queued edit’s files too', () => {
		const files = [{ key: 'e1/0', title: 'a.png', type: 'image/png', size: 3 }];
		const posted = { message: 'm1', request: 'e1', embeds: ['x1'], at: 5 };
		const edit = { kind: 'edit', id: 'e1', at: 1, target: 'm1', text: 'hi', about: { text: 'hey' }, files, posted };
		values.set('apron.draft:room', JSON.stringify({ text: '', queued: [edit] }));
		expect(loadDraft('room')?.draft.queued).toEqual([edit]);
	});

	it('reads a file it can’t make sense of as gone: the message is refused as it goes, rather than sent without it', () => {
		values.set('apron.draft:room', JSON.stringify({ text: '', queued: [{ kind: 'message', id: 'q1', at: 1, text: 'hi', files: [{ key: 'q1/0' }] }] }));
		expect(loadDraft('room')?.draft.queued).toEqual([{ kind: 'message', id: 'q1', at: 1, text: 'hi', files: [] }]);
	});

	it('fails a message an earlier version queued people to add before, rather than sending it without them', () => {
		const queued = [
			{ kind: 'members', id: 'q1', at: 1, userIds: ['@carol'], names: ['Carol'] },
			{ kind: 'message', id: 'q2', at: 1, text: 'hi @carol', mentions: ['@carol'] },
			{ kind: 'message', id: 'q3', at: 2, text: 'and then' }
		];
		values.set('apron.draft:room', JSON.stringify({ text: '', queued }));
		expect(loadDraft('room')?.draft.queued).toEqual([
			{ kind: 'message', id: 'q2', at: 1, text: 'hi @carol', mentions: ['@carol'], failed: UNADDED },
			{ kind: 'message', id: 'q3', at: 2, text: 'and then' }
		]);
	});
});
