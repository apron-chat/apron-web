import type { ChatClient } from '$lib/protocol/client';
import type { ClientSnapshot, RoomSnapshot } from '$lib/protocol/client-types';
import { UNSUPPORTED } from '$lib/protocol/client-internals';
import { hasUnlisted } from '$lib/protocol/client-views';
import { compareLogIds } from '$lib/protocol/reducer';
import type { Identity } from '$lib/protocol/types';
import { notPrivate } from './created';
import { addMembers, couldNotAdd, type Refusal } from './members';

/**
 * Private rooms (§4.2.4) as people use them to talk: the joined top-level ones the sidebar lists under Private, the
 * one you already have with someone, and starting one. Everything here goes by `private: true` and
 * `parent_room_id`, never by a `room_id`, which is opaque (§2.4).
 */

/** How long starting a room waits for its record after the server named it (it usually comes first). */
const JOINED_WAIT_MS = 10_000;

/** What a server that keeps no private rooms is told it can't do (§4.2.4: it rejects one as `unsupported`). */
export const NO_PRIVATE_ROOMS = 'This server doesn’t have private rooms.';

/** A joined top-level private room: listed under Private, and counted against `ext.settings.private_rooms`. */
export function isPrivateRoom(room: Pick<RoomSnapshot, 'joined' | 'private' | 'parentRoomId'>): boolean {
	return room.joined && room.private === true && room.parentRoomId === undefined;
}

/** The rooms that count against `ext.settings.private_rooms`: every joined top-level private room. */
export function privateRooms<T extends Pick<RoomSnapshot, 'joined' | 'private' | 'parentRoomId'>>(rooms: readonly T[]): T[] {
	return rooms.filter(isPrivateRoom);
}

/** A room's members other than you, as listed; empty while they aren't known. */
export function othersIn(room: Pick<RoomSnapshot, 'members'> | undefined, you: string | undefined): Identity[] {
	return (room?.members ?? []).filter((member) => member.user_id !== you);
}

/** You are the last one in a room: its members are known, and none but you (a truncated listing counts the rest). */
export function aloneIn(room: Pick<RoomSnapshot, 'members' | 'memberCount'> | undefined, you: string | undefined): boolean {
	if (!room?.members || you === undefined) return false;
	return othersIn(room, you).length === 0 && !hasUnlisted(room);
}

/**
 * The room you already talk to someone in: joined, private, top-level and untitled (`namedForMembers`), with
 * exactly the two of you as members, from a complete listing (a truncated one says nothing for sure).
 */
export function directRoomWith(rooms: readonly RoomSnapshot[], you: string | undefined, userId: string): RoomSnapshot | undefined {
	if (you === undefined || userId === you) return undefined;
	return rooms.find((room) => {
		if (!isPrivateRoom(room) || !room.namedForMembers || !room.members || hasUnlisted(room)) return false;
		const ids = new Set(room.members.map((member) => member.user_id));
		return ids.size === 2 && ids.has(you) && ids.has(userId);
	});
}

/** Rooms by how long they've been quiet, the quietest (oldest `latest_log_id`, or none known) first. */
export function quietestFirst<T extends Pick<RoomSnapshot, 'latestLogId'>>(rooms: readonly T[]): T[] {
	const at = (room: T) => (room.latestLogId === undefined ? -1 : Number(room.latestLogId));
	return [...rooms].sort((a, b) => at(a) - at(b));
}

/**
 * The Private section's order: most recently active first, by the newest `log_id` known in the room or in a thread of it
 * you've joined (`threadsOf`, by parent). Rooms with none known go last; ties keep the order given (the one kept on this
 * device), so the list holds still between renders.
 */
export function recentFirst<T extends Pick<RoomSnapshot, 'id' | 'latestLogId'>>(
	rooms: readonly T[], threadsOf?: ReadonlyMap<string, readonly Pick<RoomSnapshot, 'joined' | 'latestLogId'>[]>
): T[] {
	// Each room's newest worked out once, not at every comparison.
	const keyed = rooms.map((room, index) => {
		let at = room.latestLogId;
		for (const thread of threadsOf?.get(room.id) ?? []) {
			if (thread.joined && thread.latestLogId !== undefined && (at === undefined || compareLogIds(thread.latestLogId, at) > 0)) at = thread.latestLogId;
		}
		return { room, at, index };
	});
	keyed.sort((a, b) => {
		if (a.at !== b.at) {
			if (a.at === undefined) return 1;
			if (b.at === undefined) return -1;
			const order = compareLogIds(b.at, a.at);
			if (order) return order;
		}
		return a.index - b.index;
	});
	return keyed.map((entry) => entry.room);
}

/** The end of a private room's line that a narrow header leaves off ("Private room – only you and Bob"). */
export const PRIVATE_LINE_TAIL = ' can see this room';

/**
 * The line under an untitled private room's name: who can see it ("Private room – only you and Bob can see this
 * room"). The one other person's status is their face's dot beside it, not words here. `partial`: the server listed only
 * some of the members (`member_count`, §4.2.1), so it names no one as the only ones.
 */
export function privateRoomLine(others: readonly string[], partial = false): string {
	const who = partial ? 'members' : others.length === 0 ? 'you' : others.length > 1 ? 'members' : `you and ${others[0]}`;
	return `Private room – only ${who}${PRIVATE_LINE_TAIL}`;
}

/** Resolves with the room once the client lists it as joined; rejects after `waitMs` without it. */
export function whenJoined(client: Pick<ChatClient, 'subscribe'>, roomId: string, waitMs = JOINED_WAIT_MS): Promise<RoomSnapshot> {
	return new Promise((resolve, reject) => {
		let stop: (() => void) | undefined;
		let done = false;
		const timer = setTimeout(() => finish(() => reject(new Error('The new room never arrived. Look for it under Private.'))), waitMs);
		const finish = (settle: () => void) => {
			if (done) return;
			done = true;
			clearTimeout(timer);
			stop?.();
			settle();
		};
		stop = client.subscribe((snapshot) => {
			const room = snapshot.rooms.find((candidate) => candidate.id === roomId && candidate.joined);
			if (room) finish(() => resolve(room));
		});
		// `subscribe` calls back at once, before it returns what stops it.
		if (done) stop();
	});
}

/**
 * Where a message to someone goes, as a profile card's Message and the member list's Direct message send it: the
 * private conversation you already have with them (untitled, just the two of you), else one started with them
 * (`startPrivateRoom`). One started that couldn't add them is kept, with `failed` saying why; a failure to start
 * throws.
 */
export async function messageUser(
	client: Pick<ChatClient, 'createRoom' | 'joinRoom' | 'subscribe'>, rooms: readonly RoomSnapshot[], you: string | undefined, userId: string,
	named?: (roomId: string) => void
): Promise<StartedRoom> {
	const existing = directRoomWith(rooms, you, userId);
	if (existing) return { roomId: existing.id, failed: [] };
	return startPrivateRoom(client, [userId], { named });
}

/** What Message says when no private room could be started. */
export const START_FAILED = 'Unable to start a private room';

/**
 * Message, from a person's card or the member list: the private conversation you have with `userId`, else one started
 * (`messageUser`), opened with `open`. Resolves with what to say instead when one started without them (who couldn't be
 * added, and that it is kept under Private), which then isn't opened. Rejects as starting one does (`START_FAILED`).
 */
export async function messageThem(
	client: Pick<ChatClient, 'createRoom' | 'joinRoom' | 'subscribe'>, rooms: readonly RoomSnapshot[], you: string | undefined, userId: string,
	{ named, name, open }: { named?: (roomId: string) => void; name: (userId: string) => string; open: (roomId: string) => void }
): Promise<string | undefined> {
	const started = await messageUser(client, rooms, you, userId, named);
	if (started.failed.length) return keptWithout(started.failed, name);
	open(started.roomId);
	return undefined;
}

/** What a started room that couldn't add some of its people says: who, why, and that the room is kept. */
export function keptWithout(failed: readonly Refusal[], name: (userId: string) => string): string {
	return `${couldNotAdd(failed, name)} The room is kept under Private.`;
}

/** A private room just started, and anyone who couldn't be added to it, with the server's words why. */
export interface StartedRoom {
	roomId: string;
	failed: Refusal[];
}

/**
 * Starts a private room with `people`: `room_set` with `private: true` (and the title, if any) and no
 * `parent_room_id` (§4.2.4), which joins you; then, once its record says it is private, adds each person in turn with
 * `room_join` and their `user_id` (§4.2.2); `named` hears its `room_id` as soon as the server says it. A refusal to create it rejects, with the server's message, or saying the
 * server has no private rooms (`unsupported`); so does a room that came back without `private: true`, which nobody is
 * added to (it stays joined, to leave). An add that fails doesn't stop the rest: the room is kept, and the result
 * says who and why.
 */
export async function startPrivateRoom(
	client: Pick<ChatClient, 'createRoom' | 'joinRoom' | 'subscribe'>, people: readonly string[], options: { title?: string; named?: (roomId: string) => void } = {}
): Promise<StartedRoom> {
	let roomId: string;
	try {
		const result = await client.createRoom({ private: true, ...(options.title ? { title: options.title } : {}) }).promise;
		if (typeof result.room_id !== 'string' || !result.room_id) throw new Error('Invalid room response');
		roomId = result.room_id;
	} catch (cause) {
		if ((cause as { code?: number } | undefined)?.code === UNSUPPORTED) throw new Error(NO_PRIVATE_ROOMS);
		throw cause instanceof Error ? cause : new Error(START_FAILED);
	}
	// Named before its record may arrive (a server can answer first): it's yours, not one someone added you to.
	options.named?.(roomId);
	const room = await whenJoined(client, roomId);
	if (!room.private) throw new Error(notPrivate(options.title));
	return { roomId, failed: await addMembers(client, roomId, people) };
}

/**
 * Adds a private room's other members to a thread just started in it (`room_join` with each `user_id`, §4.2.2). The
 * thread is private too (§4.2.4), so only its members see it: without this, the people you talk to in the room never
 * see the thread, nor hear of its replies. A refusal doesn't stop the rest; the result says who and why.
 */
export function addRoomMembers(
	client: Pick<ChatClient, 'joinRoom'>, threadId: string, room: Pick<RoomSnapshot, 'members'> | undefined, you: string | undefined
): Promise<Refusal[]> {
	return addMembers(client, threadId, othersIn(room, you).map((member) => member.user_id));
}

/** The `log_id` of your latest join of the room among its loaded memberships (§4.2.2), if it is your latest membership. */
export function joinOf(room: Pick<RoomSnapshot, 'timeline'>, userId: string): string | undefined {
	const records = room.timeline.memberships;
	for (let index = records.length - 1; index >= 0; index--) {
		const entry = records[index].entries.find((candidate) => candidate.user.user_id === userId);
		if (entry) return entry.joined ? records[index].log_id : undefined;
	}
	return undefined;
}

/**
 * Of the rooms someone added you to (`added`), those you've posted in since: in the room itself or in a thread of it,
 * after your latest join where it's loaded (§4.2.2), so what you said before you left and were added again doesn't
 * count. A message counts once the server has it, so one sent from another device of yours counts too.
 */
export function postedSinceAdded(rooms: readonly Pick<RoomSnapshot, 'id' | 'parentRoomId' | 'timeline'>[], added: readonly string[], you: string | undefined): string[] {
	if (you === undefined || added.length === 0) return [];
	return added.filter((roomId) => {
		const room = rooms.find((candidate) => candidate.id === roomId);
		if (!room) return false;
		const since = joinOf(room, you);
		return rooms.some((where) => (where.id === roomId || where.parentRoomId === roomId) && postedAfter(where.timeline, you, since));
	});
}

/** Whether the timeline has a message of yours created after `since`, scanning from its newest back to `since` only. */
function postedAfter(timeline: RoomSnapshot['timeline'], you: string, since: string | undefined): boolean {
	for (let index = timeline.order.length - 1; index >= 0; index--) {
		const event = timeline.events[timeline.order[index]];
		if (!event) continue;
		if (since !== undefined && compareLogIds(event.message_id, since) <= 0) return false;
		if (event.from?.user_id === you) return true;
	}
	return false;
}

/**
 * Watches the joined rooms for ones someone else added you to: a room that arrives once your rooms are listed, which
 * this page didn't ask for (no room creation, nor a request about it, in flight, and not one it started). `next` says
 * the top-level private ones, `added` all of them. Rooms listed when you sign in are known already; one you left and
 * are added to again counts again.
 */
export class ArrivalWatch {
	/**
	 * Every joined room, a thread or a public room too, that arrived at the latest `next` without this page asking (no
	 * request about it in flight): someone else added you to it, perhaps while you were away. A room joined on another
	 * device of yours arrives the same way, as membership records don't say who made a change (§4.2.2).
	 */
	added: string[] = [];
	private user: string | undefined;
	private known = new Set<string>();
	private started = new Set<string>();

	/** A room this page started or joined itself, which never counts as added. */
	mine(roomId: string): void {
		this.started.add(roomId);
	}

	/** Starts over, as for another account: on another server, the next listing is the one known at sign-in. */
	reset(): void {
		this.user = undefined;
		this.known = new Set();
		this.started.clear();
		this.added = [];
	}

	/** The rooms that just arrived without this page asking, given the latest snapshot. */
	next(snapshot: Pick<ClientSnapshot, 'you' | 'rooms' | 'roomsListed' | 'pending'>): string[] {
		this.added = [];
		const you = snapshot.you?.user_id;
		if (!snapshot.roomsListed || you === undefined) return [];
		const ids = new Set(snapshot.rooms.filter((room) => room.joined).map((room) => room.id));
		if (you !== this.user) {
			this.user = you;
			this.known = ids;
			return [];
		}
		// Creating a room, or anything sent to this one, such as a join, or a post a server may join you for (§4.2.2).
		const asked = (roomId: string) => this.started.has(roomId)
			|| snapshot.pending.some((request) => (request.method === 'room_set' && request.room === undefined) || request.room === roomId);
		const arrived = snapshot.rooms.filter((room) => room.joined && !this.known.has(room.id) && !asked(room.id));
		this.known = ids;
		this.added = arrived.map((room) => room.id);
		return arrived.filter(isPrivateRoom).map((room) => room.id);
	}
}
