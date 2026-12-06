/**
 * Sends the messages queued while the connection was down (`PaneDrafts.queue`), once it's back: each room's in the
 * order they were written, one at a time, so they post in that order. A message that goes once keeps its request's
 * `id` and params (`QueuedMessage.sent`): lost with the connection again, it goes again as the same request, which a
 * server that has it already answers without posting it twice (§1.2). One the server refuses comes off the queue and
 * back to its room's message box; one held back by a wait (`retry_after`) goes once the wait is over.
 */
import { ConnectionLost, type OperationHandle } from '$lib/protocol/client';
import { RequestTimeout } from '$lib/protocol/client-internals';
import { RateLimitError } from '$lib/protocol/client-types';
import type { Embed } from '$lib/protocol/types';
import type { QueuedMessage } from './storage';

/** The connection went before the request was answered: it may go again as the same request. */
export function lostWithConnection(cause: unknown): boolean {
	return cause instanceof ConnectionLost || cause instanceof RequestTimeout;
}

/** What the outbox sends with, and where its queue is. */
export interface OutboxHost {
	/** The keys with messages queued, and each key's, oldest first (`PaneDrafts`). */
	queuedKeys(): readonly string[];
	queuedIn(key: string): readonly QueuedMessage[];
	replaceQueued(key: string, message: QueuedMessage): void;
	unqueue(key: string, id: string): QueuedMessage | undefined;
	/** Whether the connection is ready to send on now. */
	ready(): boolean;
	/**
	 * Where `key`'s messages go: its room (`room`), here now; `elsewhere`, another server's, which waits for it; or
	 * `gone`, a room of this server no longer listed (left, or removed).
	 */
	placeOf(key: string): { room: string } | 'elsewhere' | 'gone';
	/** The link previews a message would go with, as they'd be sent online: once they've had a moment to arrive. */
	previews(message: QueuedMessage): Promise<Embed[]>;
	/** Sends `message` to `roomId` as request `message.id`, with `embeds`. */
	send(roomId: string, message: QueuedMessage, embeds: Embed[]): OperationHandle;
	/** `message` couldn't be sent to `key`'s room (refused, or the room is gone): it's off the queue; give it back. */
	refused(key: string, message: QueuedMessage, cause: unknown): void;
}

export class Outbox {
	/** How many queued messages have gone this visit: what "Back online" counts. */
	sentCount = $state(0);
	/** The queued message going now, by `id`: it can't be taken back to edit meanwhile. */
	sending = $state<string | undefined>();
	#running = false;
	#again = false;
	#waitTimer: ReturnType<typeof setTimeout> | undefined;

	constructor(private readonly host: OutboxHost) {}

	/** Sends what is queued, if connected: called as the connection becomes ready, and as messages are queued. */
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

	dispose(): void {
		clearTimeout(this.#waitTimer);
		this.#waitTimer = undefined;
	}

	async #run(): Promise<void> {
		for (const key of [...this.host.queuedKeys()]) {
			while (this.host.ready()) {
				const message = this.host.queuedIn(key)[0];
				const place = this.host.placeOf(key);
				if (!message || place === 'elsewhere') break;
				if (!(await this.#send(key, place === 'gone' ? undefined : place.room, message))) return;
			}
		}
	}

	/** Sends one; returns whether to go on to the next. */
	async #send(key: string, roomId: string | undefined, message: QueuedMessage): Promise<boolean> {
		if (roomId === undefined) {
			this.host.unqueue(key, message.id);
			this.host.refused(key, message, new Error('That room is no longer here'));
			return true;
		}
		this.sending = message.id;
		let sending = message;
		if (!message.sent) {
			const embeds = await this.host.previews(message);
			// Taken back meanwhile (Edit, Discard): nothing to send.
			if (!this.host.queuedIn(key).some((each) => each.id === message.id)) return true;
			if (!this.host.ready()) return false;
			sending = { ...message, sent: { embeds } };
			// From here it is this request, whatever happens to the connection.
			this.host.replaceQueued(key, sending);
		}
		try {
			await this.host.send(roomId, sending, sending.sent!.embeds).promise;
		} catch (cause) {
			if (lostWithConnection(cause)) return false;
			if (cause instanceof RateLimitError) {
				this.#waitTimer = setTimeout(() => {
					this.#waitTimer = undefined;
					this.flush();
				}, Math.max(0, cause.retryAt - Date.now()));
				return false;
			}
			this.host.unqueue(key, message.id);
			this.host.refused(key, sending, cause);
			return true;
		}
		this.host.unqueue(key, message.id);
		this.sentCount += 1;
		return true;
	}
}
