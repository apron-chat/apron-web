/**
 * What the page asks of a move before the room picker loads: whether a room is private or under a private room, and
 * whether to offer moving the open thread (§4.2.4). Where a thread or picked messages may go is the picker's
 * (`$lib/ui/room-picks`), which loads with it. Who can see a thread or a message never changes by a move here.
 */
import type { Permissions } from '$lib/protocol/client-views';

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
 * Whether to offer moving `thread` (Move thread to… in its header's menu): a thread, not private and not under a private
 * room, by a user `move_rooms` lets (`ext:permissions`; without the extension the server decides, and may answer
 * `denied`), who can change rooms now.
 */
export function canMoveThread(thread: Placed | undefined, byId: (id: string) => Placed | undefined, permissions: Pick<Permissions, 'move_rooms'>, canChange: boolean): boolean {
	return canChange && permissions.move_rooms && thread?.parentRoomId !== undefined && !inPrivate(thread, byId);
}
