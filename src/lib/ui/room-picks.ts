/**
 * What the room picker (`RoomPickerDialog`) is for, a preset per use: what it says, the rooms and threads it may
 * pick (§4.2.4, §4.4), where it starts, and a room it lists first. Moving a thread (Move thread to… in its header's
 * ⋯ menu), and moving picked messages (Move to… in the selection bar). Loaded with the picker, not with the page
 * (`roomPicks` in `$lib/components/lazy`). Nothing moves into or out of a private room, or a thread under one, but
 * within one; and messages of a private thread go no further than its room and that room's threads.
 */
import { inPrivate, type Placed } from './move-targets';
import type { PinnedRoom } from './room-finder.svelte';
import type { KnownRoom } from './room-search';

export interface RoomPick {
	/** The dialog's title, which names it. */
	title: string;
	/** Under the field: what it lists. */
	note: string;
	placeholder: string;
	/** In the list while nothing is typed and there's nothing to list. */
	empty: string;
	/** What it may pick; `room:` still names any room known. */
	eligible: (room: KnownRoom) => boolean;
	/** It finds threads: `room:` names a room whose threads it lists, with Search's field (→ to a room's threads, Backspace back). */
	threads: boolean;
	/** The room whose threads it starts on, by `room_id`: the field starts as `room:#id `. None: every room it may pick. */
	scope?: string;
	/** A room listed first while `room:` names it, such as the room messages go back to (`RoomFinder`'s `pinned`). */
	pinned?: PinnedRoom;
}

/** Moving a thread under `parent` (Move thread to…): into a top-level room that isn't private, but its own. */
export function moveThread(parent: string): RoomPick {
	return {
		title: 'Move thread to', note: 'Rooms that aren’t private. The thread keeps its members and replies.', placeholder: 'A room', empty: 'No other room to move it to.',
		eligible: (room) => room.parentRoomId === undefined && !room.private && room.id !== parent, threads: false
	};
}

/**
 * Moving messages picked in `pane` (Move to…): it starts at the threads of the pane's room (`room`, the pane or its
 * parent), with the room itself first when the pane is one of its threads (where they go back to). Any room or thread
 * but the pane that isn't private or under a private room; from a pane in a private room, only that room and its
 * threads, whose messages stay with its members.
 */
export function moveMessages(pane: string, room: { id: string; title: string }, byId: (id: string) => Placed | undefined): RoomPick {
	const within = inPrivate(byId(pane), byId);
	return {
		title: 'Move messages to', note: within ? `${room.title} and its threads.` : 'Rooms and threads that aren’t private.',
		placeholder: 'A room or thread, room:#name for its threads', empty: 'No other room or thread to move them to.',
		eligible: (candidate) => candidate.id !== pane && (within ? candidate.id === room.id || candidate.parentRoomId === room.id : !inPrivate(candidate, byId)),
		threads: true, scope: room.id,
		...(pane !== room.id ? { pinned: { id: room.id, label: `Back to ${room.title}`, detail: 'Back to the room' } } : {})
	};
}
