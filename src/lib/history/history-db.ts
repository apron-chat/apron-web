/**
 * The history a signed-in session keeps on this device, in IndexedDB, shaped
 * like a server's log (§4.3): each room's records keyed by their `log_id`,
 * compacted as they are written (one snapshot per message, one reaction set
 * per user and message, as `ProtocolStore` keeps them), beside each room's
 * record and how far it is synced (`RoomSync`).
 *
 * Each account on each server has a database of its own, named for both
 * (`historyName`), so nothing read for one account can come from another's,
 * and forgetting one deletes its database. Accounts' databases stay side by
 * side, each restored as its account's saved session signs in again; one goes
 * only when deleted on purpose (Sign out without Keep local history, or Clear).
 *
 * - `meta`, one row: whose it is, whether its joined set was complete, the
 *   kept users, and a `version` each write moves on, so a writer can tell
 *   whether what it read is still what is there.
 * - `rooms`, by `room`: the room's record and its sync.
 * - `records`, by `[room, log, kind, id]`: messages (`m`), reaction sets
 *   (`r`) and memberships (`j`). Ordered by `log` within a room, so a page or
 *   everything below a bound is one key range; the `key` index finds the row
 *   of a message or reaction set to replace.
 *
 * `log_id`s are kept as numbers (they are below 2^53, §2.1), which IndexedDB
 * orders numerically, as the protocol compares them.
 */
import type { RoomSync } from '$lib/protocol/client-types';
import type { StoreChange } from '$lib/protocol/reducer';
import type { Identity, MembershipEntry, MessageRecord, ReactionSet, RoomRecord } from '$lib/protocol/types';
import type { LogEntry, PageQuery } from './log';

/** What every history database's name starts with (`historyName`). */
const PREFIX = 'apron-history:';
const DB_VERSION = 1;
/** The key of the one `meta` row. */
const META = 'meta';

type Kind = 'm' | 'r' | 'j';

export interface MetaRow {
	server: string;
	userId: string;
	complete: boolean;
	/** No joined room was catching up when it was saved: each room kept was caught up as of `savedAt`. */
	current?: boolean;
	users: Identity[];
	/** Retired `user_id`s and the current ones that replaced them. */
	aliases?: Record<string, string>;
	version: number;
	savedAt: number;
}

export interface RoomRow {
	room: string;
	record?: RoomRecord;
	sync?: RoomSync;
	/**
	 * Where what is kept of the room starts (`log_id`), where that is below its floor (`sync.floor`): history the server
	 * no longer keeps, which stays here, to the retention chosen on this device, whatever the server keeps.
	 */
	localFrom?: string;
}

interface RecordRow {
	room: string;
	log: number;
	kind: Kind;
	id: string;
	value: MessageRecord | ReactionSet | MembershipEntry;
}

/** One room as read back: its row, the newest of its log (`window` entries, ascending), and whether more is kept below. */
export interface KeptRoom {
	row: RoomRow;
	entries: LogEntry[];
	older: boolean;
}

/** What is kept for one account, as read in one transaction: each room's newest. */
export interface KeptHistory {
	meta: MetaRow;
	rooms: KeptRoom[];
	/** Rooms with a sync that `plan` passed over. */
	skipped: number;
}

export type Databases = Pick<IDBFactory, 'open' | 'databases' | 'deleteDatabase'>;

/** The database of `userId`'s history on `server`: both in its name, each encoded, so neither can run into the other. */
export function historyName(server: string, userId: string): string {
	return `${PREFIX}${encodeURIComponent(server)}:${encodeURIComponent(userId)}`;
}

/** A history database on this device: its name, and whose history on which server it holds. */
export interface HistoryDatabase {
	name: string;
	server: string;
	userId: string;
}

/** The history databases on this device, of every server and account, or of `server`'s accounts. */
export async function listHistories(databases: Databases, server?: string): Promise<HistoryDatabase[]> {
	const found: HistoryDatabase[] = [];
	for (const { name } of await databases.databases()) {
		const [encodedServer, encodedUser, ...rest] = name?.startsWith(PREFIX) ? name.slice(PREFIX.length).split(':') : [];
		if (encodedServer === undefined || encodedUser === undefined || rest.length) continue;
		try {
			const entry = { name: name!, server: decodeURIComponent(encodedServer), userId: decodeURIComponent(encodedUser) };
			if (server === undefined || entry.server === server) found.push(entry);
		} catch {
			// Not one of these.
		}
	}
	return found;
}

/** `openHistory` with `existing`, of a database there is none of: none is made. */
export class HistoryMissing extends Error {
	constructor() {
		super('No history is kept here');
	}
}

/**
 * Opens (or makes) the history database named `name` (`historyName`). Another tab deleting it (signing out, or no
 * longer keeping) closes it here, and `onclose` hears so. With `existing`, one there is none of is not made: it
 * rejects with `HistoryMissing`, as asking `databases()` first would tell, in one request rather than two.
 *
 * A database of that name without the history's stores is none of ours: what an upgrade aborted for `existing` can
 * leave where a browser keeps the database anyway (WebKit bug 213116), at the version, with nothing in it, so no
 * later open would upgrade it. It is deleted, then made anew, or with `existing`, there is none.
 */
export async function openHistory(databases: Databases, name: string, onclose?: () => void, { existing = false } = {}): Promise<IDBDatabase> {
	const db = await openOnce(databases, name, onclose, existing);
	if (db.objectStoreNames.contains('records')) return db;
	db.close();
	await deleteHistory(databases, name);
	if (existing) throw new HistoryMissing();
	return openOnce(databases, name, onclose, false);
}

function openOnce(databases: Databases, name: string, onclose: (() => void) | undefined, existing: boolean): Promise<IDBDatabase> {
	return new Promise((resolve, reject) => {
		const request = databases.open(name, DB_VERSION);
		let missing = false;
		let blocked = false;
		request.onupgradeneeded = (event) => {
			if (existing && event.oldVersion === 0) {
				// Aborting the upgrade that would make it leaves no database behind (where a browser keeps one anyway,
				// empty, `openHistory` deletes it the next time it meets it).
				missing = true;
				request.transaction?.abort();
				return;
			}
			// Only what isn't there yet: an upgrade from an older version has its stores, and making one again would
			// throw, failing the upgrade.
			const db = request.result;
			if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta');
			if (!db.objectStoreNames.contains('rooms')) db.createObjectStore('rooms', { keyPath: 'room' });
			const records = db.objectStoreNames.contains('records') ? request.transaction!.objectStore('records') : db.createObjectStore('records', { keyPath: ['room', 'log', 'kind', 'id'] });
			if (!records.indexNames.contains('key')) records.createIndex('key', ['kind', 'id']);
		};
		request.onsuccess = () => {
			const db = request.result;
			// Given up on as blocked, it opened once the older tab let go: nobody would close it, and it would block the
			// next upgrade or deletion in turn.
			if (blocked) return db.close();
			// Deleted, or a newer version, in another tab: this one steps aside rather than block it.
			db.onversionchange = () => {
				db.close();
				onclose?.();
			};
			resolve(db);
		};
		request.onerror = (event) => {
			if (missing) event.preventDefault();
			reject(missing ? new HistoryMissing() : request.error);
		};
		request.onblocked = () => {
			blocked = true;
			reject(new Error('History is open in an older tab'));
		};
	});
}

/** Deletes a history database; once every tab has closed it (as `openHistory` does when asked), it is gone. */
export function deleteHistory(databases: Databases, name: string): Promise<void> {
	return new Promise((resolve, reject) => {
		const request = databases.deleteDatabase(name);
		request.onsuccess = () => resolve();
		request.onerror = () => reject(request.error);
	});
}

/** A request's result, as a promise; a transaction stays active through its continuation. */
function done<T>(request: IDBRequest<T>): Promise<T> {
	return new Promise((resolve, reject) => {
		request.onsuccess = () => resolve(request.result);
		request.onerror = () => reject(request.error);
	});
}

/**
 * Settles as `transaction` commits, or rejects with what aborted it (a full disk's `QuotaExceededError`, a request's
 * error), else as an `AbortError`. Heard from the start, so a write that fails before it waits for this never leaves
 * it rejected unheard.
 */
function committed(transaction: IDBTransaction): Promise<void> {
	const finished = new Promise<void>((resolve, reject) => {
		transaction.oncomplete = () => resolve();
		// A request's error aborts the transaction, which then says why (`error`, null while the error event runs).
		transaction.onabort = () => reject(transaction.error ?? new DOMException('History write aborted', 'AbortError'));
	});
	finished.catch(() => undefined);
	return finished;
}

/** Every key of `room`'s records, or those below `below`: arrays order after numbers and strings, so `[room, []]` is past them all. */
function roomRange(room: string, below?: number): IDBKeyRange {
	return below === undefined ? IDBKeyRange.bound([room], [room, []]) : IDBKeyRange.bound([room], [room, below], false, true);
}

/** Calls `visit` for each row in `range`, which may delete it, then resolves. */
function eachRow(store: IDBObjectStore, range: IDBKeyRange | undefined, visit: (row: RecordRow, cursor: IDBCursorWithValue) => void): Promise<void> {
	return new Promise((resolve, reject) => {
		const request = store.openCursor(range);
		request.onsuccess = () => {
			const cursor = request.result;
			if (!cursor) return resolve();
			visit(cursor.value as RecordRow, cursor);
			cursor.continue();
		};
		request.onerror = () => reject(request.error);
	});
}

function messageRow(record: MessageRecord): RecordRow {
	return { room: record.room_id, log: Number(record.log_id), kind: 'm', id: record.message_id, value: record };
}

function reactionRow(set: ReactionSet, room: string): RecordRow {
	return { room, log: Number(set.log_id), kind: 'r', id: `${set.message_id} ${set.from.user_id}`, value: set };
}

function membershipRow(entry: MembershipEntry): RecordRow {
	return { room: entry.room_id, log: Number(entry.log_id), kind: 'j', id: entry.user.user_id, value: entry };
}

function entryOf(row: RecordRow): LogEntry {
	const log = String(row.log);
	if (row.kind === 'm') return { log, kind: 'message', record: row.value as MessageRecord };
	if (row.kind === 'r') return { log, kind: 'reaction', record: row.value as ReactionSet };
	return { log, kind: 'membership', record: row.value as MembershipEntry };
}

/** IndexedDB 3.0's `getAllRecords` (keys and values, in either direction, up to a count), where the browser has it. */
type RecordsStore = IDBObjectStore & {
	getAllRecords?(options: { query?: IDBKeyRange; count?: number; direction?: IDBCursorDirection }): IDBRequest<Array<{ value: unknown }>>;
};

/**
 * A page of one room's kept log, as `sliceLog` pages one in memory: within the query's bounds and not below
 * `from`, the oldest `limit` rows with `after`, else the newest, never splitting the rows at one `log_id`.
 *
 * Where the browser has `getAllRecords`, in one request: it reads `limit` rows from the page's end, and one more,
 * which says whether more lie past the page and, by its `log_id`, that the page splits no `log_id` (when it would,
 * it reads as below). That matters most as the app starts, when each request waits on a busy page to hear back.
 * Otherwise in a few requests whatever the page's size: a key cursor jumps to the `limit`-th row, whose `log_id`
 * bounds the page, which one `getAll` reads, and one `count` says whether more lie past it.
 */
async function pageRows(records: IDBObjectStore, room: string, query: PageQuery, from?: number): Promise<{ page: LogEntry[]; more: boolean }> {
	const forward = query.after !== undefined;
	const lower = Math.max(from ?? 0, query.after !== undefined ? Number(query.after) : 0);
	const upper: IDBValidKey = query.before !== undefined ? [room, Number(query.before), []] : [room, []];
	const range = IDBKeyRange.bound([room, lower], upper);
	const store = records as RecordsStore;
	if (typeof store.getAllRecords === 'function' && query.limit >= 1) {
		const got = (await done(store.getAllRecords({ query: range, count: query.limit + 1, direction: forward ? 'next' : 'prev' }))).map((record) => record.value as RecordRow);
		const page = got.slice(0, query.limit);
		const past = got[query.limit];
		// One more past the page, at another `log_id`: the page is whole. At the same one, the page would split it.
		if (!past || past.log !== page[page.length - 1].log) return { page: (forward ? page : page.reverse()).map(entryOf), more: past !== undefined };
	}
	const edge = await new Promise<number | undefined>((resolve, reject) => {
		const request = records.openKeyCursor(range, forward ? 'next' : 'prev');
		let advanced = query.limit <= 1;
		request.onsuccess = () => {
			const cursor = request.result;
			if (!cursor) return resolve(undefined);
			if (advanced) return resolve((cursor.key as [string, number])[1]);
			advanced = true;
			cursor.advance(query.limit - 1);
		};
		request.onerror = () => reject(request.error);
	});
	// Fewer than `limit` rows: all of them.
	if (edge === undefined) return { page: (await done(records.getAll(range)) as RecordRow[]).map(entryOf), more: false };
	const pageRange = forward ? IDBKeyRange.bound([room, lower], [room, edge, []]) : IDBKeyRange.bound([room, edge], upper);
	// The page reaches the end of the range: nothing past it, and a range from there to there, open at one end, is
	// one IndexedDB refuses to make.
	const atEnd = forward ? query.before !== undefined && edge >= Number(query.before) : edge <= lower;
	const restRange = atEnd ? undefined : forward ? IDBKeyRange.bound([room, edge, []], upper, true, false) : IDBKeyRange.bound([room, lower], [room, edge], false, true);
	const [rows, rest] = await Promise.all([done(records.getAll(pageRange)) as Promise<RecordRow[]>, restRange ? done(records.count(restRange)) : 0]);
	return { page: rows.map(entryOf), more: rest > 0 };
}

/**
 * Reads back what is kept, or undefined when nothing is: for each room `plan` takes (its row with a sync, and
 * where to read from, if not its start), its newest `window` entries, in one transaction. `plan` sees the meta
 * row too, which says how recently every room kept was caught up.
 */
export async function readHistory(db: IDBDatabase, window: number, plan: (row: RoomRow, meta: MetaRow) => { from?: number } | undefined): Promise<KeptHistory | undefined> {
	const transaction = db.transaction(['meta', 'rooms', 'records'], 'readonly');
	const [meta, rows] = await Promise.all([
		done(transaction.objectStore('meta').get(META)) as Promise<MetaRow | undefined>,
		done(transaction.objectStore('rooms').getAll()) as Promise<RoomRow[]>
	]);
	if (!meta) return undefined;
	const records = transaction.objectStore('records');
	const rooms = await Promise.all(rows.map(async (row) => {
		const planned = row.sync ? plan(row, meta) : undefined;
		if (!planned) return undefined;
		const { page, more } = await pageRows(records, row.room, { limit: window }, planned.from);
		return { row, entries: page, older: more };
	}));
	const read = rooms.filter((room) => room !== undefined);
	return { meta, rooms: read, skipped: rows.filter((row) => row.sync).length - read.length };
}

/**
 * A page of one room's kept log (`pageRows`), and the version it was read at, so a reader can tell whether it
 * is still what it restored from.
 */
export async function pageHistory(db: IDBDatabase, room: string, query: PageQuery, from?: number): Promise<{ page: LogEntry[]; more: boolean; version?: number }> {
	const transaction = db.transaction(['meta', 'records'], 'readonly');
	const [meta, page] = await Promise.all([
		done(transaction.objectStore('meta').get(META)) as Promise<MetaRow | undefined>,
		pageRows(transaction.objectStore('records'), room, query, from)
	]);
	return { ...page, ...(meta ? { version: meta.version } : {}) };
}

/** Every room row kept. */
export async function readRoomRows(db: IDBDatabase): Promise<RoomRow[]> {
	return await done(db.transaction('rooms', 'readonly').objectStore('rooms').getAll()) as RoomRow[];
}

/** What is kept says of itself (its `meta`), or undefined when nothing is. */
export async function readMeta(db: IDBDatabase): Promise<MetaRow | undefined> {
	return await done(db.transaction('meta', 'readonly').objectStore('meta').get(META)) as MetaRow | undefined;
}

/** One write: changes to rooms already kept, rooms kept whole, room rows, rooms dropped, and the meta row. */
export interface HistoryWrite {
	/** Changes to the records of rooms kept as they are, in the order they were made. */
	changes: StoreChange[];
	/**
	 * Rooms whose rows are replaced with these records: all of them, or only those from `from` up; never those below
	 * `floor`, the room's floor, which only this device keeps.
	 */
	whole: Array<{ room: string; from?: number; floor?: number; messages: MessageRecord[]; reactions: ReactionSet[]; memberships: MembershipEntry[] }>;
	/** Room rows to put. */
	rooms: RoomRow[];
	/** Rooms to drop, rows and records. */
	dropped: string[];
	/** Every room to keep: any other kept goes, rows and records. */
	keepOnly?: string[];
	/** Without `users`, the users (and aliases) kept stay as they are. */
	meta: Omit<MetaRow, 'version' | 'savedAt' | 'users'> & { users?: Identity[] };
	/** Everything kept goes first: nothing is known of what is there. */
	reset?: boolean;
	/** Written on top of what is kept: when nothing is (another tab forgot it), nothing is written (`HistoryGone`). */
	continues?: boolean;
}

/**
 * Applies one write in one transaction, so a room's sync is never kept
 * without the records it covers. Resolves with the new version, once committed.
 * `kept` lists the rooms changes apply to: a change to any other room is skipped.
 */
export async function writeHistory(db: IDBDatabase, write: HistoryWrite, kept: ReadonlySet<string>): Promise<number> {
	const transaction = db.transaction(['meta', 'rooms', 'records'], 'readwrite', { durability: 'relaxed' });
	try {
		return await writeIn(transaction, write, kept);
	} catch (cause) {
		// A request failed as the transaction aborted: what aborted it says why (a full disk), not the `AbortError` each
		// request still pending was failed with.
		throw transaction.error ?? cause;
	}
}

async function writeIn(transaction: IDBTransaction, write: HistoryWrite, kept: ReadonlySet<string>): Promise<number> {
	const finished = committed(transaction);
	const meta = transaction.objectStore('meta');
	const rooms = transaction.objectStore('rooms');
	const records = transaction.objectStore('records');
	const byKey = records.index('key');
	const previous = await done(meta.get(META)) as MetaRow | undefined;
	if (write.continues && !previous) {
		// Written over what is kept, and nothing is: another tab forgot it (signed out, or chose not to keep).
		transaction.abort();
		throw new HistoryGone();
	}
	/**
	 * Replaces the row of the same message or reaction set (`kind`, `id`) wherever it was, as `row` when its room
	 * is kept (`always`: whatever `kept` says): a message moved to a room that isn't goes from the one it left all the same.
	 */
	const replace = async (row: RecordRow, always = false) => {
		for (const key of await done(byKey.getAllKeys(IDBKeyRange.only([row.kind, row.id])))) records.delete(key);
		if (always || kept.has(row.room)) records.put(row);
	};
	if (write.reset) {
		records.clear();
		rooms.clear();
	}
	for (const change of write.changes) {
		switch (change.kind) {
			case 'message': {
				const record = change.record;
				// A creation (`log_id == message_id`, §2.2) replaces no earlier snapshot: it needs no looking up, and is
				// kept only in a room that is. Any later one may have moved out of a kept room.
				if (record.log_id === record.message_id) {
					if (kept.has(record.room_id)) records.put(messageRow(record));
				} else {
					await replace(messageRow(record));
				}
				break;
			}
			case 'reaction':
				// Kept with its message, in the room it is in (the writer names it): nothing of a room not kept is.
				if (change.set.room_id !== undefined && kept.has(change.set.room_id)) await replace(reactionRow(change.set, change.set.room_id));
				break;
			case 'membership':
				if (kept.has(change.entry.room_id)) records.put(membershipRow(change.entry));
				break;
			// What the client drops below a room's floor (`evictBefore`) stays here: history the server no longer keeps,
			// kept to this device's own retention (`pruneHistory`).
			case 'evict':
				break;
			case 'clearRoom': {
				// A rebuild: its messages and reactions from its floor up go, and its sync with them until the room settles
				// again. What lies below the floor stays: history the server no longer keeps.
				if (!kept.has(change.room)) break;
				const above = change.floor === undefined ? roomRange(change.room) : IDBKeyRange.bound([change.room, Number(change.floor)], [change.room, []]);
				await eachRow(records, above, (row, cursor) => { if (row.kind !== 'j') cursor.delete(); });
				const row = await done(rooms.get(change.room)) as RoomRow | undefined;
				if (row?.sync) rooms.put({ room: change.room, ...(row.record ? { record: row.record } : {}) });
				break;
			}
			case 'removeUser': {
				// A user the server removed (§3.3.3), in every room kept: the messages they sent with every reaction set
				// on them, wherever those are logged, their reaction sets, and their memberships.
				const user = change.user;
				const removed: string[] = [];
				await eachRow(records, undefined, (row, cursor) => {
					const mine = row.kind === 'j' ? row.id === user : (row.value as MessageRecord | ReactionSet).from.user_id === user;
					if (!mine) return;
					if (row.kind === 'm') removed.push(row.id);
					cursor.delete();
				});
				const sets = await Promise.all(removed.map((id) => done(byKey.getAllKeys(IDBKeyRange.bound(['r', `${id} `], ['r', `${id}!`], false, true)))));
				for (const key of sets.flat()) records.delete(key);
				break;
			}
			// A room record goes with its room's row; `clear` stops the writer before it gets here.
			default:
				break;
		}
	}
	for (const room of write.whole) {
		if (room.from === undefined) {
			// All of it from the floor up: what lies below is history only this device keeps.
			records.delete(room.floor === undefined ? roomRange(room.room) : IDBKeyRange.bound([room.room, room.floor], [room.room, []]));
			for (const message of room.messages) records.put(messageRow(message));
			for (const set of room.reactions) records.put(reactionRow(set, room.room));
		} else {
			// Over what is kept below `from`: an earlier snapshot of a message or set there is replaced, not kept beside.
			// A creation is its message's only snapshot, as with a change: there is none to look up, one request each.
			records.delete(IDBKeyRange.bound([room.room, room.from], [room.room, []]));
			for (const message of room.messages) {
				if (message.log_id === message.message_id) records.put(messageRow(message));
				else await replace(messageRow(message), true);
			}
			for (const set of room.reactions) await replace(reactionRow(set, room.room), true);
		}
		for (const entry of room.memberships) records.put(membershipRow(entry));
	}
	for (const row of write.rooms) rooms.put(row);
	const keepOnly = write.keepOnly ? new Set(write.keepOnly) : undefined;
	const others = keepOnly ? (await done(rooms.getAllKeys())).map((key) => key as string).filter((room) => !keepOnly.has(room)) : [];
	for (const room of [...write.dropped, ...others]) {
		records.delete(roomRange(room));
		rooms.delete(room);
	}
	const version = (previous?.version ?? 0) + 1;
	const { users, aliases, ...fields } = write.meta;
	const people = users ? { users, ...(aliases ? { aliases } : {}) } : { users: previous?.users ?? [], ...(previous?.aliases ? { aliases: previous.aliases } : {}) };
	meta.put({ ...fields, ...people, version, savedAt: Date.now() } satisfies MetaRow, META);
	await finished;
	return version;
}

/** A page of one room's log from before what is kept of it, and the room's row as it is with the page (`writeOlder`). */
export interface OlderWrite {
	room: RoomRow;
	messages: MessageRecord[];
	reactions: ReactionSet[];
	memberships: MembershipEntry[];
}

/**
 * Writes a page of a room's log from before what is kept of it, with the room's row moved down to cover it, in one
 * transaction: what is kept stays one unbroken stretch of the room's log. A message or reaction set kept already, at
 * a later snapshot (an edit, a deletion, a move), keeps that one: the page's is older. Only over the version the
 * writer last wrote (`expect`): if another write came between, nothing is written, and it resolves undefined.
 * Resolves with the new version.
 */
export async function writeOlder(db: IDBDatabase, write: OlderWrite, expect: number): Promise<number | undefined> {
	const transaction = db.transaction(['meta', 'rooms', 'records'], 'readwrite', { durability: 'relaxed' });
	const finished = committed(transaction);
	try {
		const meta = transaction.objectStore('meta');
		const records = transaction.objectStore('records');
		const byKey = records.index('key');
		const previous = await done(meta.get(META)) as MetaRow | undefined;
		if (!previous || previous.version !== expect) {
			transaction.abort();
			await finished.catch(() => undefined);
			return undefined;
		}
		const room = write.room.room;
		/** Puts `row` unless its message or set is kept at a later snapshot already, wherever it is now. */
		const putIfNewest = async (row: RecordRow) => {
			const kept = await done(byKey.getAll(IDBKeyRange.only([row.kind, row.id]))) as RecordRow[];
			if (kept.some((each) => each.log >= row.log)) return;
			for (const each of kept) records.delete([each.room, each.log, each.kind, each.id]);
			records.put(row);
		};
		await Promise.all([
			...write.messages.map((message) => putIfNewest(messageRow(message))),
			...write.reactions.map((set) => putIfNewest(reactionRow(set, room)))
		]);
		for (const entry of write.memberships) records.put(membershipRow(entry));
		transaction.objectStore('rooms').put(write.room);
		const version = previous.version + 1;
		meta.put({ ...previous, version, savedAt: Date.now() } satisfies MetaRow, META);
		await finished;
		return version;
	} catch (cause) {
		throw transaction.error ?? cause;
	}
}

/**
 * Drops what is older than `cutoff` (epoch milliseconds, a `log_id` on servers whose `log_id`s are times): every
 * record logged before it, as a server that discards the start of its log does, so a reaction set logged before it
 * goes even when its message was edited since (a page from here, which starts at the cutoff, would never hold it).
 * Only in rooms whose positions read as times, so a server counting from 1 loses nothing: by its sync, or for a
 * room without one (rebuilt, and not settled since, its memberships left), by the newest record it has. Resolves
 * with the version it moved from and to, when it dropped anything.
 */
export async function pruneHistory(db: IDBDatabase, cutoff: number): Promise<{ from: number; to: number } | undefined> {
	const transaction = db.transaction(['meta', 'rooms', 'records'], 'readwrite', { durability: 'relaxed' });
	const finished = committed(transaction);
	const records = transaction.objectStore('records');
	const rooms = await done(transaction.objectStore('rooms').getAll()) as RoomRow[];
	// Every room's at once, not one after another: each request waits its turn on a busy page, as one loading does,
	// and the transaction holds up every other read and write of what is kept until it is done.
	const roomRows = transaction.objectStore('rooms');
	const counts = rooms.map(async (row) => {
		const { room, sync } = row;
		if (sync ? !timeLike(sync) : !timeLikeLog(await newestLog(records, room))) return 0;
		const range = roomRange(room, cutoff);
		const counted = done(records.count(range));
		records.delete(range);
		// History only this device keeps starts no lower than the cutoff now, and none is left once that reaches the floor.
		if (row.localFrom !== undefined && Number(row.localFrom) < cutoff) {
			const { localFrom: _gone, ...rest } = row;
			roomRows.put(sync?.floor !== undefined && cutoff < Number(sync.floor) ? { ...rest, localFrom: String(cutoff) } : rest);
		}
		return counted;
	});
	const pruned = (await Promise.all(counts)).some((count) => count > 0);
	// A new version, so another tab paging what it restored from here knows it changed.
	const meta = transaction.objectStore('meta');
	const row = pruned ? await done(meta.get(META)) as MetaRow | undefined : undefined;
	if (row) meta.put({ ...row, version: row.version + 1 }, META);
	await finished;
	return row && { from: row.version, to: row.version + 1 };
}

/** The `log_id` of the newest record kept of `room`, if any. */
function newestLog(records: IDBObjectStore, room: string): Promise<string | undefined> {
	return new Promise((resolve, reject) => {
		const request = records.openKeyCursor(roomRange(room), 'prev');
		request.onsuccess = () => resolve(request.result ? String((request.result.key as [string, number])[1]) : undefined);
		request.onerror = () => reject(request.error);
	});
}

/** What `writeHistory` throws when it would write over what is kept and nothing is: another tab forgot it. */
export class HistoryGone extends Error {
	constructor() {
		super('What was kept on this device was removed');
		this.name = 'HistoryGone';
	}
}

/** How many rows one read of a scan takes: enough that a scan is few reads, few enough that each is quick. */
const SCAN_BATCH = 500;

/**
 * Calls `visit` with every message kept (its latest snapshot), room by room, a batch of rows a read: what a search
 * of this device looks through. `stop` ends it early, between batches.
 */
export async function scanMessages(db: IDBDatabase, visit: (message: MessageRecord) => void, stop: () => boolean = () => false): Promise<void> {
	const read = (range?: IDBKeyRange) => done(db.transaction('records').objectStore('records').getAll(range, SCAN_BATCH)) as Promise<RecordRow[]>;
	let reading: Promise<RecordRow[]> | undefined = read();
	while (reading) {
		const rows: RecordRow[] = await reading;
		// The next batch is read while this one is looked through, rather than after: the scan waits on each read
		// about as long as it takes to look through one.
		const last = rows.at(-1);
		reading = rows.length < SCAN_BATCH || !last ? undefined : read(IDBKeyRange.lowerBound([last.room, last.log, last.kind, last.id], true));
		for (const row of rows) if (row.kind === 'm') visit(row.value as MessageRecord);
		if (reading && stop()) {
			// Ended early: the read under way is of no use, nor is how it ends.
			reading.catch(() => undefined);
			return;
		}
	}
}

/**
 * The kept snapshot of each of `ids` that is kept, by `message_id`, in one transaction: by the `key` index, without
 * reading any room's log. A message moved between rooms may be kept in each; the latest snapshot is the one.
 */
export async function findMessages(db: IDBDatabase, ids: readonly string[]): Promise<Map<string, MessageRecord>> {
	const index = db.transaction('records').objectStore('records').index('key');
	const found = new Map<string, MessageRecord>();
	await Promise.all(ids.map(async (id) => {
		const rows = await done(index.getAll(IDBKeyRange.only(['m', id]))) as RecordRow[];
		let latest: RecordRow | undefined;
		for (const row of rows) if (!latest || row.log > latest.log) latest = row;
		if (latest) found.set(id, latest.value as MessageRecord);
	}));
	return found;
}

/** The earliest time a `log_id` reads as: before it, a server counts its positions some other way. */
const EARLIEST_TIME = Date.UTC(2000, 0, 1);

/** A room whose positions read as times (epoch milliseconds), so that a retention in days applies to it. */
export function timeLike(sync: RoomSync | undefined): boolean {
	return timeLikeLog(sync?.checkpoint ?? sync?.loadCheckpoint ?? sync?.latestLogId);
}

/** A `log_id` that reads as a time (epoch milliseconds). */
export function timeLikeLog(log: string | undefined): boolean {
	const position = Number(log);
	return Number.isSafeInteger(position) && position >= EARLIEST_TIME;
}
