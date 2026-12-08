/**
 * The hand-off from the queue to the timeline: what the server has answered but the store doesn't show yet. A queued
 * action leaves the queue as it's answered (`Outbox.sent`), while what it did reaches the store as its own record,
 * before or after: a message once the timeline has it, an edit, a delete or reactions once the message reads so. Meanwhile it is
 * `landing`, by key, and shows as it did while it waited, for `maxMs` at most. A message whose own copy arrives first,
 * before the answer, shows once (`unclaimedTail`).
 */
import { sameEmojiSet } from '$lib/protocol/client-internals';
import type { ReactionSummary } from '$lib/protocol/reducer';
import type { MessageRecord } from '$lib/protocol/types';
import type { QueuedAction } from './storage';

/** How long what was answered shows as it did while it waited, at most, if the store never shows it. */
export const LANDING_MAX_MS = 10_000;

const NO_LANDING: ReadonlyMap<string, readonly QueuedAction[]> = new Map();

/** What `Landing` reads of the store, by `message_id`, as the server last sent it: the message, and its reactions. */
export interface LandingStore {
	message(messageId: string): MessageRecord | undefined;
	reactions(messageId: string): readonly ReactionSummary[] | undefined;
}

export class Landing {
	/** What was answered but doesn't show yet, by key, oldest first. */
	landing = $state.raw<ReadonlyMap<string, readonly QueuedAction[]>>(NO_LANDING);
	/** The `message_id` each landing message was given. */
	readonly #ids = new Map<string, string>();
	readonly #timers = new Set<ReturnType<typeof setTimeout>>();

	/** `store`: undefined while there's none (nothing then waits to show). */
	constructor(private readonly store: () => LandingStore | undefined, private readonly maxMs = LANDING_MAX_MS) {}

	/** Queued `action`, under `key`, was answered with `result`: it lands, unless what it did shows already. */
	landed(key: string, action: QueuedAction, result: unknown): void {
		if (action.kind === 'message') {
			const id = (result as { message_id?: unknown } | undefined)?.message_id;
			if (typeof id !== 'string') return;
			this.#ids.set(action.id, id);
		}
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

	/** What shows now leaves `landing`: called as the store changes. */
	settle(): void {
		if (this.landing.size) this.#drop((action) => this.shownNow(action));
	}

	/** Whether what `action` did shows in the store now. */
	shownNow(action: QueuedAction): boolean {
		const store = this.store();
		if (!store) return true;
		if (action.kind === 'message') return store.message(this.#ids.get(action.id) ?? '') !== undefined;
		const target = store.message(action.target);
		if (!target || target.deleted === true) return true;
		switch (action.kind) {
			case 'edit':
				return target.body?.text === action.text;
			case 'delete':
				return false;
			case 'reactions':
				return sameEmojiSet((store.reactions(action.target) ?? []).filter((each) => each.mine).map((each) => each.emoji), action.emojis);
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
