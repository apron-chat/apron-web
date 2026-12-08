import type { RoomSnapshot } from '$lib/protocol/client';
import { compareLogIds } from '$lib/protocol/reducer';
import { notificationGroup } from './notifications';

/**
 * Reading the open pane's latest message: it advances your read position and
 * your read cursor (capability `activity`), which the server syncs to your
 * other devices, and closes that pane's notifications on this device.
 */

/** The open pane as the page reads it. */
export interface ReadState {
	/** The server the page is connected to (`client.url`); undefined before there is a client. */
	server: string | undefined;
	/** The room or thread in the pane. */
	room: Pick<RoomSnapshot, 'id' | 'loaded'> | undefined;
	/** Its latest message's `message_id`. */
	last: string | undefined;
	/** The session is live (`SessionView.ready`): its rooms are listed on this connection, not held from before. */
	ready: boolean;
	/**
	 * Not connected for more than a moment (`SessionView.readingLocally`): what the pane shows (held, or kept on this
	 * device) is all there is to read, so reading it counts, loaded on this connection or not.
	 */
	local?: boolean;
	/** The latest message is on screen in this pane, and the pane has opened at its New divider. */
	readingLatest: boolean;
	/** The page is in view. */
	visible: boolean;
	/** Nobody is looking at it (in view but not focused, say). */
	away: boolean;
}

/** What `readAction` needs to close notifications: the account's `push_id`, and the last read whose were closed. */
export interface ReadNotifications {
	pushId: string | undefined;
	closedThrough: string | undefined;
}

export interface ReadAction {
	/** Mark `message` read in `room`: the read position and the read cursor. */
	room: string;
	message: string;
	/**
	 * Close the room's notifications on this device up to `message`: those of the account's group where it has
	 * a `push_id`, else of the server's, which the page's own carry. `key` names this read, kept so each closes once.
	 */
	close?: { key: string; target: { group: string } };
}

/**
 * What reading the pane does now, if anything. Only from a live session, in
 * view, in a loaded pane, at its latest message once the pane has opened at
 * its divider: a held or primed view is from before, and marking first would
 * hide what was new. Not connected for more than a moment (`local`), what the
 * pane shows is all there is: reading it counts, and the client sends the
 * cursor once it is back. Notifications close only once you're looking (focused
 * too): an unfocused window shows its own desktop notification of what
 * arrives, which must stay until you come back.
 */
export function readAction(state: ReadState, notifications: ReadNotifications): ReadAction | undefined {
	const { server, room, last } = state;
	if (server === undefined || !room || last === undefined || !state.readingLatest || !state.visible) return undefined;
	if (!state.local && (!room.loaded || !state.ready)) return undefined;
	const action: ReadAction = { room: room.id, message: last };
	if (state.away) return action;
	const key = `${notifications.pushId ?? ''}:${server}:${room.id}:${last}`;
	if (key === notifications.closedThrough) return action;
	return { ...action, close: { key, target: { group: notificationGroup(notifications.pushId ?? server, room.id) } } };
}

/**
 * The rooms whose notifications to close on this device because you read
 * them elsewhere: where your read cursor (`readMessageId`, which the server
 * relays from your other devices and sends again after a listing, §4.6) is
 * past what this page read itself (`own`), each cursor once (`closed`).
 * What the page read itself is `readAction`'s to close, or to leave for a
 * window behind another.
 */
export function readElsewhere(
	rooms: ReadonlyArray<Pick<RoomSnapshot, 'id' | 'readMessageId'>>,
	own: ReadonlyMap<string, string>,
	closed: ReadonlyMap<string, string>
): Array<{ room: string; message: string }> {
	const past = (message: string, than: string | undefined) => than === undefined || compareLogIds(message, than) > 0;
	return rooms.flatMap(({ id, readMessageId: message }) =>
		message !== undefined && past(message, own.get(id)) && past(message, closed.get(id)) ? [{ room: id, message }] : []);
}

/** Keeps a room's furthest read in `reads`: `message` if it is past the one kept. */
export function readFurthest(reads: Map<string, string>, room: string, message: string): void {
	const kept = reads.get(room);
	if (kept === undefined || compareLogIds(message, kept) > 0) reads.set(room, message);
}
