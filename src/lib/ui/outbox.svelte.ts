/**
 * Does what each room's queue holds (`PaneDrafts.queue`) once the connection is ready: messages, reactions, edits,
 * deletes and people added. Each room's go in the order they were taken, one at a time, so they land in that order;
 * rooms go side by side, so one waiting (for its link previews, or its answer) holds up no other. An action that goes
 * once keeps its request's `id` (and a message the link previews it went with): lost with the connection again, it goes
 * again as the same request, which a server that has it already answers without doing it twice (§1.2). One the server
 * refuses stays in the queue, marked so (`failed`), for Retry, Edit or Discard, and those after it go on. One held back
 * (`holds`) goes again by itself, as the same request: after a server error, waiting longer each time
 * (`INTERNAL_AGAIN_MS`, doubling), or after a request not answered in time on a connection still up
 * (`TIMED_OUT_AGAIN_MS`), holding back only its own room's queue, until it has gone `AGAIN_TRIES` times: then it waits
 * for you, as refused, since it may never go; or after a wait the server asked for (`retry_after`), which holds back
 * every room's, as the server would refuse them too. `outcomeOf` (`outcome.ts`) says which. Everything you send goes
 * this way, connected or not, so what is still to land is the queue.
 */
import { makeRequestId } from '$lib/protocol/client-internals';
import type { Embed } from '$lib/protocol/types';
import { outcomeOf } from './outcome';
import type { QueuedAction, QueuedMessage } from './storage';


/** How long a queued action the server didn't answer in time waits before it goes again, connected still. */
export const TIMED_OUT_AGAIN_MS = 5_000;

/** How long a queued action the server failed on (an internal error, -32603) first waits before it goes again, doubling. */
export const INTERNAL_AGAIN_MS = 5_000;

/**
 * How many times an action goes, failed on or unanswered, before it waits for you (red): about a minute of a server
 * error, or two of no answer. It may have gone through (`sent` kept), which its menu says.
 */
export const AGAIN_TRIES = 5;

/**
 * Why a queue is held back, and until when: the action `id` goes again at `until` by itself. `rateLimited`: the
 * server asked for the wait, so it holds back every room's queue (but one on uploads, only its own: `ownRoom`), and
 * going sooner is refused again; otherwise it holds back only its own, and may go now (Retry now).
 */
export type Hold = { id: string; until: number; why: string; rateLimited: boolean; ownRoom?: true };

/** What the outbox sends with, and where its queue is. */
export interface OutboxHost {
	/** The keys with actions queued, and each key's, oldest first (`PaneDrafts`). */
	queuedKeys(): readonly string[];
	queuedIn(key: string): readonly QueuedAction[];
	/** Puts `action` in the place of the one with `id` (its own, unless it goes again as a new request). */
	replaceQueued(key: string, action: QueuedAction, id?: string): void;
	unqueue(key: string, id: string): QueuedAction | undefined;
	/** Whether the connection is ready to send on now. */
	ready(): boolean;
	/**
	 * Where `key`'s `action` goes: its room (`room`), here now; `later`, not now (another server's, which waits for it,
	 * or a room not ready for it yet), when the queue goes again; or `gone`, a room of this server no longer listed
	 * (left, or removed).
	 */
	placeOf(key: string, action: QueuedAction): { room: string } | 'later' | 'gone';
	/**
	 * The link previews a message would go with, as they'd be sent online: once they've had a moment to arrive. Given at
	 * once when none is on its way, so the message goes in the same task as it was queued (before the composer's typing
	 * stops, which it ends by itself).
	 */
	previews(message: QueuedMessage): Embed[] | Promise<Embed[]>;
	/** `roomId`'s newest message now, if any: where its timeline was as a message first went. */
	newest(roomId: string): string | undefined;
	/** Does `action` in `roomId`, as request `action.id`: settles once the server has answered, with its result. */
	send(roomId: string, action: QueuedAction, key: string): Promise<unknown>;
	/** `action` went, answered with `result`, and is off the queue. */
	sent?(key: string, action: QueuedAction, result: unknown): void;
}

const NO_IDS: ReadonlySet<string> = new Set();

/** `set` with `id` in it or out of it, as a new set. */
function toggled(set: ReadonlySet<string>, id: string, has: boolean): ReadonlySet<string> {
	if (set.has(id) === has) return set;
	const next = new Set(set);
	if (has) next.add(id);
	else next.delete(id);
	return next.size ? next : NO_IDS;
}

export class Outbox {
	/** The queued actions going now, one per room at most, by `id`: one gone as its request can't be taken back meanwhile. */
	sending = $state.raw<ReadonlySet<string>>(NO_IDS);
	/** What holds each room's queue back now, by key: the action that goes again once it's over. A rate limit holds them all. */
	holds = $state.raw<ReadonlyMap<string, Hold>>(new Map());
	/** The keys whose queue is going now; and those asked to go again once it's done, something queued meanwhile. */
	readonly #running = new Set<string>();
	readonly #again = new Set<string>();
	readonly #timers = new Map<string, ReturnType<typeof setTimeout>>();
	/** How many times each action has gone, failed on or unanswered, by `id`. */
	readonly #tries = new Map<string, number>();

	constructor(private readonly host: OutboxHost) {}

	/** Does what is queued, if connected: called as the connection becomes ready, and as actions are queued. */
	flush(): void {
		if (!this.host.ready() || this.#rateLimited()) return;
		for (const key of [...this.host.queuedKeys()]) this.#start(key);
	}

	/** `key`'s queue goes, unless it's going (then it goes on once done) or held back. */
	#start(key: string): void {
		if (this.#running.has(key)) {
			this.#again.add(key);
			return;
		}
		if (this.holds.has(key)) return;
		this.#running.add(key);
		void this.#run(key).finally(() => {
			this.#running.delete(key);
			if (this.#again.delete(key) && this.host.ready() && !this.#rateLimited()) this.#start(key);
		});
	}

	/**
	 * A failed action goes again (Retry in the queue): refused, as a new request (its params may differ now); tried until
	 * it gave up, when it may have gone through, as the same request, which the server doesn't do twice (§1.2).
	 */
	retry(key: string, id: string): void {
		const action = this.host.queuedIn(key).find((each) => each.id === id);
		if (!action?.failed) return;
		const { failed: _failed, ...rest } = action;
		const unsure = 'sent' in rest && rest.sent !== undefined;
		const again = (unsure ? rest : { ...rest, id: makeRequestId(action.kind === 'reactions' ? 'reactions' : 'message') }) as QueuedAction;
		if (!unsure && 'sent' in again) delete again.sent;
		// A message's files that didn't upload get their tries again (REATTACH_TRIES).
		if (again.kind === 'message' && again.posted?.reattached !== undefined) {
			const { reattached: _reattached, ...posted } = again.posted;
			again.posted = posted;
		}
		// In its place, so it goes before what was queued since.
		this.host.replaceQueued(key, again, id);
		this.flush();
	}

	/** What's held back in `key`'s queue goes now, rather than at the end of its wait: not a wait the server asked for. */
	retryNow(key: string): void {
		const hold = this.holds.get(key);
		if (!hold || hold.rateLimited) return;
		this.#endWait(key);
		this.flush();
	}

	/**
	 * Action `id` was taken out of `key`'s queue (Edit, Discard): a wait it held the room's queue for is over, unless the
	 * server asked for it, which holds every room's whatever is queued.
	 */
	taken(key: string, id: string): void {
		this.#tries.delete(id);
		const hold = this.holds.get(key);
		if (hold?.id !== id || hold.rateLimited) return;
		this.#endWait(key);
		this.flush();
	}

	/** Whether the server asked every room's queue to wait. */
	#rateLimited(): boolean {
		for (const hold of this.holds.values()) if (hold.rateLimited && !hold.ownRoom) return true;
		return false;
	}

	/** Holds `key`'s queue (every room's, if `rateLimited` and not `ownRoom`) until `at`, saying why, then goes on. */
	#waitUntil(key: string, id: string, at: number, why: string, rateLimited = false, ownRoom = false): false {
		this.#endWait(key);
		this.holds = new Map([...this.holds, [key, { id, until: at, why, rateLimited, ...(ownRoom ? { ownRoom: true as const } : {}) }]]);
		this.#timers.set(key, setTimeout(() => {
			this.#endWait(key);
			this.flush();
		}, Math.max(0, at - Date.now())));
		return false;
	}

	#endWait(key: string): void {
		clearTimeout(this.#timers.get(key));
		this.#timers.delete(key);
		if (!this.holds.has(key)) return;
		const holds = new Map(this.holds);
		holds.delete(key);
		this.holds = holds;
	}

	dispose(): void {
		for (const key of [...this.#timers.keys()]) this.#endWait(key);
	}

	/** Sends `key`'s queue, oldest first, while connected and not held back. */
	async #run(key: string): Promise<void> {
		while (this.host.ready() && !this.#rateLimited() && !this.holds.has(key)) {
			const action = this.host.queuedIn(key).find((each) => each.failed === undefined);
			if (!action) return;
			const place = this.host.placeOf(key, action);
			if (place === 'later') return;
			if (!(await this.#send(key, place === 'gone' ? undefined : place.room, action))) return;
		}
	}

	/** Sends one; says whether this room's queue goes on. */
	async #send(key: string, roomId: string | undefined, action: QueuedAction): Promise<boolean> {
		if (roomId === undefined) {
			this.host.replaceQueued(key, { ...action, failed: 'That room is no longer here' });
			return true;
		}
		this.sending = toggled(this.sending, action.id, true);
		try {
			return await this.#go(key, roomId, action);
		} finally {
			this.sending = toggled(this.sending, action.id, false);
		}
	}

	async #go(key: string, roomId: string, action: QueuedAction): Promise<boolean> {
		let sending = action;
		if (action.kind === 'message' && !action.sent) {
			const previews = this.host.previews(action);
			const embeds = Array.isArray(previews) ? previews : await previews;
			// Taken back meanwhile (Edit, Discard): nothing to send.
			if (!this.host.queuedIn(key).some((each) => each.id === action.id)) return true;
			if (!this.host.ready()) return false;
			sending = { ...action, sent: { embeds, since: this.host.newest(roomId) ?? '0' } };
			// From here it is this request, whatever happens to the connection.
			this.host.replaceQueued(key, sending);
		} else if (action.kind !== 'message' && !action.sent) {
			sending = { ...action, sent: true };
			this.host.replaceQueued(key, sending);
		}
		let result: unknown;
		try {
			result = await this.host.send(roomId, sending, key);
		} catch (cause) {
			const outcome = outcomeOf(cause, this.host.ready());
			if (outcome.kind === 'lost') return false;
			if (outcome.kind === 'rate') return this.#waitUntil(key, action.id, outcome.until, 'Rate limited', true, !outcome.everyRoom);
			// As it is now: going, it may have noted where it got to (a message's files, `posted`).
			const now = this.host.queuedIn(key).find((each) => each.id === action.id) ?? sending;
			if (outcome.kind === 'refused') {
				this.#tries.delete(action.id);
				// Refused, so not done: it no longer counts as gone once.
				const { sent: _sent, ...refused } = now as QueuedAction & { sent?: unknown };
				this.host.replaceQueued(key, { ...refused, failed: outcome.why } as QueuedAction, action.id);
				return true;
			}
			// Failed on, or unanswered on a connection still up: it goes again as the same request, waiting longer each time
			// the server fails, until it has gone AGAIN_TRIES times. Then it waits for you: it may have gone through.
			const tries = (this.#tries.get(action.id) ?? 0) + 1;
			if (tries >= AGAIN_TRIES) {
				this.#tries.delete(action.id);
				this.host.replaceQueued(key, { ...now, failed: outcome.kind === 'timeout' ? 'No answer' : outcome.why }, action.id);
				return true;
			}
			this.#tries.set(action.id, tries);
			return outcome.kind === 'timeout'
				? this.#waitUntil(key, action.id, Date.now() + TIMED_OUT_AGAIN_MS, 'No answer')
				: this.#waitUntil(key, action.id, Date.now() + INTERNAL_AGAIN_MS * 2 ** (tries - 1), outcome.why);
		}
		this.#tries.delete(action.id);
		const gone = this.host.unqueue(key, action.id);
		this.host.sent?.(key, gone ?? sending, result);
		return true;
	}
}
