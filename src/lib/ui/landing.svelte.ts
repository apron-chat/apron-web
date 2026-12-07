/**
 * The hand-off from the queue to the timeline: what the server has answered but the store doesn't show yet. A queued
 * action leaves the queue as it's answered (`Outbox.sent`), while what it did reaches the store as its own record,
 * before or after: a message once the timeline has it, an edit or a delete once the message reads so. Meanwhile it is
 * `landing`, by key, and shows as it did while it waited, for `maxMs` at most. A message whose own copy arrives first,
 * before the answer, shows once (`unclaimedTail`, which reads `since`).
 */
import type { MessageRecord } from '$lib/protocol/types';
import type { QueuedAction } from './storage';

/** How long what was answered shows as it did while it waited, at most, if the store never shows it. */
export const LANDING_MAX_MS = 10_000;

const NO_LANDING: ReadonlyMap<string, readonly QueuedAction[]> = new Map();

/** What `Landing` reads of the store: the message by `message_id`, as the server last sent it. */
export type MessageLookup = (messageId: string) => MessageRecord | undefined;

export class Landing {
	/** What was answered but doesn't show yet, by key, oldest first. */
	landing = $state.raw<ReadonlyMap<string, readonly QueuedAction[]>>(NO_LANDING);
	/** The `message_id` each landing message was given. */
	readonly #ids = new Map<string, string>();
	/** The room's newest message as each queued message first went, by action id, until it's answered. */
	readonly #since = new Map<string, string>();
	readonly #timers = new Set<ReturnType<typeof setTimeout>>();

	/** `message`: the store's message by id, or undefined while there's no store (nothing then waits to show). */
	constructor(private readonly message: () => MessageLookup | undefined, private readonly maxMs = LANDING_MAX_MS) {}

	/** Queued message `actionId` goes, its room's newest message `newest`: kept from the first time it goes. */
	going(actionId: string, newest: string | undefined): void {
		if (!this.#since.has(actionId)) this.#since.set(actionId, newest ?? '0');
	}

	/** The room's newest message as queued message `actionId` first went, while it waits for its answer. */
	since(actionId: string): string | undefined {
		return this.#since.get(actionId);
	}

	/** Queued `action`, under `key`, was answered with `result`: it lands, unless what it did shows already. */
	landed(key: string, action: QueuedAction, result: unknown): void {
		this.#since.delete(action.id);
		if (action.kind === 'message') {
			const id = (result as { message_id?: unknown } | undefined)?.message_id;
			if (typeof id !== 'string') return;
			this.#ids.set(action.id, id);
		} else if (action.kind !== 'edit' && action.kind !== 'delete') return;
		if (this.shownNow(action)) {
			this.#ids.delete(action.id);
			return;
		}
		this.landing = new Map(this.landing).set(key, [...(this.landing.get(key) ?? []), action]);
		const timer = setTimeout(() => {
			this.#timers.delete(timer);
			this.#drop((each) => each.id === action.id);
		}, this.maxMs);
		this.#timers.add(timer);
	}

	/** Queued message `actionId` left the queue unanswered (refused, taken back): nothing of it waits to show. */
	forget(actionId: string): void {
		this.#since.delete(actionId);
	}

	/** What shows now leaves `landing`: called as the store changes. */
	settle(): void {
		if (this.landing.size) this.#drop((action) => this.shownNow(action));
	}

	/** Whether what `action` did shows in the store now. */
	shownNow(action: QueuedAction): boolean {
		const message = this.message();
		if (!message) return true;
		switch (action.kind) {
			case 'message':
				return message(this.#ids.get(action.id) ?? '') !== undefined;
			case 'edit': {
				const target = message(action.target);
				return !target || target.deleted === true || target.body?.text === action.text;
			}
			case 'delete':
				return message(action.target)?.deleted !== false;
			default:
				return true;
		}
	}

	dispose(): void {
		for (const timer of this.#timers) clearTimeout(timer);
		this.#timers.clear();
	}

	#drop(goes: (action: QueuedAction) => boolean): void {
		let changed = false;
		const next = new Map<string, readonly QueuedAction[]>();
		for (const [key, actions] of this.landing) {
			const kept = actions.filter((action) => !goes(action));
			if (kept.length !== actions.length) changed = true;
			for (const action of actions) if (!kept.includes(action)) this.#ids.delete(action.id);
			if (kept.length) next.set(key, kept);
		}
		if (changed) this.landing = next.size ? next : NO_LANDING;
	}
}
