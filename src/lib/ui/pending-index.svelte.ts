/**
 * Everything you did that the server hasn't confirmed yet, indexed for where it shows: the marks on each message it
 * changes (edits, deletes, reactions), the unsent messages after each pane's timeline (its tail), the people waiting
 * to be added, and each sidebar row's counts. It is derived only from the panes' queues (`PaneDrafts.allQueued`, which
 * hold everything you send, connected or not), what holds each queue back (`Outbox.holds`), and what was answered but
 * hasn't shown yet (`landing`). `update` takes them afresh; what it gives stays the same object while it's the same, and
 * a message's marks are read through their own signal, so a change to one message's marks redraws only its row. What
 * goes by itself is counted only once it has waited COUNT_AFTER_MS, as its mark fades in only then: `update` runs again
 * by itself for it.
 */
import type { Hold } from './outbox.svelte';
import { pendingLabel, pendingState, type PendingItem } from './pending';
import type { QueuedAction } from './storage';

/** How long what goes by itself waits before the sidebar counts it: what's confirmed at once is never counted, as it never shows a mark. */
export const COUNT_AFTER_MS = 500;

/** How long after it's refused a screen reader hears an action was, and for how long it's there to hear. */
const SAY_AFTER_MS = 100;
const SAID_MS = 10_000;

/** A sidebar row's counts: what goes by itself (`waiting`, grey and orange) and what needs you (`failed`, red). */
export type PendingCounts = { readonly waiting: number; readonly failed: number };

/** A pending item, where it is, and whether it went already and only waits to show (`landed`): no mark of its own. */
export interface IndexedItem extends PendingItem {
	readonly roomId: string;
	readonly landed?: boolean;
}

export interface PendingInput {
	readonly queues: ReadonlyMap<string, readonly QueuedAction[]>;
	/** Actions answered, by key, still to show in the timeline. */
	readonly landing: ReadonlyMap<string, readonly QueuedAction[]>;
	/** What holds each key's queue back, by key (`Outbox.holds`). */
	readonly holds: ReadonlyMap<string, Hold>;
	/** The room `key` is for, and the room it's counted under in the sidebar (a thread's parent): undefined if it's elsewhere. */
	place(key: string): { roomId: string; sidebarRoom: string } | undefined;
}

const NONE: readonly IndexedItem[] = Object.freeze([]);
const NO_TARGETS: ReadonlySet<string> = new Set();
const NO_LISTS: ReadonlyMap<string, readonly IndexedItem[]> = new Map();
const NO_COUNTS: Readonly<Record<string, PendingCounts>> = Object.freeze({});

class Box {
	value = $state.raw<readonly IndexedItem[]>(NONE);
}

/** The same items, in the same order. */
function same(a: readonly IndexedItem[], b: readonly IndexedItem[]): boolean {
	return a.length === b.length && a.every((item, at) => item === b[at]);
}

/** `next`, unless `previous` holds the same lists: then it's kept, and so is each list `previous` had alike. */
function steadyLists(previous: ReadonlyMap<string, readonly IndexedItem[]>, next: Map<string, IndexedItem[]>): ReadonlyMap<string, readonly IndexedItem[]> {
	if (!next.size) return NO_LISTS;
	let changed = next.size !== previous.size;
	const lists = new Map<string, readonly IndexedItem[]>();
	for (const [key, list] of next) {
		const was = previous.get(key);
		if (was && same(was, list)) lists.set(key, was);
		else {
			lists.set(key, list);
			changed = true;
		}
	}
	return changed ? lists : previous;
}

export class PendingIndex {
	/** The messages with marks: read when a message has none, so one that gets its first is drawn again. */
	targets = $state.raw<ReadonlySet<string>>(NO_TARGETS);
	/** Each pane's unsent messages, oldest first, by key. */
	tails = $state.raw<ReadonlyMap<string, readonly IndexedItem[]>>(NO_LISTS);
	/** Each pane's people waiting to be added, by key. */
	adding = $state.raw<ReadonlyMap<string, readonly IndexedItem[]>>(NO_LISTS);
	/** Each room's and thread's counts, by room id: a room's include its threads'. */
	counts = $state.raw<Readonly<Record<string, PendingCounts>>>(NO_COUNTS);
	/** The item refused last that had been waiting, for a screen reader to hear once: not one refused before it was seen. */
	refused = $state.raw<IndexedItem | undefined>();
	/**
	 * What a screen reader hears of `refused`: emptied, then said a moment later (so the same words are heard again),
	 * then emptied after `SAID_MS`, so it isn't read out of turn.
	 */
	said = $state('');
	readonly #saying = new Set<ReturnType<typeof setTimeout>>();
	readonly #marks = new Map<string, Box>();
	/** Each item last made, by action id: made again only once its action, state, or hold changes. */
	#items = new Map<string, IndexedItem>();
	/** What's still to go, in the order it was taken, with the sidebar room it counts under. */
	#order: { item: IndexedItem; sidebarRoom: string }[] = [];
	/** When each action still to go was first seen, by `clock`: its count waits COUNT_AFTER_MS from then. */
	#seen = new Map<string, number>();
	#timer: ReturnType<typeof setTimeout> | undefined;

	/** `clock`: a monotonic time in ms. */
	constructor(private readonly clock: () => number = () => performance.now()) {}

	dispose(): void {
		clearTimeout(this.#timer);
		this.#timer = undefined;
	}

	/** Ends what's waiting to be said, and what would update the counts: when the page goes. */
	close(): void {
		this.dispose();
		this.#hush();
	}

	#hush(): void {
		for (const timer of this.#saying) clearTimeout(timer);
		this.#saying.clear();
	}

	#say(item: IndexedItem): void {
		this.#hush();
		this.said = '';
		const later = (ms: number, then: () => void) => {
			const timer = setTimeout(() => {
				this.#saying.delete(timer);
				then();
			}, ms);
			this.#saying.add(timer);
		};
		later(SAY_AFTER_MS, () => (this.said = pendingLabel(item)));
		later(SAID_MS, () => (this.said = ''));
	}

	/** The pending items changing `messageId`, oldest first. */
	marks(messageId: string): readonly IndexedItem[] {
		const box = this.#marks.get(messageId);
		if (box) return box.value;
		void this.targets;
		return NONE;
	}

	/** `key`'s unsent messages, oldest first. */
	tail(key: string): readonly IndexedItem[] {
		return this.tails.get(key) ?? NONE;
	}

	/** The oldest item counted under `roomId` (a room's threads' too) that needs you (`failed`) or goes by itself. */
	oldest(roomId: string, failed: boolean): IndexedItem | undefined {
		return this.#order.find(({ item, sidebarRoom }) => (sidebarRoom === roomId || item.roomId === roomId) && (item.state === 'failed') === failed)?.item;
	}

	/** The item for action `id`, if it's pending. */
	item(id: string): IndexedItem | undefined {
		return this.#items.get(id);
	}

	update(input: PendingInput): void {
		const now = this.clock();
		const seen = new Map<string, number>();
		/** When the next item waiting to be counted is. */
		let next = Infinity;
		const items = new Map<string, IndexedItem>();
		const rateLimit = [...input.holds.values()].find((each) => each.rateLimited);
		let refused: IndexedItem | undefined;
		const make = (key: string, roomId: string, action: QueuedAction, landed: boolean): IndexedItem => {
			const state = landed ? 'waiting' : pendingState(action, input.holds.get(key));
			// Its own hold while retrying; or, waiting, a wait the server asked of every room.
			const hold = landed ? undefined : state === 'retrying' ? input.holds.get(key) : state === 'waiting' ? rateLimit : undefined;
			const was = this.#items.get(action.id);
			const item = was && was.action === action && was.state === state && was.hold === hold && was.key === key && Boolean(was.landed) === landed
				? was
				: { key, roomId, action, state, ...(hold ? { hold } : {}), ...(landed ? { landed } : {}) };
			items.set(action.id, item);
			if (state === 'failed' && was && was.state !== 'failed') refused = item;
			return item;
		};
		const marks = new Map<string, IndexedItem[]>();
		const tails = new Map<string, IndexedItem[]>();
		const adding = new Map<string, IndexedItem[]>();
		const counts: Record<string, { waiting: number; failed: number }> = {};
		const order: { item: IndexedItem; sidebarRoom: string }[] = [];
		const add = (key: string, actions: readonly QueuedAction[], landed: boolean) => {
			const place = input.place(key);
			if (!place) return;
			for (const action of actions) {
				const item = make(key, place.roomId, action, landed);
				if (action.kind === 'message') tails.set(key, [...(tails.get(key) ?? []), item]);
				else if (action.kind === 'members') adding.set(key, [...(adding.get(key) ?? []), item]);
				else marks.set(action.target, [...(marks.get(action.target) ?? []), item]);
				if (landed) continue;
				order.push({ item, sidebarRoom: place.sidebarRoom });
				const since = this.#seen.get(action.id) ?? now;
				seen.set(action.id, since);
				if (item.state === 'waiting' && now - since < COUNT_AFTER_MS) {
					next = Math.min(next, since + COUNT_AFTER_MS);
					continue;
				}
				for (const room of new Set([place.roomId, place.sidebarRoom])) {
					const count = (counts[room] ??= { waiting: 0, failed: 0 });
					if (item.state === 'failed') count.failed += 1;
					else count.waiting += 1;
				}
			}
		};
		// What landed shows before what's still queued in the same pane: it went first.
		for (const [key, actions] of input.landing) add(key, actions, true);
		for (const [key, actions] of input.queues) add(key, actions, false);
		this.#items = items;
		this.#seen = seen;
		if (refused) {
			this.refused = refused;
			this.#say(refused);
		}
		this.dispose();
		if (next !== Infinity) this.#timer = setTimeout(() => this.update(input), next - now);
		this.#order = order.sort((a, b) => a.item.action.at - b.item.action.at);
		this.tails = steadyLists(this.tails, tails);
		this.adding = steadyLists(this.adding, adding);
		const was = this.counts;
		const rooms = Object.keys(counts);
		const sameCounts = rooms.length === Object.keys(was).length && rooms.every((room) => was[room]?.waiting === counts[room].waiting && was[room]?.failed === counts[room].failed);
		if (!sameCounts) this.counts = rooms.length ? counts : NO_COUNTS;
		// Each message's marks, through its own box: one that loses its last is emptied before it goes, so its row hears.
		for (const [messageId, box] of this.#marks) {
			if (marks.has(messageId)) continue;
			box.value = NONE;
			this.#marks.delete(messageId);
		}
		let targetsChanged = false;
		for (const [messageId, list] of marks) {
			const box = this.#marks.get(messageId);
			if (!box) {
				const made = new Box();
				made.value = list;
				this.#marks.set(messageId, made);
				targetsChanged = true;
			} else if (!same(box.value, list)) box.value = list;
		}
		if (targetsChanged || this.targets.size !== marks.size) this.targets = marks.size ? new Set(marks.keys()) : NO_TARGETS;
	}
}
