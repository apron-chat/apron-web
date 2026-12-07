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
import type { Hold } from './outbox.svelte';
import { canTakeBack } from './send-queue';
import type { QueuedAction } from './storage';

export type PendingState = 'waiting' | 'retrying' | 'failed';

/** A queued action as a pending item: under `key` (its pane's draft key), and its state. */
export interface PendingItem {
	readonly key: string;
	readonly action: QueuedAction;
	readonly state: PendingState;
	/** What holds it back, while `retrying`. */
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
	readonly danger?: boolean;
	/** Shown, but not to be chosen now: the menu's `note` says why. */
	readonly disabled?: boolean;
}

/** A pending item's menu: its title, a line on what it waits for, what you can do, and why some of it can't be done now. */
export interface PendingMenu {
	readonly title: string;
	readonly detail?: string;
	readonly tone: PendingState;
	readonly items: readonly PendingMenuItem[];
	readonly note?: string;
}

/** What a kind of action is called, in a title. */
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
		case 'members':
			return `Adding ${action.names.join(', ') || 'people'}`;
	}
}

/** What taking it back is called, for its kind: what you'd see if it never happened. */
function discardLabel(action: QueuedAction): string {
	switch (action.kind) {
		case 'message':
			return 'Discard';
		case 'edit':
			return 'Discard edit';
		case 'delete':
			return 'Keep message';
		case 'reactions':
			return 'Undo reaction';
		case 'members':
			return 'Don’t add';
	}
}

/** Seconds, or minutes once it's more than a minute: how long a hold has left. */
export function waitLabel(ms: number): string {
	const seconds = Math.max(1, Math.ceil(ms / 1000));
	return seconds < 60 ? `${seconds} s` : `${Math.ceil(seconds / 60)} min`;
}

/**
 * The menu of `item`'s mark: `connected`, whether the connection is ready; `sending`, the id going now (it can't be
 * taken back meanwhile); `now`, the time, for a hold's wait.
 */
export function pendingMenu(item: PendingItem, connected: boolean, sending: string | undefined, now: number): PendingMenu {
	const { action, state } = item;
	const editable = action.kind === 'message' || action.kind === 'edit';
	const edit: PendingMenuItem = { command: 'edit', label: action.kind === 'edit' ? 'Edit again' : 'Edit' };
	const discard: PendingMenuItem = { command: 'discard', label: discardLabel(action), danger: action.kind !== 'delete' };
	if (state === 'failed') {
		return { title: `Couldn’t send · ${noun(action).toLowerCase()}`, detail: action.failed, tone: 'failed', items: [{ command: 'retry', label: 'Retry' }, ...(editable ? [edit] : []), discard] };
	}
	// Going now, or gone once already, its answer lost: the server may have it, so it goes again as it is. Edit and
	// Discard are shown, not to be chosen, so the menu looks the same and says why.
	const going = action.id === sending;
	const locked = going || !canTakeBack(action);
	const mine = [...(editable ? [edit] : []), discard].map((each) => (locked ? { ...each, disabled: true } : each));
	const note = !locked ? undefined : going ? 'Being sent: it can’t be changed now' : 'Sent once already, so it goes again as it was';
	if (state === 'retrying' && item.hold) {
		const { hold } = item;
		return {
			title: `${noun(action)} · trying again in ${waitLabel(hold.until - now)}`, detail: hold.why, tone: 'retrying',
			items: [...(hold.rateLimited ? [] : [{ command: 'retry-now' as const, label: 'Retry now' }]), ...mine], ...(note ? { note } : {})
		};
	}
	const detail = !connected ? 'Sends when you’re back online' : going ? 'Sending…' : locked ? 'Waiting for the server' : 'Waiting for what was sent before it';
	return { title: `${noun(action)} · waiting to send`, detail, tone: 'waiting', items: mine, ...(note ? { note } : {}) };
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
	const what = noun(item.action);
	return item.state === 'failed' ? `${what}: couldn’t send` : item.state === 'retrying' ? `${what}: trying again` : `${what}: waiting to send`;
}
