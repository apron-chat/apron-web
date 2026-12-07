/**
 * Does what each room's queue holds (`PaneDrafts.queue`) once the connection is ready: messages, reactions, edits,
 * deletes and people added, in the order they were taken, one at a time, so they land in that order. An action that
 * goes once keeps its request's `id` (and a message the link previews it went with): lost with the connection again,
 * it goes again as the same request, which a server that has it already answers without doing it twice (§1.2). One
 * the server refuses stays in the queue, marked so (`failed`), for Retry or Discard, and those after it go on; one held
 * back by a wait (`retry_after`) goes once the wait is over.
 */
import { ConnectionLost } from '$lib/protocol/client';
import { makeRequestId, RequestTimeout } from '$lib/protocol/client-internals';
import { RateLimitError } from '$lib/protocol/client-types';
import type { Embed } from '$lib/protocol/types';
import type { QueuedAction, QueuedMessage } from './storage';

/** The connection went before the request was answered: it may go again as the same request. */
export function lostWithConnection(cause: unknown): boolean {
	return cause instanceof ConnectionLost || cause instanceof RequestTimeout;
}

/** How long a queued action the server didn't answer in time waits before it goes again, connected still. */
export const TIMED_OUT_AGAIN_MS = 5_000;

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
	/** The link previews a message would go with, as they'd be sent online: once they've had a moment to arrive. */
	previews(message: QueuedMessage): Promise<Embed[]>;
	/** Does `action` in `roomId`, as request `action.id`: settles once the server has answered. */
	send(roomId: string, action: QueuedAction): Promise<unknown>;
}

/** What the server said refusing it, short, for the queue's row. */
function refusal(cause: unknown): string {
	return cause instanceof Error && cause.message ? cause.message : 'The server refused it';
}

export class Outbox {
	/** How many queued actions have gone this visit: what "Back online" counts. */
	sentCount = $state(0);
	/** The queued action going now, by `id`: it can't be taken back meanwhile. */
	sending = $state<string | undefined>();
	#running = false;
	#again = false;
	#waitTimer: ReturnType<typeof setTimeout> | undefined;

	constructor(private readonly host: OutboxHost) {}

	/** Does what is queued, if connected: called as the connection becomes ready, and as actions are queued. */
	flush(): void {
		if (this.#running) {
			this.#again = true;
			return;
		}
		if (this.#waitTimer !== undefined || !this.host.ready()) return;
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

	/** Holds the queue until `at`, then goes on: returns false, to stop for now. */
	#waitUntil(at: number): false {
		this.#waitTimer = setTimeout(() => {
			this.#waitTimer = undefined;
			this.flush();
		}, Math.max(0, at - Date.now()));
		return false;
	}

	dispose(): void {
		clearTimeout(this.#waitTimer);
		this.#waitTimer = undefined;
	}

	async #run(): Promise<void> {
		for (const key of [...this.host.queuedKeys()]) {
			while (this.host.ready()) {
				const action = this.host.queuedIn(key).find((each) => each.failed === undefined);
				if (!action) break;
				const place = this.host.placeOf(key, action);
				if (place === 'elsewhere') break;
				if (!(await this.#send(key, place === 'gone' ? undefined : place.room, action))) return;
			}
		}
	}

	/** Sends one; returns whether to go on to the next. */
	async #send(key: string, roomId: string | undefined, action: QueuedAction): Promise<boolean> {
		if (roomId === undefined) {
			this.host.replaceQueued(key, { ...action, failed: 'That room is no longer here' });
			return true;
		}
		this.sending = action.id;
		let sending = action;
		if (action.kind === 'message' && !action.sent) {
			const embeds = await this.host.previews(action);
			// Taken back meanwhile (Edit, Discard): nothing to send.
			if (!this.host.queuedIn(key).some((each) => each.id === action.id)) return true;
			if (!this.host.ready()) return false;
			sending = { ...action, sent: { embeds } };
			// From here it is this request, whatever happens to the connection.
			this.host.replaceQueued(key, sending);
		} else if (action.kind !== 'message' && action.kind !== 'members' && !action.sent) {
			sending = { ...action, sent: true };
			this.host.replaceQueued(key, sending);
		}
		try {
			await this.host.send(roomId, sending);
		} catch (cause) {
			// Unanswered on a connection still up: it goes again as the same request in a moment, as it would once back.
			if (cause instanceof RequestTimeout && this.host.ready()) return this.#waitUntil(Date.now() + TIMED_OUT_AGAIN_MS);
			// Gone with the connection (Disconnect's too): it goes again as the same request once connected.
			if (lostWithConnection(cause) || !this.host.ready()) return false;
			if (cause instanceof RateLimitError) return this.#waitUntil(cause.retryAt);
			this.host.replaceQueued(key, { ...(cause instanceof QueueRefusal ? cause.left : sending), failed: refusal(cause) }, action.id);
			return true;
		}
		this.host.unqueue(key, action.id);
		this.sentCount += 1;
		return true;
	}
}
