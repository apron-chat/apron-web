/**
 * Loads older history from the server, one job at a time, for as long as it takes, with its progress shown and a
 * way to stop it (the page's job bar): to find a message from further back than a room has loaded (a reply's quote,
 * a link), and to show it there.
 *
 * Where this device keeps the session's history (`HistoryKeeper.keptFloor`), it fills that first: pages come from the
 * server straight into what is kept (`addOlder`), without the client installing them, so nothing redraws however far
 * it goes, and quotes and search find what it brought at once. Then, to show a message, the room pages back to it
 * from the device, which is quick. Without kept history (a guest, keeping off), or in a room not kept, pages go into
 * the client as reading back's do. Never below the retention: a page from before it would be dropped at the next
 * prune, and the job says so instead.
 *
 * How many messages it will take is a guess (`estimate`): a `message_id` is the `log_id` it was created at (§2), and
 * on servers whose `log_id`s are times, the room's pace over what is loaded says how many lie between.
 */
import type { ChatClient, RoomSnapshot } from '$lib/protocol/client';
import { compareLogIds } from '$lib/protocol/reducer';
import type { MessageRecord } from '$lib/protocol/types';
import type { HistoryKeeper } from '$lib/history/history-keeper';
import { timeLikeLog } from '$lib/history/history-db';
import { messageOf } from './task.svelte';

/** Entries a page asks for: few large pages reach far back sooner than many small ones, each a request and a write. */
export const BACKFILL_PAGE = 200;

/** Why a job failed, when nothing says more. */
export const FAILED = 'The server didn’t send it.';

/**
 * What a job under way says: how far it has got, of about how many (the job bar's, and Search's while it loads). Before
 * it has either, no count: "0 messages" would read as none to find.
 */
export function loadingNote(job: Pick<BackfillJob, 'loaded' | 'estimate'>): string {
	const count = (n: number) => n.toLocaleString();
	if (!job.loaded && job.estimate === undefined) return 'Loading history from server…';
	return `Loading history from server: ${count(job.loaded)}${job.estimate !== undefined ? ` of ~${count(job.estimate)}` : ''} messages`;
}

/** What a job reads of the page, as it changes. */
export interface BackfillHost {
	readonly client: Pick<ChatClient, 'url' | 'fetchOlder' | 'loadOlder'> | undefined;
	/** The keeper of this session's history, while it keeps one. */
	readonly keeper: Pick<HistoryKeeper, 'keptFloor' | 'addOlder' | 'retentionCutoff'> | undefined;
	room(id: string): RoomSnapshot | undefined;
	/** The message as this device keeps it, if it does. */
	kept(messageId: string): Promise<MessageRecord | undefined>;
}

/**
 * What to load: in `rooms`, in order, back to message `message`, and then, with `show`, into the room it is in. Or,
 * without a message, `entries` more of them, as far as their history goes (Search's Load More from Server).
 */
export interface BackfillAsk {
	rooms: readonly string[];
	message?: string;
	entries?: number;
	show?: boolean;
	/** Goes on only while this holds: the reader still where they asked from. Otherwise it stops, as if cancelled. */
	still?: () => boolean;
	/** Without the job bar: for a job of a page or so. */
	quiet?: boolean;
}

/**
 * How it ended: `found` (loaded, and in `room`, shown there with `show`), `absent` (each room is loaded back past
 * where it would be, or to its start), `retention` (it is older than what is kept), `cancelled`, `failed`.
 */
export type BackfillEnd =
	| { end: 'found'; room: string; record?: MessageRecord }
	/**
	 * `entries` loaded, or all there is: `exhausted` names the rooms with nothing older left, `retention` those kept
	 * back to the retention, whose older history the server has but this doesn't load.
	 */
	| { end: 'loaded'; exhausted: string[]; retention: string[] }
	/** Why it failed, as the job bar says it. */
	| { end: 'failed'; error: string }
	| { end: 'absent' | 'retention' | 'cancelled' };

/** The job under way, for the bar; or how the last one ended, while that needs saying. */
export interface BackfillJob {
	state: 'loading' | 'retention' | 'failed';
	/** Messages loaded so far. */
	loaded: number;
	/** About how many it will take in all, when that can be guessed. */
	estimate?: number;
	/** Why it failed. */
	error?: string;
	/** Days kept, for the retention's note. */
	days?: number;
}

export class Backfill {
	job = $state.raw<BackfillJob | undefined>();
	/** The message the job under way loads, for what reads it to say so (a quote's "Loading…"). */
	message = $state<string | undefined>();
	#host: BackfillHost;
	/** The job under way: `done` is set as it starts, so one asking for the same message joins it. */
	#run: { message: string; done?: Promise<BackfillEnd>; stop: () => void; quiet: boolean } | undefined;

	constructor(host: BackfillHost) {
		this.#host = host;
	}

	/** Whether a job is loading `message` now. */
	loading(message: string): boolean {
		return this.message === message;
	}

	/** Whether any job is under way. */
	get busy(): boolean {
		return this.#run !== undefined;
	}

	/**
	 * Starts a job, or joins the one loading the same message. One at a time: another under way stops first, unless
	 * this one is `quiet`, which then doesn't start (`cancelled`) rather than stop what someone asked for.
	 */
	run(ask: BackfillAsk): Promise<BackfillEnd> {
		// Loaded already: nothing to load, and nothing to wait for (its code isn't fetched for it).
		const message = ask.message;
		const there = message === undefined ? undefined : ask.rooms.find((room) => this.#host.room(room)?.timeline.events[message]);
		if (there !== undefined) return Promise.resolve({ end: 'found', room: there });
		const current = this.#run;
		const key = message ?? `load ${ask.rooms.join(' ')}`;
		if (current?.message === key && current.done) {
			// Asked for again, in so many words: it shows now.
			if (!ask.quiet && current.quiet) current.quiet = false;
			return current.done;
		}
		if (current && ask.quiet) return Promise.resolve({ end: 'cancelled' });
		current?.stop();
		let stopped = false;
		const run: { message: string; done?: Promise<BackfillEnd>; stop: () => void; quiet: boolean } = { message: key, quiet: Boolean(ask.quiet), stop: () => (stopped = true) };
		// Stops as if cancelled once the client is on another server: a room of the same id there is another room.
		const server = this.#host.client?.url;
		const going = () => !stopped && this.#run === run && this.#host.client?.url === server && (ask.still?.() ?? true);
		// Current before it starts: it asks `going` at once.
		this.#run = run;
		this.message = message;
		if (!run.quiet) this.job = { state: 'loading', loaded: 0 };
		// What loads is its own chunk, fetched as the first job starts: not loaded with the app for what few need.
		const done = import('./backfill-load').then(({ loadBack }) => loadBack(this.#host, ask, run, going, (job) => (this.job = job))).catch((cause: unknown): BackfillEnd => ({ end: 'failed', error: messageOf(cause, FAILED) })).then((ended) => {
			if (this.#run === run) {
				this.#run = undefined;
				this.message = undefined;
				const days = this.#days();
				this.job = run.quiet ? undefined
					: ended.end === 'retention' ? { state: 'retention', loaded: 0, ...(days !== undefined ? { days } : {}) }
					: ended.end === 'failed' ? { state: 'failed', loaded: 0, error: ended.error }
					: undefined;
			}
			return ended;
		});
		run.done = done;
		return done;
	}

	/** Stops the job under way; what it loaded stays. */
	cancel(): void {
		const run = this.#run;
		if (!run) return;
		run.stop();
		this.#run = undefined;
		this.message = undefined;
		this.job = undefined;
	}

	/** Puts away how the last job ended. */
	dismiss(): void {
		if (!this.#run) this.job = undefined;
	}

	#days(): number | undefined {
		const cutoff = this.#host.keeper?.retentionCutoff();
		return cutoff === undefined ? undefined : Math.round((Date.now() - cutoff) / 86_400_000);
	}
}

/**
 * Whether loading back in `room` can still reach the record logged at `logId` (a message's creation, §2): it has
 * older records, and what it has loaded starts after it.
 */
export function reachesBefore(room: RoomSnapshot | undefined, logId: string): boolean {
	return Boolean(room?.olderAvailable && (room.olderBefore === undefined || compareLogIds(room.olderBefore, logId) > 0));
}

/**
 * About how many messages lie between what `room` has loaded and message `target`, by the room's pace over what it
 * has loaded: undefined where that can't be told.
 */
export function estimateBack(room: RoomSnapshot | undefined, target: string): number | undefined {
	if (!room?.olderAvailable || room.olderBefore === undefined) return undefined;
	return new Pace(room, room.olderBefore).left(room.olderBefore, target, 0);
}

/**
 * The room's pace, for guessing how many messages lie between where loading has reached and a message: messages per
 * unit of `log_id`, from what the room had loaded when the job began, then from what the job itself loaded. On a
 * server whose `log_id`s count records rather than time, the gap in positions itself (an upper bound).
 */
export class Pace {
	#rate: number | undefined;
	#start: number | undefined;
	#count = 0;

	constructor(room: RoomSnapshot | undefined, from: string | undefined) {
		const order = room?.timeline.order ?? [];
		const low = Number(room?.olderBefore ?? order[0]);
		const high = Number(room?.latestLogId ?? order.at(-1));
		if (order.length > 1 && high > low) this.#rate = order.length / (high - low);
		this.#start = from !== undefined ? Number(from) : room?.olderBefore !== undefined ? Number(room.olderBefore) : undefined;
	}

	went(from: string | undefined, count: number): void {
		this.#count += count;
		if (from === undefined || this.#start === undefined) return;
		const span = this.#start - Number(from);
		if (span > 0 && this.#count > 0) this.#rate = this.#count / span;
	}

	/** About how many in all, `loaded` of them so far, with loading at `from` and the message at `target`. */
	left(from: string | undefined, target: string, loaded: number): number | undefined {
		if (from === undefined) return undefined;
		const gap = Number(from) - Number(target);
		if (!(gap > 0)) return loaded;
		if (!timeLikeLog(from)) return loaded + gap;
		return this.#rate === undefined ? undefined : Math.round(loaded + this.#rate * gap);
	}
}
