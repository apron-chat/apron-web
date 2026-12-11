/**
 * Search Local History's messages (`SearchDialog`): as the query is typed, after a pause, what this server's history
 * keeps on this device (`HistoryKeeper.searchKept`) and what the page holds that matches it (`$lib/ui/search`), the
 * newest first; and Load More from Server, which pages older history into the rooms searched and searches again.
 */
import type { SearchFoot } from '$lib/design/components/types';
import type { HistoryKeeper } from '$lib/history/history-keeper';
import { FAILED, loadingNote, type Backfill } from './backfill.svelte';
import { messageOf } from './task.svelte';
import type { ChatClient, RoomSnapshot } from '$lib/protocol/client';
import { compareLogIds } from '$lib/protocol/reducer';
import type { MessageRecord } from '$lib/protocol/types';
import { folded, newestMatches, queryMatcher, type SearchQuery } from './search';

/** How long typing pauses before a search starts. */
export const SEARCH_DELAY_MS = 150;
/** The most rooms one Load More from Server pages back in, the most recently active first. */
export const LOAD_ROOMS = 10;
/** How many messages one Load More from Server loads, in those rooms in turn (`Backfill`). */
export const LOAD_ENTRIES = 1000;

/** What a message search reads, as it changes. */
export interface MessageSearchHost {
	readonly client: Pick<ChatClient, 'url' | 'snapshot' | 'roomRecord' | 'storedRecords' | 'loadRoom'>;
	/** What keeps history on this device, while it keeps this session's. */
	readonly keeper?: Pick<HistoryKeeper, 'searchKept'>;
	/** What loads older history from the server, with its progress and a way to stop it: Load More's, for rooms loaded. */
	readonly backfill: Pick<Backfill, 'run' | 'cancel' | 'job'>;
	/** The rooms shown: joined, or open without joining. */
	readonly rooms: readonly RoomSnapshot[];
	/** Not connected: what's here is searched, and Load More from Server says it waits for the connection. */
	readonly offline?: boolean;
	/** Not connected because the browser has no network: what waits says so, rather than that it waits to reconnect. */
	readonly noNetwork?: boolean;
	/** What is typed, read (`parseQuery`). */
	readonly query: SearchQuery;
	/** Messages are what is searched now: otherwise it finds nothing, and asks nothing. */
	readonly active: boolean;
}

const asks = (query: SearchQuery) => Boolean(query.text || query.users.length || query.rooms.length);

export class MessageSearch {
	private readonly host: MessageSearchHost;
	/** What matched, newest first, at most `SEARCH_LIMIT`; `more` when others did too. */
	found = $state.raw<MessageRecord[]>([]);
	more = $state(false);
	/** A search is under way for what's typed. */
	searching = $state(false);
	/** Load More from Server is under way, and why it failed, when every page it asked for did. */
	loading = $state(false);
	loadError = $state('');
	/** Bumped once older pages have loaded: the same query searches again, now with them. */
	private loads = $state(0);
	/** Rooms Load More found nothing older in, though the client may page more: all their history is here. */
	private exhausted = $state.raw(new Set<string>());
	/** Rooms Load More filled back to the history retention: the server has older, which it doesn't load. */
	private retained = $state.raw(new Set<string>());
	/** Counts searches: one that a newer one replaced stops, and its results go unshown. */
	private generation = 0;

	/** The rooms searched, shown here: those `room:` names, with their threads, else every one you've joined. */
	readonly searched: RoomSnapshot[];
	/** Of those, the ones the server has older history for: never loaded (a thread loads when opened), or with older pages. */
	readonly older: RoomSnapshot[];
	/** After the results: what Load More from Server would load, or that everything is. */
	readonly foot: SearchFoot | undefined;

	/** Made as the dialog's component starts: it searches, after a pause, each time what's typed changes. */
	constructor(host: MessageSearchHost) {
		this.host = host;
		this.searched = $derived.by(() => {
			if (!host.active) return [];
			const named = host.query.rooms;
			if (!named.length) return host.rooms.filter((room) => room.joined);
			const ids = new Set(host.rooms.filter((room) => named.some((value) => folded(room.id) === value || folded(room.title) === value)).map((room) => room.id));
			return host.rooms.filter((room) => ids.has(room.id) || (room.parentRoomId !== undefined && ids.has(room.parentRoomId)));
		});
		this.older = $derived(this.searched.filter((room) => !room.recoveryError && !room.loading && !room.loadingOlder && !this.exhausted.has(room.id) && !this.retained.has(room.id) && (!room.loaded || room.olderAvailable)));
		this.foot = $derived.by(() => {
			if (!host.active || !asks(host.query) || !this.searched.length) return undefined;
			const where = host.query.rooms.length ? (this.searched.find((room) => room.parentRoomId === undefined) ?? this.searched[0]).title : 'your rooms';
			// Loading: how far it has got, and a way to stop it (the dialog covers the page's job bar).
			const job = host.backfill?.job;
			if (this.loading && job?.state === 'loading') {
				return { note: loadingNote(job), label: 'Cancel', onclick: () => host.backfill.cancel() };
			}
			if (!this.older.length && !this.loading) {
				// Stopped by the retention, not the server's start: say which, and where to change it.
				const kept = this.searched.some((room) => this.retained.has(room.id));
				return { note: this.loadError || (kept ? `Everything in ${where} back to your history retention is loaded, and searched. Change it in Preferences → History to search further back.` : `Everything the server has in ${where} is loaded, and searched.`) };
			}
			if (host.offline && !this.loading) return { note: host.noNetwork ? 'Older messages load once you’re back online.' : 'Older messages load once reconnected.' };
			return { note: this.loadError || `Older messages in ${where} are on the server.`, label: 'Load More from Server', busy: this.loading, onclick: () => void this.loadMore() };
		});
		$effect(() => {
			const asked = host.query;
			const active = host.active;
			void this.loads;
			const run = ++this.generation;
			if (!active || !asks(asked)) {
				this.found = [];
				this.more = false;
				this.searching = false;
				return;
			}
			this.searching = true;
			const timer = setTimeout(() => void this.search(asked, run), SEARCH_DELAY_MS);
			return () => clearTimeout(timer);
		});
	}

	private async search(asked: SearchQuery, run: number): Promise<void> {
		const { client, keeper } = this.host;
		const snapshot = client.snapshot();
		const aliases = snapshot.userAliases ?? {};
		const test = queryMatcher(asked, { users: Object.values(snapshot.users), rooms: this.host.rooms, parentOf: (roomId) => client.roomRecord(roomId)?.parent_room_id, aliases });
		if (!test) return;
		const loaded = client.storedRecords().messages.filter(test);
		// Only the signed-in account's: each account's kept history is a database of its own.
		const you = snapshot.you?.user_id;
		const kept = keeper && you !== undefined ? await keeper.searchKept(client.url, you, test, () => run !== this.generation) : [];
		if (run !== this.generation) return;
		const found = newestMatches([kept, loaded]);
		// Shown under who sent them now, as timelines show them (`ProtocolStore.shown`): what is kept is as logged.
		this.found = found.messages.map((message) => {
			const current = aliases[message.from.user_id];
			return current === undefined ? message : { ...message, from: { ...message.from, user_id: current } };
		});
		this.more = found.more;
		this.searching = false;
	}

	/**
	 * Further back in the LOAD_ROOMS most recently active rooms with more, and the search again: LOAD_ENTRIES messages
	 * in turn (`Backfill`, into what this device keeps where it keeps them); a room not loaded yet (a thread) loads first.
	 */
	async loadMore(): Promise<void> {
		if (this.loading) return;
		const next = this.older.toSorted(byActivity).slice(0, LOAD_ROOMS);
		this.loading = true;
		this.loadError = '';
		const { client, backfill } = this.host;
		const loaded = next.filter((room) => room.loaded);
		const pages = await Promise.allSettled(next.filter((room) => !room.loaded).map((room) => client.loadRoom(room.id)));
		const ended = loaded.length ? await backfill.run({ rooms: loaded.map((room) => room.id), entries: LOAD_ENTRIES }) : undefined;
		if (ended?.end === 'loaded') {
			if (ended.exhausted.length) this.exhausted = new Set([...this.exhausted, ...ended.exhausted]);
			if (ended.retention.length) this.retained = new Set([...this.retained, ...ended.retention]);
		}
		// Said only when nothing came: every room's load failed, and the loader's.
		const failed = pages.filter((page): page is PromiseRejectedResult => page.status === 'rejected').map((page) => messageOf(page.reason, ''));
		if (ended?.end === 'failed') failed.push(ended.error === FAILED ? '' : ended.error);
		this.loading = false;
		if (failed.length && failed.length === pages.length + (ended ? 1 : 0)) this.loadError = failed[0] ? `The server didn’t send them: ${failed[0]}` : 'The server didn’t send them.';
		this.loads++;
	}
}

/** The most recently active first, those with no activity known last. */
function byActivity(a: RoomSnapshot, b: RoomSnapshot): number {
	if (a.latestLogId === b.latestLogId) return 0;
	if (a.latestLogId === undefined) return 1;
	if (b.latestLogId === undefined) return -1;
	return compareLogIds(b.latestLogId, a.latestLogId);
}
