/**
 * What you did that the server hasn't confirmed yet, as the page shows it: each queued action (`PaneDrafts.queue`, sent
 * by the `Outbox`) is in one of three states, and its mark's menu says what it waits for and what you can do about it.
 * Pure: the page's `PendingIndex` (`pending-index.svelte.ts`) puts these on the rows they change.
 *
 * - `waiting` (grey): not tried yet, going now, or waiting for the connection: it goes by itself.
 * - `retrying` (orange): held back (`Hold`): the server asked to wait, failed on it, or didn't answer in time. It goes
 *   again by itself; Retry now, unless the server asked for the wait.
 * - `failed` (red): refused: it waits for you (Retry, Edit, Discard).
 */
import { markdownText } from '$lib/protocol/markdown';
import type { Hold } from './outbox.svelte';
import { canTakeBack } from './send-queue';
import type { QueuedAction } from './storage';

export type PendingState = 'waiting' | 'retrying' | 'failed';

/** A queued action as a pending item: under `key` (its pane's draft key), and its state. */
export interface PendingItem {
	readonly key: string;
	readonly action: QueuedAction;
	readonly state: PendingState;
	/** What holds it back: its own, while `retrying`; while `waiting`, a wait the server asked of every room. */
	readonly hold?: Hold;
}

/** `action`'s state, with `hold` what holds its queue back now, if anything. */
export function pendingState(action: QueuedAction, hold: Hold | undefined): PendingState {
	if (action.failed !== undefined) return 'failed';
	return hold?.id === action.id ? 'retrying' : 'waiting';
}

/** What a menu item does: the page carries it out on the item. */
export type PendingCommand = 'retry' | 'retry-now' | 'edit' | 'discard';

export interface PendingMenuItem {
	readonly command: PendingCommand;
	readonly label: string;
}

/**
 * A pending item's menu: its kind (top left) and status (top right), a line of what it does, the server's words if it
 * had any, what you can do, and a note if it may have gone.
 */
export interface PendingMenu {
	readonly kind: string;
	readonly status: string;
	readonly preview: string;
	/** Whether it can be taken back now: the trash button in the menu's corner (Discard queued action). */
	readonly discardable?: true;
	/** Gone as its request, its answer not back yet (`midAttempt`): a spinner in the corner in the trash's place. */
	readonly busy?: true;
	readonly detail?: string;
	readonly tone: PendingState;
	readonly items: readonly PendingMenuItem[];
	readonly note?: string;
}

/** What each state is called, at the top right of a menu: the kind of action is at its top left. */
const STATUS: Record<PendingState, string> = { waiting: 'Queued', retrying: 'Retrying', failed: 'Failed' };

/** What a kind of action is called, at the top left of its menu. */
function noun(action: QueuedAction): string {
	switch (action.kind) {
		case 'message':
			return 'Message';
		case 'edit':
			return 'Edit';
		case 'delete':
			return 'Delete';
		case 'reactions':
			return 'Reaction';
	}
}

/** Text on one line, and no longer than a menu line shows. */
const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim().slice(0, 200);

/** A line of what `action` does: its text, the text it deletes, or the reactions it changes and on what. */
function previewOf(action: QueuedAction): string {
	switch (action.kind) {
		case 'message':
		case 'edit':
			return oneLine(markdownText(action.text));
		case 'delete':
			return oneLine(action.about.text);
		case 'reactions': {
			const added = action.emojis.filter((emoji) => !action.was.includes(emoji));
			const removed = action.was.filter((emoji) => !action.emojis.includes(emoji)).map((emoji) => `−${emoji}`);
			return [[...added, ...removed].join(' '), oneLine(action.about.text)].filter(Boolean).join(' · ');
		}
	}
}

/** The server's words on why an action didn't go, as its menu shows them. */
const errorLine = (why: string) => `Error: ${why}`;


/**
 * Whether `action` is going now (`sending`, the ids going) as its request, its answer not back: it can't be taken back
 * until it is. One still waiting for its link previews hasn't gone; between tries it can be, the server perhaps having it.
 */
export function midAttempt(action: QueuedAction, sending: ReadonlySet<string>): boolean {
	return sending.has(action.id) && !canTakeBack(action);
}

/**
 * The menu of `item`'s mark: `connected`, whether the connection is ready; `sending`, the ids going now (they can't be
 * taken back meanwhile).
 */
export function pendingMenu(item: PendingItem, connected: boolean, sending: ReadonlySet<string>): PendingMenu {
	const { action, state } = item;
	const kind = noun(action);
	const preview = previewOf(action);
	const editable = action.kind === 'message' || action.kind === 'edit';
	const edit: PendingMenuItem = { command: 'edit', label: action.kind === 'edit' ? 'Edit again' : 'Edit' };
	const discard = { discardable: true } as const;
	if (state === 'failed') {
		// Refused, the server's words; or tried until it gave up, when it may have gone through after all.
		const unsure = 'sent' in action && action.sent !== undefined;
		return {
			kind, status: STATUS.failed, preview, detail: errorLine(action.failed ?? ''), tone: 'failed', ...discard, items: [{ command: 'retry', label: 'Retry' }, ...(editable ? [edit] : [])],
			...(unsure ? { note: 'May have gone through' } : {})
		};
	}
	// Gone once already, its answer lost (`canTakeBack`): the server may have it, so it goes again as it is, not edited.
	// It can still be discarded between tries; not while a try is out (`midAttempt`), which a spinner shows instead.
	const going = sending.has(action.id);
	const mine = canTakeBack(action) && editable ? [edit] : [];
	const back = midAttempt(action, sending) ? ({ busy: true } as const) : discard;
	if (state === 'retrying' && item.hold) {
		const { hold } = item;
		return { kind, status: STATUS.retrying, preview, detail: errorLine(hold.why), tone: 'retrying', ...back, items: [...(hold.rateLimited ? [] : [{ command: 'retry-now' as const, label: 'Retry now' }]), ...mine] };
	}
	// Behind another room's rate limit: the server's reason is its own too.
	const limited = connected && item.hold?.rateLimited ? { detail: errorLine(item.hold.why) } : {};
	return { kind, status: going && connected ? 'Sending' : STATUS.waiting, preview, ...limited, tone: 'waiting', ...back, items: mine };
}

/** What `unclaimedTail` reads of a room's timeline: its messages' ids, oldest first, and each one. */
export interface TimelineMessages {
	readonly order: readonly string[];
	readonly events: Readonly<Record<string, { readonly from: { readonly user_id: string }; readonly body?: { readonly text?: string } }>>;
}

/** A message gone once (`sent`), not refused: its own copy may arrive before the server's answer to it. */
export function inFlight(item: { readonly action: QueuedAction }): boolean {
	return item.action.kind === 'message' && item.action.sent !== undefined && item.action.failed === undefined;
}

/**
 * `tail` (a pane's unsent messages, oldest first) without each that the timeline shows already: one in flight whose own
 * copy arrived before the server's answer to it, which is when it would show twice. Its copy is yours (`me`), with its
 * text, and newer than the room's newest message when it was first sent (`since`, by action id); each copy is claimed
 * once, oldest first. `tail` itself when none is.
 */
export function unclaimedTail<T extends { readonly action: QueuedAction }>(tail: readonly T[], timeline: TimelineMessages, me: string | undefined, since: (actionId: string) => string | undefined): readonly T[] {
	const waiting = tail.flatMap((item) => {
		const after = inFlight(item) ? since(item.action.id) : undefined;
		return after === undefined ? [] : [{ item, after: Number(after) }];
	});
	if (!waiting.length || me === undefined) return tail;
	const oldest = Math.min(...waiting.map((each) => each.after));
	// Yours, newer than the oldest send began, oldest first.
	const copies: { id: number; text: string | undefined }[] = [];
	for (let at = timeline.order.length - 1; at >= 0; at--) {
		const id = timeline.order[at];
		if (Number(id) <= oldest) break;
		const record = timeline.events[id];
		if (record?.from.user_id === me) copies.unshift({ id: Number(id), text: record.body?.text });
	}
	const claimed = new Set<T>();
	for (const { item, after } of waiting) {
		const text = (item.action as { text: string }).text;
		const at = copies.findIndex((copy) => copy.id > after && copy.text === text);
		if (at === -1) continue;
		copies.splice(at, 1);
		claimed.add(item);
	}
	return claimed.size ? tail.filter((item) => !claimed.has(item)) : tail;
}

/** A mark's accessible name: what it is and its state, for a screen reader and its tooltip. */
export function pendingLabel(item: PendingItem): string {
	return `${noun(item.action)}: ${STATUS[item.state].toLowerCase()}`;
}
