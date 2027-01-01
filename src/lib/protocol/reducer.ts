import { reactionKey } from './custom-emoji';
import {
	decodeMembership,
	decodeMessage,
	decodeReactions,
	decodeRoom,
	isJsonObject,
	type Identity,
	type MembershipEntry,
	type MessageRecord,
	type ReactionSet,
	type RoomRecord
} from './types';

/**
 * Messages currently homed in one room, in numeric `message_id` order, with
 * their aggregated reactions. Instances are immutable: the client publishes a
 * new object whenever the room's messages or reactions change.
 */
export interface TimelineState {
	room: string;
	/** Latest snapshot per `message_id`, only for messages whose `room_id` is this room. */
	events: Readonly<Record<string, MessageRecord>>;
	/** `message_id`s in ascending numeric order. */
	order: readonly string[];
	/**
	 * Aggregated reactions per `message_id`, present only for messages that are
	 * not tombstones and have at least one non-empty set (§4.7).
	 */
	reactions: Readonly<Record<string, ReactionSummary[]>>;
	/**
	 * The room's membership records (§4.2.2) as logged, each at its own
	 * `log_id`, ascending: what join and leave lines are drawn from. Unlike the
	 * member list, superseded records stay: every change keeps its place.
	 */
	memberships: readonly MembershipRecord[];
}

/** One logged membership record of a room: its entries, one per user, at one `log_id`. */
export interface MembershipRecord {
	log_id: string;
	entries: readonly { user: Identity; joined: boolean }[];
}

/** One emoji on one message, aggregated across every user's set. */
export interface ReactionSummary {
	emoji: string;
	count: number;
	/** In the order each began holding the emoji, as their current run of sets with it did (§4.7). */
	user_ids: string[];
	/** Identities as last seen in each user's reaction set, in `user_ids` order. */
	users: Identity[];
	/** Whether the viewing user's own set contains the emoji. */
	mine: boolean;
}

export function createTimeline(room: string): TimelineState {
	return { room, events: Object.create(null), order: [], reactions: Object.create(null), memberships: NO_MEMBERSHIPS };
}

const NO_MEMBERSHIPS: readonly MembershipRecord[] = Object.freeze([]);

export function timelineEvents(state: TimelineState): MessageRecord[] {
	return state.order.map((id) => state.events[id]);
}

/** Numeric comparison of positive decimal IDs (`"9" < "10"`). */
export function compareLogIds(a: string, b: string): number {
	if (a.length !== b.length) return a.length < b.length ? -1 : 1;
	return a < b ? -1 : a > b ? 1 : 0;
}

/** Unicode code point order (not UTF-16 unit order), as the wire fixtures' reaction projection sorts. */
export function compareCodePoints(a: string, b: string): number {
	const left = [...a], right = [...b];
	for (let index = 0; index < Math.min(left.length, right.length); index++) {
		const difference = left[index].codePointAt(0)! - right[index].codePointAt(0)!;
		if (difference !== 0) return difference < 0 ? -1 : 1;
	}
	return left.length < right.length ? -1 : left.length > right.length ? 1 : 0;
}

/** Of two forms of one reaction entry, whether `a` is the one to show: more U+FE0F, else first in code point order. */
function moreQualified(a: string, b: string): boolean {
	return a.length !== b.length ? a.length > b.length : compareCodePoints(a, b) < 0;
}

/**
 * Where a user's reaction entry was seen: its record's `log_id`, then the order its set arrived in, which within one
 * record is mostly the order of its elements (a folded record's, §4.3.4; not for an element already received live at
 * that `log_id`), then the entry's place in the set.
 */
interface Sighting {
	log_id: string;
	arrival: number;
	index: number;
}

function compareSightings(a: Sighting, b: Sighting): number {
	return compareLogIds(a.log_id, b.log_id) || a.arrival - b.arrival || a.index - b.index;
}

/** `compareSightings`, with none (not expected: every set held was seen) last. */
function compareFirst(a: Sighting | undefined, b: Sighting | undefined): number {
	return a && b ? compareSightings(a, b) : a ? -1 : b ? 1 : 0;
}

/** A user's reaction set as seen (`reactionSeen`): each entry (`reactionKey`) at its first place in the set. */
interface SeenSet {
	log_id: string;
	arrival: number;
	entries: Map<string, number>;
}

/**
 * Where a user's current run of holding an entry began: the earliest of their sets from the latest back that all
 * hold it. Undefined when the latest doesn't.
 */
function runStart(seen: readonly SeenSet[], key: string): Sighting | undefined {
	let start: SeenSet | undefined;
	for (let at = seen.length - 1; at >= 0 && seen[at].entries.has(key); at--) start = seen[at];
	return start && { log_id: start.log_id, arrival: start.arrival, index: start.entries.get(key)! };
}

/** A room record that changed the room's title (`''` when cleared), at that record's `log_id`. */
export interface RoomRename {
	log_id: string;
	title: string;
	previous: string;
}

/** One user's membership of a room as the store keeps it. */
interface MemberEntry {
	/** A membership's recorded `user`, or the current object a listing gave. */
	user: Identity;
	joined: boolean;
	/** The membership record's `log_id`; absent for a member a listing gave. */
	log_id?: string;
}

/**
 * How one user's membership record changes how many have joined, from what was known of them: a user the listing left
 * out was in the room if they leave it, and not if they join.
 */
function countChange(known: MemberEntry | undefined, joined: boolean): number {
	return Number(joined) - Number(known ? known.joined : !joined);
}

/** A room's members: seeded from a `members` listing, kept current by memberships. */
interface MemberState {
	/** The listing that seeded it was complete as of this `log_id`: records at or below it are already in it. */
	asOf?: string;
	/** A listing seeded it. Without one the entries are only whoever has records here, never known to be everyone. */
	listed?: true;
	entries: Map<string, MemberEntry>;
	/** How many have joined, listed or not, where the listing said (`member_count`), kept current by memberships. */
	count?: number;
	/** The joined members, built on demand and kept until the next change, so snapshots can compare it by identity. */
	list?: Identity[];
}

/**
 * A room's membership records in log order. Records are immutable: adding an
 * entry to one replaces it, and the published list is rebuilt only after a
 * change, so snapshots can compare it by identity.
 */
interface MembershipLog {
	/** Ascending by `log_id`; live records land at the end. */
	records: MembershipRecord[];
	published?: readonly MembershipRecord[];
}

/**
 * The client-side record stores (PROTOCOL.md §2.3): one room record per
 * `room_id`, one message snapshot per `message_id`, one reaction set per
 * `(message_id, user_id)`, one membership per `(room_id, user_id)`. Every
 * record replaces the stored one only when its `log_id` is numerically
 * greater, or it is a tombstone replacing a message at the same `log_id`,
 * regardless of source or arrival order; a room record without
 * `log_id` (a server without capability `history`) always replaces. Messages are
 * indexed by their current `room_id`, so a move snapshot re-homes a message
 * instead of duplicating it.
 *
 * A room's member list starts from a complete `members` listing (§4.2.2),
 * which reflects every membership up to the room's `latest_log_id` at the
 * time, and memberships above that apply on top.
 *
 * Every mutating call records the rooms whose projection changed; callers
 * drain them with `takeTouched()`.
 */
export class ProtocolStore {
	private readonly roomRecords = new Map<string, RoomRecord>();
	/** Every logged room record's title by `log_id`, per room, superseded or not: what renames are read from. */
	private readonly roomTitles = new Map<string, Map<string, string>>();
	private readonly messageRecords = new Map<string, MessageRecord>();
	private readonly reactionSets = new Map<string, Map<string, ReactionSet>>();
	/**
	 * Each user's reaction sets seen on each message, by message, then the `user_id` the set was held under, in log
	 * order: the superseded and the late ones too, as history pages load older records after newer ones. What the
	 * order reactions show in is read from (§4.7, `runStart`). All of them: a run can go on from a retired ID's sets
	 * into its current one's (seenAs), which a merge learned later can join.
	 */
	private readonly reactionSeen = new Map<string, Map<string, SeenSet[]>>();
	/** How many reaction sets have arrived, for `SeenSet.arrival`. */
	private reactionArrivals = 0;
	private readonly homes = new Map<string, Set<string>>();
	private readonly memberships = new Map<string, MemberState>();
	private readonly membershipLogs = new Map<string, MembershipLog>();
	private touched = new Set<string>();
	private readonly observers = new Set<(change: StoreChange) => void>();
	/** Retired `user_id`s by the current one that replaced each (§3.3.3), as the client keeps them (`aliasSenders`). */
	private senderAliases: ReadonlyMap<string, string> = new Map();
	/** Each retired `user_id` by the IDs it was retired into, through later changes too, as this client was told (`noteRetired`). */
	private readonly retiredTargets = new Map<string, Set<string>>();
	/** Each message a timeline shows under its sender's current `user_id` (`shown`): the same object while that holds. */
	private readonly shownAs = new WeakMap<MessageRecord, MessageRecord>();
	/** The record each of those shows (`recorded`). */
	private readonly recordOf = new WeakMap<MessageRecord, MessageRecord>();

	/** Calls `listener` with each change to the stored records, as it is made, until the returned function is called. */
	observe(listener: (change: StoreChange) => void): () => void {
		this.observers.add(listener);
		return () => this.observers.delete(listener);
	}

	private changed(change: StoreChange): void {
		for (const observer of this.observers) observer(change);
	}

	room(roomId: string): RoomRecord | undefined {
		return this.roomRecords.get(roomId);
	}

	/** Every stored room record, each room's latest. */
	roomList(): RoomRecord[] {
		return [...this.roomRecords.values()];
	}

	message(messageId: string): MessageRecord | undefined {
		return this.messageRecords.get(messageId);
	}

	/**
	 * Shows messages under their senders' current `user_id`s, by `aliases` (retired IDs by the current one that
	 * replaced each, one step from it), which the caller keeps current, calling `sendersRetired` as it changes.
	 */
	aliasSenders(aliases: ReadonlyMap<string, string>): void {
		this.senderAliases = aliases;
	}

	/**
	 * A message as a timeline shows it: sent by who its sender is now. A `user_id` change (§3.3.3: a guest that
	 * became an account, a rename, a merge) leaves what this client already holds under the old ID: a server that
	 * rewrites the records says nothing of it, and a copy at a `log_id` held already is not taken (the replay rule).
	 * Unshown, one person's messages would read as two people's, and as not yours. What is stored, kept and exported
	 * stays as it was received.
	 */
	shown(record: MessageRecord): MessageRecord {
		const current = this.senderAliases.size ? this.senderAliases.get(record.from.user_id) : undefined;
		if (current === undefined) return record;
		const kept = this.shownAs.get(record);
		if (kept?.from.user_id === current) return kept;
		const shown = { ...record, from: { ...record.from, user_id: current } };
		this.shownAs.set(record, shown);
		this.recordOf.set(shown, record);
		return shown;
	}

	/**
	 * `old` was retired into `next` (§3.3.3), as told: so were the IDs retired into `old` before. Orders the sets of
	 * two IDs of one person held at the same `log_id` (tieOrder), and makes their memberships of a room one, so the
	 * person is counted once, and is gone once `next` leaves: a member if either was, as a server merging two accounts
	 * keeps every room of both, at the later `log_id`, so neither's older record replays over it.
	 */
	noteRetired(old: string, next: string): void {
		for (const [roomId, state] of this.memberships) {
			const retired = state.entries.get(old);
			if (!retired) continue;
			const current = state.entries.get(next);
			const joined = retired.joined || current?.joined === true;
			const log_id = current?.log_id === undefined ? retired.log_id : retired.log_id === undefined || compareLogIds(current.log_id, retired.log_id) >= 0 ? current.log_id : retired.log_id;
			const user = current && (current.joined || !retired.joined) ? current.user : { ...retired.user, user_id: next };
			state.entries.delete(old);
			state.entries.set(next, { user, joined, ...(log_id !== undefined ? { log_id } : {}) });
			if (state.count !== undefined && current) state.count += Number(joined) - Number(retired.joined) - Number(current.joined);
			state.list = undefined;
			this.touched.add(roomId);
		}
		for (const targets of this.retiredTargets.values()) if (targets.has(old)) targets.add(next);
		const targets = this.retiredTargets.get(old) ?? new Set<string>();
		targets.add(next);
		this.retiredTargets.set(old, targets);
	}

	/** The record a message `shown` shows, as the server logged it; any other message is its own. */
	recorded(message: MessageRecord): MessageRecord {
		return this.recordOf.get(message) ?? message;
	}

	/**
	 * `userIds` were retired, or now show as another (`aliasSenders`): the rooms with their messages, or with their
	 * reaction sets, show them again.
	 */
	sendersRetired(userIds: ReadonlySet<string>): void {
		for (const message of this.messageRecords.values()) if (userIds.has(message.from.user_id)) this.touched.add(message.room_id);
		for (const [messageId, sets] of this.reactionSets) {
			if (!this.anyIn(userIds, sets)) continue;
			const home = this.messageRecords.get(messageId)?.room_id;
			if (home !== undefined) this.touched.add(home);
		}
	}

	/** Every room that has a stored record, at least one message homed in it, or known members. */
	roomIds(): string[] {
		const ids = new Set(this.roomRecords.keys());
		for (const [roomId, messages] of this.homes) if (messages.size) ids.add(roomId);
		for (const roomId of this.memberships.keys()) ids.add(roomId);
		return [...ids];
	}

	/** `message_id`s currently homed in the room, ascending numerically. */
	messageIdsIn(roomId: string): string[] {
		return [...(this.homes.get(roomId) ?? [])].sort(compareLogIds);
	}

	messagesIn(roomId: string): MessageRecord[] {
		return this.messageIdsIn(roomId).map((id) => this.messageRecords.get(id)!);
	}

	/**
	 * One user's set on one message, if any, by who reactors are now (currentSets): a set held under a retired ID
	 * of theirs counts as theirs.
	 */
	reactionSet(messageId: string, userId: string): ReactionSet | undefined {
		const sets = this.reactionSets.get(messageId);
		if (!sets || !this.senderAliases.size || !this.anyAliased(sets.keys())) return sets?.get(userId);
		for (const set of this.currentSets(messageId) ?? []) if (set.from.user_id === userId) return set;
		return undefined;
	}

	/**
	 * A message's reaction sets by who each reactor is now (aliasSenders), as `shown` shows senders: a set held
	 * under a retired ID counts as its current one's, and where both are held, the later one stands, as each set
	 * replaces its user's (§4.7) and as a server that rewrites a merged account's records keeps it. At the same
	 * `log_id` (one record holding both, as a move logs every set on a message), as such a server keeps it
	 * (tieOrder).
	 */
	private currentSets(messageId: string): Iterable<ReactionSet> | undefined {
		const sets = this.reactionSets.get(messageId);
		if (!sets || !this.senderAliases.size || !this.anyAliased(sets.keys())) return sets?.values();
		return Array.from(this.heldSets(sets), (entry) => entry.set);
	}

	/** `currentSets` where some of `sets` is held under a retired ID, each with the `user_id` it is held under. */
	private heldSets(sets: ReadonlyMap<string, ReactionSet>): Iterable<{ set: ReactionSet; held: string }> {
		const byUser = new Map<string, { set: ReactionSet; held: string }>();
		for (const set of sets.values()) {
			const held = set.from.user_id;
			const current = this.senderAliases.get(held);
			const shown = current === undefined ? set : { ...set, from: { ...set.from, user_id: current } };
			const kept = byUser.get(shown.from.user_id);
			const order = kept ? compareLogIds(shown.log_id, kept.set.log_id) || this.tieOrder(held, kept.held) : 1;
			if (order > 0) byUser.set(shown.from.user_id, { set: shown, held });
		}
		return byUser.values();
	}

	/** Whether `sets` holds a set of any of `userIds`. */
	private anyIn(userIds: ReadonlySet<string>, sets: ReadonlyMap<string, unknown>): boolean {
		for (const userId of userIds) if (sets.has(userId)) return true;
		return false;
	}

	/** Whether any of `userIds` is retired (aliasSenders). */
	private anyAliased(userIds: Iterable<string>): boolean {
		for (const userId of userIds) if (this.senderAliases.has(userId)) return true;
		return false;
	}

	/**
	 * Which of two IDs of one person stands where one record holds both their sets: positive for `left`. A server
	 * that rewrites a merged account's records keeps, at each change, the set of the ID retired into where the
	 * record holds both, and otherwise moves the old ID's set to it. So the current ID stands over a retired one,
	 * an ID over one that was retired into it (noteRetired), and otherwise the one retired first, whose set was
	 * moved first and stood at the later change. Changes told together when a client resumes, each to the
	 * current ID, newest first, and aliases restored from what this device kept, don't say which came first: for
	 * those this can differ from the server. Only for sets at the same `log_id`, which are rare: it reads the
	 * aliases in order.
	 */
	private tieOrder(left: string, right: string): number {
		const leftRetired = this.senderAliases.has(left);
		const rightRetired = this.senderAliases.has(right);
		if (!leftRetired || !rightRetired) return leftRetired === rightRetired ? 0 : leftRetired ? -1 : 1;
		if (this.retiredTargets.get(right)?.has(left)) return 1;
		if (this.retiredTargets.get(left)?.has(right)) return -1;
		for (const retired of this.senderAliases.keys()) {
			if (retired === left) return 1;
			if (retired === right) return -1;
		}
		return 0;
	}

	/**
	 * Aggregated reactions for a message: undefined for tombstones, for
	 * messages without a non-empty set, and (by default) for messages that are
	 * not loaded. Entries that differ only in U+FE0F are one (§4.7), shown as
	 * the form with the most U+FE0F, the fully-qualified one. Entries show in
	 * the order they appeared on the message (§4.7), and each entry's users in
	 * the order they reacted with it: each user from where their current run
	 * of holding it began, by the records seen (`runStart`), by `log_id`, not
	 * by when each arrived. An entry goes by the earliest of those who hold it
	 * now, so it shows where a client that reads the log from the start would
	 * put it.
	 */
	reactions(messageId: string, you?: string): ReactionSummary[] | undefined {
		const message = this.messageRecords.get(messageId);
		if (!message || message.deleted === true) return undefined;
		const sets = this.reactionSets.get(messageId);
		if (!sets) return undefined;
		const seen = this.reactionSeen.get(messageId);
		const aliased = this.senderAliases.size > 0 && this.anyAliased(sets.keys());
		const byEntry = new Map<string, { emoji: string; users: Map<string, Identity>; starts: Map<string, Sighting>; first?: Sighting }>();
		for (const item of aliased ? this.heldSets(sets) : sets.values()) {
			const set = 'held' in item ? item.set : item;
			const mine = aliased ? this.seenAs(seen, set.from.user_id) : seen?.get(set.from.user_id);
			for (const emoji of set.emojis) {
				const key = reactionKey(emoji);
				let entry = byEntry.get(key);
				if (!entry) byEntry.set(key, (entry = { emoji, users: new Map(), starts: new Map() }));
				else if (moreQualified(emoji, entry.emoji)) entry.emoji = emoji;
				entry.users.set(set.from.user_id, set.from);
				const start = mine && runStart(mine, key);
				if (!start) continue;
				entry.starts.set(set.from.user_id, start);
				if (!entry.first || compareSightings(start, entry.first) < 0) entry.first = start;
			}
		}
		if (!byEntry.size) return undefined;
		const entries = [...byEntry.values()].sort((a, b) => compareFirst(a.first, b.first));
		return entries.map(({ emoji, users, starts }) => {
			const userIds = [...users.keys()].sort((a, b) => compareFirst(starts.get(a), starts.get(b)));
			return {
				emoji,
				count: userIds.length,
				user_ids: userIds,
				users: userIds.map((id) => users.get(id)!),
				mine: you !== undefined && users.has(you)
			};
		});
	}

	/**
	 * A person's sets seen, under every ID of theirs (aliasSenders), in log order: a run of holding an entry goes on
	 * across a merge, as a server that rewrites a merged account's records shows it. Of two sets at one `log_id`, the
	 * one that stands (tieOrder).
	 */
	private seenAs(seen: ReadonlyMap<string, SeenSet[]> | undefined, userId: string): SeenSet[] | undefined {
		const lists: { held: string; set: SeenSet }[] = [];
		for (const [held, list] of seen ?? []) {
			if ((this.senderAliases.get(held) ?? held) === userId) for (const set of list) lists.push({ held, set });
		}
		lists.sort((a, b) => compareLogIds(a.set.log_id, b.set.log_id) || this.tieOrder(a.held, b.held));
		// At one log_id the standing set sorts last; keep only it.
		return lists.filter((entry, at) => at === lists.length - 1 || lists[at + 1].set.log_id !== entry.set.log_id).map((entry) => entry.set);
	}

	/** Install a room record by the replay rule. Returns whether it replaced the stored one. */
	putRoom(record: RoomRecord): boolean {
		if (record.log_id !== undefined) {
			let titles = this.roomTitles.get(record.room_id);
			if (!titles) this.roomTitles.set(record.room_id, (titles = new Map()));
			if (!titles.has(record.log_id)) {
				titles.set(record.log_id, record.title ?? '');
				this.touched.add(record.room_id);
			}
		}
		const current = this.roomRecords.get(record.room_id);
		if (current && record.log_id !== undefined && current.log_id !== undefined && compareLogIds(record.log_id, current.log_id) <= 0) {
			return false;
		}
		this.roomRecords.set(record.room_id, record);
		this.touched.add(record.room_id);
		this.changed({ kind: 'room', record });
		return true;
	}

	/**
	 * The least `log_id` of the room's records seen: its creation when that
	 * record was seen, and in any case a position that edits don't move.
	 */
	firstRoomLogId(roomId: string): string | undefined {
		let first: string | undefined;
		for (const logId of this.roomTitles.get(roomId)?.keys() ?? []) if (first === undefined || compareLogIds(logId, first) < 0) first = logId;
		return first;
	}

	/**
	 * The room's title changes, ascending: each logged room record whose title
	 * differs from the record just before it among those seen. History
	 * compaction may drop records, so a rename between two unseen ones is missed.
	 */
	roomRenames(roomId: string): RoomRename[] {
		const titles = [...(this.roomTitles.get(roomId) ?? [])].sort(([a], [b]) => compareLogIds(a, b));
		const renames: RoomRename[] = [];
		for (let index = 1; index < titles.length; index++) {
			const [logId, title] = titles[index];
			if (title !== titles[index - 1][1]) renames.push({ log_id: logId, title, previous: titles[index - 1][1] });
		}
		return renames;
	}

	/**
	 * Install a message snapshot by the replay rule, re-homing it on a move. At
	 * an equal `log_id` a tombstone wins (§2.3), as a redacted copy does over an
	 * embedded one taken before redaction (§4.4).
	 */
	putMessage(record: MessageRecord): boolean {
		const current = this.messageRecords.get(record.message_id);
		if (current) {
			const order = compareLogIds(record.log_id, current.log_id);
			if (order < 0 || (order === 0 && (record.deleted !== true || current.deleted === true))) return false;
		}
		if (current && current.room_id !== record.room_id) {
			this.unhome(current.room_id, current.message_id);
		}
		this.messageRecords.set(record.message_id, record);
		this.home(record.room_id, record.message_id);
		this.changed({ kind: 'message', record });
		return true;
	}

	/**
	 * Install one user's reaction set by the replay rule. A set that doesn't replace the stored one still counts
	 * for the order reactions show in (`reactionSeen`).
	 */
	putReaction(set: ReactionSet): boolean {
		let sets = this.reactionSets.get(set.message_id);
		const current = sets?.get(set.from.user_id);
		const noted = this.noteSeen(set);
		if (current && compareLogIds(set.log_id, current.log_id) <= 0) {
			const home = this.messageRecords.get(set.message_id)?.room_id;
			if (noted && home !== undefined) this.touched.add(home);
			return false;
		}
		if (!sets) this.reactionSets.set(set.message_id, (sets = new Map()));
		sets.set(set.from.user_id, set);
		const home = this.messageRecords.get(set.message_id)?.room_id;
		if (home !== undefined) this.touched.add(home);
		this.changed({ kind: 'reaction', set });
		return true;
	}

	/** Adds the set to its user's sets seen (`reactionSeen`). Returns whether it is new there. */
	private noteSeen(set: ReactionSet): boolean {
		const arrival = this.reactionArrivals++;
		let byUser = this.reactionSeen.get(set.message_id);
		if (!byUser) this.reactionSeen.set(set.message_id, (byUser = new Map()));
		let seen = byUser.get(set.from.user_id);
		if (!seen) byUser.set(set.from.user_id, (seen = []));
		let at = seen.length;
		while (at > 0 && compareLogIds(seen[at - 1].log_id, set.log_id) > 0) at--;
		if (at > 0 && seen[at - 1].log_id === set.log_id) return false;
		const entries = new Map<string, number>();
		set.emojis.forEach((emoji, index) => {
			const key = reactionKey(emoji);
			if (!entries.has(key)) entries.set(key, index);
		});
		seen.splice(at, 0, { log_id: set.log_id, arrival, entries });
		return true;
	}

	/** Forgets a user's sets seen on a message (`reactionSeen`): every user's without `userId`. */
	private forgetSeen(messageId: string, userId?: string): void {
		const byUser = this.reactionSeen.get(messageId);
		if (userId !== undefined) byUser?.delete(userId);
		if (userId === undefined || !byUser?.size) this.reactionSeen.delete(messageId);
	}

	/**
	 * Start a room's member list from a `members` listing (§4.2.1,
	 * §4.2.3), current as of the room's `latest_log_id` in it (`asOf`).
	 * Memberships received with a greater `log_id` stay on top of it. `count`: its
	 * `member_count`, how many joined when it lists only some of them.
	 */
	seedMembers(roomId: string, members: readonly Identity[], asOf?: string, count?: number): void {
		const entries = new Map<string, MemberEntry>();
		for (const member of members) entries.set(member.user_id, { user: member, joined: true });
		const current = this.memberships.get(roomId);
		if (current && asOf !== undefined) {
			for (const [userId, entry] of current.entries) {
				if (entry.log_id === undefined || compareLogIds(entry.log_id, asOf) <= 0) continue;
				if (count !== undefined) count += countChange(entries.get(userId) ?? this.memberAsOf(roomId, userId, asOf), entry.joined);
				entries.set(userId, entry);
			}
		}
		this.memberships.set(roomId, { ...(asOf !== undefined ? { asOf } : {}), listed: true, entries, ...(count !== undefined ? { count } : {}) });
		this.touched.add(roomId);
	}

	/**
	 * What a user the listing left out was as of it (`asOf`), from the first record after it: in the room if that says
	 * they left, and not if it says they joined. Undefined without one.
	 */
	private memberAsOf(roomId: string, userId: string, asOf: string): MemberEntry | undefined {
		for (const record of this.membershipLogs.get(roomId)?.records ?? []) {
			if (compareLogIds(record.log_id, asOf) <= 0) continue;
			const entry = record.entries.find((entry) => entry.user.user_id === userId);
			if (entry) return { user: entry.user, joined: !entry.joined };
		}
		return undefined;
	}

	/**
	 * Install one user's membership by the replay rule (§4.2.2). Returns whether
	 * it changed the room's members. The entry is also kept in the room's
	 * membership log at its `log_id`, superseded or not.
	 */
	putMembership(entry: MembershipEntry): boolean {
		if (this.logMembership(entry)) this.changed({ kind: 'membership', entry });
		let state = this.memberships.get(entry.room_id);
		if (state?.asOf !== undefined && compareLogIds(entry.log_id, state.asOf) <= 0) return false;
		const current = state?.entries.get(entry.user.user_id);
		if (current?.log_id !== undefined && compareLogIds(entry.log_id, current.log_id) <= 0) return false;
		if (!state) this.memberships.set(entry.room_id, (state = { entries: new Map() }));
		if (state.count !== undefined) state.count += countChange(current, entry.joined);
		state.entries.set(entry.user.user_id, { user: entry.user, joined: entry.joined, log_id: entry.log_id });
		state.list = undefined;
		this.touched.add(entry.room_id);
		return true;
	}

	/**
	 * The room's members, in the order they were listed or joined, each as the
	 * listing or the membership record gave them; undefined when nothing is
	 * known about the room's members.
	 */
	members(roomId: string): Identity[] | undefined {
		return this.membership(roomId)?.list;
	}

	/**
	 * A room's members (`members`), and how many have joined where its listing said (`member_count`, §4.2.1), since it may
	 * list only some of them; `listed` when a listing gave them, rather than records alone. All in one, as a snapshot reads them of every room (perf budget).
	 */
	membership(roomId: string): Readonly<Pick<MemberState, 'list' | 'count' | 'listed'>> | undefined {
		const state = this.memberships.get(roomId);
		if (state) state.list ??= [...state.entries.values()].filter((entry) => entry.joined).map((entry) => entry.user);
		return state;
	}

	/**
	 * The room's membership records, ascending by `log_id`: the same array
	 * until the log changes.
	 */
	membershipLog(roomId: string): readonly MembershipRecord[] {
		const log = this.membershipLogs.get(roomId);
		if (!log) return NO_MEMBERSHIPS;
		log.published ??= Object.freeze([...log.records]);
		return log.published;
	}

	/** Keep one entry in its room's log, in place by `log_id`; a repeat of an entry already kept is ignored. Returns whether it was new. */
	private logMembership(entry: MembershipEntry): boolean {
		let log = this.membershipLogs.get(entry.room_id);
		if (!log) this.membershipLogs.set(entry.room_id, (log = { records: [] }));
		const { records } = log;
		// Live records arrive in order, so the place is almost always the end.
		let index = records.length;
		while (index > 0 && compareLogIds(records[index - 1].log_id, entry.log_id) > 0) index--;
		const current = index > 0 && records[index - 1].log_id === entry.log_id ? records[index - 1] : undefined;
		const added = { user: entry.user, joined: entry.joined };
		if (current) {
			if (current.entries.some((kept) => kept.user.user_id === entry.user.user_id)) return false;
			records[index - 1] = { log_id: entry.log_id, entries: [...current.entries, added] };
		} else {
			records.splice(index, 0, { log_id: entry.log_id, entries: [added] });
		}
		log.published = undefined;
		this.touched.add(entry.room_id);
		return true;
	}

	/**
	 * Drop the room's messages whose latest snapshot is below `floor` (retention eviction), with their reaction sets,
	 * and memberships logged below it.
	 */
	evictBefore(roomId: string, floor: string): void {
		this.changed({ kind: 'evict', room: roomId, floor });
		const log = this.membershipLogs.get(roomId);
		if (log?.records.length && compareLogIds(log.records[0].log_id, floor) < 0) {
			log.records = log.records.filter((record) => compareLogIds(record.log_id, floor) >= 0);
			log.published = undefined;
			this.touched.add(roomId);
		}
		for (const id of [...(this.homes.get(roomId) ?? [])]) {
			const message = this.messageRecords.get(id)!;
			if (compareLogIds(message.log_id, floor) >= 0) continue;
			this.messageRecords.delete(id);
			this.reactionSets.delete(id);
			this.forgetSeen(id);
			this.unhome(roomId, id);
		}
	}

	/**
	 * Clear a room's messages and their reaction sets (a history rebuild), and
	 * reaction sets logged in the room for messages that are not loaded. Its
	 * membership log stays: records never change at a `log_id`, the rebuild's
	 * history repeats the ones it still has, and live ones that arrived during
	 * it are not buffered for a replay.
	 */
	clearRoom(roomId: string, floor?: string): void {
		this.changed({ kind: 'clearRoom', room: roomId, ...(floor !== undefined ? { floor } : {}) });
		for (const id of [...(this.homes.get(roomId) ?? [])]) {
			this.messageRecords.delete(id);
			this.reactionSets.delete(id);
			this.forgetSeen(id);
			this.unhome(roomId, id);
		}
		for (const [messageId, sets] of this.reactionSets) {
			if (this.messageRecords.has(messageId)) continue;
			for (const [userId, set] of sets) {
				if (set.room_id !== roomId) continue;
				sets.delete(userId);
				this.forgetSeen(messageId, userId);
			}
			if (!sets.size) this.reactionSets.delete(messageId);
		}
		this.touched.add(roomId);
	}

	/**
	 * Drop a user the server removed with their records (§3.3.3): the messages they sent, with every reaction set
	 * on them, their reaction sets elsewhere, and their memberships, in member lists and membership logs alike.
	 * Returns the IDs of the messages it dropped.
	 */
	removeUser(userId: string): Set<string> {
		this.changed({ kind: 'removeUser', user: userId });
		const removed = new Set<string>();
		for (const [id, message] of [...this.messageRecords]) {
			if (message.from.user_id !== userId) continue;
			removed.add(id);
			this.messageRecords.delete(id);
			this.reactionSets.delete(id);
			this.forgetSeen(id);
			this.unhome(message.room_id, id);
		}
		for (const messageId of this.reactionSeen.keys()) this.forgetSeen(messageId, userId);
		for (const [messageId, sets] of this.reactionSets) {
			const set = sets.get(userId);
			if (!set) continue;
			sets.delete(userId);
			if (!sets.size) this.reactionSets.delete(messageId);
			const home = this.messageRecords.get(messageId)?.room_id ?? set.room_id;
			if (home !== undefined) this.touched.add(home);
		}
		for (const [roomId, state] of this.memberships) {
			const entry = state.entries.get(userId);
			if (!entry) continue;
			state.entries.delete(userId);
			if (entry.joined && state.count !== undefined) state.count--;
			state.list = undefined;
			this.touched.add(roomId);
		}
		for (const [roomId, log] of this.membershipLogs) {
			if (!log.records.some((record) => record.entries.some((entry) => entry.user.user_id === userId))) continue;
			log.records = log.records.flatMap((record) => {
				const entries = record.entries.filter((entry) => entry.user.user_id !== userId);
				return entries.length === record.entries.length ? [record] : entries.length ? [{ log_id: record.log_id, entries }] : [];
			});
			log.published = undefined;
			this.touched.add(roomId);
		}
		return removed;
	}

	clear(): void {
		this.changed({ kind: 'clear' });
		for (const roomId of this.roomIds()) this.touched.add(roomId);
		this.roomRecords.clear();
		this.roomTitles.clear();
		this.messageRecords.clear();
		this.reactionSets.clear();
		this.reactionSeen.clear();
		this.homes.clear();
		this.memberships.clear();
		this.membershipLogs.clear();
		this.retiredTargets.clear();
	}

	/**
	 * Everything stored, compacted (§4.3.4) as the store already is: each room's
	 * record, each message's latest snapshot, each user's latest reaction set
	 * per message, and every membership logged, ascending by `log_id` within a
	 * kind. What an export keeps (`$lib/archive`). With `roomId`, only that
	 * room's: its record, the messages homed in it with their reaction sets,
	 * and its memberships, which is what a mirror of one room keeps (`$lib/history`).
	 */
	records(roomId?: string): StoredRecords {
		const byLog = <T extends { log_id?: string }>(a: T, b: T) => compareLogIds(a.log_id ?? '0', b.log_id ?? '0');
		const memberships: MembershipEntry[] = [];
		for (const [room_id, log] of this.membershipLogs) {
			if (roomId !== undefined && room_id !== roomId) continue;
			for (const record of log.records) for (const entry of record.entries) memberships.push({ log_id: record.log_id, room_id, user: entry.user, joined: entry.joined });
		}
		const room = roomId === undefined ? undefined : this.roomRecords.get(roomId);
		const messages = roomId === undefined ? [...this.messageRecords.values()] : this.messagesIn(roomId);
		const sets = roomId === undefined ? [...this.reactionSets.values()] : messages.map((message) => this.reactionSets.get(message.message_id)).filter((set) => set !== undefined);
		return {
			rooms: roomId === undefined ? [...this.roomRecords.values()].sort(byLog) : room ? [room] : [],
			messages: messages.sort(byLog),
			reactions: sets.flatMap((byUser) => [...byUser.values()]).sort(byLog),
			memberships: memberships.sort(byLog)
		};
	}

	/** Rooms whose projection changed since the last call. */
	takeTouched(): Set<string> {
		const touched = this.touched;
		this.touched = new Set();
		return touched;
	}

	/** Build the immutable timeline of one room. */
	timeline(roomId: string, you?: string): TimelineState {
		const events: Record<string, MessageRecord> = Object.create(null);
		const reactions: Record<string, ReactionSummary[]> = Object.create(null);
		const order = this.messageIdsIn(roomId);
		const aliased = this.senderAliases.size > 0;
		for (const id of order) {
			const record = this.messageRecords.get(id)!;
			events[id] = aliased ? this.shown(record) : record;
			const summary = this.reactions(id, you);
			if (summary) reactions[id] = summary;
		}
		return { room: roomId, events, order, reactions, memberships: this.membershipLog(roomId) };
	}

	private home(roomId: string, messageId: string): void {
		let messages = this.homes.get(roomId);
		if (!messages) this.homes.set(roomId, (messages = new Set()));
		messages.add(messageId);
		this.touched.add(roomId);
	}

	private unhome(roomId: string, messageId: string): void {
		const messages = this.homes.get(roomId);
		if (!messages) return;
		messages.delete(messageId);
		if (!messages.size) this.homes.delete(roomId);
		this.touched.add(roomId);
	}
}

/**
 * One change to a store's records, as it is made (`ProtocolStore.observe`): a
 * record it took (only one that replaced what it had), the messages and
 * memberships a room's bound dropped (`evict`), a room's messages and reactions
 * cleared for a rebuild (`clearRoom`), a removed user's records (`removeUser`),
 * or everything (`clear`).
 */
export type StoreChange =
	| { kind: 'room'; record: RoomRecord }
	| { kind: 'message'; record: MessageRecord }
	| { kind: 'reaction'; set: ReactionSet }
	| { kind: 'membership'; entry: MembershipEntry }
	| { kind: 'evict'; room: string; floor: string }
	/** `floor`: the room's floor as it is rebuilt from; what lies below it is history the server no longer has. */
	| { kind: 'clearRoom'; room: string; floor?: string }
	| { kind: 'removeUser'; user: string }
	| { kind: 'clear' };

/** A store's records by kind (`ProtocolStore.records`). */
export interface StoredRecords {
	rooms: RoomRecord[];
	messages: MessageRecord[];
	reactions: ReactionSet[];
	memberships: MembershipEntry[];
}

/** Records decoded from one frame or history result, partitioned by kind. */
export interface DecodedRecords {
	rooms: RoomRecord[];
	messages: MessageRecord[];
	reactions: ReactionSet[];
	/** Embedded `reply_to` snapshots, each belonging to its own `room_id`. */
	embedded: MessageRecord[];
	memberships: MembershipEntry[];
}

export function emptyRecords(): DecodedRecords {
	return { rooms: [], messages: [], reactions: [], embedded: [], memberships: [] };
}

/**
 * Decode every record in a history result (§4.3): room records, message
 * snapshots, reaction sets, memberships, and embedded snapshots. A missing
 * array is empty. Records are not filtered by the requested room: a move
 * snapshot carries its destination `room_id`.
 */
export function decodeHistoryRecords(result: unknown): DecodedRecords {
	const decoded = emptyRecords();
	if (!isJsonObject(result)) return decoded;
	for (const value of Array.isArray(result.rooms) ? result.rooms : []) {
		const room = decodeRoom(value);
		if (room) decoded.rooms.push(room.record);
	}
	for (const value of Array.isArray(result.messages) ? result.messages : []) {
		const message = decodeMessage(value);
		if (!message) continue;
		decoded.messages.push(message.record);
		decoded.embedded.push(...message.embedded);
	}
	for (const value of Array.isArray(result.reactions) ? result.reactions : []) {
		decoded.reactions.push(...decodeReactions(value));
	}
	for (const value of Array.isArray(result.memberships) ? result.memberships : []) {
		decoded.memberships.push(...decodeMembership(value));
	}
	return decoded;
}

/** Install decoded records into a store; order is irrelevant under the replay rule. */
export function applyRecords(store: ProtocolStore, records: DecodedRecords): void {
	for (const room of records.rooms) store.putRoom(room);
	for (const message of records.messages) store.putMessage(message);
	for (const message of records.embedded) store.putMessage(message);
	for (const reaction of records.reactions) store.putReaction(reaction);
	for (const membership of records.memberships) store.putMembership(membership);
}
