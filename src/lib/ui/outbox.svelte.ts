/**
 * Does what each room's queue holds (`PaneDrafts.queue`) once the connection is ready: messages, reactions, edits,
 * deletes and people added, in the order they were taken, one at a time, so they land in that order. An action that
 * goes once keeps its request's `id` (and a message the link previews it went with): lost with the connection again,
 * it goes again as the same request, which a server that has it already answers without doing it twice (§1.2). One
 * the server refuses stays in the queue, marked so (`failed`), for Retry or Discard, and those after it go on. One held
 * back (`holds`) goes again by itself: after a server error, waiting longer each time (`INTERNAL_AGAIN_MS`, doubling
 * to `INTERNAL_AGAIN_MAX_MS`), or after a request not answered in time on a connection still up, holding back only its
 * own room's queue; or after a wait the server asked for (`retry_after`), which holds back every room's, as the server
 * would refuse them too. `outcomeOf` (`outcome.ts`) says which. Everything you send goes this way, connected or not, so
 * what is still to land is the queue.
 */
import { makeRequestId } from '$lib/protocol/client-internals';
import type { Embed } from '$lib/protocol/types';
import { outcomeOf } from './outcome';
import type { QueuedAction, QueuedMessage } from './storage';

export { lostWithConnection } from './outcome';

/** How long a queued action the server didn't answer in time waits before it goes again, connected still. */
export const TIMED_OUT_AGAIN_MS = 5_000;

/** How long a queued action the server failed on (an internal error, -32603) first waits before it goes again. */
export const INTERNAL_AGAIN_MS = 5_000;
/** The longest it waits, doubling each time it fails so. */
export const INTERNAL_AGAIN_MAX_MS = 300_000;

/**
 * Why a queue is held back, and until when: the action `id` goes again at `until` by itself. `rateLimited`: the
 * server asked for the wait, so it holds back every room's queue, and going sooner is refused again; otherwise it holds
 * back only its own, and may go now (Retry now).
 */
export type Hold = { id: string; until: number; why: string; rateLimited: boolean };

/** The server refused part of a queued action: `left` is what's still to do, for Retry. */
export class QueueRefusal extends Error {
	constructor(message: string, readonly left: QueuedAction) {
		super(message);
		this.name = 'QueueRefusal';
	}
}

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
	 * Where `key`'s `action` goes: its room (`room`), here now; `elsewhere`, another server's, which waits for it; or
	 * `gone`, a room of this server no longer listed (left, or removed).
	 */
	placeOf(key: string, action: QueuedAction): { room: string } | 'elsewhere' | 'gone';
	/**
	 * The link previews a message would go with, as they'd be sent online: once they've had a moment to arrive. Given at
	 * once when none is on its way, so the message goes in the same task as it was queued (before the composer's typing
	 * stops, which it ends by itself).
	 */
	previews(message: QueuedMessage): Embed[] | Promise<Embed[]>;
	/** Does `action` in `roomId`, as request `action.id`: settles once the server has answered, with its result. */
	send(roomId: string, action: QueuedAction): Promise<unknown>;
	/** `action` went, answered with `result`, and is off the queue: what's waiting for it to land may follow it. */
	sent?(key: string, action: QueuedAction, result: unknown): void;
}

/** How `#send` ends: go on to the next (`next`), stop this room's queue for now (`room`), or stop them all (`all`). */
type Then = 'next' | 'room' | 'all';

export class Outbox {
	/** How many queued actions have gone this visit: what "Back online" counts. */
	sentCount = $state(0);
	/** The queued action going now, by `id`: it can't be taken back meanwhile. */
	sending = $state<string | undefined>();
	/** What holds each room's queue back now, by key: the action that goes again once it's over. A rate limit holds them all. */
	holds = $state.raw<ReadonlyMap<string, Hold>>(new Map());
	#running = false;
	#again = false;
	readonly #timers = new Map<string, ReturnType<typeof setTimeout>>();
	/** How long each action the server failed on waits next time, by `id`. */
	readonly #backoff = new Map<string, number>();

	constructor(private readonly host: OutboxHost) {}

	/** Does what is queued, if connected: called as the connection becomes ready, and as actions are queued. */
	flush(): void {
		if (this.#running) {
			this.#again = true;
			return;
		}
		if (!this.host.ready() || this.#rateLimited()) return;
		this.#running = true;
		void this.#run().finally(() => {
			this.#running = false;
			this.sending = undefined;
			if (this.#again) {
				this.#again = false;
				this.flush();
			}
		});
	}

	/** A refused action goes again, as a new request (its params may differ now): Retry in the queue. */
	retry(key: string, id: string): void {
		const action = this.host.queuedIn(key).find((each) => each.id === id);
		if (!action?.failed) return;
		const { failed: _failed, ...rest } = action;
		const again = { ...rest, id: makeRequestId(action.kind === 'reactions' ? 'reactions' : 'message') } as QueuedAction;
		if ('sent' in again) delete again.sent;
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

	/** Whether the server asked every room's queue to wait. */
	#rateLimited(): boolean {
		for (const hold of this.holds.values()) if (hold.rateLimited) return true;
		return false;
	}

	/** Holds `key`'s queue (every room's, if `rateLimited`) until `at`, saying why, then goes on. */
	#waitUntil(key: string, id: string, at: number, why: string, rateLimited = false): Then {
		this.#endWait(key);
		this.holds = new Map([...this.holds, [key, { id, until: at, why, rateLimited }]]);
		this.#timers.set(key, setTimeout(() => {
			this.#endWait(key);
			this.flush();
		}, Math.max(0, at - Date.now())));
		return rateLimited ? 'all' : 'room';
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

	async #run(): Promise<void> {
		for (const key of [...this.host.queuedKeys()]) {
			if (this.holds.has(key)) continue;
			while (this.host.ready()) {
				const action = this.host.queuedIn(key).find((each) => each.failed === undefined);
				if (!action) break;
				const place = this.host.placeOf(key, action);
				if (place === 'elsewhere') break;
				const then = await this.#send(key, place === 'gone' ? undefined : place.room, action);
				if (then === 'all') return;
				if (then === 'room') break;
			}
			if (!this.host.ready()) return;
		}
	}

	/** Sends one; says whether to go on. */
	async #send(key: string, roomId: string | undefined, action: QueuedAction): Promise<Then> {
		if (roomId === undefined) {
			this.host.replaceQueued(key, { ...action, failed: 'That room is no longer here' });
			return 'next';
		}
		this.sending = action.id;
		let sending = action;
		if (action.kind === 'message' && !action.sent) {
			const previews = this.host.previews(action);
			const embeds = Array.isArray(previews) ? previews : await previews;
			// Taken back meanwhile (Edit, Discard): nothing to send.
			if (!this.host.queuedIn(key).some((each) => each.id === action.id)) return 'next';
			if (!this.host.ready()) return 'all';
			sending = { ...action, sent: { embeds } };
			// From here it is this request, whatever happens to the connection.
			this.host.replaceQueued(key, sending);
		} else if (action.kind !== 'message' && action.kind !== 'members' && !action.sent) {
			sending = { ...action, sent: true };
			this.host.replaceQueued(key, sending);
		}
		let result: unknown;
		try {
			result = await this.host.send(roomId, sending);
		} catch (cause) {
			const outcome = outcomeOf(cause, this.host.ready());
			switch (outcome.kind) {
				case 'timeout':
					// Unanswered on a connection still up: it goes again as the same request in a moment, as it would once back.
					return this.#waitUntil(key, action.id, Date.now() + TIMED_OUT_AGAIN_MS, 'The server didn’t answer in time');
				case 'lost':
					// Gone with the connection (Disconnect's too): it goes again as the same request once connected.
					return 'all';
				case 'rate':
					return this.#waitUntil(key, action.id, outcome.until, 'The server asked to wait', true);
				case 'internal': {
					// The server failed on it, not refused it: it goes again by itself, as the same request, waiting longer each time.
					const wait = this.#backoff.get(action.id) ?? INTERNAL_AGAIN_MS;
					this.#backoff.set(action.id, Math.min(wait * 2, INTERNAL_AGAIN_MAX_MS));
					return this.#waitUntil(key, action.id, Date.now() + wait, outcome.why);
				}
				case 'refused':
					this.#backoff.delete(action.id);
					this.host.replaceQueued(key, { ...(cause instanceof QueueRefusal ? cause.left : sending), failed: outcome.why }, action.id);
					return 'next';
			}
		}
		this.#backoff.delete(action.id);
		const gone = this.host.unqueue(key, action.id);
		this.sentCount += 1;
		this.host.sent?.(key, gone ?? sending, result);
		return 'next';
	}
}
