/** The public shapes of `ChatClient`: its snapshot, handles, and request options. */
import type { RoomRename, TimelineState } from './reducer';
import type {
	JsonObject,
	Capability,
	Identity,
	MembershipEntry,
	MessageBody,
	MessageRecord,
	Embed,
	ReactionSet,
	RoomRecord,
	ServerParams
} from './types';

export type ConnectionStatus = 'idle' | 'connecting' | 'connected' | 'reconnecting' | 'offline';
export type MessageFormat = 'plain' | 'markdown';

/**
 * A transient notice (PROTOCOL.md §3.5, Appendix A.1): a `message` without
 * `message_id`, such as a `~private` command reply, or a local one such as a
 * command's error. It shows in its room for the session and is never stored
 * as a snapshot, so it never takes part in replay.
 */
export interface Notice {
	/** Unique within the session. */
	key: string;
	room_id: string;
	from: Identity;
	body?: MessageBody;
	/**
	 * Where it sits in the room's timeline: after every message whose
	 * `message_id` is at most this position, the newest the room had when the
	 * notice arrived.
	 */
	after: string;
	/** When it arrived, in epoch milliseconds (notices carry no `log_id`). */
	at: number;
	/**
	 * It arrived before this connection authenticated, such as a server's
	 * welcome. Servers send those again on each connection, so a new one
	 * replaces the last rather than stacking (PROTOCOL.md Appendix B).
	 */
	welcome?: boolean;
}

/**
 * One visible room: a room the user has joined on this connection (capability
 * `rooms`), else one a message arrived in, or a room opened without joining
 * it (`viewRoom`, `joined: false`). Threads are rooms with `parentRoomId`
 * (PROTOCOL.md §3.4, §4.2).
 */
export interface RoomSnapshot {
	id: string;
	/** Display title: the record's `title`, falling back to the `room_id`, or for a thread to "Untitled" (`untitled`), or for a private room to its members (`namedForMembers`). */
	title: string;
	/** A thread without a title: `title` is "Untitled", and where it's shown its `room_id` goes on hover. */
	untitled?: true;
	/**
	 * A top-level private room without a title (§4.2.4): `title` is its other
	 * members' names (`peopleTitle`), "Private room" when the server listed
	 * none of the others, or with no one else left, who was in it, as "Bob
	 * (left)" (`formerMembers`), else "You".
	 */
	namedForMembers?: true;
	/**
	 * The user has joined it (or, without capability `rooms`, it is a room messages
	 * arrive in): it delivers live. A room opened with `viewRoom` is not joined
	 * and changes only when it loads.
	 */
	joined: boolean;
	/** The stored room record (client fields plus `log_id`), without delivery fields. */
	record?: RoomRecord;
	/** Set for threads; fixed at creation. */
	parentRoomId?: string;
	/**
	 * The server keeps the room private (§4.2.4): only its members see it.
	 * Fixed at creation; absent means an ordinary room.
	 */
	private?: boolean;
	/** Your notifications from this room and its threads are paused until then (§4.5 `mute` with its `room_id`): epoch milliseconds, or `true`. Absent when not. */
	mutedUntil?: number | true;
	/** What the room is about (§3.4), CommonMark by convention; absent when empty. */
	description?: string;
	/**
	 * The least `log_id` of this room's records seen: where a thread's card
	 * stays put in its parent's feed while edits give the record new `log_id`s.
	 */
	firstRecordLogId?: string;
	/** Extension data from the room record (§4.12). */
	ext?: JsonObject;
	/** Title changes seen in the room's log, ascending (absent when none). */
	renames?: RoomRename[];
	/** Greatest `log_id` known in the room's log. */
	latestLogId?: string;
	/** Advertised lower bound of retrievable history, `null` when none. */
	historyLogId?: string | null;
	/**
	 * Messages homed in this room with their aggregated reactions. While an
	 * automatic history recovery runs the published timeline is held (empty
	 * for a rebuild) and replaced when the recovery completes or fails.
	 */
	timeline: TimelineState;
	/** An automatic history recovery is running. */
	recovering: boolean;
	/** The last recovery or `loadRoom` failed; `loadRoom` retries. */
	recoveryError?: string;
	/**
	 * Its history waits out a refused `history` request's `retry_after`
	 * (`limits.history`): a page was refused, or is held until the wait is
	 * over. It loads again by itself then.
	 */
	limited?: true;
	/**
	 * History for this room has been loaded on this connection: always true
	 * without capability `history`; for top-level rooms after the first recovery; for
	 * threads after `loadRoom` completed.
	 */
	loaded: boolean;
	/**
	 * A thread loaded on an earlier connection, kept through the drop: its records are those it had, and its next
	 * load catches up from where it was. Not `loaded` until then, but what it has stands meanwhile.
	 */
	resumed?: true;
	/** A `loadRoom` request is in flight. */
	loading: boolean;
	/**
	 * A thread loaded newest-first has older records to fetch with
	 * `loadOlder`; its message count is a lower bound until they are.
	 */
	olderAvailable?: boolean;
	/**
	 * While `olderAvailable`: the `log_id` the oldest page loaded starts at. Older records are before it, whatever the
	 * `message_id`s loaded (a message moved in keeps its own, older one).
	 */
	olderBefore?: string;
	/**
	 * Records older than the server keeps (below `historyLogId`) are loaded, from this device's history: what only it
	 * has. The server can't take a reply to them.
	 */
	localLoaded?: true;
	/** A `loadOlder` request is in flight. */
	loadingOlder?: boolean;
	/** Your read cursor in this room (§4.6), as the server last reported or you advanced it. */
	readMessageId?: string;
	/**
	 * The other members' read cursors in a private room, where the server
	 * shows read receipts (`ext.settings.read_receipts` `'private'`): each
	 * reader's `user_id` and the message they read through, by `user_id`.
	 * Absent elsewhere, and while nobody else's is known.
	 */
	readers?: ReadonlyArray<{ user_id: string; message_id: string }>;
	/**
	 * The room's members (§4.2.2): started from a complete `members` listing
	 * (`room_list` with `members`, or `room_update` `joined`) and kept current by
	 * the memberships received live and in history. Each is the listed or
	 * recorded user object; render it through the kept one. Undefined until
	 * a listing gave them: memberships alone don't say who else is in it.
	 */
	members?: Identity[];
	/**
	 * How many users have joined, where the server said (§4.2.1), kept current
	 * by memberships. It listed only some of them in `members` when this is more
	 * (`hasUnlisted`): read how many there are with `memberTotal`, not from `members`.
	 */
	memberCount?: number;
	/** Who was in an untitled private room (`namedForMembers`) that only you are left in, where a record here says; absent otherwise. */
	formerMembers?: Identity[];
	/** Transient notices shown in this room this session, in arrival order. */
	notices: readonly Notice[];
}

/**
 * A visible room as `room_list` returns it (§4.2.1): its record, its head,
 * and its members. Listing a room does not join it.
 */
export interface RoomListing {
	id: string;
	/** As in `RoomSnapshot`, with `untitled`. */
	title: string;
	untitled?: true;
	record: RoomRecord;
	/** As in `RoomSnapshot`. */
	firstRecordLogId?: string;
	parentRoomId?: string;
	latestLogId?: string;
	historyLogId?: string | null;
	/** The room's members when the listing asked for them (`members: true`), else empty. */
	members: Identity[];
	/** The total when the server truncated `members` (§4.2.1). */
	memberCount?: number;
	/** The user has joined it: it is in the joined set on this connection. */
	joined: boolean;
}

/**
 * What a wait the server asked for (`retry_after`, §1.1) holds back: further
 * requests of the refused request's method, `history` pages or `message`
 * sends (with files or without); or, with extension `ext:limits`, the
 * category the server gave: posts, reactions, joins, leaves and room changes
 * (`write`), or only requests that add an upload (`upload`).
 */
/**
 * A page of one room's history fetched without installing it (`ChatClient.fetchOlder`): its records that belong to
 * the room (a snapshot of a message moved elsewhere is in the log too, and left out), and where the page starts.
 */
export interface FetchedPage {
	messages: MessageRecord[];
	reactions: ReactionSet[];
	memberships: MembershipEntry[];
	/** The page's first `log_id` (§4.3.2): the next page back ends just before it. None for an empty page. */
	first?: string;
	/** More records lie before `first`, within the bounds asked. */
	more: boolean;
}

export type LimitScope = 'history' | 'message' | 'write' | 'upload';

/** A wait the server asked for: until requests of its scope go again, in epoch milliseconds. */
export interface LimitWait {
	until: number;
}

/**
 * A request refused with `retry_after` (§1.1): what it holds back (`scope`,
 * undefined when that is only itself), when that may go again (`retryAt`,
 * epoch milliseconds), the server's own words, and the refused request's
 * `method`. `message` is the same as one line, for callers that show only text.
 */
export class RateLimitError extends Error {
	readonly code = -32002;
	constructor(
		message: string,
		readonly serverMessage: string,
		readonly retryAt: number,
		readonly scope?: LimitScope,
		readonly method?: string
	) {
		super(message);
		this.name = 'RateLimitError';
	}
}

/** The room a client posts to without naming one: the server's default room (§3.5), before its `room_id` is known. */
export const DEFAULT_ROOM_ID = '';

/** A file this client is writing to an embed's `write_url` (§4.8.3). */
export interface UploadState {
	name: string;
	/** An image's dimensions as sent, shown while pending; the server fills in `og` once written. */
	width?: number;
	height?: number;
	/** Fraction written, 0–1, once the write started. */
	progress?: number;
	/** Why the write failed; the server then publishes the message without the embed. */
	failed?: string;
	/** The file itself on this device, as an object URL, to show while it's written: an image's. */
	preview?: string;
}

/** A file for an upload embed, with an image's dimensions when known. */
export interface UploadFile {
	file: File;
	/** The embed's `title` (§4.8.4); the file's name when absent. */
	title?: string;
	width?: number;
	height?: number;
	/** The file as an object URL, shown in its place while it's written (`UploadState.preview`). */
	preview?: string;
}

export interface PendingOperation {
	id: string;
	method: string;
	room?: string;
	messageId?: string;
	createdAt: number;
}

/** A typing indicator shown for another user (§4.6). */
export interface TypingSnapshot {
	room: string;
	from: Identity;
}

export type Capabilities = Record<Capability, boolean>;

export interface ClientSnapshot {
	status: ConnectionStatus;
	/** True once the server has accepted this connection's auth request. */
	authenticated: boolean;
	authBusy?: boolean;
	/** Signed in to a registered account (a passkey, an email, an external sign-in, or a kept token), not as a guest. */
	passkeySession?: boolean;
	/**
	 * How this browser signed in to that account: `token` means a kept token
	 * is its only way back in here, worth adding another way to (§3.2.1);
	 * `link`, a sign-in link of no proposal made here, kept from before links
	 * could only be email ones (§4.11).
	 */
	signedInWith?: 'webauthn' | 'email' | 'external' | 'link' | 'token';
	/** How this browser can get back into the account: how it signed in, then what it added (§4.10, §4.11). */
	signInMethods?: Array<'webauthn' | 'email' | 'external' | 'link' | 'token'>;
	/**
	 * A registered session is kept for this server (a token to resume with),
	 * whether or not this connection has resumed it yet.
	 */
	keptSession?: boolean;
	/** The sign-in guard is held by a passkey ceremony (true) or an addition's approval (false). */
	passkeyBusy?: boolean;
	/**
	 * An email sign-in proposal waiting for its code (§4.11): the server
	 * whose connection proposed it and alone takes the code, and the address
	 * the email went to. Gone once used, replaced, or once that connection
	 * closes (by the server, or on expiry); the proposal's link may still work
	 * after that.
	 */
	signInCode?: { scheme: 'email'; url: string; email?: string };
	/**
	 * Signed in as someone who only reads (`ext:permissions` with
	 * `write: false`, as a server may keep its guests): posting, reacting,
	 * joining, leaving, and room changes are denied.
	 */
	readOnly?: boolean;
	/**
	 * Your notifications are paused (§4.5 `mute` without `room_id`, from the
	 * server's `status`) until then, in epoch milliseconds, or `true` until
	 * resumed. Absent when not.
	 */
	mutedUntil?: number | true;
	/**
	 * Every room whose notifications are paused (§4.5 `mute` with `room_id`),
	 * joined or not, keyed by `room_id`: until then, or `true`. Absent when
	 * none is; each room in `rooms` also says its own as `mutedUntil`.
	 */
	roomMutes?: Record<string, number | true>;
	/** The server refused this device's `push_register` (§4.9): its message, until one succeeds. */
	pushError?: string;
	/**
	 * How the server's deliveries to this device's push registration go, as its latest `push_register` result said
	 * (§4.9.1): for the account signed in and the registration it has now. Absent until a result carries `state`,
	 * as a version 10 server's `{}` doesn't.
	 */
	pushStatus?: PushStatus;
	/** This connection's rooms are listed: joined ones (capability `rooms`), else the default room. */
	roomsListed?: boolean;
	error?: string;
	server?: ServerParams;
	/** Which optional features the current `server` frame advertises (§4). */
	capabilities: Capabilities;
	you?: Identity;
	/**
	 * Visible rooms in the order they were listed, joined, or opened (a
	 * `room_list` lists the most recently active first).
	 */
	rooms: RoomSnapshot[];
	activeRoom?: string;
	pending: PendingOperation[];
	typing: TypingSnapshot[];
	/**
	 * One kept user object per `user_id` (§3.3), merged field by field from
	 * every current object: `you`, `new` in `user`, and room `members` and
	 * `users`. Recorded objects (`from`, a membership's `user`) never merge
	 * into it. Render a user with `userIn`, which follows renames and falls
	 * back field by field to the recorded object the frame carries.
	 */
	users: Record<string, Identity>;
	/**
	 * Users whose `status` (and `seen`) in `users` is only held from before a resume's
	 * sign-in, which drops the kept statuses (§4.5.4): shown until the joined
	 * listing arrives or a fresh one comes, so nothing greys out meanwhile, but
	 * no longer kept. Absent when none is.
	 */
	heldStatuses?: string[];
	/**
	 * Every status held from before a resume's sign-in, until its joined listing arrives (or won't): what the
	 * member list showed then, by `user_id`. A list that sorts by status can keep this order meanwhile and change
	 * over once, rather than as each fresh status arrives.
	 */
	statusesBeforeResume?: Record<string, string>;
	/**
	 * Listings of rooms and threads to join kept from the last connection and not listed again on this one: `''` for
	 * `directory`, a parent's `room_id` for its `threadDirectory`. They show as they were, but don't yet say what this
	 * server lists: a link to a room missing from one should wait for the fresh listing. Absent when none is.
	 */
	keptListings?: string[];
	/**
	 * How many times what this device kept has been brought in (`ChatClient.restore`): what reads `keptTimeline`, which
	 * isn't in the snapshot, reads it again as this changes. Absent before the first.
	 */
	keptRestores?: number;
	/**
	 * When this client received the change of each other user's shown status
	 * from one it showed (not `offline`, not `""`) to `offline`, in epoch
	 * milliseconds: a floor under their `seen` (§4.5.2), which a server may
	 * record coarsely, for `shownSeen`. Only what this page saw happen on a
	 * signed-in connection, never yours, and only in memory. Absent when none is.
	 */
	sawOffline?: Record<string, number>;
	/**
	 * The latest recorded object seen per `user_id` (a message's or
	 * reaction's `from`, a membership's `user`), by `log_id`. Never merged into
	 * `users`: a fallback where no frame carries one, such as a mention in
	 * text, and what tells apart users who share a display name.
	 */
	recordedUsers: Record<string, Identity>;
	/** Retired `user_id`s mapped to the current identity that replaced them (a `user` notification with `old`), in one step however many changes since. */
	userAliases: Record<string, string>;
	/** Files being written to upload embeds, by `embed_id`. */
	uploads: Record<string, UploadState>;
	/**
	 * The server answered adding or removing another member (`room_join` or
	 * `room_leave` with `user_id`) `unsupported` (§4.2.2): don't offer it.
	 */
	memberChangesUnsupported?: boolean;
	/** Top-level rooms from the latest `room_list`, joined or not; undefined until listed. */
	directory?: RoomListing[];
	/** Threads per parent room from the latest `room_list` with `parent_room_id`. */
	threadDirectory: Record<string, RoomListing[]>;
	showReconnectDivider: boolean;
	/** Server supplied retry delay for the most recent temporary limit. */
	retryAfterMs?: number;
	/**
	 * The waits the server asked for (`retry_after`, §1.1) that are still on,
	 * by what they hold back (`LimitScope`). Meanwhile history requests wait
	 * to be sent, and the other requests a wait holds back are refused here
	 * without being sent. Absent when none is.
	 */
	limits?: Partial<Record<LimitScope, LimitWait>>;
	/** The server denied the connection (§1.1): no reconnect until the user acts (`retryNow`). */
	held?: boolean;
	/**
	 * This connection found no way to sign in by itself (no token to resume, and no `guest` in `auth`, or a registered
	 * session that never becomes a guest), and signs in as no one until the user chooses a way on the sign-in screen:
	 * whoever was signed in before is signed out.
	 */
	signInDeclined?: boolean;
	/**
	 * Held because the session comes back only by signing in again, and the
	 * way to: a passkey, an emailed code, the server's sign-in page, or a new
	 * token, from the sign-in screen. Nothing prompts on its own meanwhile.
	 */
	signInNeeded?: 'webauthn' | 'email' | 'external' | 'token';
	/**
	 * Held so (`signInNeeded`) because the server refused the session kept to
	 * resume: why, in its words (e.g. it takes members only now), for the
	 * sign-in screen.
	 */
	sessionRefused?: string;
	/**
	 * When the transport dropped (or failed to open) while the client kept
	 * running; cleared once a connection authenticates again. The protocol
	 * state is rebuilt from the new connection, so a UI that wants to stay put
	 * holds its own copy of the last authenticated snapshot meanwhile.
	 */
	disconnectedAt?: number;
	/**
	 * When this reconnect began where someone could see it: a drop while the
	 * page was shown, the page shown again after one while it was hidden, or a
	 * manual retry. Absent while the page is hidden, so a UI can keep quiet for
	 * a moment and count a stall only from when someone could see it.
	 */
	retryingSince?: number;
	/**
	 * The connection is being checked: the page came back after a while
	 * hidden (or the network did), and a ping waits on the socket's answer.
	 * Until one comes it may be dead, with nothing to say so yet; once it is
	 * found to be, a reconnect follows.
	 */
	checkingConnection?: boolean;
}

/**
 * The params of `push_register` (§4.9): `kind` is a key of `server.push`,
 * `url` identifies the registration, `push_id` names it in payloads, and the
 * rest is specific to the kind, such as a web push subscription's `subscription_keys` (version 10's `keys`).
 */
export interface PushRegistration extends JsonObject {
	kind: string;
	url: string;
}

/** A push registration's `state` and `reason` (§4.9.1), as a `push_register` result carries them. */
export interface PushStatus {
	/** `"on"`, `"failing"`, `"paused"`, or `"verifying"` (a webhook's); another value as the server sent it. */
	state: string;
	/** Why the latest verification or delivery failed, for programs: `<subject>: <reason>` by convention. */
	reason?: string;
}

export interface OperationHandle<T extends JsonObject = JsonObject> {
	id: string;
	promise: Promise<T>;
}

export interface MessageResult extends JsonObject {
	message_id: string;
}

export interface RoomResult extends JsonObject {
	room_id: string;
}

export interface SendOptions {
	/** The message replied to; it may be in any room. */
	replyTo?: string;
	embeds?: Embed[];
	/** The `user_id`s the message mentions (§3.5), sent as `body.mentions`. */
	mentions?: string[];
	/** Extension data (§4.12), sent only to a server with capability `ext`. */
	ext?: JsonObject;
	/**
	 * The request's `id`, for a message sent again with the same params as before (§1.2): one whose answer a lost
	 * connection took, which the server, having it already, answers without posting it twice. A new one without.
	 */
	requestId?: string;
}

/**
 * Changes to a saved message. Absent keys keep the latest snapshot's value;
 * `null` removes `reply_to`. Saves resubmit every client field (§4.4) except
 * `ext`, which the server merges (§4.12).
 */
export interface MessagePatch {
	room_id?: string;
	body?: MessageBody;
	reply_to?: string | null;
	/**
	 * `ext` keys to change: each replaces its value, a key with an empty value
	 * (`""`, `[]`, `{}`) is removed, and keys left out stay (§4.12). Sent only
	 * to a server with capability `ext`.
	 */
	ext?: JsonObject;
	/** `true` replaces it with a tombstone; `false` saves a tombstone back with `body` (a tombstone otherwise stays one). */
	deleted?: boolean;
}

/**
 * Changes an edit makes to a message's embeds (§4.8.2). Each embed is named
 * by its `embed_id`, or by its value on a server that stores embeds as given.
 */
export interface EmbedEdits {
	/** Saved without these; the server SHOULD delete what it hosted for them. */
	removed?: Embed[];
	/** New titles, such as an upload's file name (§4.8.4). */
	renamed?: Array<{ embed: Embed; title: string }>;
	/** New embeds, after those kept: an upload's (`uploadEmbeds`) has its write in the result (§4.8.3). */
	added?: Embed[];
}

export interface CreateRoomOptions {
	/** Creates a thread under this room. */
	parentRoomId?: string;
	/** Visible only to its members (§4.2.4); fixed at creation. */
	private?: boolean;
	title?: string;
	/** What the room is about, CommonMark by convention (§3.4). */
	description?: string;
	/** Extension data (§4.12), sent only to a server with capability `ext`. */
	ext?: JsonObject;
}

/**
 * Changes to a room's client fields, which `room_set` merges (§4.2.4). Absent
 * keys keep the room's value; `null` or `""` clears `title` or `description`.
 * `parent_room_id` and `private` are fixed at creation.
 */
export interface RoomPatch {
	title?: string | null;
	description?: string | null;
	/**
	 * `ext` keys to change: each replaces its value, a key with an empty value
	 * (`""`, `[]`, `{}`) is removed, and keys left out stay (§4.12). Sent only
	 * to a server with capability `ext`.
	 */
	ext?: JsonObject;
}

/**
 * How far one joined room is synced (§4.3.5): what a reload needs to go on from
 * where it was rather than start over (`ChatClient.keptState`, `restore`).
 */
export interface RoomSync {
	id: string;
	latestLogId?: string;
	historyLogId?: string | null;
	/** The effective lower bound F: nothing below it is kept. */
	floor?: string;
	/** A top-level room's recovery checkpoint C: everything up to it is in. */
	checkpoint?: string;
	/** A thread's load checkpoint T. */
	loadCheckpoint?: string;
	/** Where the oldest page in starts, and whether older pages may load from the server (`loadOlder`). */
	olderBefore?: string;
	hasOlder?: boolean;
}

/** What a signed-in session keeps of its rooms, to go on from after a reload (`ChatClient.keptState`). */
export interface KeptState {
	userId: string;
	/** The joined listing arrived: `rooms` is the whole joined set, and any other room kept is no longer joined. */
	complete: boolean;
	/**
	 * Each joined room, with its sync while that is settled: none while a
	 * recovery is under way, when what was kept of it before still holds.
	 */
	rooms: Array<{ id: string; sync?: RoomSync }>;
	/** The kept user objects, without `status` and `seen`, which are about now. */
	users: Identity[];
	/** Retired `user_id`s and the current ones that replaced them (`ClientSnapshot.userAliases`). */
	aliases?: Record<string, string>;
}

/** What `ChatClient.restore` takes: kept rooms with the records they had. */
export interface RestoredState {
	userId: string;
	complete: boolean;
	rooms: RoomSync[];
	users: Identity[];
	aliases?: Record<string, string>;
	records: { rooms: RoomRecord[]; messages: MessageRecord[]; reactions: ReactionSet[]; memberships: MembershipEntry[] };
}

export type WebSocketFactory = (url: string) => WebSocket;

export interface ChatClientOptions {
	serverUrl: string;
	displayName?: string;
	webSocketFactory?: WebSocketFactory;
	onChange?: (snapshot: ClientSnapshot) => void;
	/** The clock that times disconnections (epoch milliseconds); `Date.now` by default. */
	now?: () => number;
	/**
	 * How a top-level room without a checkpoint recovers (`HistoryStart`);
	 * `newest` by default. For the shared session fixtures (the protocol
	 * submodule), which page such a room `forward`: production code leaves it.
	 */
	historyStart?: HistoryStart;
	/**
	 * How many `history` requests may be out at a time on a connection; one by
	 * default, to pace them (`HISTORY_CONCURRENCY`). For the shared session fixtures,
	 * which interleave them: production code leaves it.
	 */
	historyConcurrency?: number;
	/**
	 * A connection opened before the client was made, to take for its first one rather than open its own
	 * (`$lib/protocol/early-connection`): asked once, with the client's server, as it first connects.
	 */
	earlyConnection?: (url: string) => { socket: WebSocket; open: boolean; frames: unknown[] } | undefined;
}

/**
 * How a top-level room recovers with no checkpoint to resume from (§4.3.5
 * step 3), on its first visit or after a rebuild: its `newest` page, older
 * ones loading on demand (`loadOlder`) as threads do, or every page
 * `forward` from the lower bound.
 */
export type HistoryStart = 'newest' | 'forward';
