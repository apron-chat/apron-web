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

/** `action`'s state, with `hold` what holds the queue back now, if anything. */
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
}

/** A pending item's menu: its title, a line on what it waits for, and what you can do. */
export interface PendingMenu {
	readonly title: string;
	readonly detail?: string;
	readonly tone: PendingState;
	readonly items: readonly PendingMenuItem[];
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
	// Gone once already, its answer lost, or going now: the server may have it, so it goes again as it is.
	const locked = action.id === sending || !canTakeBack(action);
	const mine = locked ? [] : [...(editable ? [edit] : []), discard];
	if (state === 'retrying' && item.hold) {
		const { hold } = item;
		return {
			title: `${noun(action)} · trying again in ${waitLabel(hold.until - now)}`, detail: hold.why, tone: 'retrying',
			items: [...(hold.rateLimited ? [] : [{ command: 'retry-now' as const, label: 'Retry now' }]), ...mine]
		};
	}
	const detail = !connected ? 'Sends when you’re back online' : locked ? 'Sending…' : 'Waiting for what was sent before it';
	return { title: `${noun(action)} · waiting to send`, detail, tone: 'waiting', items: mine };
}

/** A mark's accessible name: what it is and its state, for a screen reader and its tooltip. */
export function pendingLabel(item: PendingItem): string {
	const what = noun(item.action);
	return item.state === 'failed' ? `${what}: couldn’t send` : item.state === 'retrying' ? `${what}: trying again` : `${what}: waiting to send`;
}
