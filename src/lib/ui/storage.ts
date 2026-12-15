import { serverAddress, type ServerLook } from '$lib/protocol/client-views';
import { compareLogIds } from '$lib/protocol/reducer';
import { isJsonObject, isLogId, type Embed, type JsonObject } from '$lib/protocol/types';
import type { EmbedEdits } from '$lib/protocol/client-types';
import { base64url } from '$lib/protocol/webauthn';
import type { AppearancePreferences, ThemeVars } from './appearance.svelte';

/** Everything this client remembers between visits lives under one prefix. */
const KEY = {
	serverUrl: 'apron.serverUrl',
	displayName: 'apron.displayName',
	recentServers: 'apron.recentServers',
	sidebar: 'apron.sidebar',
	notificationsEnabled: 'apron.desktopNotifications',
	/** The offer to add Apron to the Home Screen (`InstallPrompt`) was answered on this device: it isn't made again. */
	installOffer: 'apron.installOffer',
	/** The accounts push is turned on for, and the one this browser's push subscription is registered for. */
	webPush: 'apron.webPushAccounts',
	webPushOwner: 'apron.webPushOwner',
	/** What to notify about, per account (`notifyAccount`): desktop notifications and push alike. */
	notifyScopes: 'apron.notifyScopes',
	/** Each account's `push_id` (§4.9), by `webPushAccount`: random, made here. */
	pushIds: 'apron.pushIds',
	memberList: 'apron.memberList',
	/** The member list's sections folded away (`online`, `offline`), on every room. */
	memberSections: 'apron.memberSections',
	/** Whether Other Threads, the threads you haven't joined under the open room, is folded away. */
	otherThreads: 'apron.otherThreads',
	/** Whether Inactive, the joined threads quiet for a while under the open room, is unfolded. */
	inactiveThreads: 'apron.inactiveThreads',
	/** The sidebar's sections folded to their rows with news (`rooms`, `private`, `otherRooms`). */
	sidebarFolds: 'apron.sidebarFolds',
	/** The room and thread descriptions put away with their ×, each kept as the fingerprint of the text put away. Still stored under its old name, so what's put away stays put away. */
	hiddenDescriptions: 'apron.hiddenSummaries',
	/** Private rooms someone else added you to, per account (`notifyAccount`), until their banner is put away or you leave. */
	addedRooms: 'apron.addedRooms',
	/** The rooms whose threads you folded to those with news, per account (`notifyAccount`), until you unfold them. */
	threadFolds: 'apron.threadFolds',
	/** The order of the sidebar's top-level rooms, per account (`notifyAccount`): as they were first listed, then as you dragged them. */
	roomOrder: 'apron.roomOrder',
	/** How far you have read each room and thread, by `readPositionKey`: the `message_id` read through. */
	readPositions: 'apron.readPositions',
	/** How long history is kept on this device (`$lib/history/retention`). */
	historyRetention: 'apron.historyRetention',
	/** How large the document viewer draws a page (`DocViewer`'s Smaller and Larger text), on this device. */
	docZoom: 'apron.docZoom',
	/** Whether the document viewer wraps a plain text file's long lines (`DocViewer`'s Wrap lines), on this device: `'on'`, else off. */
	docWrap: 'apron.docWrap',
	/** Where images and other media load from (`$lib/ui/media-settings`): `{policy, origins, blocked}`. */
	media: 'apron.media',
	/** Read Receipts (`ext.settings.read_receipts`) turned off on this device: `'off'`, else absent. */
	readReceipts: 'apron.readReceipts',
	/** Whether animated images play by themselves (`$lib/ui/animation-settings`): `'always'` or `'never'`, else absent to match the system. */
	animations: 'apron.animations',
	/**
	 * How each server was last signed in to on this device (a scheme, §3.2: `guest`, `webauthn`, `email`, `external`,
	 * `token`), by its address: chosen first on its connect screen next time. Kept through signing out.
	 */
	lastSignIn: 'apron.lastSignIn',
	/**
	 * The account (`user_id`) a session last signed in as on each server on this device, by its address: told to the
	 * server's passkey page as `login_hint` (a hint, not in the protocol: `AuthorizationHints`), so it can ask for that
	 * account's passkey first. Kept through signing out, and forgotten with the account's history
	 * (`HistoryKeeper.forget`); never written while local history isn't kept (Retention: Don't keep).
	 */
	lastAccount: 'apron.lastAccount',
	/** `'1'` while files of queued messages may be kept on this device (`$lib/ui/queued-files`): what to look through for those no queue names. */
	queuedFiles: 'apron.queuedFiles',
	/** The terminal embeds closed on this device (`closedTerminals`), by `terminalKey`, closed longest ago first. Deleted with the history of the accounts they were closed by. */
	closedTerminals: 'apron.closedTerminals',
	/**
	 * Unsent drafts (`DraftKeeper`), one item each, this prefix and then the page's key for its room or thread: its
	 * text, the message it replies to, the link previews removed from it, whose it is (`notifyAccount`) and when it
	 * was written. One item each, so that writing one costs that one, however many are kept. Deleted with their
	 * account's history.
	 */
	draftPrefix: 'apron.draft:',
	/**
	 * The commands each server listed (`ext:command_list`) for an account, by `notifyAccount` of the server and its
	 * `user_id`: `{commands?, listed?, asked}`, so the composer offers them at once on the next visit, and a page asks on
	 * connecting only without them. A guest's aren't kept: its `user_id` lasts one connection.
	 */
	commandLists: 'apron.commandLists',
	/** The emoji you reacted with last, latest first (`rememberReaction`): the toolbar's quick reactions. */
	recentReactions: 'apron.recentReactions',
	/** app.html reads this one too, to apply the theme before the app loads. */
	appearance: 'apron.appearance'
} as const;

/**
 * A server signed in to before: its address (§1), the key it is known by, and the `title` and `avatar` of its last
 * `server` frame (§3.1), for showing it while it isn't connected. Never found by its title or avatar. A `starred`
 * one is kept, at the top of the list, until it is unstarred or forgotten.
 */
export type RecentServer = { url: string; title?: string; avatar?: string; starred?: boolean };
export type SidebarPrefs = { width: number; collapsed: boolean };

/** The most servers kept that aren't starred; starred ones are kept besides these. */
const RECENT_SERVERS_MAX = 5;
/** The most rooms kept as added per account; the ones added longest ago go first. */
const ADDED_ROOMS_MAX = 50;
/** The most rooms kept folded per account; the ones folded longest ago unfold first. */
const THREAD_FOLDS_MAX = 200;
/** The most descriptions kept put away; the ones put away longest ago show again first. */
const HIDDEN_DESCRIPTIONS_MAX = 200;
/** The most entries kept per message, room or thread you read: read positions, closed terminals. The oldest go first. */
const READ_ITEMS_MAX = 500;
/** The most servers whose last sign-in is kept; the ones signed in to longest ago go first. */
const LAST_SIGN_IN_MAX = 50;
/** The most drafts kept; the ones written longest ago go first. */
const DRAFTS_MAX = 200;

function read(key: string): string | null {
	try {
		return globalThis.localStorage?.getItem(key) ?? null;
	} catch {
		return null;
	}
}

/** Off for `/__preview`, whose name, servers and layout shouldn't replace the real ones. */
let persisting = true;

/** Keeps every setting this page changes to the page: nothing is saved for the next visit. */
export function keepSettingsInMemory(): void {
	persisting = false;
}

function write(key: string, value: string): void {
	if (!persisting) return;
	try {
		globalThis.localStorage?.setItem(key, value);
	} catch {
		// Private mode or a full quota: the page still works for this visit.
	}
}

/** How large the document viewer draws a page, as it was last set here (1 is 100%); unset, its own default. */
export function loadDocZoom(): number | undefined {
	const zoom = Number(read(KEY.docZoom) ?? NaN);
	return zoom >= 0.5 && zoom <= 4 ? zoom : undefined;
}

export function saveDocZoom(zoom: number): void {
	write(KEY.docZoom, String(zoom));
}

/** Whether the document viewer wraps a plain text file's long lines, as last set here; unset, it doesn't. */
export function loadDocWrap(): boolean {
	return read(KEY.docWrap) === 'on';
}

export function saveDocWrap(wrap: boolean): void {
	write(KEY.docWrap, wrap ? 'on' : 'off');
}

export function loadServerUrl(): string | undefined {
	return read(KEY.serverUrl) ?? undefined;
}

export function saveServerUrl(url: string): void {
	write(KEY.serverUrl, url);
}

export function loadDisplayName(): string {
	return read(KEY.displayName) ?? '';
}

export function saveDisplayName(name: string): void {
	write(KEY.displayName, name);
}

/** An address as recent servers key it (`serverAddress`), or undefined for one that isn't a URL. */
function addressOf(url: string): string | undefined {
	try {
		return serverAddress(url);
	} catch {
		return undefined;
	}
}

/** The ways servers were last signed in to, by address, oldest first. */
function lastSignIns(): Record<string, string> {
	try {
		const parsed: unknown = JSON.parse(read(KEY.lastSignIn) ?? '{}');
		if (!isJsonObject(parsed)) return {};
		return Object.fromEntries(Object.entries(parsed).filter((entry): entry is [string, string] => typeof entry[1] === 'string'));
	} catch {
		return {};
	}
}

/** How the server at `url` was last signed in to on this device, if it was. */
export function loadLastSignIn(url: string): string | undefined {
	const address = addressOf(url);
	return address ? lastSignIns()[address] : undefined;
}

/** Remembers `scheme` as how the server at `url` was last signed in to, as the newest of those kept. */
export function saveLastSignIn(url: string, scheme: string): void {
	const address = addressOf(url);
	if (!address) return;
	const { [address]: _, ...rest } = lastSignIns();
	write(KEY.lastSignIn, JSON.stringify(Object.fromEntries([...Object.entries(rest), [address, scheme]].slice(-LAST_SIGN_IN_MAX))));
}

/** The accounts servers were last signed in to as, by address, oldest first. */
function lastAccounts(): Record<string, string> {
	try {
		const parsed: unknown = JSON.parse(read(KEY.lastAccount) ?? '{}');
		if (!isJsonObject(parsed)) return {};
		return Object.fromEntries(Object.entries(parsed).filter((entry): entry is [string, string] => typeof entry[1] === 'string' && entry[1] !== ''));
	} catch {
		return {};
	}
}

/** The account (`user_id`) the server at `url` was last signed in to as on this device, if one was. */
export function loadLastAccount(url: string): string | undefined {
	const address = addressOf(url);
	return address ? lastAccounts()[address] : undefined;
}

/** Remembers `userId` as the account the server at `url` was last signed in to as, as the newest of those kept. */
export function saveLastAccount(url: string, userId: string): void {
	const address = addressOf(url);
	if (!address || !userId) return;
	const kept = lastAccounts();
	const entries = Object.entries(kept);
	// Already the newest: nothing to write.
	if (entries.at(-1)?.[0] === address && kept[address] === userId) return;
	const { [address]: _, ...rest } = kept;
	write(KEY.lastAccount, JSON.stringify(Object.fromEntries([...Object.entries(rest), [address, userId]].slice(-LAST_SIGN_IN_MAX))));
}

/**
 * Forgets the accounts remembered as last signed in (`loadLastAccount`): `userId`'s on `server`, any account's on
 * `server`, or, with neither, every one.
 */
export function forgetLastAccount(server?: string, userId?: string): void {
	const address = server === undefined ? undefined : addressOf(server);
	if (server !== undefined && !address) return;
	const kept = lastAccounts();
	const left = Object.entries(kept).filter(([at, id]) => !((address === undefined || at === address) && (userId === undefined || id === userId)));
	if (left.length === Object.keys(kept).length) return;
	write(KEY.lastAccount, JSON.stringify(Object.fromEntries(left)));
}

/**
 * The servers signed in to before, each once by its address: the starred ones, in the order they were starred, then
 * the rest, newest first. Entries saved before addresses were normalized, or with a host `label` in place of a title,
 * are folded into the newest entry for their address.
 */
export function loadRecentServers(): RecentServer[] {
	try {
		const parsed: unknown = JSON.parse(read(KEY.recentServers) ?? '[]');
		if (!Array.isArray(parsed)) return [];
		const recent: RecentServer[] = [];
		for (const entry of parsed) {
			if (!isJsonObject(entry) || typeof entry.url !== 'string') continue;
			const url = addressOf(entry.url);
			if (!url || recent.some((kept) => kept.url === url)) continue;
			recent.push(recentEntry(url, { title: typeof entry.title === 'string' ? entry.title : undefined, avatar: typeof entry.avatar === 'string' ? entry.avatar : undefined }, entry.starred === true));
		}
		return arrangeRecent(recent);
	} catch {
		return [];
	}
}

function recentEntry(url: string, look: Pick<ServerLook, 'title' | 'avatar'>, starred: boolean | undefined): RecentServer {
	return { url, ...(look.title ? { title: look.title } : {}), ...(look.avatar ? { avatar: look.avatar } : {}), ...(starred ? { starred: true } : {}) };
}

/** The starred servers in their order, then the first `RECENT_SERVERS_MAX` of the rest in theirs. */
function arrangeRecent(recent: RecentServer[]): RecentServer[] {
	return [...recent.filter((server) => server.starred), ...recent.filter((server) => !server.starred).slice(0, RECENT_SERVERS_MAX)];
}

function saveRecent(next: RecentServer[]): RecentServer[] {
	write(KEY.recentServers, JSON.stringify(next));
	return next;
}

/**
 * Puts a server at the head of the recent list, with how it last looked, dropping its older entry and the tail. A
 * starred server keeps its place among the starred.
 */
export function rememberServer(recent: RecentServer[], url: string, look: Pick<ServerLook, 'title' | 'avatar'> = {}): RecentServer[] {
	const address = addressOf(url) ?? url;
	const starred = recent.find((server) => server.url === address)?.starred;
	const entry = recentEntry(address, look, starred);
	if (starred) return saveRecent(recent.map((server) => (server.url === address ? entry : server)));
	return saveRecent(arrangeRecent([entry, ...recent.filter((server) => server.url !== address)]));
}

/**
 * Stars a listed server, last among the starred, so it is kept whatever is connected to after it; or unstars it, which
 * makes it the newest of the rest. A server not listed is left alone.
 */
export function starServer(recent: RecentServer[], url: string, starred: boolean): RecentServer[] {
	const address = addressOf(url) ?? url;
	const kept = recent.find((server) => server.url === address);
	if (!kept || Boolean(kept.starred) === starred) return recent;
	const entry = recentEntry(address, kept, starred);
	const others = recent.filter((server) => server.url !== address);
	// After the starred and before the rest: last of the starred, or newest of the rest.
	const stars = others.filter((server) => server.starred);
	return saveRecent(arrangeRecent([...stars, entry, ...others.filter((server) => !server.starred)]));
}

/** Drops a server from the list, starred or not. Nothing else kept for it (its sign-in, its history) is touched. */
export function forgetServer(recent: RecentServer[], url: string): RecentServer[] {
	const address = addressOf(url) ?? url;
	if (!recent.some((server) => server.url === address)) return recent;
	return saveRecent(recent.filter((server) => server.url !== address));
}

/**
 * Keeps how a recent server looks now (its latest `server` frame's `title` and `avatar`), where it is listed, without
 * moving it: returns the list as it was when nothing changed, or the server isn't listed.
 */
export function refreshRecentServer(recent: RecentServer[], url: string, look: Pick<ServerLook, 'title' | 'avatar'>): RecentServer[] {
	const address = addressOf(url) ?? url;
	const index = recent.findIndex((server) => server.url === address);
	if (index < 0) return recent;
	const kept = recent[index];
	if (kept.title === look.title && kept.avatar === look.avatar) return recent;
	const entry = recentEntry(address, look, kept.starred);
	return saveRecent(recent.map((server, at) => (at === index ? entry : server)));
}

function loadPanelPrefs(key: string): Partial<SidebarPrefs> {
	try {
		const parsed: unknown = JSON.parse(read(key) ?? '{}');
		if (!isJsonObject(parsed)) return {};
		return {
			...(typeof parsed.width === 'number' && Number.isFinite(parsed.width) && parsed.width > 0 ? { width: parsed.width } : {}),
			...(typeof parsed.collapsed === 'boolean' ? { collapsed: parsed.collapsed } : {})
		};
	} catch {
		return {};
	}
}

export function loadSidebarPrefs(): Partial<SidebarPrefs> {
	return loadPanelPrefs(KEY.sidebar);
}

export function saveSidebarPrefs(prefs: SidebarPrefs): void {
	write(KEY.sidebar, JSON.stringify(prefs));
}

/** The member list's width and whether it's collapsed on wide screens; narrow ones overlay it instead. */
export function loadMemberListPrefs(): Partial<SidebarPrefs> {
	return loadPanelPrefs(KEY.memberList);
}

export function saveMemberListPrefs(prefs: SidebarPrefs): void {
	write(KEY.memberList, JSON.stringify(prefs));
}

/** The member list's sections are open until folded, and stay as they were left. */
/** A list of keys kept as JSON under `key`: none if it isn't one, keeping only the strings. */
function readKeyList(key: string): string[] {
	try {
		const list: unknown = JSON.parse(read(key) ?? '[]');
		return Array.isArray(list) ? list.filter((item): item is string => typeof item === 'string') : [];
	} catch {
		return [];
	}
}

export function loadRecentReactions(): string[] {
	return readKeyList(KEY.recentReactions);
}

export function saveRecentReactions(recent: readonly string[]): void {
	write(KEY.recentReactions, JSON.stringify(recent));
}

export function loadShutMemberSections(): string[] {
	return readKeyList(KEY.memberSections);
}

export function saveShutMemberSections(shut: readonly string[]): void {
	write(KEY.memberSections, JSON.stringify(shut));
}

/** The sidebar's sections folded to their rows with news, by key; none until one is, and they stay as they were left. */
export function loadSidebarFolds(): string[] {
	return readKeyList(KEY.sidebarFolds);
}

export function saveSidebarFolds(folded: readonly string[]): void {
	write(KEY.sidebarFolds, JSON.stringify(folded));
}

/** Other Threads is open until it's folded, and stays as it was left. */
export function loadOtherThreadsOpen(): boolean {
	return read(KEY.otherThreads) !== 'shut';
}

export function saveOtherThreadsOpen(open: boolean): void {
	write(KEY.otherThreads, open ? 'open' : 'shut');
}

/** Inactive is folded until it's opened, as it's there to put quiet threads away, and stays as it was left. */
export function loadInactiveThreadsOpen(): boolean {
	return read(KEY.inactiveThreads) === 'open';
}

export function saveInactiveThreadsOpen(open: boolean): void {
	write(KEY.inactiveThreads, open ? 'open' : 'shut');
}

/** The storage key of the descriptions put away: other tabs follow its `storage` events. */
export const HIDDEN_DESCRIPTIONS_KEY = KEY.hiddenDescriptions;

/** The descriptions put away, by the page's key for each room or thread: the fingerprint of the text that was put away. */
export function loadHiddenDescriptions(): Record<string, string> {
	try {
		const parsed: unknown = JSON.parse(read(KEY.hiddenDescriptions) ?? '{}');
		if (!isJsonObject(parsed)) return {};
		return Object.fromEntries(Object.entries(parsed).filter((entry): entry is [string, string] => typeof entry[1] === 'string'));
	} catch {
		return {};
	}
}

/**
 * The descriptions to change: as saved, which another tab may have changed since this one loaded them (its
 * `hidden` would put back what that tab saved), unless nothing is saved for the next visit.
 */
function savedDescriptions(hidden: Record<string, string>): Record<string, string> {
	return persisting ? loadHiddenDescriptions() : hidden;
}

/**
 * Puts a room's or thread's first lines away, as it now reads (its fingerprint): from then on its header's Description
 * shows it whole. An edit leaves it put away, and marks Description (`descriptionUpdated`). Read whole, put away again, or
 * acknowledged after your own edit, it records the text anew. Returns the descriptions put away, this one newest.
 */
export function hideDescription(hidden: Record<string, string>, key: string, description: string): Record<string, string> {
	const others = Object.entries(savedDescriptions(hidden)).filter(([entry]) => entry !== key);
	const next = Object.fromEntries([...others, [key, descriptionFingerprint(description)]].slice(-HIDDEN_DESCRIPTIONS_MAX));
	write(KEY.hiddenDescriptions, JSON.stringify(next));
	return next;
}

/** Brings a room's or thread's first lines back under its header, folded from the whole. Returns the ones still put away. */
export function showDescription(hidden: Record<string, string>, key: string): Record<string, string> {
	const next = Object.fromEntries(Object.entries(savedDescriptions(hidden)).filter(([entry]) => entry !== key));
	write(KEY.hiddenDescriptions, JSON.stringify(next));
	return next;
}

/** The storage key of the closed terminal embeds: other tabs follow its `storage` events. */
export const CLOSED_TERMINALS_KEY = KEY.closedTerminals;

/** The terminal embeds closed on this device, by `terminalKey`, closed longest ago first. */
export function loadClosedTerminals(): string[] {
	try {
		const parsed: unknown = JSON.parse(read(KEY.closedTerminals) ?? '[]');
		return Array.isArray(parsed) ? parsed.filter((key): key is string => typeof key === 'string') : [];
	} catch {
		return [];
	}
}

/**
 * Closes a terminal embed, or shows it again (`closed` false), in `keys`: as saved, which another tab may have changed
 * since this one loaded them, unless nothing is saved for the next visit. Returns the ones closed now.
 */
export function saveTerminalClosed(keys: readonly string[], key: string, closed: boolean): string[] {
	const others = (persisting ? loadClosedTerminals() : keys).filter((entry) => entry !== key);
	const next = closed ? [...others, key].slice(-READ_ITEMS_MAX) : others;
	write(KEY.closedTerminals, JSON.stringify(next));
	return next;
}

/** Shows again every closed terminal embed whose key starts with `prefix` (all, with `''`): returns the ones still closed. */
export function forgetClosedTerminals(keys: readonly string[], prefix: string): string[] {
	const saved = persisting ? loadClosedTerminals() : keys;
	const next = saved.filter((entry) => !entry.startsWith(prefix));
	if (next.length === saved.length) return next;
	if (next.length) write(KEY.closedTerminals, JSON.stringify(next));
	else remove(KEY.closedTerminals);
	return next;
}

/** Whether a room's or thread's description is put away, whatever it reads now. */
export function descriptionHidden(hidden: Record<string, string>, key: string): boolean {
	return Object.hasOwn(hidden, key);
}

/** Whether a description put away has been edited since: it no longer reads as it did when put away. */
export function descriptionUpdated(hidden: Record<string, string>, key: string, description: string): boolean {
	return descriptionHidden(hidden, key) && hidden[key] !== descriptionFingerprint(description);
}

/** A short hash of a description (FNV-1a), enough to tell an edit, without keeping the text itself. */
export function descriptionFingerprint(description: string): string {
	let hash = 0x811c9dc5;
	for (let i = 0; i < description.length; i++) hash = Math.imul(hash ^ description.charCodeAt(i), 0x01000193);
	return (hash >>> 0).toString(36);
}

/** Where a room's read position is kept: by account (`notifyAccount`) and `room_id`, a thread's own. */
export function readPositionKey(account: string, roomId: string): string {
	return JSON.stringify([account, roomId]);
}

/** Every read position kept on this device, by `readPositionKey`, the ones moved longest ago first. */
export function loadReadPositions(): Record<string, string> {
	try {
		const parsed: unknown = JSON.parse(read(KEY.readPositions) ?? '{}');
		if (!isJsonObject(parsed)) return {};
		return Object.fromEntries(Object.entries(parsed).filter((entry): entry is [string, string] => isLogId(entry[1])));
	} catch {
		return {};
	}
}

/**
 * Moves read positions forward, never back, over what is kept now (another
 * tab may have read further): returns every position kept, these newest.
 */
export function advanceReadPositions(positions: Record<string, string>): Record<string, string> {
	const kept = loadReadPositions();
	const moved = Object.entries(positions).filter(([key, id]) => kept[key] === undefined || compareLogIds(id, kept[key]) > 0);
	if (!moved.length) return kept;
	const keys = new Set(moved.map(([key]) => key));
	const next = Object.fromEntries([...Object.entries(kept).filter(([key]) => !keys.has(key)), ...moved].slice(-READ_ITEMS_MAX));
	write(KEY.readPositions, JSON.stringify(next));
	return next;
}

export function loadNotificationsEnabled(): boolean {
	return read(KEY.notificationsEnabled) === 'true';
}

/** Whether notifications were ever turned on or off on this device (or the offer at a first mention or reply answered): whether to offer them. */
export function notificationsChosen(): boolean {
	return read(KEY.notificationsEnabled) !== null;
}

export function saveNotificationsEnabled(enabled: boolean): void {
	write(KEY.notificationsEnabled, String(enabled));
}

/** Whether the offer to add Apron to the Home Screen was answered on this device (installed, or Not now). */
export function installOfferAnswered(): boolean {
	return read(KEY.installOffer) !== null;
}

export function answerInstallOffer(): void {
	write(KEY.installOffer, 'answered');
}

export const INSTALL_OFFER_KEY = KEY.installOffer;

/** `push_id`s made here and not saved (no storage, or `/__preview`). */
const unsavedPushIds = new Map<string, string>();

/**
 * The `push_id` (§4.9) of an account (`webPushAccount`): a random one,
 * made the first time and kept in `apron.pushIds`, so it reveals neither
 * server nor account.
 */
export function pushIdFor(account: string, make: () => string = defaultPushId): string {
	const ids = readPushIds();
	const kept = ids[account] ?? unsavedPushIds.get(account);
	if (kept) return kept;
	const id = make();
	unsavedPushIds.set(account, id);
	write(KEY.pushIds, JSON.stringify({ ...ids, [account]: id }));
	return id;
}

function readPushIds(): Record<string, string> {
	try {
		const parsed: unknown = JSON.parse(read(KEY.pushIds) ?? '{}');
		if (!isJsonObject(parsed)) return {};
		return Object.fromEntries(Object.entries(parsed).filter((entry): entry is [string, string] => typeof entry[1] === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(entry[1])));
	} catch {
		return {};
	}
}

/** 12 random bytes in base64url: 16 characters. */
function defaultPushId(): string {
	return base64url(globalThis.crypto.getRandomValues(new Uint8Array(12)));
}

/** The storage keys of the accounts push is on for, and of what to notify about: other tabs follow their `storage` events. */
export const WEB_PUSH_ACCOUNTS_KEY = KEY.webPush;
export const NOTIFY_SCOPES_KEY = KEY.notifyScopes;

/**
 * The accounts the user turned push notifications on for (§4.9), each as
 * `webPushAccount(server, userId)`: another account signing in here isn't on.
 */
export function loadWebPushAccounts(): string[] {
	try {
		const parsed: unknown = JSON.parse(read(KEY.webPush) ?? '[]');
		return Array.isArray(parsed) ? parsed.filter((account): account is string => typeof account === 'string') : [];
	} catch {
		return [];
	}
}

/** Turns push on or off for one account, and returns the accounts it is on for. */
export function saveWebPushEnabled(accounts: string[], account: string, enabled: boolean): string[] {
	const next = [...accounts.filter((entry) => entry !== account), ...(enabled ? [account] : [])];
	write(KEY.webPush, JSON.stringify(next));
	return next;
}

function readScopeChoices(key: string): Record<string, string[]> {
	try {
		const parsed: unknown = JSON.parse(read(key) ?? '{}');
		const choices: Record<string, string[]> = Object.create(null);
		if (!isJsonObject(parsed)) return choices;
		for (const [account, scopes] of Object.entries(parsed)) {
			if (Array.isArray(scopes)) choices[account] = scopes.filter((scope): scope is string => typeof scope === 'string');
		}
		return choices;
	} catch {
		return Object.create(null);
	}
}

function remove(key: string): void {
	if (!persisting) return;
	try {
		globalThis.localStorage?.removeItem(key);
	} catch {
		// As `write`.
	}
}

/** What an account chose to be notified about (`notifyAccount`); undefined until it chose. */
export function loadNotifyScopes(account: string): string[] | undefined {
	return readScopeChoices(KEY.notifyScopes)[account];
}

export function saveNotifyScopes(account: string, scopes: readonly string[]): void {
	write(KEY.notifyScopes, JSON.stringify({ ...readScopeChoices(KEY.notifyScopes), [account]: [...scopes] }));
}

/** The private rooms someone else added this account to whose "You were added" banner still shows, oldest first. */
export function loadAddedRooms(account: string): string[] {
	return readScopeChoices(KEY.addedRooms)[account] ?? [];
}

/** Keeps the account's added rooms: those whose banner still shows. */
export function saveAddedRooms(account: string, rooms: readonly string[]): void {
	const kept = rooms.slice(-ADDED_ROOMS_MAX);
	const { [account]: _previous, ...others } = readScopeChoices(KEY.addedRooms);
	write(KEY.addedRooms, JSON.stringify(kept.length ? { ...others, [account]: kept } : others));
}

/** The rooms whose threads this account folded to those with news, folded longest ago first. */
export function loadThreadFolds(account: string): string[] {
	return readScopeChoices(KEY.threadFolds)[account] ?? [];
}

export function saveThreadFolds(account: string, rooms: readonly string[]): void {
	const kept = rooms.slice(-THREAD_FOLDS_MAX);
	const { [account]: _previous, ...others } = readScopeChoices(KEY.threadFolds);
	write(KEY.threadFolds, JSON.stringify(kept.length ? { ...others, [account]: kept } : others));
}

/** The account's top-level rooms in the order the sidebar lists them, by `room_id`. */
export function loadRoomOrder(account: string): string[] {
	return readScopeChoices(KEY.roomOrder)[account] ?? [];
}

export function saveRoomOrder(account: string, rooms: readonly string[]): void {
	const { [account]: _previous, ...others } = readScopeChoices(KEY.roomOrder);
	write(KEY.roomOrder, JSON.stringify(rooms.length ? { ...others, [account]: [...rooms] } : others));
}

/**
 * Whose this browser's one push subscription is: the account it was last
 * subscribed for, and the server key it was made with. Other accounts on a
 * server with the same key share it; one on a server with another key would
 * replace it.
 */
export interface WebPushOwner {
	account: string;
	key: string;
}

/** The storage key of the subscription's owner: other tabs follow its `storage` events. */
export const WEB_PUSH_OWNER_KEY = KEY.webPushOwner;

export function loadWebPushOwner(): WebPushOwner | undefined {
	try {
		const parsed: unknown = JSON.parse(read(KEY.webPushOwner) ?? 'null');
		return isJsonObject(parsed) && typeof parsed.account === 'string' && typeof parsed.key === 'string' ? { account: parsed.account, key: parsed.key } : undefined;
	} catch {
		return undefined;
	}
}

export function saveWebPushOwner(owner: WebPushOwner | undefined): void {
	if (owner === undefined) remove(KEY.webPushOwner);
	else write(KEY.webPushOwner, JSON.stringify(owner));
}

/** The saved mode and theme as stored; `decodeAppearance` checks them. */
export function loadAppearance(): unknown {
	try {
		return JSON.parse(read(KEY.appearance) ?? 'null');
	} catch {
		return undefined;
	}
}

/** With the theme's tokens, which app.html sets before the first paint. */
export function saveAppearance(preferences: AppearancePreferences & { vars: ThemeVars }): void {
	write(KEY.appearance, JSON.stringify(preferences));
}

export const HISTORY_RETENTION_KEY = KEY.historyRetention;

export function loadHistoryRetention(): string | undefined {
	return read(KEY.historyRetention) ?? undefined;
}

export function saveHistoryRetention(value: string): void {
	write(KEY.historyRetention, value);
}

export const MEDIA_KEY = KEY.media;

export function loadMediaSettings(): unknown {
	try {
		return JSON.parse(read(KEY.media) ?? 'null');
	} catch {
		return undefined;
	}
}

export function saveMediaSettings(value: { policy: string; origins: readonly string[]; blocked: readonly string[] }): void {
	write(KEY.media, JSON.stringify(value));
}

export const ANIMATIONS_KEY = KEY.animations;

/** Whether animated images play by themselves on this device, as saved: `'always'`, `'never'`, else undefined (as the system says). */
export function loadAnimations(): string | undefined {
	return read(KEY.animations) ?? undefined;
}

export function saveAnimations(mode: string | undefined): void {
	if (mode) write(KEY.animations, mode);
	else remove(KEY.animations);
}

export const READ_RECEIPTS_KEY = KEY.readReceipts;

/** Whether Read Receipts are on on this device: on unless turned off. */
export function loadReadReceipts(): boolean {
	return read(KEY.readReceipts) !== 'off';
}

export function saveReadReceipts(on: boolean): void {
	write(KEY.readReceipts, on ? 'on' : 'off');
}

/**
 * An unsent draft kept for the next visit: its text, the message it replies to, and the link previews removed from it.
 * A room's or thread's edit (`RoomEdit`) is one too: its description as `text`, its `title`, and `base`, the fingerprint
 * (`descriptionFingerprint`) of the title and description it started from.
 */
export type SavedDraft = { text: string; reply?: string; dismissed?: string[]; title?: string; base?: string; queued?: QueuedAction[] };

/**
 * What a queued action is about, as it read when it was queued: the queue shows it so, even with the message out of
 * sight. `who` is its author's name.
 */
export type QueuedAbout = { text: string; who?: string };

/**
 * An action you took (a message, a reaction, an edit or a delete), waiting to go, connected or not, in
 * its room's draft (`PaneDrafts`), in the order taken (`send-queue.ts` merges what replaces what). `id` is the request's
 * own (§1.2), kept so that one sent once already, whose answer the connection took with it, goes again as the same
 * request and the server doesn't do it twice. `failed`: refused, or tried until it gave up (then still `sent`), it
 * waits for you (Retry, Edit, Discard).
 */
export type QueuedAction = QueuedMessage | QueuedReactions | QueuedEdit | QueuedDelete;
type QueuedBase = { id: string; at: number; failed?: string };

/** A message. `editors`: it shares its text with whom it mentions. */
export type QueuedMessage = QueuedBase & {
	kind: 'message'; text: string; reply?: string; mentions?: string[]; dismissed?: string[]; editors?: boolean;
	/**
	 * It went once as request `id`, with these link previews: it goes again exactly so, as the same request. `since`: the
	 * room's newest message as it first went, so its own copy, newer, shows once if it arrives before the answer.
	 */
	sent?: { embeds: Embed[]; since?: string };
	/** Its attached files, kept on this device (`queued-files.ts`) until written; and where writing them has got to. */
	files?: QueuedFile[];
	posted?: QueuedPosting;
};
/**
 * A queued message's file, as it was made ready to send (`prepareUpload`), kept under `key` on this device: its
 * `title` is the upload embed's (§4.8.4), and with an image, its size.
 */
export type QueuedFile = { key: string; title: string; type: string; size: number; width?: number; height?: number };
/**
 * A message with files, posted: as `message`, by request `request`, at `at`, its files' upload embeds `embeds`, in
 * order. One not yet written is attached again (`reattachUploads`) when its write can't be had any more, at most
 * `REATTACH_TRIES` times (`reattached`).
 */
/**
 * Where a message with files got to: posted as `message`, by request `request`, each file's embed in order (empty for
 * one the server didn't list), when, how often attached again, and whether a write from the request's answer was tried
 * (`wrote`): once one was, its write is spent, and the request's answer again isn't to be trusted for another.
 */
export type QueuedPosting = { message: string; request: string; embeds: string[]; at: number; reattached?: number; wrote?: true };
/**
 * Your whole set of reactions on `target` (§4.7), as it'll be: `was`, as it was when first queued, for the change.
 * `join`: made in a room read without joining, which it joins before it goes.
 */
export type QueuedReactions = QueuedBase & { kind: 'reactions'; target: string; emojis: string[]; was: string[]; about: QueuedAbout; join?: true; sent?: true };
/**
 * An edit of `target`'s text, with its mentions and its embeds' changes, as the editor saved it: with files attached,
 * those as a message's (`files`, `posted`), each added as an upload embed as it's saved.
 */
export type QueuedEdit = QueuedBase & {
	kind: 'edit'; target: string; text: string; mentions?: string[]; edits?: EmbedEdits; about: QueuedAbout; sent?: true;
	files?: QueuedFile[];
	posted?: QueuedPosting;
};
/** The files a queued action attaches, kept on this device until written. */
export function queuedFilesOf(action: QueuedAction): readonly QueuedFile[] {
	return (action.kind === 'message' || action.kind === 'edit') && action.files ? action.files : [];
}
/** `target` deleted. */
export type QueuedDelete = QueuedBase & { kind: 'delete'; target: string; about: QueuedAbout; sent?: true };

/** A kept message's or edit's files and where writing them got to, if any read as such. */
function queuedFiles(value: JsonObject): Pick<QueuedMessage, 'files' | 'posted'> {
	if (!Array.isArray(value.files)) return {};
	const files = value.files.flatMap((file): QueuedFile[] => {
		if (!isJsonObject(file) || typeof file.key !== 'string' || typeof file.title !== 'string' || typeof file.type !== 'string' || typeof file.size !== 'number') return [];
		const size = typeof file.width === 'number' && typeof file.height === 'number' ? { width: file.width, height: file.height } : {};
		return [{ key: file.key, title: file.title, type: file.type, size: file.size, ...size }];
	});
	// One of its files unreadable: rather than go without it, it reads as not a message with files (`queuedAction`).
	if (files.length !== value.files.length || !files.length) return { files: [] };
	const posted = value.posted;
	if (!isJsonObject(posted) || typeof posted.message !== 'string' || typeof posted.request !== 'string' || typeof posted.at !== 'number' || !Array.isArray(posted.embeds) || !posted.embeds.every((each) => typeof each === 'string')) return { files };
	return {
		files,
		posted: { message: posted.message, request: posted.request, embeds: posted.embeds as string[], at: posted.at, ...(typeof posted.reattached === 'number' ? { reattached: posted.reattached } : {}), ...(posted.wrote === true ? { wrote: true as const } : {}) }
	};
}

/** What was kept of a queued action, if it reads as one. */
function queuedAction(value: unknown): QueuedAction | undefined {
	if (!isJsonObject(value) || typeof value.id !== 'string' || typeof value.at !== 'number') return undefined;
	const strings = (list: unknown) => (Array.isArray(list) ? list.filter((each): each is string => typeof each === 'string') : []);
	const base = { id: value.id, at: value.at, ...(typeof value.failed === 'string' ? { failed: value.failed } : {}) };
	const about = isJsonObject(value.about) && typeof value.about.text === 'string' ? { text: value.about.text, ...(typeof value.about.who === 'string' ? { who: value.about.who } : {}) } : undefined;
	const target = typeof value.target === 'string' ? value.target : undefined;
	const sent = value.sent === true ? { sent: true as const } : {};
	switch (value.kind) {
		case 'message': {
			if (typeof value.text !== 'string') return undefined;
			const mentions = strings(value.mentions);
			const dismissed = strings(value.dismissed);
			return {
				...base, kind: 'message', text: value.text, ...(typeof value.reply === 'string' ? { reply: value.reply } : {}),
				...(mentions.length ? { mentions } : {}), ...(dismissed.length ? { dismissed } : {}), ...(value.editors === true ? { editors: true } : {}),
				...(isJsonObject(value.sent) && Array.isArray(value.sent.embeds)
					? { sent: { embeds: value.sent.embeds.filter(isJsonObject) as Embed[], ...(typeof value.sent.since === 'string' ? { since: value.sent.since } : {}) } }
					: {}),
				...queuedFiles(value)
			};
		}
		case 'reactions':
			return target && about ? { ...base, kind: 'reactions', target, emojis: strings(value.emojis), was: strings(value.was), about, ...(value.join === true ? { join: true } : {}), ...sent } : undefined;
		case 'edit': {
			if (!target || !about || typeof value.text !== 'string') return undefined;
			const mentions = Array.isArray(value.mentions) ? { mentions: strings(value.mentions) } : {};
			const edits = isJsonObject(value.edits) ? { edits: value.edits as EmbedEdits } : {};
			return { ...base, kind: 'edit', target, text: value.text, ...mentions, ...edits, about, ...sent, ...queuedFiles(value) };
		}
		case 'delete':
			return target && about ? { ...base, kind: 'delete', target, about, ...sent } : undefined;
	}
	return undefined;
}

/** Message failed in place of the people an earlier version queued to add before it, which this one doesn't do. */
export const UNADDED = 'The people it mentions weren’t added';

/**
 * What was kept of a queue. An earlier version queued the people a message mentions, to add, before it: this one adds
 * them before queuing it, so such a message waits for you (Retry, Edit), rather than going without them.
 */
function queuedActions(list: unknown): QueuedAction[] {
	const queued: QueuedAction[] = [];
	let unadded = false;
	for (const value of Array.isArray(list) ? list : []) {
		if (isJsonObject(value) && value.kind === 'members') {
			unadded = true;
			continue;
		}
		const action = queuedAction(value);
		if (!action) continue;
		if (unadded && action.kind === 'message') {
			unadded = false;
			queued.push(action.failed === undefined && action.sent === undefined ? { ...action, failed: UNADDED } : action);
		} else queued.push(action);
	}
	return queued;
}

/** The draft kept under `key` (the page's key for its room or thread), if any, and whose it is (`notifyAccount`). */
export function loadDraft(key: string): { draft: SavedDraft; owner?: string } | undefined {
	try {
		const value: unknown = JSON.parse(read(KEY.draftPrefix + key) ?? 'null');
		if (!isJsonObject(value) || typeof value.text !== 'string') return undefined;
		const reply = typeof value.reply === 'string' ? value.reply : undefined;
		const dismissed = Array.isArray(value.dismissed) ? value.dismissed.filter((url): url is string => typeof url === 'string') : [];
		const draft = {
			text: value.text, ...(reply ? { reply } : {}), ...(dismissed.length ? { dismissed } : {}),
			...(typeof value.title === 'string' ? { title: value.title } : {}), ...(typeof value.base === 'string' ? { base: value.base } : {})
		};
		const queued = queuedActions(value.queued);
		return { draft: { ...draft, ...(queued.length ? { queued } : {}) }, ...(typeof value.owner === 'string' ? { owner: value.owner } : {}) };
	} catch {
		return undefined;
	}
}

/**
 * Keeps `key`'s draft as `owner`'s, with when it was written: false when storage refused it (a full quota), else the
 * keys of those it put out to make room. The first of a new key makes room for itself: past DRAFTS_MAX, the ones
 * written longest ago go.
 */
export function saveDraft(key: string, draft: SavedDraft, owner: string): string[] | false {
	const item = KEY.draftPrefix + key;
	const added = read(item) === null;
	if (persisting) {
		try {
			if (!globalThis.localStorage) return false;
			globalThis.localStorage.setItem(item, JSON.stringify({ ...draft, owner, at: Date.now() }));
		} catch {
			return false;
		}
	}
	if (!added) return [];
	const keys = draftKeys();
	if (keys.length <= DRAFTS_MAX) return [];
	// When each was written, and whether it holds messages waiting to send, which never make room: they aren't a draft
	// to come back to, but what you sent.
	const at = (each: string): number | undefined => {
		try {
			const kept: unknown = JSON.parse(read(KEY.draftPrefix + each) ?? 'null');
			if (isJsonObject(kept) && Array.isArray(kept.queued) && kept.queued.length) return undefined;
			return isJsonObject(kept) && typeof kept.at === 'number' ? kept.at : 0;
		} catch {
			return 0;
		}
	};
	const evictable = keys.map((each) => [each, at(each)] as const).filter((entry): entry is readonly [string, number] => entry[1] !== undefined);
	const evicted = evictable.sort((a, b) => a[1] - b[1]).slice(0, keys.length - DRAFTS_MAX).map(([each]) => each);
	for (const each of evicted) remove(KEY.draftPrefix + each);
	return evicted;
}

/** Forgets the draft kept under `key`. */
export function removeDraft(key: string): void {
	remove(KEY.draftPrefix + key);
}

/** Whether files of queued messages may be kept on this device: once set, until a look through them finds none. */
export function queuedFilesKept(): boolean {
	return read(KEY.queuedFiles) === '1';
}

export function noteQueuedFilesKept(kept: boolean): void {
	if (kept) write(KEY.queuedFiles, '1');
	else remove(KEY.queuedFiles);
}

/** The files the messages and edits queued in every draft kept on this device name (`QueuedFile.key`). */
export function keptQueuedFileKeys(): Set<string> {
	const keys = new Set<string>();
	for (const key of draftKeys()) {
		for (const action of loadDraft(key)?.draft.queued ?? []) for (const file of queuedFilesOf(action)) keys.add(file.key);
	}
	return keys;
}

/** The keys of every draft kept on this device. */
export function draftKeys(): string[] {
	const keys: string[] = [];
	try {
		const storage = globalThis.localStorage;
		for (let i = 0; i < (storage?.length ?? 0); i++) {
			const item = storage.key(i);
			if (item?.startsWith(KEY.draftPrefix)) keys.push(item.slice(KEY.draftPrefix.length));
		}
	} catch {
		// No storage: nothing is kept.
	}
	return keys;
}

/**
 * The command lists kept on this device (`ext:command_list`), by account (`notifyAccount`), as stored: read by
 * `CommandList`, which loads on demand, the commands of each only as it needs them. Unreadable: null.
 */
export function loadCommandLists(): unknown {
	try {
		return JSON.parse(read(KEY.commandLists) ?? 'null');
	} catch {
		return null;
	}
}

export function saveCommandLists(lists: Record<string, unknown>): void {
	write(KEY.commandLists, JSON.stringify(lists));
}
