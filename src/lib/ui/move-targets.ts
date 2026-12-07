/**
 * Where things can move: the rooms a thread can move into (§4.2.4), and the rooms and threads picked messages can
 * move into (§4.4), as the room picker (`RoomPickerDialog`) lists them from what the page knows (`knownRooms`). Who
 * can see a thread or a message never changes by a move here: nothing moves into or out of a private room, or a
 * thread under one.
 */
import type { Permissions } from '$lib/protocol/client-views';
import type { KnownRoom } from './room-search';

/** A room or thread as the page holds it, for whether it's private or under a private room. */
export type Placed = { id: string; parentRoomId?: string; private?: boolean };

/** Whether `room` is private, or under a private room at any depth, by what `byId` knows of the rooms above it. */
export function inPrivate(room: Placed | undefined, byId: (id: string) => Placed | undefined): boolean {
	const seen = new Set<string>();
	for (let at = room; at && !seen.has(at.id); at = at.parentRoomId === undefined ? undefined : byId(at.parentRoomId)) {
		if (at.private) return true;
		seen.add(at.id);
	}
	return false;
}

/**
 * Whether to offer moving `thread` (Move to… in its header's menu): a thread, not private and not under a private
 * room, by a user `move_rooms` lets (`ext:permissions`; without the extension the server decides, and may answer
 * `denied`), who can change rooms now.
 */
export function canMoveThread(thread: Placed | undefined, byId: (id: string) => Placed | undefined, permissions: Pick<Permissions, 'move_rooms'>, canChange: boolean): boolean {
	return canChange && permissions.move_rooms && thread?.parentRoomId !== undefined && !inPrivate(thread, byId);
}

/** The rooms a thread under `parentRoomId` can move into: top-level rooms that aren't private, but its own. */
export function threadDestination(parentRoomId: string): (room: KnownRoom) => boolean {
	return (room) => room.parentRoomId === undefined && !room.private && room.id !== parentRoomId;
}

/**
 * The rooms and threads messages picked in `sourceId` can move into, besides those the selection bar lists: any but
 * the source that isn't private or under a private room. Only offered from a pane that isn't in a private room
 * itself (`canMoveElsewhere`), whose messages stay with its members.
 */
export function messageDestination(sourceId: string, byId: (id: string) => Placed | undefined): (room: KnownRoom) => boolean {
	return (room) => room.id !== sourceId && !inPrivate(room, byId);
}

/** Whether picked messages can go to "Other room…": their pane isn't private or under a private room. */
export function canMoveElsewhere(pane: Placed | undefined, byId: (id: string) => Placed | undefined): boolean {
	return pane !== undefined && !inPrivate(pane, byId);
}
