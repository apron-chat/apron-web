import { describeError, isCancelled, type PasskeyStage } from './passkey-notes';
import { startupMark } from '../startup-marks';
import { requestPasskey, signalPasskeyLabel } from './webauthn';
import { uploadEmbeds, writeEmbed } from './embeds';
import { PROPOSAL_MS, SignInConnection, type RpcFailure } from './signin-connection';
import { PROPOSAL_KEPT_MS, findProposal, forgetProposal, newProposalState, rememberProposal, type ProposalScheme } from './proposals';
import { parseExternal, type CodeRedemption, type External } from './external';
import { ceremonyRpId, PasskeyPageNeeded, PasskeyPageOffered, passkeyRoute, passkeysOnlyFirstParty, usesPage } from './passkey-route';
import { isWebAuthnError } from './webauthn-error';
import {
	ProtocolStore,
	compareLogIds,
	createTimeline,
	decodeHistoryRecords,
	type DecodedRecords,
	type ReactionSummary,
	type StoreChange,
	type StoredRecords,
	type TimelineState
} from './reducer';
import {
	isJsonObject,
	isString,
	isLogId,
	isIdentity,
	cloneJson,
	decodeMessage,
	decodeRoom,
	decodeNotice,
	decodeReactions,
	decodeMembership,
	privateSender,
	systemScope,
	type JsonObject,
	type JsonValue,
	type Capability,
	type Identity,
	type MessageBody,
	type Embed,
	type MessageRecord,
	type RoomRecord,
	type ServerParams,
	type RoomDelivery,
	type RpcError,
	type WireFrame
} from './types';
import {
	DEFAULT_ROOM_ID,
	RateLimitError,
	type ChatClientOptions,
	type ClientSnapshot,
	type ConnectionStatus,
	type CreateRoomOptions,
	type EmbedEdits,
	type HistoryStart,
	type KeptState,
	type MessageFormat,
	type MessagePatch,
	type MessageResult,
	type LimitScope,
	type FetchedPage,
	type LimitWait,
	type Notice,
	type OperationHandle,
	type PushRegistration,
	type PushStatus,
	type RestoredState,
	type RoomListing,
	type RoomPatch,
	type RoomResult,
	type RoomSnapshot,
	type RoomSync,
	type SendOptions,
	THREAD_NOT_MOVED,
	type UploadFile,
	type UploadState,
	type WebSocketFactory
} from './client-types';
import {
	FIRST_LOG_ID,
	IDLE_RETRY_MAX_MS,
	IDLE_RETRY_MS,
	MAX_TIMER_MS,
	isMuteValue,
	muteEnd,
	pushKey,
	MAX_TYPING_S,
	READ_CURSOR_SEND_MS,
	NO_NOTICES,
	PASSKEY_IDLE_POLL_MS,
	PASSKEY_IDLE_WAIT_MS,
	REQUEST_TIMEOUT_MS,
	RequestTimeout,
	ConnectionLost,
	RETRY_AFTER_MAX_MS,
	ROOM_LIST_REUSE_MS,
	THREAD_PAGE_SIZE,
	FRESH_HOOK_MS,
	TYPING_REFRESH_MS,
	TYPING_TIMEOUT_S,
	AGENT,
	UNSUPPORTED,
	HISTORY_PAGE_SIZE,
	JOINED_CATCH_UP_MS,
	JOINED_CATCH_UP_PAGES,
	JOINED_SPREAD_MS,
	pageHidden,
	canonicalJson,
	CountedMap,
	decrement,
	historyParams,
	increment,
	isEmbedded,
	KeptUsers,
	limitCategory,
	limitHolds,
	limitScope,
	makeRequestId,
	maxDefined,
	mergeIdentity,
	replaceIdentity,
	messageClientFields,
	newRoomState,
	recordBytes,
	recoveryBufferFits,
	rejectedHandle,
	retryAfterMilliseconds,
	roomClientFields,
	roomTitle,
	sameEmojiSet,
	typingKey,
	hasKeptSession,
	keptSessionKey,
	keptSessionUserKey,
	untitledPrivate,
	untitledThread,
	userFacingRpcError,
	validHistoryMetadata,
	type LiveRecord,
	type PendingRequest,
	type SignInMethod,
	type PendingSave,
	type RoomState,
	type TypingState,
	type ValidHistoryResponse,
	UNENCRYPTED_WARNING,
	refusedUnencrypted
} from './client-internals';
import { capabilitiesOf, parseServerParams, peopleTitle, PRIVATE_ROOM, pushRegisterParams, pushStatusOf, sameRoomSnapshot, serverAddress, serverSettings, yourPermissions } from './client-views';
import { reactionKey } from './custom-emoji';
import { HistoryQueue } from './history-queue';
import { toggleTask } from './task-list';
import { Transport } from './transport';

export * from './client-types';
export type { ReactionSummary, RoomRename, StoreChange, StoredRecords, TimelineState } from './reducer';
export { ConnectionLost, editableTitle, IDLE_RETRY_MS, recoveryBufferFits, reconnectDelay, UNENCRYPTED_WARNING, UNSUPPORTED } from './client-internals';
export type { MediaLimit, MediaTypes, Permissions, ServerLook, ServerMedia } from './client-views';
export {
	bioOf,
	canEdit,
	canManageRooms,
	canReact,
	capabilitiesOf,
	cleanBio,
	childRooms,
	defaultWebSocketUrl,
	findMessage,
	hasHistory,
	keepsBio,
	MAX_BIO_CHARS,
	mediaLimit,
	normalizeWebSocketUrl,
	sameServer,
	serverAddress,
	serverArchive,
	serverLook,
	peopleTitle,
	PRIVATE_ROOM,
	serverMedia,
	serverSettings,
	timelineMessages,
	topLevelRooms,
	userIn,
	webPushConfig,
	webPushKey,
	yourPermissions
} from './client-views';

/** A server URL as its address (§1, `serverAddress`), or as given when it isn't a URL. */
function addressOf(url: string): string {
	try {
		return serverAddress(url);
	} catch {
		return url;
	}
}

/**
 * A browser-only Apron protocol v11 session; instantiate one per mounted UI.
 *
 * State model: one store of room records, message snapshots, reaction sets,
 * and memberships shared by every room (PROTOCOL.md §2), projected per visible
 * room in `snapshot().rooms`. With capability `rooms` the visible rooms are the
 * joined set, listed with `room_list` right behind `auth` (§3.2) and kept
 * current by `room_update`; without it they are the rooms messages arrive in.
 * Top-level rooms recover history automatically when they become visible (capability
 * `history`); threads are rooms with a parent and load their history with
 * `loadRoom` when opened, joined or not (`viewRoom`). Mutations return an
 * `OperationHandle` that settles on the server's reply; the authoritative state
 * arrives as the notifications the request caused, which the server sends
 * before the reply (§1), though nothing here depends on that order.
 */
/** How long a written image goes on showing from this device (`UploadState.preview`): until the server's copy comes, as a rule. */
const WRITTEN_PREVIEW_MS = 30_000;

export class ChatClient {
	private readonly listeners = new Set<(snapshot: ClientSnapshot) => void>();
	private readonly store = new ProtocolStore();
	private readonly rooms = new Map<string, RoomState>();
	private readonly requests = new Map<string, PendingRequest>();
	private readonly typing = new Map<string, TypingState>();
	private readonly sentTypingAt = new Map<string, number>();
	/** When each room's read cursor last went to the server, and those waiting to (sendReadCursor). */
	private readonly readSentAt = new Map<string, number>();
	private readonly readWaiting = new Map<string, { messageId: string; timer?: ReturnType<typeof setTimeout> }>();
	/** Own reaction sets requested but not yet confirmed, per message. */
	private readonly reactionIntents = new Map<string, { requestId: string; emojis: string[] }>();
	/** Latest submitted client fields per message while a save is unconfirmed; later saves build on them. */
	private readonly pendingMessageSaves = new Map<string, PendingSave>();
	/** Latest submitted client fields per room while an update is unconfirmed. */
	private readonly pendingRoomSaves = new Map<string, PendingSave>();
	/** One kept user object per `user_id` (§3.3), merged from current objects only. */
	private readonly users = new KeptUsers();
	/** The latest recorded object per `user_id` and the `log_id` of the record that carried it. */
	private readonly recordedUsers = new Map<string, { identity: Identity; log_id: string }>();
	private readonly userAliases = new CountedMap<string, string>();
	/** The greatest `log_id` this client has received: where a notice sits in its room's timeline. */
	private greatestLogId?: string;
	/** Read cursors per room, per user (§4.6). */
	private readonly reads = new Map<string, Map<string, string>>();
	/** The read cursor last sent for each room on this connection's account, so turning Read Receipts back on sends only what moved. */
	private readonly readSent = new Map<string, string>();
	/** Read Receipts turned off on this device (`setReadReceipts`): your cursor in a private room stays here. */
	private receiptsOff = false;
	private readonly uploads = new Map<string, UploadState>();
	/** Rooms whose `members` the server truncated (§4.2.1): the total it gave with them. */
	private readonly memberCounts = new Map<string, number>();
	/** This server answered adding or removing another user `unsupported` (§4.2.2). */
	private memberChangesUnsupported = false;
	/**
	 * The catch-up of every joined room kept from the last connection with one `history` without `room_id` (§4.3),
	 * while it runs, in place of their own resumes: which rooms, from where each was complete (`position`), the
	 * head its first page fixed, and the pages so far. `done` settles when it ends, however it ends.
	 */
	private joinedCatchUp?: {
		rooms: Set<string>; position: string; head?: string; pages: number; done: Promise<void>; settle: () => void;
		/** Each room's `loadRoom` while this runs, one per room however often it's asked, so it loads at most once after. */
		waits: Map<string, Promise<void>>;
	};
	/**
	 * Joined rooms kept from the last connection that wait for the listing of changes since (`listJoinedRooms`) to
	 * catch up together: only those it lists changed, and they start from the oldest of their checkpoints.
	 */
	private joinedPlanned?: Set<string>;
	/** The server that answered a `history` without `room_id` with `unsupported`: rooms catch up one by one there. */
	private joinedHistoryUnsupportedOn?: string;
	/** Transient notices per room, for the session (§3.5). */
	private readonly notices = new Map<string, Notice[]>();
	/** Notices that arrived before there was a room to show them in; the first room shown takes them. */
	private orphanNotices: Array<{ from: Identity; body?: MessageBody; welcome?: boolean }> = [];
	private noticeCount = 0;
	/** Nobody is attending this page (§4.5 `idle`), as the page says (setIdle), and since when: its last use, else when it said so. */
	private idle = false;
	private idleInputAt: number | undefined;
	/**
	 * What the server takes `idle` to be on connection `connection`: each
	 * starts attended (`applied: false`); undefined once a request went
	 * unanswered, which the server may or may not have applied. `sending` is
	 * the `status` request in flight, one at a time; `retry` waits out a
	 * `retry_after`, or a backoff after another failure (`failures` in a
	 * row), before the current state goes again.
	 */
	private idleReport: { connection: number; applied: boolean | undefined; sending?: boolean; retry?: ReturnType<typeof setTimeout>; failures?: number } | undefined;
	/**
	 * Your notifications are paused until (§4.5 `mute` without `room_id`), as
	 * the server's last `status` said: epoch milliseconds, or `true`;
	 * `muteTimer` ends it.
	 */
	private mutedUntil: number | true | undefined;
	/** Rooms whose notifications you paused (§4.5 `mute` with `room_id`), as the server's last `status` for each said: until then, or `true`. */
	private readonly roomMutes = new Map<string, number | true>();
	private muteTimer: ReturnType<typeof setTimeout> | undefined;
	/**
	 * What `push_register` sends on each connection (§4.9), for the account
	 * `pushUser`; `pushSent` is whether this connection has.
	 */
	private pushRegistration: PushRegistration | undefined;
	private pushUser: string | undefined;
	private pushSent = false;
	/**
	 * Registrations replaced or turned off while they couldn't be
	 * unregistered, each with the account it belongs to (§4.9): sent after
	 * the next `auth` as that account, never as another. Keyed by `pushKey`.
	 */
	private readonly pushUnregisters = new Map<string, { url: string; user: string }>();
	/**
	 * The last push request for each `url` on connection `connection`,
	 * settled either way: the next for that `url` on that connection waits
	 * for its reply, so they apply in order (§1).
	 */
	private readonly pushChains = new Map<string, { connection: number; settled: Promise<void> }>();
	/**
	 * This browser's push endpoint while push is off for the account signed in:
	 * unregistered after each `auth` (`pushOffSent`), in case an earlier
	 * unregister never arrived (§4.9: an unknown `url` succeeds).
	 */
	private pushOffUrl: string | undefined;
	private pushOffSent = false;
	/** Why the server refused the last `push_register`, until one succeeds. */
	private pushError: string | undefined;
	/**
	 * The latest `push_register` result's `state` and `reason` (§4.9.1), for the account `user` and the
	 * registration's `url`: one object while it holds, so a snapshot that carries it again is the same.
	 */
	private pushStatus: { user: string; url: string; status: PushStatus } | undefined;
	/** Ends the earliest room pause, then the next. */
	private roomMuteTimer: ReturnType<typeof setTimeout> | undefined;
	/** The `room_id` of the server's default room once known (without capability `rooms`). */
	private defaultRoom?: string;
	/** Messages this client posted without `room_id`: their broadcast names the default room. */
	private readonly defaultPosts = new Set<string>();
	/**
	 * Rooms kept from a lost connection with their records, floors and
	 * checkpoints. Hidden until joined again on the next connection, when
	 * recovery resumes from the checkpoint instead of paging all retained
	 * history (§4.3).
	 */
	private readonly retainedRooms = new Map<string, RoomState>();
	/** What runs before a new session connects (`beforeFreshSession`), whether one is due, and the run under way. */
	private freshHook: (() => Promise<void>) | undefined;
	/** Where older pages come from before the server (`olderPagesFrom`). */
	private olderSource: ((roomId: string, before: string, limit: number) => Promise<JsonObject | undefined>) | undefined;
	private fresh = true;
	private preparing: Promise<void> | undefined;
	/** Whose kept state `restore` took, until the next sign-in says whether it is theirs. */
	private restoredUserId: string | undefined;
	/** How many times `restore` has brought in what this device kept (`ClientSnapshot.keptRestores`). */
	private keptRestores = 0;
	/**
	 * The joined rooms kept from the last connection were its whole joined set
	 * (its `room_list` arrived): a reconnect as the same identity may then list
	 * only what changed since their checkpoints (`latest_log_id`, §4.2.1).
	 */
	private joinedComplete = false;
	/** The identity whose joined rooms are kept from the last connection. */
	private keptUserId?: string;
	/** Who was signed in on the connection that was lost: signing in as them again is a resume. */
	private resumingUserId?: string;
	/**
	 * Others' statuses from before a resume's sign-in (§4.5), each with the `seen` that went with
	 * it, still shown until its joined listing arrives, so a reconnect doesn't grey everyone out
	 * and reorder the member list in the meantime.
	 */
	private heldStatuses?: Map<string, { status: string; seen?: string }>;
	/**
	 * When this client received each other user's change of shown status to
	 * `offline` from one it kept for them (not `offline`, not `""`) on this
	 * signed-in connection (`noteUser`), in epoch milliseconds: a floor under
	 * their `seen` (§4.5.2, `shownSeen`), since a server may record that
	 * coarsely. Only ever the receipt time of a change it saw: a status held
	 * through a resume, or learnt after a sign-in, changes from none. It
	 * outlives a resume as the same user, as what this page saw; a resume
	 * whose listing leaves someone out drops theirs with their `seen`
	 * (`settleHeldStatuses`), and any other sign-in drops them all, as it does
	 * the kept statuses. Never yours; lost on reload.
	 */
	private readonly sawOffline = new Map<string, number>();
	private directory?: RoomListing[];
	private readonly threadDirectory = new Map<string, RoomListing[]>();
	/**
	 * The latest `room_list` per listing (`''` for rooms to browse, a parent's
	 * `room_id` for its threads, `#` and a `room_id` for its members), shared
	 * while in flight and reused while recent. `behind`: the listing of joined
	 * rooms already asked for on this connection when this one was asked for.
	 */
	private readonly listings = new Map<string, { at: number; promise: Promise<RoomListing[]>; rooms?: Set<string>; until?: number; behind?: string }>();
	/**
	 * The `room_list` of joined rooms on this connection (capability `rooms`), until
	 * its result arrives; `since` and `userId` when it lists only changes since
	 * a position, for that identity.
	 */
	private joinedListing?: { id: string; since?: string; userId?: string };
	private readonly webSocketFactory: WebSocketFactory;
	/** The sockets, their liveness, and reconnecting (`transport.ts`): the connection under the session. */
	private readonly transport: Transport;
	/** The current connection's socket (`Transport.socket`). */
	private get socket(): WebSocket | undefined {
		return this.transport.socket;
	}
	/** The current connection's number (`Transport.id`), which requests, ceremonies and recoveries are scoped to. */
	private get connectionId(): number {
		return this.transport.id;
	}
	/** Between `start` and `stop` (`Transport.running`). */
	private get running(): boolean {
		return this.transport.running;
	}
	/**
	 * Listings of rooms and threads to join kept from the last connection, not listed again on this one: `''` for
	 * rooms, a parent's `room_id` for its threads. They show as they were, but don't yet say what this server lists.
	 */
	private readonly keptListings = new Set<string>();
	/** Disconnected at the viewer's asking (`disconnect`): connecting again starts it, as nothing does after `stop`. */
	private disconnected = false;
	private authenticated = false;
	private authRequested = false;
	/** A passkey ceremony is under way: other requests wait. */
	private passkeyAbort?: AbortController;
	/** A tap started a passkey ceremony, which is waiting for its turn (`readyToSignIn`): busy from the tap on. */
	private passkeyStarting?: AbortController;
	/**
	 * An email sign-in proposal (§4.11) waiting for its code, on a connection
	 * of its own that is not signed in (see `requestEmailCode`), or, once that
	 * closed, until a code opens another (`signInWithCode`).
	 */
	private signInProposal?: SignInProposal;
	/** Every sign-in connection still open (a proposal's, a link's, an external sign-in's), to close on `stop()`. */
	private readonly signInConnections = new Set<SignInConnection>();
	/** A sign-in approval has been sent and not answered. */
	private approvalInFlight = false;
	/**
	 * A proposal to add to the signed-in account (§4.11), made on the server
	 * `url`, whose code goes with its `state`, so that it works on a later
	 * connection too (§4.11.2); cleared when the connection signs in again or
	 * becomes another identity, so nothing is recorded as added to an account
	 * other than `account`, the one that proposed it.
	 */
	private addition?: { scheme: ProposalScheme; state: string; account: string; url: string; connection: number };
	/** `addWithCode` or `addWithLink` holds the sign-in guard: busy, but not with a passkey. */
	private adding = false;
	/**
	 * How this browser signed in to the kept session, remembered with its
	 * token: `email`, `external` and `link` (an email link, from before links
	 * said which) resume
	 * with the token or else report the session signed out (never a passkey
	 * prompt or a guest); `token` alone
	 * (pasted, an invite, or a guest token) is the one way back in, worth
	 * adding another way to (§3.2.1).
	 */
	private signedInWith?: SignInMethod;
	/** Ways back into the account this browser added to it since (§4.10, §4.11), kept beside the token. */
	private addedMethods = new Set<SignInMethod>();
	// Keep bearer credentials in memory, scoped to this server and mounted client.
	private sessionToken?: string;
	private passkeyRequired = false;
	private registeredSession = false;
	/**
	 * Pauses asked for while not signed in (§4.5), by room (`''` for all of them): they show at once, and go to the
	 * server at the next sign-in (`sendHeldMutes`), as the same request a connected page would have sent.
	 */
	private readonly heldMutes = new Map<string, number | boolean>();
	/** What the server last said of each held pause's scope: put back if it refuses the held one. */
	private readonly underHeldMutes = new Map<string, number | true | undefined>();
	/**
	 * The server frame of this server's last connection, kept through a drop (as `server` isn't): what is asked for
	 * while away (a pause, a read cursor) goes by what it offered.
	 */
	private keptServer: ServerParams | undefined;
	/**
	 * A name to sign up with, for the pasted token it goes with: a sign-up
	 * invite's `auth` names the account it creates, and the server may pick its
	 * `user_id` from the name. Sent only with that token, until it signs in.
	 */
	private tokenName: { token: string; name: string } | undefined;
	private activeRoomId?: string;
	/** The room the reader will see once it's listed again (`awaitRoom`): a reload or reconnect showing it from before. */
	private awaitedRoomId?: string;
	private server?: ServerParams;
	private you?: Identity;
	private displayName = '';
	/** The `me` request `handleAuth` sent for `displayName`, if any. */
	private authNameRequest?: OperationHandle;
	/**
	 * A name the server refused (a guest on a server that only lets registered
	 * users rename, or a value it rejects): not resent on reconnect.
	 */
	private declinedName?: string;
	/** The waits the server asked for (`retry_after`, §1.1) that are still on, by scope, each with the server's words and the timer that ends it. */
	private readonly limits = new Map<LimitScope, LimitWait & { message: string; timer: ReturnType<typeof setTimeout> }>();
	/** Whose the waits in `limits` are: another identity's sign-in starts without them. */
	private limitsUserId?: string;
	/** Every `history` request not yet answered: the connection's one queue of them. */
	private readonly historyQueue: HistoryQueue;
	private readonly historyStart: HistoryStart;
	private status: ConnectionStatus = 'idle';
	private error?: string;
	private showReconnectDivider = false;
	private retryAfterUntil = 0;
	/** The server denied the connection as a whole (§1.1): no automatic reconnect until the user acts. */
	private reconnectHeld = false;
	/**
	 * Held because the session can only come back by signing in again, and
	 * how: a passkey prompt or an email code waits for the user's tap on the
	 * sign-in screen rather than starting on its own. Cleared with the hold.
	 */
	private signInNeeded?: Exclude<SignInMethod, 'link'>;
	/** The current socket carried an error about the connection; its message outlives the close. */
	private connectionErrored = false;
	private disconnectedAt?: number;
	/**
	 * When this reconnect began where someone could see it: the drop, on a page
	 * shown, or the page shown again after one while it was hidden. Undefined
	 * while it's hidden, so time away never counts as a reconnect taking long.
	 */
	private retryingSince?: number;

	constructor(
		private serverUrl: string,
		displayName = '',
		webSocketFactory: WebSocketFactory = (url) => new WebSocket(url),
		private readonly now: () => number = () => Date.now(),
		{ historyStart = 'newest', historyConcurrency, earlyConnection }: Pick<ChatClientOptions, 'historyStart' | 'historyConcurrency' | 'earlyConnection'> = {}
	) {
		// A server is known by its normalized address (§1): its kept session too.
		this.serverUrl = addressOf(serverUrl);
		this.store.aliasSenders(this.userAliases);
		this.historyStart = historyStart;
		this.historyQueue = new HistoryQueue({
			send: (params, allowBeforeAuth) => this.enqueueRequest('history', params, { visible: false, allowBeforeAuth }),
			limited: () => Boolean(this.limited('history')),
			activeRoomId: () => (this.rooms.get(this.awaitedRoomId ?? '')?.kind === 'pending' ? this.awaitedRoomId : this.activeRoomId),
			emit: () => this.emit()
		}, historyConcurrency);
		this.webSocketFactory = webSocketFactory;
		this.transport = new Transport({
			url: () => this.serverUrl,
			held: () => this.reconnectHeld,
			retryAfter: () => this.retryAfterRemaining(),
			ping: () => this.server?.ping,
			connecting: (reconnecting) => this.connecting(reconnecting),
			opened: () => this.socketOpened(),
			frame: (data) => this.handleMessage(data),
			errored: (current) => this.socketErrored(current),
			closed: () => this.socketClosed(),
			failed: (message) => this.handleConnectionFailure(message),
			refused: (message, until) => this.connectionRefused(message, until),
			visibilityChanged: () => this.visibilityChanged(),
			emit: () => this.emit()
		}, webSocketFactory, now, earlyConnection);
		this.displayName = displayName.trim();
		this.loadStoredSession();
	}

	static fromOptions(options: ChatClientOptions): ChatClient {
		const client = new ChatClient(options.serverUrl, options.displayName, options.webSocketFactory, options.now, options);
		if (options.onChange) client.subscribe(options.onChange);
		return client;
	}

	get url(): string {
		return this.serverUrl;
	}

	setUrl(serverUrl: string): void {
		const nextUrl = addressOf(serverUrl.trim());
		if (!nextUrl || nextUrl === this.serverUrl) return;
		this.switchServer(nextUrl);
		if (this.running) this.restart();
		else if (this.disconnected) this.start();
	}

	/** Points the client at another server, with that server's kept session, without connecting. */
	private switchServer(nextUrl: string): void {
		this.serverUrl = nextUrl;
		this.keptServer = undefined;
		this.dropHeldMutes();
		this.sessionToken = undefined;
		this.passkeyRequired = false;
		this.registeredSession = false;
		this.signedInWith = undefined;
		this.addedMethods = new Set();
		this.retryAfterUntil = 0;
		this.reconnectHeld = false;
		this.signInNeeded = undefined;
		// A registration belongs to the server it was made for.
		this.pushRegistration = undefined;
		this.pushUser = undefined;
		this.pushStatus = undefined;
		this.pushUnregisters.clear();
		this.resetSession('Server URL changed; pending requests were cancelled');
		// After the reset, which forgets the old server's session: this server's own comes back.
		this.loadStoredSession();
	}

	/**
	 * Sets the display name, sent with `auth` and as a `me` request (§3.3).
	 * When authenticated the request goes out at once and its handle is
	 * returned so the caller can show what the server actually kept (`you`).
	 */
	setDisplayName(displayName: string): OperationHandle | undefined {
		this.displayName = displayName.trim();
		if (this.authenticated && this.displayName) {
			return this.sendName();
		}
		return undefined;
	}

	/**
	 * After a `me` that set the name, the name the server kept is the one to
	 * ask for (§1.1: servers may normalize what clients send): a server that
	 * normalizes it then gets no `me` again at each reconnect (`handleAuth`
	 * sends one only when `you.name` differs). Not when another name was
	 * asked for meanwhile: that one stands.
	 */
	private adoptName(you: Identity, sent: string): void {
		if (this.displayName === sent) this.displayName = typeof you.name === 'string' ? you.name : '';
	}

	private sendName(): OperationHandle {
		const name = this.displayName;
		const request = this.enqueueRequest('me', { name }, {
			visible: false,
			allowBeforeAuth: false
		});
		request.promise
			.then((result) => {
				if (isIdentity(result.you)) {
					this.setYou(cloneJson(result.you), true);
					this.adoptName(result.you, name);
				}
				if (this.declinedName === name) this.declinedName = undefined;
				this.emit();
			})
			.catch((cause: Error & { code?: number }) => {
				// A name is advisory; a server may decline it without affecting the session:
				// `denied` when the user may not rename, `invalid_params` or `too_large` when it
				// rejects the value (§1.1). Either way the same name would be refused again.
				if (cause.code === -32001 || cause.code === -32602 || cause.code === -32003) this.declinedName = name;
			});
		return request;
	}

	start(): void {
		if (this.running) return;
		this.run();
		// With no network, connecting waits for it: what was kept goes in now, so the page reads it meanwhile.
		if (globalThis.navigator?.onLine === false) this.prepareFresh();
		this.transport.connect();
	}

	/** Runs, without connecting yet: what `start` does first, and a sign-in after a `disconnect` before it adopts its connection. */
	private run(): void {
		this.transport.run();
		this.disconnected = false;
		this.reconnectHeld = false;
		this.signInNeeded = undefined;
		this.showReconnectDivider = this.transport.retrying;
	}

	stop(): void {
		this.transport.stop();
		this.clearReadCursors();
		this.clearIdleRetry();
		if (this.muteTimer) clearTimeout(this.muteTimer);
		this.muteTimer = undefined;
		if (this.roomMuteTimer) clearTimeout(this.roomMuteTimer);
		this.roomMuteTimer = undefined;
		// The rooms are kept, hidden, as through a drop: connecting again (`start`) resumes them as the same
		// identity, or lists another's afresh. What the server offered stays, for the connect screen to show.
		const server = this.server;
		this.endConnection({ view: 'suspend', reason: 'Connection stopped', requests: 'Connection stopped', close: 'client stopped' });
		this.server = server;
		this.clearLimits();
		this.signInProposal = undefined;
		for (const connection of [...this.signInConnections]) connection.close(new Error('Connection stopped'));
		this.status = 'offline';
		this.emit();
	}

	/**
	 * Closes the connection at the viewer's asking (a server's Disconnect), as `stop` does, keeping the session kept
	 * for this server: connecting again, here or to another server, or signing in, starts it again.
	 */
	disconnect(): void {
		// Nothing is held for a sign-in any more: connecting again connects afresh.
		this.reconnectHeld = false;
		this.signInNeeded = undefined;
		this.stop();
		this.disconnected = true;
	}

	/**
	 * Connects anew: the current connection, if any, ends, and with it everything shown from it (its rooms and
	 * records, `discardProtocolView`), so the next session starts from nothing kept here but what
	 * `beforeFreshSession` brings back. A disconnected client starts again the same way.
	 */
	restart(): void {
		if (!this.running) {
			if (this.disconnected) {
				// What `stop` kept to resume from belongs to the session disconnected: a restart is a new one.
				this.discardProtocolView('Reconnecting');
				this.start();
			}
			return;
		}
		this.transport.retire();
		this.reconnectHeld = false;
		this.signInNeeded = undefined;
		this.endConnection({ view: 'discard', reason: 'Reconnecting', close: 'reconnecting' });
		this.disconnectedAt = undefined;
		this.retryingSince = undefined;
		this.status = 'reconnecting';
		this.transport.scheduleReconnect(0);
		this.emit();
	}

	/**
	 * Skips the remaining backoff and reconnects at once, keeping the current
	 * session state. Meant for an explicit user action after a reconnect has
	 * stalled or the server denied the connection; the exponential backoff
	 * restarts from its shortest delay.
	 */
	retryNow(): void {
		if (!this.running) {
			if (this.disconnected) this.start();
			return;
		}
		if (this.retryAfterRemaining()) {
			this.emit();
			return;
		}
		this.reconnectHeld = false;
		this.signInNeeded = undefined;
		// A socket that is open but never authenticated (or still opening) is stuck; drop it and start over, as
		// if it had closed. Its close handler is ignored because the connection id advances in connectNow.
		if (this.socket) this.endConnection({ view: 'suspend', reason: 'Connection closed', close: 'retrying' });
		this.disconnectedAt ??= this.now();
		// Asked for: the quiet window starts over from here.
		this.retryingSince = this.now();
		this.error = undefined;
		// The backoff, and any reconnect it had due, start over.
		this.transport.retryNow();
	}

	/**
	 * The room the UI will select once this connection lists it (or undefined): while it's kept from the last
	 * connection, not listed yet (`pending`), its history requests go before the other rooms', so what's on screen
	 * catches up first rather than in the order the rooms were kept. Once listed it's selected, and once the listing
	 * leaves it out it's gone: either way the active room's go first again.
	 */
	awaitRoom(roomId: string | undefined): void {
		this.awaitedRoomId = roomId;
	}

	/** Selects the room (or thread) the UI shows; unknown rooms are ignored. */
	selectRoom(roomId: string): void {
		if (this.rooms.has(roomId) && this.rooms.get(roomId)!.kind !== 'pending') {
			this.activeRoomId = roomId;
			this.emit();
		}
	}

	subscribe(listener: (snapshot: ClientSnapshot) => void): () => void {
		this.listeners.add(listener);
		listener(this.snapshot());
		return () => this.listeners.delete(listener);
	}

	snapshot(): ClientSnapshot {
		for (const roomId of this.store.takeTouched()) {
			const room = this.rooms.get(roomId);
			if (room) room.dirty = true;
		}
		const history = this.hasCap('history');
		const roomMutes = this.pausedRooms();
		const heldStatuses = this.showingHeldStatuses();
		return {
			status: this.status,
			authenticated: this.authenticated,
			authBusy: Boolean(this.passkeyAbort || this.passkeyStarting || this.approvalInFlight),
			...(this.signInProposal?.proposed ? { signInCode: signInCodeOf(this.signInProposal) } : {}),
			passkeySession: Boolean(this.registeredSession && this.authenticated),
			...(this.registeredSession && this.authenticated && this.signedInWith ? { signedInWith: this.signedInWith, signInMethods: [this.signedInWith, ...[...this.addedMethods].filter((method) => method !== this.signedInWith)] } : {}),
			...(this.sessionToken !== undefined && this.registeredSession ? { keptSession: true } : {}),
			...(this.passkeyAbort ? { passkeyBusy: !this.adding } : {}),
			readOnly: this.authenticated && !yourPermissions(this.server, this.you).write,
			roomsListed: this.authenticated && (this.joinedComplete || !this.hasCap('rooms')),
			...(this.mutedUntil !== undefined ? { mutedUntil: this.mutedUntil } : {}),
			...(roomMutes.length ? { roomMutes: Object.fromEntries(roomMutes) } : {}),
			...(this.pushError !== undefined ? { pushError: this.pushError } : {}),
			...(this.pushStatus && this.pushStatus.user === this.you?.user_id && this.pushStatus.user === this.pushUser && this.pushStatus.url === this.pushRegistration?.url ? { pushStatus: this.pushStatus.status } : {}),
			error: this.error,
			server: this.server,
			capabilities: capabilitiesOf(this.server),
			you: this.you,
			rooms: this.orderedRooms().map((room) => {
				if (room.dirty && !room.recovery) {
					room.timeline = this.store.timeline(room.id, this.you?.user_id);
					room.dirty = false;
				}
				const record = this.store.room(room.id);
				const thread = typeof record?.parent_room_id === 'string';
				const renames = this.store.roomRenames(room.id);
				const members = this.currentMembers(this.store.members(room.id));
				const namedForMembers = untitledPrivate(record);
				const next: RoomSnapshot = {
					id: room.id,
					title: namedForMembers ? this.membersTitle(members) : roomTitle(room.id, record),
					...(untitledThread(record) ? { untitled: true as const } : {}),
					...(namedForMembers ? { namedForMembers: true as const } : {}),
					joined: room.kind === 'joined',
					...(record ? { record } : {}),
					...(thread ? { parentRoomId: record!.parent_room_id } : {}),
					...(record?.private === true ? { private: true } : {}),
					...(this.roomMutedUntil(room.id) !== undefined ? { mutedUntil: this.roomMutedUntil(room.id) } : {}),
					...(this.store.firstRoomLogId(room.id) !== undefined ? { firstRecordLogId: this.store.firstRoomLogId(room.id) } : {}),
					...(thread && this.store.movedIn.has(room.id) ? { movedInLogId: this.store.movedIn.get(room.id) } : {}),
					...(typeof record?.description === 'string' && record.description ? { description: record.description } : {}),
					...(record && isJsonObject(record.ext) ? { ext: record.ext } : {}),
					...(renames.length ? { renames } : {}),
					...(room.latestLogId !== undefined ? { latestLogId: room.latestLogId } : {}),
					...(room.historyLogId !== undefined ? { historyLogId: room.historyLogId } : {}),
					timeline: room.timeline,
					recovering: Boolean(room.recovery) || (this.joinedCatchUp !== undefined && this.joinedCatchUp.rooms.has(room.id) && !this.loadsOnOpen(room)),
					...(room.recoveryError ? { recoveryError: room.recoveryError } : {}),
					...(this.historyLimited(room) ? { limited: true as const } : {}),
					loaded: !history || (this.loadsOnOpen(room) ? this.threadLoaded(room) : room.checkpoint !== undefined),
					loading: room.loading,
					...(this.loadsOnOpen(room) && room.resumed ? { resumed: true as const } : {}),
					...(this.hasOlderRecords(room) ? { olderAvailable: true, olderBefore: room.olderBefore ?? room.floor } : {}),
					// Paged below the floor, from the device: only a room it keeps history of there can be.
					...(room.localFrom !== undefined && room.olderBefore !== undefined && room.floor !== undefined && compareLogIds(room.olderBefore, room.floor) < 0 ? { localLoaded: true as const } : {}),
					...(room.loadingOlder ? { loadingOlder: true } : {}),
					...(this.readCursor(room.id) !== undefined ? { readMessageId: this.readCursor(room.id) } : {}),
					...(record?.private === true ? this.readersOf(room.id) : {}),
					...(members ? { members } : {}),
					...(this.memberCounts.has(room.id) ? { memberCount: this.memberCounts.get(room.id) } : {}),
					notices: this.notices.get(room.id) ?? NO_NOTICES
				};
				// The same object while nothing in it changed: the page then redraws only the rooms that did, where a
				// fresh one for every room on each snapshot (each message, each read) had it redraw them all.
				if (room.published && sameRoomSnapshot(room.published, next)) return room.published;
				return (room.published = next);
			}),
			activeRoom: this.activeRoomId,
			pending: [...this.requests.values()]
				.filter((request) => request.visible)
				.map(({ id, method, params, createdAt }) => ({
					id,
					method,
					...(typeof params.room_id === 'string' ? { room: params.room_id } : {}),
					...(typeof params.message_id === 'string' ? { messageId: params.message_id } : {}),
					createdAt
				})),
			typing: [...this.typing.values()].map(({ room, from }) => ({ room, from })),
			users: this.usersWithHeldStatuses(heldStatuses),
			...(heldStatuses.length ? { heldStatuses } : {}),
			...(this.heldStatuses?.size ? { statusesBeforeResume: Object.fromEntries([...this.heldStatuses].map(([userId, held]) => [userId, held.status])) } : {}),
			...(this.sawOffline.size ? { sawOffline: Object.fromEntries(this.sawOffline) } : {}),
			recordedUsers: Object.fromEntries([...this.recordedUsers].map(([id, entry]) => [id, entry.identity])),
			userAliases: Object.fromEntries(this.userAliases),
			// Copies: a write moves its own state on as it goes (`writeUploads`), and a snapshot never changes once made.
			uploads: Object.fromEntries([...this.uploads].map(([embedId, state]) => [embedId, { ...state }])),
			...(this.memberChangesUnsupported ? { memberChangesUnsupported: true } : {}),
			...(this.directory ? { directory: this.directory.map((listing) => this.withJoined(listing)) } : {}),
			...(this.keptListings.size ? { keptListings: [...this.keptListings] } : {}),
			...(this.keptRestores ? { keptRestores: this.keptRestores } : {}),
			threadDirectory: Object.fromEntries([...this.threadDirectory].map(([parent, listings]) => [parent, listings.map((listing) => this.withJoined(listing))])),
			showReconnectDivider: this.showReconnectDivider,
			retryAfterMs: this.retryAfterRemaining(),
			...(this.limits.size ? { limits: Object.fromEntries([...this.limits].map(([scope, { until }]) => [scope, { until }])) } : {}),
			...(this.reconnectHeld ? { held: true } : {}),
			...(this.reconnectHeld && this.signInNeeded ? { signInNeeded: this.signInNeeded } : {}),
			...(this.disconnectedAt !== undefined ? { disconnectedAt: this.disconnectedAt } : {}),
			...(this.retryingSince !== undefined ? { retryingSince: this.retryingSince } : {}),
			...(this.transport.checking ? { checkingConnection: true } : {})
		};
	}

	/**
	 * The latest stored snapshot of any message, in any room (including rooms
	 * that are not visible, such as a cross-room reply target). Reflects live
	 * records immediately, even while the room's published timeline is held
	 * during a recovery.
	 */
	message(messageId: string): MessageRecord | undefined {
		const record = this.store.message(messageId);
		return record && this.store.shown(record);
	}

	/**
	 * A message a timeline or `message` gives, as the server logged it: those show their sender's current `user_id`
	 * (§3.3.3), where the record keeps the one that sent it.
	 */
	recorded(message: MessageRecord): MessageRecord {
		return this.store.recorded(message);
	}

	/** The stored room record, visible or not. */
	roomRecord(roomId: string): RoomRecord | undefined {
		return this.store.room(roomId);
	}

	/**
	 * The record of every room this client holds one for, each room's latest: those listed or shown, and those whose
	 * history this device kept, joined or not, for finding a room by name (`$lib/ui/room-search`).
	 */
	storedRooms(): RoomRecord[] {
		return this.store.roomList();
	}

	/** Aggregated reactions for a message (undefined for tombstones or none). */
	reactions(messageId: string): ReactionSummary[] | undefined {
		return this.store.reactions(messageId, this.you?.user_id);
	}

	/**
	 * Every record this client has stored, compacted: what an export keeps (`$lib/archive`). With `roomId`, only
	 * that room's (`ProtocolStore.records`).
	 */
	storedRecords(roomId?: string): StoredRecords {
		return this.store.records(roomId);
	}

	/**
	 * What this client holds of a room's messages, as a timeline, whether or not the room is listed now: kept from a
	 * connection that went, or restored from this device (`restore`). Undefined when it holds none. For showing only,
	 * where nothing else can (a thread not opened before the connection went): the live room's own replaces it.
	 */
	keptTimeline(roomId: string): TimelineState | undefined {
		const timeline = this.store.timeline(roomId, this.you?.user_id ?? this.resumingUserId);
		return timeline.order.length ? timeline : undefined;
	}

	/**
	 * Sets what runs before each new session signs in: the first, and the one after switching servers or
	 * connecting anew (`restart`), but not a reconnect, which goes on with what it has. Such as restoring what
	 * was kept for the server (`restore`). It runs while the connection opens, and signing in waits for it,
	 * `FRESH_HOOK_MS` at most.
	 */
	beforeFreshSession(hook: (() => Promise<void>) | undefined): void {
		this.freshHook = hook;
	}

	/**
	 * Sets where `loadOlder` looks first for a page older than what a room holds: what this device kept
	 * (`$lib/history`), answering as `history` would, or undefined where it has none, when the server pages.
	 */
	olderPagesFrom(source: ((roomId: string, before: string, limit: number) => Promise<JsonObject | undefined>) | undefined): void {
		this.olderSource = source;
	}

	/** Each room's sync (`RoomSync`): with `storedRecords`, where what is stored of a room's log starts and ends (`$lib/archive`). */
	roomSyncs(): RoomSync[] {
		return [...this.rooms.values()].map(roomSync);
	}

	/** Calls `listener` with each change to the stored records until the returned function is called (`ProtocolStore.observe`). */
	observeStore(listener: (change: StoreChange) => void): () => void {
		return this.store.observe(listener);
	}

	/**
	 * What this session keeps of its joined rooms, to go on from after a reload (`restore`): each room's sync,
	 * which with its records is what a dropped connection keeps (`suspendProtocolView`). Undefined until signed in.
	 * Without `withUsers`, its users (and aliases) are left out: `usersRevision` says whether they changed.
	 */
	keptState(withUsers = true): KeptState | undefined {
		const you = this.you?.user_id;
		if (!this.authenticated || you === undefined) return undefined;
		const rooms = [...this.rooms.values()].filter((room) => room.kind !== 'viewed').map((room) => ({
			id: room.id,
			// A recovery under way may have cleared the room for a rebuild, or not yet reached its checkpoint.
			...(room.recovery ? {} : { sync: roomSync(room) })
		}));
		const users = withUsers ? [...this.users.values()].map(({ status: _status, seen: _seen, ...user }) => user as Identity) : [];
		return { userId: you, complete: this.joinedComplete && !this.joinedListing, rooms, users, ...(withUsers && this.userAliases.size ? { aliases: Object.fromEntries(this.userAliases) } : {}) };
	}

	/**
	 * Counts the changes to the users that `keptState` keeps, and their aliases: unchanged, they are as they
	 * were, whatever their statuses did meanwhile.
	 */
	usersRevision(): number {
		return this.users.revision + this.userAliases.revision;
	}

	/**
	 * Before `start`, takes what a session kept (`keptState`) with its rooms' records, as if a connection had
	 * dropped: the rooms are kept, hidden, and the next sign-in as `userId` resumes each from its checkpoint
	 * (`requestRooms`), listing only what changed since where the joined set was complete. Their timelines show
	 * what was kept meanwhile. Ignored once signing in has begun or rooms are held: returns whether it was taken.
	 */
	restore(state: RestoredState): boolean {
		if (this.authRequested || this.authenticated || this.rooms.size || this.retainedRooms.size) return false;
		const { rooms, messages, reactions, memberships } = state.records;
		for (const record of rooms) this.store.putRoom(record);
		for (const record of messages) {
			this.store.putMessage(record);
			this.observeLogId(record.log_id);
			this.noteRecorded(record.from, record.log_id);
		}
		for (const set of reactions) {
			this.store.putReaction(set);
			this.noteRecorded(set.from, set.log_id);
		}
		for (const entry of memberships) {
			this.store.putMembership(entry);
			this.noteRecorded(entry.user, entry.log_id);
		}
		for (const user of state.users) this.noteUser(cloneJson(user));
		for (const [old, next] of Object.entries(state.aliases ?? {})) this.userAliases.set(old, next);
		for (const sync of state.rooms) {
			const room = Object.assign(newRoomState(sync.id, 'joined'), {
				latestLogId: sync.latestLogId, historyLogId: sync.historyLogId, floor: sync.floor, checkpoint: sync.checkpoint,
				loadCheckpoint: sync.loadCheckpoint, olderBefore: sync.olderBefore, hasOlder: sync.hasOlder
			});
			room.timeline = this.store.timeline(sync.id, state.userId);
			room.dirty = false;
			this.retainedRooms.set(sync.id, room);
		}
		this.store.takeTouched();
		this.joinedComplete = state.complete;
		this.keptUserId = state.complete ? state.userId : undefined;
		this.resumingUserId = state.userId;
		this.restoredUserId = state.userId;
		// What reads `keptTimeline` (a page that can't reach the server) reads it again: it has what was kept now.
		this.keptRestores++;
		this.emit();
		return true;
	}

	/**
	 * A sign-in as someone other than whose kept state `restore` took (a saved token that now resumes as another
	 * account): the rooms, records and users it brought in go before anything shows them, and the joined listing,
	 * asked for as theirs, is asked again as this account's (`listJoinedRooms`).
	 */
	private dropRestored(): void {
		for (const room of this.rooms.values()) this.discardRoom(room, 'Signed in as another account');
		this.rooms.clear();
		this.retainedRooms.clear();
		this.store.clear();
		this.store.takeTouched();
		this.users.clear();
		this.recordedUsers.clear();
		this.userAliases.clear();
		this.memberCounts.clear();
		this.greatestLogId = undefined;
		this.joinedComplete = false;
		this.keptUserId = undefined;
		this.activeRoomId = undefined;
	}

	/** Your own emoji set on a message, including a requested change not yet confirmed. */
	ownReactions(messageId: string): string[] {
		const intent = this.reactionIntents.get(messageId);
		if (intent) return [...intent.emojis];
		// Through a drop too, as the identity resuming: the held timeline still shows them as yours.
		const you = this.you?.user_id ?? this.resumingUserId;
		return you === undefined ? [] : [...(this.store.reactionSet(messageId, you)?.emojis ?? [])];
	}

	/**
	 * Runs one passkey ceremony, started by the user's tap: `login` signs in
	 * with a passkey the browser offers in its sheet, `register` creates an
	 * account with a new passkey, or adds one to the signed-in account (§4.10).
	 * Works on the connection to this server whether or not it is signed in
	 * (a guest, or held for a sign-in). A `name` is the requested display name
	 * (§3.2): it goes along with `begin` and labels a new passkey, and becomes
	 * the display name once the ceremony succeeds, so a handle a guest could
	 * not set is applied as soon as the session is registered. Resolves with
	 * the `me` request sent for the display name after authenticating, if
	 * any, so callers can show what the server kept. Busy (`authBusy`) from
	 * the call on, so a tap never goes unanswered. With `offerPage`, a
	 * ceremony here that fails on a server that also offered its passkey page
	 * throws `PasskeyPageOffered`, for the caller to offer the page: when the
	 * device's ceremony fails, or the server refuses the passkey it gave for a
	 * sign-in (one the server doesn't know, such as one saved where saving it
	 * on the server then failed); a sign-in's names the RP ID it tried
	 * (`PasskeyPageNeeded.rpIdLast`). With `preferPage`, such a server's page is
	 * used at once (`PasskeyPageNeeded`), as where it worked before.
	 */
	async usePasskey(action: 'register' | 'login', name?: string, choices: { offerPage?: boolean; preferPage?: boolean } = {}): Promise<OperationHandle | undefined> {
		// Registering creates an account or adds to one (`signup`, §3.1); logging in signs in (`auth`).
		if (action === 'login' ? !this.server?.auth.includes('webauthn') : !this.offers('webauthn')) throw new Error('This server doesn’t support passkeys');
		if (this.passkeyAbort || this.passkeyStarting) throw new Error('Already signing in; finish or cancel that first');
		const requested = name?.trim() || undefined;
		const controller = new AbortController();
		this.passkeyStarting = controller;
		this.emit();
		// Where it got to, for the console when it fails.
		let stage: PasskeyStage = 'waiting';
		let begun: PasskeyChallenge | undefined;
		let credential: JsonObject | undefined;
		// The server's passkey page, where it offered one besides this page's ceremony.
		let page: PasskeyPageNeeded | undefined;
		try {
			await this.readyToSignIn(controller.signal);
			// Cancelled, or the connection changed, while it waited.
			controller.signal.throwIfAborted();
			this.claimCeremony(controller);
			this.passkeyStarting = undefined;
			const connection = this.connectionId;
			this.emit();
			stage = 'begin';
			const options = await this.passkeyRequest({ scheme: 'webauthn', action, step: 'begin', ...(requested && action === 'register' ? { name: requested } : {}) });
			const route = passkeyRoute(options);
			// A registration on a signed-in connection, a guest's included, adds to that account: only its connection takes the code.
			const account = action === 'register' && this.authenticated ? this.you?.user_id : undefined;
			if (route.kind === 'none') throw new Error(passkeysOnlyFirstParty(this.serverTitle()));
			if (route.kind === 'page') throw new PasskeyPageNeeded(action, route.external, account);
			if (route.external) page = new PasskeyPageNeeded(action, route.external, account);
			// The page is where this worked before: straight there, without asking the device first.
			if (choices.preferPage && page) throw page;
			begun = { challengeId: route.challengeId, options, publicKey: route.publicKey };
			stage = 'browser';
			try {
				credential = await requestPasskey(action, begun.options, controller.signal, this.serverUrl, requested);
			} catch (cause) {
				// This page can't use the RP ID (§4.10): the server's passkey page can, if it has one.
				if (!usesPage(cause)) throw cause;
				if (route.external) throw new PasskeyPageNeeded(action, route.external, account);
				throw new Error(passkeysOnlyFirstParty(this.serverTitle()), { cause });
			}
			stage = 'finish';
			if (controller.signal.aborted || connection !== this.connectionId) throw new Error('The connection changed; try again');
			return await this.passkeyFinish(action, begun, credential, controller, connection, requested);
		} catch (cause) {
			// Not a failure: the caller carries on at the server's passkey page.
			if (cause instanceof PasskeyPageNeeded) throw cause;
			// The diagnostics load only now: they decode what the browser handed back, which no ceremony that works needs.
			const report = { action, stage, cause, server: this.serverUrl, requestedName: requested, publicKey: begun?.publicKey, credential };
			void import('./passkey-diagnostics').then(({ logPasskeyFailure }) => logPasskeyFailure(report)).catch(() => {
				// They couldn't be fetched (offline, or a deploy since): say what failed, as they would, without the decoding.
				const error = describeError(cause);
				const line = `[apron] passkey ${action} failed during ${stage}: ${error.message}`;
				(isCancelled(error, stage) ? console.info : console.warn)(line, { stage, error, server: report.server });
			});
			// The ceremony here failed, however the browser or a password manager said so (a dismissed or
			// empty sheet, or any other error), or the server refused the passkey a sign-in gave: the
			// server's page may work, so it's offered, not opened. Not when this page gave the ceremony up
			// itself (Cancel, or the connection changed), nor when the server only asked to wait.
			// Refused is `denied` (§1.1): not a malformed request, the server's own failure, or a wait (`RateLimitError`).
			const refused = action === 'login' && (cause as { code?: unknown } | undefined)?.code === -32001 && !(cause instanceof RateLimitError);
			if (choices.offerPage && page && !controller.signal.aborted && (stage === 'browser' || (stage === 'finish' && refused))) {
				// A sign-in asked the device for its RP ID and got no credential the server takes (the sheet came back
				// empty or closed, or the server refused the one it gave): the page is told which RP ID that was
				// (`rp_id_last`, a hint, not in the protocol), so it can ask for that one last. Not when the device was
				// never asked: a failure before the sheet, or one a password manager gave for its own reasons.
				const asked = stage === 'finish' || isWebAuthnError(cause, 'NotAllowedError');
				const rpIdLast = action === 'login' && begun && asked ? ceremonyRpId(action, begun.publicKey) : '';
				throw new PasskeyPageOffered(rpIdLast ? new PasskeyPageNeeded(action, page.external, page.account, rpIdLast) : page, cause);
			}
			throw cause;
		} finally {
			if (this.passkeyStarting === controller) this.passkeyStarting = undefined;
			if (this.passkeyAbort === controller) this.cancelPasskey();
			this.emit();
		}
	}

	/**
	 * Finishes a passkey ceremony that ran on the server's passkey page
	 * (`PasskeyPageNeeded`), with the code that came back: a `webauthn`
	 * finish step with `code`, `code_verifier`, `redirect_uri` and
	 * `client_id`, and the `action` of its begin, on this connection, which
	 * the result then is as with `usePasskey`. `server` is the server it
	 * began on, which this client must still be connected to; `account`, a
	 * registration's signed-in account, which names it when the server
	 * refuses the code on a connection signed in as someone else (an
	 * addition's code works only there). `name` becomes the display name, as
	 * with `usePasskey`.
	 */
	async finishPasskeyWithCode(
		action: 'register' | 'login', redeem: CodeRedemption, options: { server: string; account?: string; name?: string }
	): Promise<OperationHandle | undefined> {
		if (options.server !== this.serverUrl) throw new Error('This page is connected to another server now, so that passkey sign-in can’t finish here. Try again.');
		if (this.passkeyAbort || this.passkeyStarting) throw new Error('Already signing in; finish or cancel that first');
		const name = options.name?.trim() || undefined;
		const controller = new AbortController();
		this.passkeyStarting = controller;
		this.emit();
		try {
			await this.readyToSignIn(controller.signal);
			controller.signal.throwIfAborted();
			// A registration begun signed in, a guest's included, adds to that account (§4.10), whose connection alone
			// takes the code. But a server may make a guest's registration a new account instead, whose code works on
			// any connection: the code goes anyway, and the server decides.
			const elsewhere = options.account !== undefined && (!this.authenticated || this.you?.user_id !== options.account);
			this.claimCeremony(controller);
			this.passkeyStarting = undefined;
			const connection = this.connectionId;
			this.emit();
			let result: JsonObject;
			try {
				result = await this.passkeyRequest({ scheme: 'webauthn', action, step: 'finish', ...redeem });
			} catch (cause) {
				if (!elsewhere) throw cause;
				throw new Error(`That passkey is for @${options.account}, which this page isn’t signed in as now. Sign in as @${options.account}, and add it again.`, { cause });
			}
			return this.passkeyFinished(action, result, controller, connection, name);
		} finally {
			if (this.passkeyStarting === controller) this.passkeyStarting = undefined;
			if (this.passkeyAbort === controller) this.cancelPasskey();
			this.emit();
		}
	}

	/** The server's title, else its address as people read it, for what the client says about it. */
	private serverTitle(): string {
		const title = this.server?.title?.trim();
		if (title) return title;
		try {
			const url = new URL(this.serverUrl);
			return `${url.host}${url.pathname.replace(/\/+$/, '')}` || 'This server';
		} catch {
			return 'This server';
		}
	}

	/**
	 * Waits until a sign-in may change this connection's identity: requests
	 * sent as the old identity have settled (right after connecting, usually
	 * history and the `me` for the display name). Throws when that takes too
	 * long or there is no connection.
	 */
	private async readyToSignIn(signal?: AbortSignal): Promise<void> {
		for (let waited = 0; (this.authRequested || this.requests.size) && waited < PASSKEY_IDLE_WAIT_MS && !signal?.aborted; waited += PASSKEY_IDLE_POLL_MS) {
			await new Promise((resolve) => setTimeout(resolve, PASSKEY_IDLE_POLL_MS));
		}
		signal?.throwIfAborted();
		if (this.passkeyAbort || this.authRequested || this.requests.size) throw new Error('Wait for pending requests to finish, then try again');
		if (this.status !== 'connected') throw new Error('Connect to the server first');
	}

	/**
	 * Proposes signing in with `email` on the server at `url` (this client's
	 * by default), which then emails a code and a link (§4.11.4). The
	 * proposal goes on a connection of its own that is not signed in, since one
	 * on a signed-in connection (a guest's too) proposes adding the address
	 * instead, and that connection stays open for `signInWithCode`: a short
	 * code works on the connection that proposed it, or with the proposal's
	 * `state` on another, once that one closed (§4.11.2). This connection, its
	 * rooms, identity and pending requests are left as they are meanwhile. It
	 * resolves alike whether or not the address has an account. A newer
	 * proposal replaces the last, whose connection closes; the server keeps
	 * the proposal itself, so its link still works (`signInWithLink`).
	 */
	async requestEmailCode(email: string, url = this.serverUrl): Promise<void> {
		const address = email.trim();
		if (!address) throw new Error('Enter your email address');
		await this.proposeSignIn('email', url, { email: address });
	}

	/**
	 * A sign-in proposal (§4.11.1) on a connection of its own to `url`,
	 * carrying a new `state` that is remembered first, with its server: a
	 * link that comes back with it is known for this browser's own.
	 */
	private async proposeSignIn(scheme: ProposalScheme, url: string, params: JsonObject): Promise<void> {
		const unsupported = NOT_OFFERED[scheme];
		if (url === this.serverUrl && this.server && !this.offers(scheme)) throw new Error(unsupported);
		this.signInProposal?.connection.close(new Error('Superseded by another request'));
		const connection = this.openSignInConnection(url);
		const state = newProposalState();
		const email = typeof params.email === 'string' ? params.email : undefined;
		const expires = this.now() + PROPOSAL_MS;
		const proposal: SignInProposal = { connection, scheme, url, state, ...(email ? { email } : {}), proposed: false, expires };
		this.signInProposal = proposal;
		connection.onClose = () => this.proposalConnectionClosed(proposal, connection);
		try {
			await connection.ready;
			if (!connection.offers(scheme)) throw new Error(unsupported);
			// Remembered before it goes out: its link may come back before its result does.
			rememberProposal({ scheme, kind: 'sign-in', url, state, ...(email ? { email } : {}), expires: this.now() + PROPOSAL_KEPT_MS }, this.now());
			await connection.auth({ scheme, ...params, state });
		} catch (cause) {
			// Not proposed: forgotten, so failures don't crowd out a live proposal.
			forgetProposal(state, this.now());
			connection.close();
			throw cause;
		}
		if (connection.closed) throw connection.closed;
		proposal.proposed = true;
		// A connection open for the code closes by then itself; one opened for none is not there to.
		setTimeout(() => {
			if (this.signInProposal === proposal) this.cancelSignInCode();
		}, Math.max(0, expires - this.now()));
		this.emit();
	}

	/**
	 * The connection `proposal` waited on closed (a drop, a server restart, or
	 * its lifetime). Before the proposal was made, or once it has expired,
	 * that ends it; otherwise it stays for its code, which goes with its
	 * `state` on a fresh connection (`signInWithCode`).
	 */
	private proposalConnectionClosed(proposal: SignInProposal, connection: SignInConnection): void {
		this.signInConnections.delete(connection);
		if (this.signInProposal !== proposal || proposal.connection !== connection) return;
		if (proposal.proposed && this.now() < proposal.expires) return;
		this.signInProposal = undefined;
		this.emit();
	}

	/**
	 * A fresh connection to the proposal's server for its code, as the one
	 * that proposed it closed: a short code works there with the proposal's
	 * `state` (§4.11.2, §4.11.3). It is the proposal's connection from then
	 * on, kept for a wrong code to be typed again.
	 */
	private reopenProposal(proposal: SignInProposal): Promise<SignInConnection> {
		// A code typed again while one is opening waits for it.
		proposal.reopening ??= this.openForProposal(proposal).finally(() => (proposal.reopening = undefined));
		return proposal.reopening;
	}

	private async openForProposal(proposal: SignInProposal): Promise<SignInConnection> {
		const connection = this.openSignInConnection(proposal.url);
		proposal.connection = connection;
		proposal.reopened = true;
		connection.onClose = () => this.proposalConnectionClosed(proposal, connection);
		try {
			await connection.ready;
			if (!connection.offers(proposal.scheme)) throw new Error(NOT_OFFERED[proposal.scheme]);
		} catch (cause) {
			connection.close();
			throw cause;
		}
		return connection;
	}

	/**
	 * Reads the `server` frame of the server at `url` (§3.1) before signing in
	 * there, so the connect screen can offer what that server offers. It
	 * goes on a connection of its own that sends nothing (pings aside) and
	 * closes once greeted, as Continue's tap asks: this client, its
	 * connection and its session are left as they are. Rejects with what to
	 * tell the viewer: the address can't be reached, didn't answer, or
	 * answered but not as an Apron server; or `Cancelled` once `signal` aborts.
	 */
	async greet(url: string, signal?: AbortSignal): Promise<ServerParams> {
		signal?.throwIfAborted();
		let connection: SignInConnection;
		try {
			connection = this.openSignInConnection(url);
		} catch (cause) {
			throw cause instanceof Error && cause.message === UNENCRYPTED_WARNING ? cause : new Error(CANT_REACH);
		}
		const abort = () => connection.close(new Error('Cancelled'));
		signal?.addEventListener('abort', abort, { once: true });
		try {
			await connection.ready;
			const server = parseServerParams(connection.server);
			if (!server) throw new Error(NOT_APRON);
			return server;
		} catch (cause) {
			if (signal?.aborted) throw cause;
			if (connection.heard) throw new Error(NOT_APRON);
			// Opened and silent until the timeout, or never opened (an error, or closed before greeting).
			throw new Error(cause instanceof Error && cause.message.includes('didn’t answer') ? NO_ANSWER : CANT_REACH);
		} finally {
			signal?.removeEventListener('abort', abort);
			connection.close();
		}
	}

	/** A connection of its own for an email or external sign-in, a link, or a greeting, closed on `stop()` if still open. */
	private openSignInConnection(url: string): SignInConnection {
		let connection: SignInConnection;
		try {
			connection = SignInConnection.open(this.webSocketFactory, url);
		} catch (cause) {
			throw refusedUnencrypted(cause) ? new Error(UNENCRYPTED_WARNING) : cause;
		}
		this.signInConnections.add(connection);
		connection.onClose = () => this.signInConnections.delete(connection);
		return connection;
	}

	/**
	 * Signs in with the code for the open proposal (`requestEmailCode`,
	 * §4.11), approving it with the proposal's `state` on the connection that
	 * proposed it, or, once that closed, on a fresh one to the proposal's
	 * server, where the `state` lets the code work (§4.11.2, §4.11.3). That
	 * connection, now signed in, becomes
	 * this client's connection, on the proposal's server; the identity the
	 * result names replaces any before, and the bearer `token` in it resumes
	 * the session on later connections (§3.2.1). `beforeSwitch` runs just
	 * before, so a view held for the previous session can go first. A `name`
	 * becomes the display name, and the `me` request sent for it is returned,
	 * as with `usePasskey`. A wrong code leaves the proposal open to try
	 * again, until the server gives up on it.
	 */
	async signInWithCode(code: string, name?: string, beforeSwitch?: () => void): Promise<OperationHandle | undefined> {
		const token = code.trim();
		const proposal = this.signInProposal;
		if (!token) throw new Error('Enter the code from the email');
		if (!proposal?.proposed) throw new Error('The request for this code is no longer open. Send a new code.');
		// Checked before a connection opens, and again (by approveSignIn) once it is ready.
		this.checkApproval();
		const connection = proposal.reopening || proposal.connection.closed ? await this.reopenProposal(proposal) : proposal.connection;
		return this.approveSignIn(connection, { scheme: proposal.scheme, token, state: proposal.state }, { name, beforeSwitch, retryable: true, state: proposal.state, elsewhere: proposal.reopened });
	}

	/**
	 * Signs in with the token of a sign-in link (§4.11.2): one with the
	 * `state` of a proposal this browser made, or one the viewer confirmed.
	 * It is presented on a fresh connection to `url` (this client's server by
	 * default) that is not signed in, which then becomes this client's
	 * connection as with `signInWithCode`. A proposal's own link is approved
	 * with `scheme`, the proposal's. A confirmed one, without the `state` of a
	 * proposal here, may not be an emailed link at all, such as an invite's
	 * (Appendix A.4): its token goes as `scheme: "token"` (§4.11.2), which a
	 * server that offers email or `token` takes (§4.11.3). How it signed in is
	 * recorded as the proposal's scheme, or the only one the server offers;
	 * else as `link`, since the link doesn't say which it was; on a server
	 * with neither, as `token`, like a pasted one. A refused link changes
	 * nothing here.
	 */
	async signInWithLink(
		token: string, url = this.serverUrl, options: { scheme?: ProposalScheme; state?: string; beforeSwitch?: () => void } = {}
	): Promise<OperationHandle | undefined> {
		const secret = token.trim();
		if (!secret) throw new Error('The link has no token');
		// Checked before a connection opens, and again (by approveSignIn) once it is ready.
		this.checkApproval();
		const connection = this.openSignInConnection(url);
		let scheme: ProposalScheme | 'token';
		let method: ProposalScheme | 'link' | 'token';
		try {
			await connection.ready;
			const offered = PROPOSAL_SCHEMES.filter((candidate) => connection.offers(candidate));
			if (options.scheme && offered.length) {
				scheme = offered.includes(options.scheme) ? options.scheme : offered[0];
				method = options.scheme;
			} else if (!options.scheme && (offered.length || connection.offers('token'))) {
				// Asked about, not this browser's own: presented as a token (§4.11.2).
				scheme = 'token';
				method = offered.length ? linkMethod(offered) : 'token';
			} else {
				throw new Error('This server doesn’t support sign-in links');
			}
		} catch (cause) {
			connection.close();
			throw cause;
		}
		return this.approveSignIn(connection, { scheme, token: secret }, { beforeSwitch: options.beforeSwitch, retryable: false, state: options.state, method });
	}

	/**
	 * Begins an external sign-in (§4.12.1) on the server at `url` (this
	 * client's by default): an `external` request with neither `code` nor
	 * `token`, on a connection of its own that closes once answered, since a
	 * begin authenticates nothing and binds nothing to its connection.
	 * Resolves with the page to send the user to, once it is one a client may
	 * open (`parseExternal`). A server with the older, proposal-based
	 * `external` answers with a top-level `url` instead, which this client
	 * can't use: it says so, rather than that the server named no page.
	 * `prefer` names one of the ways the server lists (`ext:auth_external`),
	 * for its page to start at; sent only to a server that advertises them.
	 */
	async beginExternal(url = this.serverUrl, prefer?: string): Promise<External> {
		if (url === this.serverUrl && this.server && !this.offers('external')) throw new Error(EXTERNAL_NOT_OFFERED);
		const connection = this.openSignInConnection(url);
		try {
			await connection.ready;
			if (!connection.offers('external')) throw new Error(EXTERNAL_NOT_OFFERED);
			const capabilities = connection.server?.capabilities;
			const wanted = prefer !== undefined && Array.isArray(capabilities) && capabilities.includes('ext:auth_external');
			const result = await connection.auth({ scheme: 'external', ...(wanted ? { ext: { auth_external: { prefer } } } : {}) });
			const external = parseExternal(result.external);
			if (external) return external;
			if (isJsonObject(result.external)) throw new Error('The server’s sign-in page isn’t a secure web address, so it wasn’t opened');
			// A server from before OAuth sign-in takes this for an `external` proposal, and answers with a top-level `url`.
			throw new Error(typeof result.url === 'string' ? EXTERNAL_TOO_OLD : 'The server gave no sign-in page to open');
		} finally {
			connection.close();
		}
	}

	/**
	 * Signs in with the code from an external sign-in page (§4.12.2):
	 * `code`, `code_verifier`, `redirect_uri` and `client_id` go as an
	 * `external` request on a fresh connection to `url` that is not signed
	 * in, which then becomes this client's connection, as with
	 * `signInWithCode`. The bearer `token` in the result resumes the session
	 * on later connections (§3.2.1). A refused code changes nothing here.
	 */
	async signInWithExternalCode(
		redeem: CodeRedemption, url = this.serverUrl, options: { name?: string; beforeSwitch?: () => void } = {}
	): Promise<OperationHandle | undefined> {
		this.checkApproval();
		const connection = this.openSignInConnection(url);
		try {
			await connection.ready;
			if (!connection.offers('external')) throw new Error(EXTERNAL_NOT_OFFERED);
		} catch (cause) {
			connection.close();
			throw cause;
		}
		// Named on the server's page (§4.12) unless a name is asked for here: the name kept for a guest isn't applied to the account.
		if (!options.name?.trim()) this.displayName = '';
		return this.approveSignIn(connection, { scheme: 'external', ...redeem }, { ...options, retryable: false, method: 'external' });
	}

	/** Throws unless a sign-in approval may start now: the client runs (or was disconnected, which it starts), and none is in flight. */
	private checkApproval(): void {
		if (!this.running && !this.disconnected) throw new Error('Connect to the server first');
		if (this.approvalInFlight) throw new Error('Already signing in; wait for it to finish');
	}

	/** Approves a sign-in with `params` (an `auth` request's) on `connection` and carries on with it (see `signInWithCode`). */
	private async approveSignIn(
		connection: SignInConnection, params: JsonObject & { scheme: ProposalScheme | 'token' | 'external' },
		options: { name?: string; beforeSwitch?: () => void; retryable: boolean; state?: string; method?: SignInMethod; elsewhere?: boolean }
	): Promise<OperationHandle | undefined> {
		try {
			this.checkApproval();
		} catch (cause) {
			// A link's connection is used once: nothing else would close it. A proposal stays open for the code.
			if (!options.retryable) this.closeSignInConnection(connection);
			throw cause;
		}
		this.approvalInFlight = true;
		this.emit();
		try {
			let result: JsonObject;
			try {
				result = await connection.auth(params);
			} catch (cause) {
				// A wrong code may be retyped on the same proposal; anything else ends it.
				if (!options.retryable || (cause as RpcFailure).code !== -32001 || connection.closed) this.closeSignInConnection(connection);
				// A code typed on another connection than the one that proposed it, which some servers refuse whatever its `state`.
				throw options.elsewhere ? refusedElsewhere(cause) : cause;
			}
			if (!isIdentity(result.you)) {
				this.closeSignInConnection(connection);
				throw new Error('The server didn’t say who you signed in as');
			}
			// Disconnected at the viewer's asking, signing in connects again, on this connection.
			if (!this.running && this.disconnected) this.run();
			if (!this.running) {
				this.closeSignInConnection(connection);
				throw new Error('Connection stopped');
			}
			// Approval used the proposal up (§4.11.1), by its code or its link.
			if (options.state) forgetProposal(options.state, this.now());
			if (this.signInProposal?.connection === connection || (options.state && this.signInProposal?.state === options.state)) this.signInProposal = undefined;
			options.beforeSwitch?.();
			if (options.name?.trim()) this.displayName = options.name.trim();
			// A bearer token stays the one to resume with, unless the server sends another (§3.2.1).
			if (params.scheme === 'token' && connection.offers('token') && typeof params.token === 'string' && typeof result.token !== 'string') result = { ...result, token: params.token };
			this.adoptSignedIn(connection, result, options.method ?? params.scheme);
			return this.authNameRequest;
		} finally {
			this.approvalInFlight = false;
			this.emit();
		}
	}

	/**
	 * Carries on with a connection signed in elsewhere as this client's own:
	 * the current connection closes as for a new sign-in (its rooms and
	 * requests go, as with `restart`), the client moves to that connection's
	 * server if another, and the connection's `server` frame, the sign-in's
	 * result, and the frames since are taken as if they had arrived here.
	 */
	private adoptSignedIn(connection: SignInConnection, result: JsonObject, method: SignInMethod): void {
		const { socket, server, frames } = connection.detach();
		this.signInConnections.delete(connection);
		if (connection.url !== this.serverUrl) this.switchServer(connection.url);
		this.reconnectHeld = false;
		this.signInNeeded = undefined;
		this.endConnection({ view: 'discard', reason: 'Signed in', close: 'signed in on another connection' });
		this.connectionErrored = false;
		this.disconnectedAt = undefined;
		this.retryingSince = undefined;
		this.status = 'connected';
		this.error = undefined;
		// No reconnect is due any more, and the backoff starts over.
		const id = this.transport.adopt(socket);
		// Already signed in: the `server` frame is only taken in, not answered with an `auth`.
		this.authRequested = true;
		this.handleServer(server);
		if (!this.handleAuth(result, method)) this.authRequested = false;
		for (const frame of frames) {
			if (this.isCurrentSocket(id, socket)) this.handleMessage(frame);
		}
	}

	/**
	 * Gives up the open sign-in proposal's code, if any, closing its
	 * connection: a code can no longer be typed for it. The server keeps the
	 * proposal until it expires, so its link still signs in.
	 */
	cancelSignInCode(): void {
		const proposal = this.signInProposal;
		this.signInProposal = undefined;
		proposal?.connection.close();
		if (proposal) this.emit();
	}

	/** Closes `connection`, and forgets the open proposal if it was that one's. */
	private closeSignInConnection(connection: SignInConnection): void {
		if (this.signInProposal?.connection === connection) this.signInProposal = undefined;
		connection.close();
	}

	/**
	 * Proposes adding `email` to the signed-in account (§4.11), guests
	 * included: on this connection, which is signed in, a proposal adds
	 * rather than signs in. `addWithCode` approves it, on this same
	 * connection; its link, `addWithLink`.
	 */
	async requestEmailCodeToAdd(email: string): Promise<void> {
		const address = email.trim();
		this.checkAddition('email');
		if (!address) throw new Error('Enter your email address');
		await this.proposeAddition('email', { email: address });
	}

	/**
	 * Begins adding an external identity to the signed-in account (§4.12.4):
	 * an `external` begin on this connection, which is signed in, so that the
	 * server's page knows which account it adds to (a server may send a page
	 * for that account only). The page's code then goes to
	 * `addExternalWithCode`. `prefer` names the way to add, as
	 * `beginExternal`'s does.
	 */
	async beginExternalAddition(prefer?: string): Promise<External> {
		this.checkAddition('external');
		const account = this.you!.user_id;
		const wanted = prefer !== undefined && !!this.server?.capabilities?.includes('ext:auth_external');
		const result = await this.enqueueRequest('auth', { scheme: 'external', ...(wanted ? { ext: { auth_external: { prefer } } } : {}) }, { visible: false, allowBeforeAuth: false }).promise as JsonObject;
		if (this.you?.user_id !== account) throw new Error('The connection or account changed; try again');
		const external = parseExternal(result.external);
		if (external) return external;
		if (isJsonObject(result.external)) throw new Error('The server’s sign-in page isn’t a secure web address, so it wasn’t opened');
		throw new Error('The server gave no sign-in page to open');
	}

	/**
	 * Adds an external identity to the signed-in account (§4.12.4) with the
	 * code from the server's sign-in page: an `external` request with the
	 * code, on this connection, which is signed in (guests included), so it
	 * adds rather than signs in, and returns `you`. `account` is the account
	 * that began it, which this connection must still be signed in as.
	 */
	async addExternalWithCode(redeem: CodeRedemption, account: string): Promise<void> {
		this.checkAddition('external');
		if (this.you?.user_id !== account) throw new Error(`That sign-in was for adding to @${account}, which this page isn’t signed in as now. Sign in as @${account}, and add it again.`);
		await this.approveAddition({ scheme: 'external', ...redeem }, undefined, 'external');
	}

	/** Throws unless the signed-in account can add `scheme` here: a way to sign in (`auth`), not only to join. */
	private checkAddition(scheme: ProposalScheme | 'external'): void {
		if (!this.server?.auth.includes(scheme)) throw new Error(scheme === 'email' ? 'This server doesn’t support email sign-in, so an address can’t be added' : 'This server doesn’t support external sign-in, so none can be added');
		if (!this.authenticated || !this.you) throw new Error('Sign in first');
	}

	/** An addition proposal (§4.11.1) on this connection, with a new `state` remembered for the account first. */
	private async proposeAddition(scheme: ProposalScheme, params: JsonObject): Promise<void> {
		const connection = this.connectionId;
		const account = this.you!.user_id;
		const state = newProposalState();
		const email = typeof params.email === 'string' ? params.email : undefined;
		rememberProposal({ scheme, kind: 'addition', url: this.serverUrl, state, account, ...(email ? { email } : {}), expires: this.now() + PROPOSAL_KEPT_MS }, this.now());
		try {
			await this.enqueueRequest('auth', { scheme, ...params, state }, { visible: false, allowBeforeAuth: false }).promise;
		} catch (cause) {
			// As for a sign-in: a failed proposal isn't kept to crowd out a live one.
			forgetProposal(state, this.now());
			throw cause;
		}
		// Proposed by another account than this connection is now: it isn't this one's to approve.
		if (connection !== this.connectionId || this.you?.user_id !== account) throw new Error('The connection or account changed; try again');
		this.addition = { scheme, state, account, url: this.serverUrl, connection };
	}

	/**
	 * Adds to the signed-in account with the code for the addition proposed
	 * here (`requestEmailCodeToAdd`, §4.11.3), with the proposal's `state`, so
	 * that it works on this connection whether or not it is the one that
	 * proposed it (§4.11.2), as after a reconnect, while signed in to the
	 * account that proposed it. The identity is unchanged,
	 * and the address is one more way back into the account. Only an explicit action
	 * does this; a link without the `state` of this browser's addition adds
	 * only once the viewer says so (`addWithConfirmedLink`).
	 */
	async addWithCode(code: string): Promise<ProposalScheme> {
		const token = code.trim();
		const addition = this.addition;
		this.checkAddition(addition?.scheme ?? 'email');
		if (!token) throw new Error('Enter the code you were sent');
		if (!addition || addition.account !== this.you?.user_id || addition.url !== this.serverUrl) throw new Error('The connection or account changed since the code was sent. Send a new code.');
		await this.approveAddition({ scheme: addition.scheme, token, state: addition.state }, addition.state, addition.scheme, addition.connection);
		return addition.scheme;
	}

	/**
	 * Adds to the signed-in account with the token of a link that carries the
	 * `state` of an addition this browser proposed (§4.11.3): only on a
	 * connection signed in to the account that proposed it, on its server,
	 * which needn't be the connection that proposed it.
	 */
	async addWithLink(token: string, state: string): Promise<ProposalScheme> {
		const proposal = findProposal(state, this.now());
		if (proposal?.kind !== 'addition' || !proposal.account) throw new Error('This browser asked for no such addition, or it has expired');
		if (proposal.url !== this.serverUrl || !this.authenticated || this.you?.user_id !== proposal.account) {
			throw new Error(`The link adds to @${proposal.account}, which this page isn’t signed in as`);
		}
		this.checkAddition(proposal.scheme);
		if (!token.trim()) throw new Error('The link has no token');
		await this.approveAddition({ scheme: proposal.scheme, token: token.trim() }, state, proposal.scheme);
		return proposal.scheme;
	}

	/**
	 * Adds to the signed-in account with the token of a link of no addition
	 * this browser proposed, once the viewer said it is one: it may have been
	 * proposed on another device, or forgotten here (§4.11.2). Approval of an
	 * addition works only on a connection signed in to the account that
	 * proposed it, and a sign-in's token is refused on one (§4.11.3), so the
	 * server refuses any other emailed link. Asked about, the token goes as
	 * `scheme: "token"` (§4.11.2); what was added is recorded as with
	 * `signInWithLink`. A bearer token, such as an invite's, may sign the
	 * connection in as another account instead (§3.2.2): that adds nothing,
	 * and the page connects again (`approveAddition`).
	 */
	async addWithConfirmedLink(token: string): Promise<ProposalScheme | 'link'> {
		const offered = PROPOSAL_SCHEMES.filter((scheme) => this.server?.auth.includes(scheme));
		if (!offered.length) throw new Error('This server doesn’t support email sign-in, so no link can add to this account');
		this.checkAddition(offered[0]);
		if (!token.trim()) throw new Error('The link has no token');
		const method = linkMethod(offered);
		await this.approveAddition({ scheme: 'token', token: token.trim() }, undefined, method);
		return method;
	}

	/**
	 * Approves an addition with `params` (an `auth` request's) on this
	 * connection, holding the sign-in guard meanwhile (see `addWithCode`).
	 * `proposedOn` is the connection a code's addition was proposed on.
	 */
	private async approveAddition(
		params: JsonObject & { scheme: ProposalScheme | 'external' | 'token' }, state: string | undefined, method: ProposalScheme | 'external' | 'link', proposedOn?: number
	): Promise<void> {
		if (this.passkeyStarting) throw new Error('Already signing in; finish or cancel that first');
		await this.readyToSignIn();
		if (this.passkeyStarting) throw new Error('Already signing in; finish or cancel that first');
		const account = this.you?.user_id;
		const controller = new AbortController();
		this.claimCeremony(controller);
		this.adding = true;
		const connection = this.connectionId;
		this.emit();
		try {
			const result = await this.passkeyRequest(params).catch((cause: unknown) => {
				// Refused on another connection than the one that proposed it, as after a reconnect: some servers refuse a code there whatever its `state`.
				throw proposedOn !== undefined && proposedOn !== this.connectionId ? refusedElsewhere(cause) : cause;
			});
			// A bearer token signs the connection in as its own account (§3.2.2), adding nothing: this page's view is not
			// that account's, so it connects again, resuming its own session where it keeps one.
			if (isIdentity(result.you) && connection === this.connectionId && result.you.user_id !== account) {
				this.restart();
				throw new Error('The link signed in to another account instead of adding to this one, so nothing was added. Connecting again.');
			}
			if (controller.signal.aborted || connection !== this.connectionId || this.you?.user_id !== account) throw new Error('The connection changed; try again');
			if (state) forgetProposal(state, this.now());
			if (state && this.addition?.state === state) this.addition = undefined;
			this.cancelPasskey();
			this.noteWayAdded(method);
		} finally {
			this.adding = false;
			if (this.passkeyAbort === controller) this.cancelPasskey();
			this.emit();
		}
	}

	/**
	 * An address or an external identity added to the signed-in account:
	 * another way back into a registered session, or, for a guest, the way
	 * back into an account that is now a registered one (its guest token, if
	 * any, still resumes it).
	 */
	private noteWayAdded(scheme: ProposalScheme | 'external' | 'link'): void {
		if (this.registeredSession) {
			this.noteAdded(scheme);
			return;
		}
		this.registeredSession = true;
		this.passkeyRequired = true;
		this.noteSignIn(scheme);
	}

	private async passkeyFinish(
		action: 'register' | 'login', begun: PasskeyChallenge, credential: JsonObject,
		controller: AbortController, connection: number, name: string | undefined
	): Promise<OperationHandle | undefined> {
		const finish = { scheme: 'webauthn', action, step: 'finish', challenge_id: begun.challengeId, credential };
		const result = await this.passkeyRequest(finish);
		const named = this.passkeyFinished(action, result, controller, connection, name);
		if (action === 'login') this.relabelPasskey(begun.publicKey, credential);
		return named;
	}

	/** A verified finish step's `result` (§4.10), from a ceremony here or on the passkey page: who this connection is now. */
	private passkeyFinished(
		action: 'register' | 'login', result: JsonObject, controller: AbortController, connection: number, name: string | undefined
	): OperationHandle | undefined {
		if (controller.signal.aborted || connection !== this.connectionId) throw new Error('The connection changed; try again');
		this.cancelPasskey();
		// Signing in again on this connection: an address proposed for the account it was is not approved for this one.
		if (action === 'login') this.addition = undefined;
		if (name) this.displayName = name;
		// A passkey registered on a signed-in connection, a guest's included, is added to that
		// account (§4.10): not a sign-in (§3.2), so its mutes stand (§4.5). For a registered session it
		// is another way back in, not a new way it signed in; a guest's account becomes registered.
		const adding = action === 'register' && this.authenticated;
		if (!this.handleAuth(result, 'webauthn', adding)) throw new Error('The server didn’t say who you signed in as');
		return this.authNameRequest;
	}

	/**
	 * A passkey saved before its account had a name (under a guest's, say)
	 * picks up the account's display name where the browser can say so.
	 */
	private relabelPasskey(publicKey: JsonObject, credential: JsonObject): void {
		const response = isJsonObject(credential.response) ? credential.response : undefined;
		const userId = typeof response?.userHandle === 'string' ? response.userHandle : undefined;
		const rpId = typeof publicKey.rpId === 'string' ? publicKey.rpId : globalThis.location?.hostname;
		const label = () => this.you?.name || this.you?.user_id;
		if (!userId || !rpId) return;
		const named = this.authNameRequest;
		if (!named) {
			const name = label();
			if (name) signalPasskeyLabel(rpId, userId, name);
			return;
		}
		named.promise.then(() => {
			const name = label();
			if (name) signalPasskeyLabel(rpId, userId, name);
		}, () => undefined);
	}

	/**
	 * Signs in with a bearer token the user pasted, such as a bot token from
	 * `/invite-bot`: reconnects and authenticates with `scheme: "token"` (§3.2),
	 * keeping the token to resume with like a passkey session's. A refused
	 * token is dropped and its error left in the snapshot. A `name` goes with
	 * the token's first `auth`, for a sign-up invite to name the account it
	 * creates; a server ignores it for other tokens.
	 */
	useToken(token: string, name?: string): void {
		const trimmed = token.trim();
		if (!trimmed) throw new Error('Paste a token to sign in with');
		this.tokenName = name?.trim() ? { token: trimmed, name: name.trim() } : undefined;
		this.cancelSignInCode();
		this.sessionToken = trimmed;
		this.storeSession(trimmed);
		this.passkeyRequired = true;
		this.registeredSession = true;
		this.noteSignIn('token');
		this.error = undefined;
		this.restart();
	}

	/**
	 * The bearer token this session resumes with, if it has one: for `/debug-reveal-token`, apron-web's own debugging
	 * command, which shows it only to this session. Undefined signed out, or where the server gave none.
	 */
	revealToken(): string | undefined {
		return this.sessionToken;
	}

	async signOut(): Promise<void> {
		// Push requests run in the background and never hold up signing out.
		const pending = [...this.requests.values()].some((request) => request.method !== 'push_register' && request.method !== 'push_unregister');
		if (this.passkeyAbort || this.passkeyStarting || pending) throw new Error('Wait for pending requests to finish, then try again');
		// This device stops receiving the account's pushes (§4.9). The connection
		// is replaced at once, before the answer can come: the unregister stays
		// queued for its account until answered, and goes again after that
		// account's next `auth` (never another's), so the server is sure to drop it.
		const registration = this.pushRegistration;
		const user = this.pushUser;
		this.pushRegistration = undefined;
		this.pushUser = undefined;
		// Its state goes too: signing in again registers afresh, and shows only what that answers.
		this.pushStatus = undefined;
		if (registration && user !== undefined) {
			const key = pushKey(registration.url, user);
			const entry = { url: registration.url, user };
			this.pushUnregisters.set(key, entry);
			// Sent now, not after a registration in flight: there is no time to wait for its reply.
			if (this.pushReady() && this.you?.user_id === user) {
				this.enqueueRequest('push_unregister', { url: entry.url }, { visible: false, allowBeforeAuth: false }).promise.then(() => true, (cause: Error & { code?: number }) => cause.code !== undefined).then((answered) => {
					if (answered && this.pushUnregisters.get(key) === entry) this.pushUnregisters.delete(key);
				});
			}
		}
		this.sessionToken = undefined;
		this.storeSession(undefined);
		this.noteSignIn(undefined);
		this.passkeyRequired = false;
		this.registeredSession = false;
		this.resetSession('Signed out');
		this.restart();
	}

	private passkeyRequest(params: JsonObject): Promise<JsonObject> {
		return this.enqueueRequest('auth', params, {
			visible: false, allowBeforeAuth: true
		}).promise;
	}

	/** Abandons a passkey prompt the user walked away from; its ceremony rejects with an AbortError. */
	cancelPasskeyPrompt(): void {
		if (!this.passkeyAbort && !this.passkeyStarting) return;
		this.endCeremony(new DOMException('Cancelled', 'AbortError'));
		this.emit();
	}

	private cancelPasskey(): void {
		this.endCeremony(new DOMException('The connection changed; try again', 'AbortError'));
	}

	/** Ends the sign-in ceremony, and the wait for one to start, aborting either with `cause`. */
	private endCeremony(cause: DOMException): void {
		const held = this.passkeyAbort;
		this.passkeyAbort?.abort(cause);
		this.passkeyStarting?.abort(cause);
		this.passkeyAbort = undefined;
		this.passkeyStarting = undefined;
		if (held) this.ceremonyEnded();
	}

	/**
	 * Takes the sign-in guard for a ceremony on this connection (`controller` aborts it), once the connection is
	 * ready for one (`readyToSignIn`). Taken in the same step as the check, so two taps never hold it together.
	 */
	private claimCeremony(controller: AbortController): void {
		if (this.passkeyAbort) throw new Error('Already signing in; finish or cancel that first');
		this.passkeyAbort = controller;
	}

	/**
	 * Posts a message (§3.5). `format` defaults to `plain`; `replyTo` names a
	 * message in any room and is sent as a bare reference; `mentions` lists
	 * the users it mentions. Room `DEFAULT_ROOM_ID` posts without `room_id`, to
	 * the server's default room. A message with no text and no embeds is not
	 * sent (§3.5).
	 */
	send(room: string, text: string, format: MessageFormat = 'plain', options: SendOptions = {}): OperationHandle<MessageResult> {
		if (!text && !options.embeds?.length) return rejectedHandle('message', new Error('Nothing to send'));
		// The message ends this user's typing indicator for everyone (§4.6), so no
		// `typing: 0` needs to follow it. It doesn't end `idle` (§4.5): only `idle: false` does.
		this.sentTypingAt.delete(room);
		const handle = this.enqueueRequest<MessageResult>('message', this.messageParams(room, text, format, options), { visible: true, allowBeforeAuth: false }, options.requestId);
		if (room === DEFAULT_ROOM_ID) {
			handle.promise.then((result) => {
				if (isLogId(result.message_id)) this.defaultPosts.add(result.message_id);
				// The broadcast may have come first.
				const posted = isLogId(result.message_id) ? this.store.message(result.message_id) : undefined;
				if (posted) this.learnDefaultRoom(posted.room_id);
			}, () => undefined);
		}
		return handle;
	}

	/**
	 * The params of a new message or a command: `room_id`, `body`, bare
	 * `reply_to`, and `ext` where the server keeps it (§3.5, §4.1, §4.12).
	 */
	private messageParams(room: string, text: string, format: MessageFormat | undefined, options: SendOptions): JsonObject {
		const body: JsonObject = { text, ...(format ? { format } : {}) };
		if (options.embeds && options.embeds.length > 0) body.embeds = options.embeds;
		const mentions = [...new Set(options.mentions ?? [])];
		if (mentions.length > 0) body.mentions = mentions;
		return {
			...(room !== DEFAULT_ROOM_ID ? { room_id: room } : {}),
			body,
			...(options.replyTo !== undefined ? { reply_to: { message_id: options.replyTo } } : {}),
			...(options.ext !== undefined && this.mayWriteExt(options.ext) ? { ext: options.ext } : {})
		};
	}

	/**
	 * Sends a `command` (capability `command`, §4.1): `text` is the command line as
	 * typed, slash included, with the params a message would have; mentions,
	 * `replyTo`, and embeds are arguments. Nothing is posted: the result is
	 * `{}` (or `embeds` with write URLs), replies come as notices, and effects
	 * as the frames they cause. A failure rejects with the server's message.
	 */
	command(room: string, text: string, options: Omit<SendOptions, 'ext'> = {}): OperationHandle {
		return this.enqueueRequest('command', this.messageParams(room, text, undefined, options), { visible: true, allowBeforeAuth: false });
	}

	/**
	 * Lists the commands that the user can use (extension `ext:command_list`). Only to a server that advertises the
	 * extension; any other refuses without asking. It waits for the connection, as requests do. The result as it
	 * came: the caller, loaded on demand, reads it (`parseCommandList`) and keeps it (`$lib/ui/command-list`).
	 */
	listCommands(): Promise<JsonObject> {
		if (!this.hasCap('ext:command_list')) return Promise.reject(new Error('This server doesn’t list its commands'));
		return this.enqueueRequest('ext:command_list', {}, { visible: false, allowBeforeAuth: false }).promise;
	}

	/**
	 * Shows a transient notice in a room for this session (§3.5), such as a
	 * command's error: from `~private`, never sent or stored. `format` as a
	 * message's: `markdown` for one with links.
	 */
	notify(room: string, text: string, format?: MessageFormat): void {
		this.addNotice(room, privateSender(), { text, ...(format ? { format } : {}) });
		this.emit();
	}

	/**
	 * Puts away a transient notice (§3.5) for the rest of the session. It was
	 * never stored, so nothing is sent: it is only gone from this client.
	 */
	dismissNotice(room: string, key: string): void {
		const notices = this.notices.get(room);
		if (!notices?.some((notice) => notice.key === key)) return;
		this.notices.set(room, notices.filter((notice) => notice.key !== key));
		this.emit();
	}

	/**
	 * Saves a message (capability `edit`, §4.4) from its latest stored snapshot:
	 * every client field (`room_id`, `body`, bare `reply_to`) is resubmitted
	 * unless the patch changes it. `ext` is not: a save merges it (§4.12), so
	 * only the patch's keys go, and an empty value clears one, and only to a
	 * server with capability `ext`. `deleted: true` omits `body` and `ext`; `deleted: false` saves a tombstone back.
	 * `requestId`: the request's `id`, as `send`'s, for an action queued while offline that may go again as the same
	 * request (§1.2).
	 */
	saveMessage(messageId: string, patch: MessagePatch = {}, requestId?: string): OperationHandle<MessageResult> {
		const current = this.messageBase(messageId);
		if (!current) return rejectedHandle('message', new Error('Message has not been loaded'));
		const params: JsonObject = { message_id: messageId, room_id: patch.room_id ?? current.room_id };
		// A tombstone stays a tombstone, unless saved back: saving it (a move, a reply change) resubmits `deleted`.
		if (patch.deleted || (current.deleted === true && patch.deleted !== false)) {
			params.deleted = true;
		} else if (patch.body !== undefined) {
			params.body = patch.body;
		} else if (current.body !== undefined) {
			params.body = current.body;
		}
		if (patch.reply_to === undefined) {
			if (isJsonObject(current.reply_to) && typeof current.reply_to.message_id === 'string') params.reply_to = { message_id: current.reply_to.message_id };
		} else if (patch.reply_to !== null) {
			params.reply_to = { message_id: patch.reply_to };
		}
		if (patch.ext !== undefined && !params.deleted && this.hasCap('ext')) params.ext = patch.ext;
		const handle = this.enqueueRequest<MessageResult>('message', params, { visible: true, allowBeforeAuth: false }, requestId);
		const { message_id: _id, ...state } = params;
		this.trackSave(this.pendingMessageSaves, messageId, handle, state, () => this.store.message(messageId)?.log_id);
		return handle;
	}

	/**
	 * The client fields a save builds on: the latest submitted state while an
	 * earlier save of the message is unconfirmed, otherwise the stored snapshot.
	 */
	private messageBase(messageId: string): JsonObject | undefined {
		const pending = this.pendingMessageSaves.get(messageId);
		if (pending) return pending.state;
		const current = this.store.message(messageId);
		return current ? messageClientFields(current) : undefined;
	}

	private trackSave(
		pending: Map<string, PendingSave>, key: string, handle: OperationHandle, state: JsonObject, latestLog: () => string | undefined
	): void {
		const baseLog = latestLog();
		pending.set(key, { requestId: handle.id, state, ...(baseLog !== undefined ? { baseLog } : {}), confirmed: false });
		const current = () => pending.get(key)?.requestId === handle.id ? pending.get(key) : undefined;
		handle.promise.then(() => {
			const entry = current();
			if (!entry) return;
			const log = latestLog();
			// A newer record already arrived (the server may normalize what it stored).
			if (log !== undefined && (entry.baseLog === undefined || compareLogIds(log, entry.baseLog) > 0)) pending.delete(key);
			else entry.confirmed = true;
		}, () => {
			if (current()) pending.delete(key);
		});
	}

	/**
	 * Settle a pending save when a newer record arrives that matches it, or
	 * after its result. `ext` is left out of the comparison: the save merged
	 * it into whatever the record had (§4.12).
	 */
	private settleSave(pending: Map<string, PendingSave>, key: string, fields: JsonObject): void {
		const entry = pending.get(key);
		if (!entry) return;
		const { ext: _merged, ...state } = entry.state;
		const { ext: _kept, ...record } = fields;
		if (entry.confirmed || canonicalJson(record) === canonicalJson(state)) pending.delete(key);
	}

	private installMessage(record: MessageRecord): void {
		if (this.store.putMessage(record)) this.settleSave(this.pendingMessageSaves, record.message_id, messageClientFields(record));
	}

	/**
	 * Stores a room record by the replay rule, from any source: live, a listing, or a page of any room's history, which
	 * holds a thread's move too (§4.3.1). A record that moves a thread (§4.2.4) takes it out of the listings of its
	 * other rooms' threads, and a thread not shown goes into its new room's listing, with what was known of it.
	 */
	private installRoom(record: RoomRecord): void {
		const parent = record.parent_room_id;
		// Only a thread moves: a top-level room's record isn't looked up for one.
		const before = parent === undefined ? undefined : this.store.room(record.room_id)?.parent_room_id;
		if (!this.store.putRoom(record)) return;
		this.settleSave(this.pendingRoomSaves, record.room_id, roomClientFields(record));
		if (parent === undefined || before === undefined || before === parent) return;
		const carried = this.unlistThread(record.room_id, parent);
		this.forgetListings(before);
		if (this.rooms.has(record.room_id)) return;
		const threads = this.threadDirectory.get(parent);
		if (carried && (threads || this.rooms.has(parent)) && !threads?.some((known) => known.id === record.room_id)) {
			const delivery = {
				...(carried.latestLogId !== undefined ? { latest_log_id: carried.latestLogId } : {}),
				...(carried.historyLogId !== undefined ? { history_log_id: carried.historyLogId } : {})
			};
			this.threadDirectory.set(parent, [...(threads ?? []), { ...this.unjoinedListing(record, delivery, carried.members), ...(carried.memberCount !== undefined ? { memberCount: carried.memberCount } : {}) }]);
		}
		this.forgetListings(parent);
	}

	/** Takes `roomId` out of the listings of every room's threads but `parent`'s, forgetting those listings; returns what one said of it. */
	private unlistThread(roomId: string, parent: string): RoomListing | undefined {
		let carried: RoomListing | undefined;
		for (const [other, threads] of this.threadDirectory) {
			if (other === parent) continue;
			const found = threads.find((known) => known.id === roomId);
			if (!found) continue;
			carried ??= found;
			this.threadDirectory.set(other, threads.filter((known) => known.id !== roomId));
			this.forgetListings(other);
		}
		return carried;
	}

	/**
	 * Replaces the text (and optionally the format) and keeps every other body
	 * key. With `edits`, the embeds change in the same save: those removed are
	 * left out, and those renamed get their new `title`; any it names that are
	 * gone already are skipped, and those `added` go after the rest (§4.8.2).
	 * With `mentions`, they replace the body's (§3.5): who the new text
	 * mentions, none leaving the key out.
	 */
	editMessage(messageId: string, text: string, format?: MessageFormat, edits?: EmbedEdits, mentions?: string[], requestId?: string): OperationHandle<MessageResult> {
		const current = this.messageBase(messageId);
		const { embeds, ...rest }: MessageBody = { ...(isJsonObject(current?.body) ? current.body : {}), text, ...(format ? { format } : {}) };
		if (mentions) {
			const named = [...new Set(mentions)];
			if (named.length > 0) rest.mentions = named;
			else delete rest.mentions;
		}
		const added = edits?.added ?? [];
		if (!edits || (!Array.isArray(embeds) && !added.length)) return this.saveMessage(messageId, { body: { ...rest, ...(embeds !== undefined ? { embeds } : {}) } }, requestId);
		const removed = new Set((edits.removed ?? []).map(embedKey));
		const titles = new Map((edits.renamed ?? []).map(({ embed, title }) => [embedKey(embed), title]));
		const kept = (Array.isArray(embeds) ? embeds : []).flatMap((entry): JsonValue[] => {
			if (!isJsonObject(entry)) return [entry];
			const key = embedKey(entry);
			if (removed.has(key)) return [];
			const title = titles.get(key);
			return [title === undefined ? entry : renamedEmbed(entry, title)];
		});
		kept.push(...(added as JsonValue[]));
		return this.saveMessage(messageId, { body: kept.length ? { ...rest, embeds: kept } : rest }, requestId);
	}

	/**
	 * Checks or unchecks the task list item on `line` of a Markdown body (a checkbox's `data-task-line`), on top of
	 * any edit still unconfirmed, as an edit of the text. Undefined, saving nothing, when that line holds no task or
	 * it is already as asked.
	 */
	toggleTask(messageId: string, line: number, checked: boolean): OperationHandle<MessageResult> | undefined {
		const body = this.messageBase(messageId)?.body;
		if (!isJsonObject(body) || body.format !== 'markdown' || typeof body.text !== 'string') return undefined;
		const text = toggleTask(body.text, line, checked);
		return text === undefined ? undefined : this.editMessage(messageId, text);
	}

	/**
	 * Saves the message without one embed (§4.8.2): the one with `embed_id`,
	 * or for a server that stores embeds as given, the first equal to `embed`.
	 * The server SHOULD delete content it hosted for it.
	 */
	removeEmbed(messageId: string, embed: Embed): OperationHandle<MessageResult> {
		const current = this.messageBase(messageId);
		const body = isJsonObject(current?.body) ? current.body : {};
		const embeds = Array.isArray(body.embeds) ? body.embeds : [];
		const wanted = embedKey(embed);
		const index = embeds.findIndex((entry) => isJsonObject(entry) && embedKey(entry) === wanted);
		if (!current || index === -1) return rejectedHandle('message', new Error('The embed is no longer in the message'));
		const rest = embeds.filter((_, at) => at !== index);
		const { embeds: _embeds, ...others } = body;
		return this.saveMessage(messageId, { body: rest.length ? { ...others, embeds: rest } : others });
	}

	/** Moves a message to another room (for example into a thread); the server delivers the snapshot to both. */
	moveMessage(messageId: string, roomId: string): OperationHandle<MessageResult> {
		return this.saveMessage(messageId, { room_id: roomId });
	}

	/** Replaces the message with a tombstone. `requestId`: as `send`'s, to go again as the same request. */
	deleteMessage(messageId: string, requestId?: string): OperationHandle<MessageResult> {
		return this.saveMessage(messageId, { deleted: true }, requestId);
	}

	/** Sets or (with `null`) removes the message's `reply_to`. */
	setMessageReply(messageId: string, replyTo: string | null): OperationHandle<MessageResult> {
		return this.saveMessage(messageId, { reply_to: replyTo });
	}

	/**
	 * Sets your complete emoji set on a message (capability `reactions`,
	 * §4.7); `[]` clears it. The result is `{}`; the broadcast carries the state.
	 */
	react(messageId: string, emojis: string[], requestId?: string): OperationHandle {
		const request = this.enqueueRequest('reactions', { message_id: messageId, emojis: [...emojis] }, {
			visible: true, allowBeforeAuth: false
		}, requestId);
		const intent = { requestId: request.id, emojis: [...new Set(emojis)] };
		this.reactionIntents.set(messageId, intent);
		// The intent stays until a broadcast of the same set, or until the result
		// when the store already matches (a server that logged no change), or an
		// error, or a disconnect.
		request.promise.then(() => {
			if (this.reactionIntents.get(messageId) !== intent) return;
			const you = this.you?.user_id;
			const stored = you === undefined ? [] : this.store.reactionSet(messageId, you)?.emojis ?? [];
			if (sameEmojiSet(stored, intent.emojis)) this.reactionIntents.delete(messageId);
		}, () => {
			if (this.reactionIntents.get(messageId) === intent) this.reactionIntents.delete(messageId);
		}).finally(() => this.emit());
		return request;
	}

	/**
	 * Adds the emoji (or key) to your set on the message, or removes it when
	 * present: in any form that differs only in U+FE0F, which is the same
	 * entry (§4.7).
	 */
	toggleReaction(messageId: string, emoji: string): OperationHandle {
		const current = this.ownReactions(messageId);
		const key = reactionKey(emoji);
		const next = current.some((entry) => reactionKey(entry) === key) ? current.filter((entry) => reactionKey(entry) !== key) : [...current, emoji];
		return this.react(messageId, next);
	}

	/**
	 * Creates a room with `room_set` (capability `rooms`, §4.2.4), which joins the
	 * creator; with `parentRoomId` it is a thread. Resolves with the new
	 * `room_id`; the room record arrives in a `room_update`. A server that
	 * keeps no private rooms rejects `private: true` as `unsupported`; one that
	 * ignores it anyway leaves `private` off the record, so check
	 * `RoomSnapshot.private` before posting there.
	 */
	createRoom(options: CreateRoomOptions = {}): OperationHandle<RoomResult> {
		const params: JsonObject = {};
		if (options.parentRoomId !== undefined) params.parent_room_id = options.parentRoomId;
		if (options.private === true) params.private = true;
		if (options.title !== undefined) params.title = options.title;
		if (options.description !== undefined) params.description = options.description;
		if (options.ext !== undefined && this.hasCap('ext')) params.ext = options.ext;
		return this.enqueueRequest<RoomResult>('room_set', params, { visible: true, allowBeforeAuth: false });
	}

	/**
	 * Updates a room's client fields with `room_set` (§4.2.4), which merges
	 * them: only the fields the patch changes are sent, and `null` is sent as
	 * `""`, which clears one. `ext` merges one level into its keys (§4.12),
	 * so only the patch's keys go, an empty value clears one, and only to a
	 * server with capability `ext`. `private` is fixed at creation and never
	 * sent.
	 *
	 * `parentRoomId` moves a thread into that room (§4.2.4): sent only when it
	 * differs from the thread's parent. The server logs the move and sends its
	 * record in a `room_update` before the result; if that record (or the one
	 * stored) still has the old parent, as from a server that ignored the
	 * field, the save rejects with `THREAD_NOT_MOVED`. A top-level room can't
	 * become a thread, so that is refused without asking.
	 */
	updateRoom(roomId: string, patch: RoomPatch): OperationHandle<RoomResult> {
		// The record expected back builds on the latest submitted update while one is unconfirmed.
		const stored = this.store.room(roomId);
		const state: JsonObject = { ...(this.pendingRoomSaves.get(roomId)?.state ?? (stored ? roomClientFields(stored) : {})) };
		const params: JsonObject = { room_id: roomId };
		const target = patch.parentRoomId;
		// One the server didn't make stays among the unconfirmed: asked for again, it's sent again.
		const moving = target !== undefined && (target !== state.parent_room_id || target !== stored?.parent_room_id);
		if (moving) {
			// A save never adds `parent_room_id` (§4.2.4): only a thread moves.
			if (stored && stored.parent_room_id === undefined) return rejectedHandle('room_set', new Error('Only a thread can move to another room'));
			params.parent_room_id = target;
			state.parent_room_id = target;
		}
		for (const key of ['title', 'description'] as const) {
			const value = patch[key];
			if (value === undefined) continue;
			params[key] = value ?? '';
			if (value) state[key] = value;
			else delete state[key];
		}
		if (patch.ext !== undefined && this.hasCap('ext')) params.ext = patch.ext;
		const handle = this.enqueueRequest<RoomResult>('room_set', params, { visible: true, allowBeforeAuth: false });
		this.trackSave(this.pendingRoomSaves, roomId, handle, state, () => this.store.room(roomId)?.log_id);
		if (!moving) return handle;
		// The move's record comes before the result (§4.2.3): one that still has the old parent means it didn't move.
		return {
			id: handle.id,
			promise: handle.promise.then((result) => {
				if (this.store.room(roomId)?.parent_room_id !== target) throw new Error(THREAD_NOT_MOVED);
				return result;
			})
		};
	}

	/**
	 * `room_join` (§4.2.2): the room arrives in a `room_update` `joined` and
	 * becomes visible. With `userId`, adds that user instead, such as to a
	 * private room; who may is server policy.
	 */
	joinRoom(roomId: string, userId?: string): OperationHandle {
		if (userId !== undefined && this.memberChangesUnsupported) return rejectedHandle('room_join', new Error('This server can’t add other people to rooms'));
		const handle = this.enqueueRequest('room_join', { room_id: roomId, ...(userId !== undefined ? { user_id: userId } : {}) }, { visible: true, allowBeforeAuth: false });
		return userId === undefined ? handle : this.noteMemberChange(handle);
	}

	/**
	 * `room_leave` (§4.2.2): the room goes when a `room_update` lists it in
	 * `left`. With `userId`, removes that user instead, as `/kick` does.
	 */
	leaveRoom(roomId: string, userId?: string): OperationHandle {
		if (userId !== undefined && this.memberChangesUnsupported) return rejectedHandle('room_leave', new Error('This server can’t remove other people from rooms'));
		const handle = this.enqueueRequest('room_leave', { room_id: roomId, ...(userId !== undefined ? { user_id: userId } : {}) }, { visible: true, allowBeforeAuth: false });
		return userId === undefined ? handle : this.noteMemberChange(handle);
	}

	/**
	 * A server that doesn't let members add or remove others replies
	 * `unsupported` (§4.2.2): the snapshot says so, so the UI stops offering
	 * it until the next `server` frame.
	 */
	private noteMemberChange(handle: OperationHandle): OperationHandle {
		handle.promise.catch((cause: Error & { code?: number }) => {
			if (cause.code !== UNSUPPORTED || this.memberChangesUnsupported) return;
			this.memberChangesUnsupported = true;
			this.emit();
		});
		return handle;
	}

	/**
	 * Reports typing in a room as an `activity` notification (capability `activity`,
	 * §4.6): `typing` seconds while active, `0` to stop. Sends nothing
	 * to a server without the capability. Servers limit these per user, stops
	 * included, so a stop goes only while the last one sent may still show.
	 */
	sendTyping(room: string, active: boolean): void {
		if (room === DEFAULT_ROOM_ID || !this.authenticated || !this.hasCap('activity') || !this.socket || this.socket.readyState !== WebSocket.OPEN) return;
		const previous = this.sentTypingAt.get(room);
		const now = Date.now();
		// Refresh well inside the advertised lifetime, not on every keypress.
		// Repeated inactive events do not need another notification either,
		// nor does one after the indicator ran out by itself.
		if (active) {
			if (previous !== undefined && now - previous < TYPING_REFRESH_MS) return;
			this.sentTypingAt.set(room, now);
		} else {
			if (previous === undefined) return;
			this.sentTypingAt.delete(room);
			if (now - previous >= TYPING_TIMEOUT_S * 1000) return;
		}
		this.sendFrame({ method: 'activity', params: { room_id: room, typing: active ? TYPING_TIMEOUT_S : 0 } });
	}

	/**
	 * Tells a server with capability `status` whether anyone is attending
	 * this page (§4.5 `idle`), as the page decides it (PagePresence: no input
	 * for a while), and when it was last used (`inputAt`, epoch milliseconds).
	 * Idle goes as the whole seconds since then (since this call, where that
	 * isn't known), so the server can push what came after you left. A
	 * connection starts attended, so an attended one sends nothing; once
	 * signed in, one that starts idle reports it at once. Kept across
	 * connections.
	 */
	setIdle(idle: boolean, inputAt?: number): void {
		this.idleInputAt = inputAt ?? (!idle ? undefined : this.idle ? this.idleInputAt : Date.now());
		this.idle = idle;
		this.syncIdle();
	}

	/**
	 * Sends `idle` when the server's view of this connection differs from the
	 * page's, as a `status` request (§4.5), never before sign-in. One goes at
	 * a time, so they apply in order (§1); a change meanwhile goes after the
	 * reply. On `retry_after` the current state, not the refused one, goes
	 * after the delay; after another error or no answer, after a backoff from
	 * IDLE_RETRY_MS, so a page that is back and stays in use is not left
	 * idle. A request with no answer (timed out) may have been applied or
	 * not, so the next sync sends the current state whatever it is.
	 */
	private syncIdle(): void {
		if (!this.authenticated || !this.hasCap('status') || !this.socket || this.socket.readyState !== WebSocket.OPEN) return;
		const connection = this.connectionId;
		if (this.idleReport?.connection !== connection) {
			this.clearIdleRetry();
			// A connection starts attended (§4.5): one on an idle page says so at once.
			this.idleReport = { connection, applied: false };
		}
		const report = this.idleReport;
		if (report.sending || report.retry || report.applied === this.idle) return;
		const idle = this.idle;
		// Seconds since nobody attended the page, worked out as it goes (§4.5.3).
		const value = idle ? Math.max(0, Math.floor((Date.now() - (this.idleInputAt ?? Date.now())) / 1000)) : false;
		report.sending = true;
		this.enqueueRequest('status', { idle: value }, { visible: false, allowBeforeAuth: false }).promise.then(() => {
			if (this.idleReport !== report) return;
			report.sending = false;
			report.applied = idle;
			report.failures = 0;
			this.syncIdle();
		}, (cause: unknown) => {
			if (this.idleReport !== report) return;
			report.sending = false;
			const { code } = cause as Error & { code?: number };
			if (code === undefined) report.applied = undefined;
			let wait = cause instanceof RateLimitError ? Math.max(0, cause.retryAt - Date.now()) : undefined;
			if (wait === undefined) {
				const failures = report.failures = (report.failures ?? 0) + 1;
				wait = Math.min(IDLE_RETRY_MS * 2 ** (failures - 1), IDLE_RETRY_MAX_MS);
			}
			report.retry = setTimeout(() => {
				report.retry = undefined;
				if (this.idleReport === report) this.syncIdle();
			}, wait);
		});
	}

	private clearIdleRetry(): void {
		if (this.idleReport?.retry) clearTimeout(this.idleReport.retry);
		this.idleReport = undefined;
	}

	/**
	 * Asks to pause your notifications everywhere (§4.5 `mute`): for `mute`
	 * seconds, until resumed (`true`), or to resume them (`false`), with a
	 * `status` request. Nothing changes here until the server sends the
	 * change back as a `status` notification to each of your connections,
	 * this one included, before its `{}` result: the pause is whatever that
	 * says, so one the server didn't apply never shows. Rejects with the
	 * server's error, such as `retry_after`, when nothing changed. Needs
	 * capability `status` and a signed-in account. With `roomId`, the same for
	 * that room and its threads only.
	 */
	setMute(mute: number | boolean, roomId?: string): Promise<void> {
		const key = roomId ?? '';
		const promise = !this.registeredSession
			? Promise.reject(new Error('Sign in to pause notifications'))
			: this.authenticated
				? (this.hasCap('status') ? this.sendMute(key, mute).catch((cause: unknown) => {
					// Lost with the connection: it waits for the next, as one asked for while away does.
					if (!(cause instanceof ConnectionLost) || !this.running || !this.keepsPauses()) throw cause;
					this.holdMute(key, mute);
				}) : Promise.reject(new Error('Sign in to pause notifications')))
				: this.running && this.keepsPauses()
					? Promise.resolve(this.holdMute(key, mute))
					: Promise.reject(new Error('Not connected'));
		// A caller that doesn't wait for the answer leaves no unhandled rejection.
		promise.catch(() => undefined);
		return promise;
	}

	/** The server, as its last connection offered it, keeps pauses (capability `status`). */
	private keepsPauses(): boolean {
		return this.keptServer?.capabilities?.includes('status') === true;
	}

	private sendMute(key: string, mute: number | boolean): Promise<void> {
		return this.enqueueRequest('status', { ...(key ? { room_id: key } : {}), mute }, { visible: false, allowBeforeAuth: false }).promise.then(() => undefined);
	}

	/**
	 * A pause asked for while not signed in: it shows here at once, and goes at the next sign-in. What the server
	 * says of that scope meanwhile is kept under it (`underHeldMutes`), not shown.
	 */
	private holdMute(key: string, mute: number | boolean): void {
		if (!this.heldMutes.has(key)) this.underHeldMutes.set(key, key ? this.roomMutes.get(key) : this.mutedUntil);
		this.heldMutes.set(key, mute);
		if (key) this.applyRoomMute(key, mute);
		else this.applyMute(mute);
		this.emit();
	}

	/** Signed in: each held pause goes, and stays held if the connection goes first; one the server refuses is undone. */
	private sendHeldMutes(): void {
		if (!this.hasCap('status')) {
			for (const key of [...this.heldMutes.keys()]) this.undoHeldMute(key);
			return;
		}
		for (const [key, mute] of this.heldMutes) {
			this.sendMute(key, mute).then(() => {
				if (this.heldMutes.get(key) !== mute) return;
				this.heldMutes.delete(key);
				this.underHeldMutes.delete(key);
			}, (cause: unknown) => {
				if (cause instanceof ConnectionLost || this.heldMutes.get(key) !== mute) return;
				console.warn('[apron] a pause asked for while away was refused', cause);
				this.undoHeldMute(key);
			});
		}
	}

	/** A held pause that can't go: what the server last said of its scope shows again. */
	private undoHeldMute(key: string): void {
		const under = this.underHeldMutes.get(key);
		this.heldMutes.delete(key);
		this.underHeldMutes.delete(key);
		if (!key) this.setMutedUntil(under);
		else {
			if (under === undefined) this.roomMutes.delete(key);
			else this.roomMutes.set(key, under);
			this.scheduleRoomUnmutes();
		}
		this.emit();
	}

	/** Held pauses are the session's: signing out, another account or another server drops them. */
	private dropHeldMutes(): void {
		this.heldMutes.clear();
		this.underHeldMutes.clear();
	}


	/**
	 * Sets your `status` with `me` (§3.3, §4.5): `online` (the default),
	 * `""` (none), or the optional `dnd` or `invisible`. The server MAY
	 * decline or alter it; resolves with the `you` it kept, whose `status`
	 * is the one in effect. Needs capability `status`.
	 */
	setStatus(status: string): Promise<Identity> {
		if (!this.hasCap('status')) return Promise.reject(new Error('This server doesn’t support status'));
		return this.updateProfile({ status });
	}

	/**
	 * A `status` from the server (§4.5): a change to one of your mutes, sent
	 * to each of your connections, or, after a sign-in's result, one of the
	 * mutes in effect. The client takes it as its own setting: `mute` without
	 * `room_id` pauses everything, with one that room and its threads.
	 * Servers never send `idle`; an invalid `mute` is ignored.
	 */
	private handleStatus(params: JsonObject | undefined): void {
		if (!params || !isMuteValue(params.mute)) return;
		if (params.room_id !== undefined && typeof params.room_id !== 'string') return;
		const key = params.room_id ?? '';
		// A pause held to send says what shows until it goes: the server's is kept under it.
		if (this.heldMutes.has(key)) this.underHeldMutes.set(key, muteEnd(params.mute));
		else if (params.room_id === undefined) this.applyMute(params.mute);
		else this.applyRoomMute(params.room_id, params.mute);
		this.emit();
	}

	/**
	 * No mutes at all: at each sign-in, whose `status` notifications after
	 * its result bring back those in effect (§4.5), and when signed out or
	 * switching servers.
	 */
	private resetMutes(): void {
		this.applyMute(false);
		this.roomMutes.clear();
		this.scheduleRoomUnmutes();
		// Held pauses still show, over nothing the server has said yet.
		for (const [key, mute] of this.heldMutes) {
			this.underHeldMutes.set(key, undefined);
			if (key) this.applyRoomMute(key, mute);
			else this.applyMute(mute);
		}
	}

	/** Takes your unscoped `mute` (§4.5): seconds left, `true`, or `false` (or `0`, or undefined) when not paused. */
	private applyMute(mute: number | boolean | undefined): void {
		this.setMutedUntil(muteEnd(mute));
	}

	private setMutedUntil(until: number | true | undefined): void {
		if (this.muteTimer) clearTimeout(this.muteTimer);
		this.muteTimer = undefined;
		this.mutedUntil = until;
		this.scheduleUnmute();
	}

	/** A room's `mute` (§4.5): seconds left, `true`, or `false` (or `0`) to end it. It applies whether or not the room is joined. */
	private applyRoomMute(roomId: string, mute: number | boolean): void {
		const until = muteEnd(mute);
		if (until === undefined) this.roomMutes.delete(roomId);
		else this.roomMutes.set(roomId, until);
		this.scheduleRoomUnmutes();
	}

	/** At the end of the earliest room pause, the rooms show unpaused here without a word from the server. */
	private scheduleRoomUnmutes(): void {
		if (this.roomMuteTimer) clearTimeout(this.roomMuteTimer);
		this.roomMuteTimer = undefined;
		const now = Date.now();
		const ends = [...this.roomMutes.values()].filter((until): until is number => until !== true && until > now);
		if (!ends.length) return;
		this.roomMuteTimer = setTimeout(() => {
			this.roomMuteTimer = undefined;
			for (const [roomId, until] of this.roomMutes) if (until !== true && until <= Date.now()) this.roomMutes.delete(roomId);
			this.scheduleRoomUnmutes();
			this.emit();
		}, Math.min(Math.min(...ends) - now, MAX_TIMER_MS));
	}

	/** The rooms paused now, with when each pause ends. */
	private pausedRooms(): Array<[string, number | true]> {
		return [...this.roomMutes.keys()].flatMap((roomId) => {
			const until = this.roomMutedUntil(roomId);
			return until === undefined ? [] : [[roomId, until] as [string, number | true]];
		});
	}

	/** When a room's pause ends, if it is paused now. */
	private roomMutedUntil(roomId: string): number | true | undefined {
		const until = this.roomMutes.get(roomId);
		return until === true || (until !== undefined && until > Date.now()) ? until : undefined;
	}

	/** At the end of a pause, notifications resume here without a word from the server. */
	private scheduleUnmute(): void {
		const until = this.mutedUntil;
		if (typeof until !== 'number') return;
		// Timers can't wait longer than about 24 days: wait in steps.
		const wait = Math.min(until - Date.now(), MAX_TIMER_MS);
		this.muteTimer = setTimeout(() => {
			this.muteTimer = undefined;
			if (this.mutedUntil !== until) return;
			if (Date.now() < until) {
				this.scheduleUnmute();
				return;
			}
			this.mutedUntil = undefined;
			this.emit();
		}, Math.max(0, wait));
	}

	/**
	 * Registers this device for push (§4.9) for the account `userId`:
	 * `push_register` goes out once that account is signed in, and again on
	 * each connection, while the server advertises the registration's `kind`.
	 * A registration that replaces another with another `url`, or none,
	 * unregisters the previous `url` with `push_unregister`, after the next
	 * `auth` if it can't now. Switching servers forgets it; signing out
	 * unregisters it, again after that account's next `auth` if unanswered.
	 */
	setPushRegistration(registration: PushRegistration | undefined, userId?: string): void {
		const previous = this.pushRegistration;
		const user = registration ? userId : undefined;
		if (canonicalJson(previous) === canonicalJson(registration) && this.pushUser === user) return;
		const previousUser = this.pushUser;
		this.pushRegistration = registration;
		this.pushUser = user;
		this.pushSent = false;
		if (registration && user !== undefined) this.pushUnregisters.delete(pushKey(registration.url, user));
		if (previous && previousUser !== undefined && (previous.url !== registration?.url || previousUser !== user)) {
			this.pushUnregisters.set(pushKey(previous.url, previousUser), { url: previous.url, user: previousUser });
		}
		if (!registration && this.pushError !== undefined) {
			this.pushError = undefined;
			this.emit();
		}
		// Registering the same `url` again keeps its state (§4.9.1); another `url` or account starts without one.
		if (this.pushStatus && (this.pushStatus.url !== registration?.url || this.pushStatus.user !== user)) {
			this.pushStatus = undefined;
			this.emit();
		}
		this.syncPush();
	}

	/**
	 * While push is off for the account signed in here, this browser's push
	 * endpoint (`url`) is unregistered after each `auth`, so a registration an
	 * earlier unregister missed goes too. Undefined stops it.
	 */
	setPushOff(url: string | undefined): void {
		if (url === this.pushOffUrl) return;
		this.pushOffUrl = url;
		this.pushOffSent = false;
		this.syncPush();
	}

	private syncPush(): void {
		if (!this.pushReady()) return;
		for (const [key, entry] of [...this.pushUnregisters]) {
			// Only as the account it belongs to: as another, it would unregister that one's.
			if (entry.user !== this.you?.user_id) continue;
			this.pushUnregisters.delete(key);
			this.pushRequest('push_unregister', { url: entry.url }, () => this.you?.user_id === entry.user).catch((cause: Error & { code?: number }) => {
				// Lost with the connection: try again after the next `auth`, unless it is registered again.
				const again = this.pushRegistration?.url === entry.url && this.pushUser === entry.user;
				if (cause.code !== undefined || again) return;
				this.pushUnregisters.set(key, entry);
				// One that waited its turn past the end of its connection goes on the next, if that is signed in already.
				this.syncPush();
			});
		}
		const registration = this.pushRegistration;
		const off = this.pushOffUrl;
		if (off !== undefined && !this.pushOffSent && registration?.url !== off) {
			this.pushOffSent = true;
			this.pushRequest('push_unregister', { url: off }).catch(() => undefined);
		}
		const push = this.server?.push;
		if (!registration || this.pushSent || !isJsonObject(push) || !Object.hasOwn(push, registration.kind)) return;
		if (this.you?.user_id !== this.pushUser) return;
		this.pushSent = true;
		const user = this.pushUser;
		this.pushRequest('push_register', pushRegisterParams(registration, this.server), () => this.pushRegistration === registration && this.you?.user_id === user).then((result) => {
			if (this.pushRegistration !== registration) return;
			const status = this.pushStatus?.status;
			const next = pushStatusOf(result);
			const changed = next?.state !== status?.state || next?.reason !== status?.reason;
			if (changed) this.pushStatus = next && user !== undefined ? { user, url: registration.url, status: next } : undefined;
			if (!changed && this.pushError === undefined) return;
			this.pushError = undefined;
			this.emit();
		}, (cause: Error & { code?: number }) => {
			// Lost with the connection, it goes again after the next `auth`; a refusal is the user's to see.
			if (cause.code === undefined || this.pushRegistration !== registration) return;
			this.pushError = cause.message || 'The server refused push notifications for this device.';
			// Refused, the registration's earlier state no longer says how its deliveries go: it doesn't come back once the error clears.
			this.pushStatus = undefined;
			this.emit();
		});
	}

	/** Signed in to an account (not a guest) on a server whose `server.push` enables push (§4.9). */
	private pushReady(): boolean {
		return this.authenticated && this.registeredSession && isJsonObject(this.server?.push);
	}

	/**
	 * Push is a convenience: a refusal leaves the session as it was. Requests
	 * for the same `url` go one at a time, each after the last one's reply
	 * (§1: a client that needs one applied before another waits for the
	 * reply), so turning push off and on again can't land in the wrong order.
	 * One whose turn comes on another connection, or once `still` says it
	 * no longer applies, isn't sent: it rejects without a `code`, as one lost
	 * with its connection does.
	 */
	private pushRequest(method: 'push_register' | 'push_unregister', params: JsonObject & { url: string }, still: () => boolean = () => true): Promise<JsonObject> {
		const url = params.url;
		const connection = this.connectionId;
		const send = (): Promise<JsonObject> => connection === this.connectionId && this.pushReady() && still()
			? this.enqueueRequest(method, params, { visible: false, allowBeforeAuth: false }).promise
			: Promise.reject(new Error('The connection changed; not sent'));
		// One on an earlier connection was answered or lost with it: nothing to wait for.
		const before = this.pushChains.get(url);
		const promise = before?.connection === connection ? before.settled.then(send) : send();
		const entry = { connection, settled: promise.then(() => undefined, () => undefined) };
		this.pushChains.set(url, entry);
		void entry.settled.then(() => {
			if (this.pushChains.get(url) === entry) this.pushChains.delete(url);
		});
		return promise;
	}

	/**
	 * Advances your read cursor in a room (capability `activity`, §4.6) to a
	 * message, if that is further than the cursor already is. The server
	 * syncs it to your other connections. Only for an account: a guest's
	 * would be dropped by the server, so it costs a frame for nothing.
	 */
	markRead(roomId: string, messageId: string): void {
		if (roomId === DEFAULT_ROOM_ID || !this.registeredSession || !isLogId(messageId)) return;
		if (!this.authenticated) return this.holdReadCursor(roomId, messageId);
		if (!this.hasCap('activity')) return;
		const current = this.readCursor(roomId);
		if (current !== undefined && compareLogIds(messageId, current) <= 0) return;
		this.setReadCursor(roomId, this.you!.user_id, messageId);
		// The cursor still moves here (the page reads it, with what it keeps itself); a
		// server that keeps no read cursors (`ext:settings`) would only be charged a frame for it.
		if (serverSettings(this.server).read_cursors && !this.withholdsRead(roomId)) this.sendReadCursor(roomId, messageId);
		this.emit();
	}

	/**
	 * Sends a room's read cursor at most once in `READ_CURSOR_SEND_MS`: the
	 * first at once, and one that comes sooner waits out the rest of the
	 * interval, replaced by any later one. Those waiting go at once when the
	 * page is hidden, as it may be closing, and on the next connection's
	 * sign-in if this one drops first, as the same identity; signing out,
	 * signing in as another, and stopping drop them.
	 */
	private sendReadCursor(roomId: string, messageId: string): void {
		const waiting = this.readWaiting.get(roomId);
		const last = this.readSentAt.get(roomId);
		const wait = last === undefined ? 0 : last + READ_CURSOR_SEND_MS - this.now();
		if (wait <= 0 && !waiting) {
			this.readSentAt.set(roomId, this.now());
			this.sendFrame({ method: 'activity', params: { room_id: roomId, read_message_id: messageId } });
			this.readSent.set(roomId, messageId);
			return;
		}
		this.readWaiting.set(roomId, {
			messageId,
			timer: waiting?.timer ?? setTimeout(() => this.flushReadCursors(roomId), Math.max(0, wait))
		});
	}

	/**
	 * Read while not signed in (offline, or while reconnecting): the cursor waits for the next sign-in, as one that
	 * waited out its interval does, where the server last connected to keeps read cursors.
	 */
	private holdReadCursor(roomId: string, messageId: string): void {
		const server = this.keptServer;
		if (!server?.capabilities?.includes('activity') || !serverSettings(server).read_cursors || this.withholdsRead(roomId)) return;
		const waiting = this.readWaiting.get(roomId);
		const sent = this.readSent.get(roomId);
		if ((waiting && compareLogIds(messageId, waiting.messageId) <= 0) || (sent !== undefined && compareLogIds(messageId, sent) <= 0)) return;
		if (waiting?.timer) clearTimeout(waiting.timer);
		this.readWaiting.set(roomId, { messageId });
	}

	/** Sends the read cursors waiting, or one room's, on a signed-in connection; otherwise they wait for the next. */
	private flushReadCursors(roomId?: string): void {
		for (const [room, waiting] of [...this.readWaiting]) {
			if (roomId !== undefined && room !== roomId) continue;
			clearTimeout(waiting.timer);
			if (!this.authenticated || !this.socket || this.socket.readyState !== WebSocket.OPEN) {
				this.readWaiting.set(room, { messageId: waiting.messageId });
				continue;
			}
			this.readWaiting.delete(room);
			this.readSentAt.set(room, this.now());
			if (serverSettings(this.server).read_cursors && !this.withholdsRead(room)) {
				this.sendFrame({ method: 'activity', params: { room_id: room, read_message_id: waiting.messageId } });
				this.readSent.set(room, waiting.messageId);
			}
		}
	}

	/**
	 * Read Receipts on this device: off, your read cursor in a private room is not sent where the server shows it to
	 * the other members (`ext.settings.read_receipts` `'private'`). It still moves here, and elsewhere still syncs.
	 */
	setReadReceipts(on: boolean): void {
		const was = this.receiptsOff;
		this.receiptsOff = !on;
		if (!was || on === false || !this.authenticated || !this.registeredSession || !serverSettings(this.server).read_cursors) return;
		// Back on: how far you read while it was off goes now, as it would have.
		for (const roomId of this.reads.keys()) {
			const cursor = this.readCursor(roomId);
			if (cursor !== undefined && cursor !== this.readSent.get(roomId) && this.store.room(roomId)?.private === true && serverSettings(this.server).read_receipts === 'private') this.sendReadCursor(roomId, cursor);
		}
	}

	/** Your cursor in `roomId` stays here: Read Receipts are off, and the server would show it to the room's members. */
	private withholdsRead(roomId: string): boolean {
		return this.receiptsOff && this.store.room(roomId)?.private === true && serverSettings(this.server ?? this.keptServer).read_receipts === 'private';
	}

	/** Forgets the read cursors sent and waiting, as for another account. */
	private clearReadCursors(): void {
		for (const waiting of this.readWaiting.values()) clearTimeout(waiting.timer);
		this.readWaiting.clear();
		this.readSentAt.clear();
		this.readSent.clear();
	}

	/** Visible rooms in the order they were listed, joined, or opened. */
	private orderedRooms(): RoomState[] {
		return [...this.rooms.values()].filter((room) => room.kind !== 'pending');
	}

	/**
	 * Lists visible rooms the user has not joined (capability `rooms`, §4.2.1):
	 * top-level rooms with their members, or with `parentRoomId` that room's
	 * threads, whose heads refresh the cards of threads not joined (they
	 * deliver nothing live). The result also lands in the snapshot's
	 * `directory` or `threadDirectory`. Servers may list only the most active
	 * rooms, so neither is complete.
	 */
	listRooms(parentRoomId?: string, maxAgeMs = ROOM_LIST_REUSE_MS): Promise<RoomListing[]> {
		const params: JsonObject = parentRoomId !== undefined
			? { parent_room_id: parentRoomId, filter: 'not_joined' }
			: { filter: 'not_joined', members: true };
		return this.cachedListing(parentRoomId ?? '', params, maxAgeMs, (listed) => {
			this.keptListings.delete(parentRoomId ?? '');
			if (parentRoomId === undefined) {
				this.directory = listed.not_joined;
				return listed.not_joined;
			}
			// A thread whose stored record is newer and names another room moved there (§4.2.4): a listing that crossed the move doesn't bring it back.
			const threads = listed.not_joined.filter((listing) => (this.store.room(listing.id)?.parent_room_id ?? parentRoomId) === parentRoomId);
			this.threadDirectory.set(parentRoomId, threads);
			return threads;
		});
	}

	/**
	 * Lists one room with its members (`room_list` with `room_id` and
	 * `members`, §4.2.1), which then show in the room's snapshot as `members`
	 * and stay current by memberships. Joined rooms have them from their
	 * listing already; this is for a room opened without joining.
	 */
	listMembers(roomId: string, maxAgeMs = ROOM_LIST_REUSE_MS): Promise<RoomListing[]> {
		return this.cachedListing(`#${roomId}`, { room_id: roomId, members: true }, maxAgeMs, (listed) => [...listed.joined, ...listed.not_joined]);
	}

	/**
	 * Looks for one user among a room's members (`room_list` with `room_id`,
	 * `members` and `user_id`, §4.2.1), for a link to that user. Resolves with
	 * whether they are a member. Their user object is kept, but the room's
	 * members are left as they were: a server that takes the filter lists only
	 * them, and one that ignores it may list a truncated set.
	 */
	async findMember(roomId: string, userId: string): Promise<boolean> {
		const result = await this.enqueueRequest('room_list', { room_id: roomId, members: true, user_id: userId }, { visible: false, allowBeforeAuth: false }).promise;
		this.noteUsers(result.users);
		this.emit();
		const rooms = [...(Array.isArray(result.joined) ? result.joined : []), ...(Array.isArray(result.not_joined) ? result.not_joined : [])];
		return rooms.some((room) => isJsonObject(room) && room.room_id === roomId && Array.isArray(room.members)
			&& room.members.some((member) => isJsonObject(member) && member.user_id === userId));
	}

	/**
	 * Listing can be costly, any server may rate-limit it, and several
	 * parts of the UI want it at once: a request in flight, or one answered
	 * within `maxAgeMs`, serves them all. One refused for a while
	 * (`retry_after`) is refused again, without asking, until the wait is over.
	 */
	private cachedListing(
		key: string, params: JsonObject, maxAgeMs: number, pick: (listed: { joined: RoomListing[]; not_joined: RoomListing[] }) => RoomListing[]
	): Promise<RoomListing[]> {
		const recent = this.listings.get(key);
		if (recent && (recent.until !== undefined ? Date.now() < recent.until : Date.now() - recent.at < maxAgeMs)) {
			return recent.promise.then((listings) => listings.map((listing) => this.withJoined(listing)));
		}
		const promise = this.enqueueRequest('room_list', params, { visible: false, allowBeforeAuth: false }).promise.then((result) => {
			const listings = pick(this.applyRoomList(result, false));
			this.emit();
			return listings;
		});
		const entry: { at: number; promise: Promise<RoomListing[]>; rooms?: Set<string>; until?: number; behind?: string } = {
			at: Date.now(), promise, ...(this.joinedListing ? { behind: this.joinedListing.id } : {})
		};
		this.listings.set(key, entry);
		promise.then((listings) => {
			entry.rooms = new Set(listings.map((listing) => listing.id));
		}, (cause: unknown) => {
			if (this.listings.get(key) !== entry) return;
			if (cause instanceof RateLimitError) entry.until = cause.retryAt;
			else this.listings.delete(key);
		});
		return promise.then((listings) => listings.map((listing) => this.withJoined(listing)));
	}

	/**
	 * Lists every room the user has joined, threads included, with their
	 * members (`room_list` with `filter: "joined"` and `members`, §4.2.1): the
	 * result becomes the visible set, each room recovering its history as it
	 * appears, and `room_update` keeps it current from then on. It may go
	 * right behind `auth`, which finishes first (§3.2). With `since`, the
	 * server lists only rooms whose log moved past it, plus the ones left in
	 * `left`; rooms it leaves out are unchanged. `failures`: how many times in a
	 * row it went unanswered or failed on the server's side on this connection.
	 */
	private listJoinedRooms(since?: string, failures = 0): void {
		const socket = this.socket;
		const params: JsonObject = { filter: 'joined', members: true, ...(since !== undefined ? { latest_log_id: since } : {}) };
		const request = this.enqueueRequest('room_list', params, { visible: false, allowBeforeAuth: true });
		const listing = { id: request.id, ...(since !== undefined ? { since, ...(this.keptUserId !== undefined ? { userId: this.keptUserId } : {}) } : {}) };
		this.joinedListing = listing;
		this.joinedComplete = false;
		request.promise.then((result) => {
			if (socket !== this.socket || this.joinedListing !== listing) return;
			this.joinedListing = undefined;
			// Behind an `auth` that failed, the listing ran with the connection's authentication as
			// that left it (§3.2), none here: whatever it says is no one's rooms, so it is dropped.
			if (!this.authenticated) {
				this.joinedPlanned = undefined;
				this.emit();
				return;
			}
			if (listing.since !== undefined && this.you?.user_id !== listing.userId) {
				// Another identity than the kept rooms': what changed since is someone else's story.
				this.joinedPlanned = undefined;
				this.listJoinedRooms();
				this.emit();
				return;
			}
			// Before the listing applies, so its rooms wait for the catch-up rather than each resuming.
			if (listing.since !== undefined) this.startPlannedCatchUp(result);
			this.applyRoomList(result, true, listing.id);
			this.joinedComplete = true;
			startupMark('rooms');
			this.settleHeldStatuses();
			this.emit();
		}, (cause: Error) => {
			if (socket !== this.socket || this.joinedListing !== listing) return;
			this.joinedListing = undefined;
			// Unanswered, or failed on the server's side: likely gone by the next try, with a wait that doubles each time.
			const transient = cause instanceof RequestTimeout || (cause as Error & { code?: number }).code === -32603;
			const wait = cause instanceof RateLimitError ? Math.max(0, cause.retryAt - Date.now())
				: transient ? Math.min(IDLE_RETRY_MS * 2 ** failures, IDLE_RETRY_MAX_MS) : undefined;
			if (wait !== undefined && this.authenticated) {
				// Refused for a while (§1.1), or failed for the moment: rather than leave the connection with no rooms,
				// list them again once the wait is over, as long as it lasts. Meanwhile this stands as the listing under way.
				this.joinedListing = listing;
				setTimeout(() => {
					if (socket !== this.socket || this.joinedListing !== listing) return;
					this.listJoinedRooms(since, transient ? failures + 1 : failures);
					this.emit();
				}, wait);
				this.emit();
				return;
			}
			this.settleHeldStatuses();
			this.startPlannedCatchUp(undefined);
			// Behind a failed `auth` the listing likely failed too; that failure speaks for itself.
			if (this.authenticated) this.error = `Unable to list your rooms: ${cause.message}`;
			this.emit();
		});
	}

	/**
	 * Applies a `room_list` result (§4.2.1): its rooms' records and members,
	 * and the result's `users`. For the listing of joined
	 * rooms (`joinedSet`) its `joined` becomes the visible set: with `left`,
	 * a listing of changes, the rooms in it go and every other kept room stays;
	 * without, a full listing, every other joined room goes.
	 */
	private applyRoomList(result: JsonObject, joinedSet: boolean, joinedId?: string): { joined: RoomListing[]; not_joined: RoomListing[] } {
		const listed = { joined: [] as RoomListing[], not_joined: [] as RoomListing[] };
		const joinedIds = new Set<string>();
		for (const [key, joined] of [['joined', true], ['not_joined', false]] as const) {
			const values = result[key];
			for (const value of Array.isArray(values) ? values : []) {
				const decoded = decodeRoom(value);
				if (!decoded) continue;
				const record = decoded.record;
				this.observeLogId(decoded.delivery.latest_log_id);
				this.noteMembers(record.room_id, decoded.delivery);
				if (joined && joinedSet) {
					joinedIds.add(record.room_id);
					this.showRoom(decoded, 'joined', joinedId);
				} else if (this.rooms.has(record.room_id)) {
					// Its record and delivery fields are the latest (§4.2); for a room
					// opened without joining, the head is what the next load reaches.
					this.showRoom(decoded);
				} else {
					this.installRoom(record);
				}
				const first = this.store.firstRoomLogId(record.room_id);
				const movedIn = this.store.movedIn.get(record.room_id);
				listed[key].push({
					id: record.room_id,
					title: roomTitle(record.room_id, record),
					...(untitledThread(record) ? { untitled: true as const } : {}),
					record,
					...(first !== undefined ? { firstRecordLogId: first } : {}),
					...(movedIn !== undefined ? { movedInLogId: movedIn } : {}),
					...(record.parent_room_id !== undefined ? { parentRoomId: record.parent_room_id } : {}),
					...(decoded.delivery.latest_log_id !== undefined ? { latestLogId: decoded.delivery.latest_log_id } : {}),
					...(Object.hasOwn(decoded.delivery, 'history_log_id') ? { historyLogId: decoded.delivery.history_log_id } : {}),
					members: decoded.delivery.members ?? [],
					...(decoded.delivery.member_count !== undefined ? { memberCount: decoded.delivery.member_count } : {}),
					joined
				});
			}
		}
		if (joinedSet) {
			if (Array.isArray(result.left)) {
				// Changes since `latest_log_id`: rooms left since then go; the others kept are unchanged.
				for (const value of result.left) {
					if (isJsonObject(value) && typeof value.room_id === 'string') this.hideRoom(value.room_id);
				}
				for (const room of this.rooms.values()) {
					if (room.kind !== 'pending') continue;
					this.markJoined(room);
					// Left out: nothing in it moved past its checkpoint, so its resume, if still queued, needn't go.
					this.settleQueuedResume(room, room.checkpoint);
					// Nor, with none under way (the changed rooms catching up together), is anything missing: it is complete
					// up to where it was, and live from here, so what arrives now moves its checkpoint (`noteLive`), or a
					// thread's last load where that reached its head.
					if (this.isThread(room.id)) {
						if (!room.loading && room.loadCheckpoint !== undefined && room.latestLogId !== undefined &&
							compareLogIds(room.loadCheckpoint, room.latestLogId) >= 0) room.resumed = false;
					} else if (!room.recovery && !room.recoveryError && room.checkpoint !== undefined) {
						room.synced = true;
					}
				}
			} else {
				// A full listing: `joined` is the whole set; anything else joined was left meanwhile.
				for (const room of [...this.rooms.values()]) {
					if (room.kind !== 'viewed' && !joinedIds.has(room.id) && room.id !== DEFAULT_ROOM_ID) this.hideRoom(room.id);
				}
			}
		}
		this.noteUsers(result.users);
		return listed;
	}

	/**
	 * A room's `members`, complete (§4.2.1, §4.2.3): current user objects,
	 * possibly partial, merged into the kept ones, that start its member list as of the room's
	 * `latest_log_id` in the same frame.
	 */
	private noteMembers(roomId: string, delivery: RoomDelivery): void {
		if (delivery.members === undefined) return;
		// A list that is not truncated carries no count (§4.2.1).
		if (delivery.member_count !== undefined) this.memberCounts.set(roomId, delivery.member_count);
		else this.memberCounts.delete(roomId);
		for (const member of delivery.members) this.noteUser(member);
		this.store.seedMembers(roomId, delivery.members, delivery.latest_log_id);
	}

	/** A frame's `users` (§3.3): complete current user objects, which replace the kept ones. */
	private noteUsers(users: unknown): void {
		for (const user of Array.isArray(users) ? users : []) if (isIdentity(user)) this.noteUser(cloneJson(user), { complete: true });
	}

	/**
	 * Membership changed: listings of rooms and threads to join are stale. A room shown by the listing of joined
	 * rooms (`joinedId`) is no change, only news to this client, so a listing asked for behind that one, on the same
	 * connection, is kept. The server may answer the two in either order (§1), so it can predate a join the other
	 * already shows; what keeps that harmless is that a result holds every change notified before it, a change after
	 * it comes as a `room_update` of its own (§4.2.1), which forgets the listing, and joined rooms are taken out of a
	 * listing to join wherever one is shown (`withJoined`, the Sidebar).
	 */
	private forgetListings(parentRoomId: string | undefined, joinedId?: string): void {
		const key = parentRoomId ?? '';
		if (joinedId !== undefined && this.listings.get(key)?.behind === joinedId) return;
		this.listings.delete(key);
	}

	/** Drops the listings of rooms and threads to join, and any reused: they were made for another session. */
	private forgetListedRooms(): void {
		this.directory = undefined;
		this.threadDirectory.clear();
		this.keptListings.clear();
		for (const key of [...this.listings.keys()]) if (!key.startsWith('#')) this.listings.delete(key);
	}

	private withJoined(listing: RoomListing): RoomListing {
		// Through a drop, the rooms kept from it say what was joined until the next connection lists them, as do those
		// waiting for that listing (`pending`).
		const kind = (this.rooms.get(listing.id) ?? this.retainedRooms.get(listing.id))?.kind;
		return { ...listing, joined: kind === 'joined' || kind === 'pending' };
	}

	/**
	 * Updates your profile with `me` (§3.3): given fields replace the current
	 * ones, `""` clears one, and omitted ones stay. `ext` merges by its keys
	 * (§4.12): each given key replaces its value, a key with an empty value
	 * (`""`, `[]`, `{}`) is removed, and keys left out stay; it goes only to
	 * a server with capability `ext`, or, when it carries only `bio`, one with
	 * `ext:bio`. Resolves with the `you` the server kept, which may differ
	 * from what was asked.
	 */
	updateProfile(patch: { name?: string; avatar?: string; ext?: JsonObject; status?: string }): Promise<Identity> {
		if (patch.name !== undefined) this.displayName = patch.name.trim();
		const { ext, ...fields } = patch;
		const sendsExt = ext !== undefined && (this.hasCap('ext') || (this.hasCap('ext:bio') && Object.keys(ext).every((key) => key === 'bio')));
		const params: JsonObject = { ...fields, ...(sendsExt ? { ext } : {}) };
		return this.enqueueRequest('me', params, { visible: true, allowBeforeAuth: false }).promise.then((result) => {
			if (!isIdentity(result.you)) throw new Error('The server didn’t return your profile');
			this.setYou(cloneJson(result.you), true);
			if (patch.name !== undefined) this.adoptName(result.you, patch.name.trim());
			this.emit();
			return this.you!;
		});
	}

	/**
	 * Posts a message with files attached as `upload` embeds (capability
	 * `embed:upload`, §4.8.4): the message goes out with one pending embed
	 * per file, then each file is written to the `write_url` the result lists.
	 * `sent` settles with the message result; `uploaded` when every write has
	 * finished. Progress and failures appear in the snapshot's `uploads`.
	 */
	sendFiles(
		room: string, text: string, attached: Array<File | UploadFile>, format: MessageFormat = 'plain', options: SendOptions = {}, command = false
	): { sent: Promise<JsonObject>; uploaded: Promise<void> } {
		const files = attached.map((item) => (item instanceof File ? { file: item } : item));
		const embeds = [...(options.embeds ?? []), ...uploadEmbeds(files)];
		// A command takes embeds as arguments, and its result lists their write URLs too (§4.8.3, §4.1).
		const handle: OperationHandle = command ? this.command(room, text, { ...options, embeds }) : this.send(room, text, format, { ...options, embeds });
		const uploaded = handle.promise.then((result) => this.writeUploads(result, files));
		return { sent: handle.promise, uploaded };
	}

	/**
	 * Uploads an image as your avatar (§4.8.6, capabilities `command` and
	 * `embed:upload`): a `/avatar` command with one upload embed, then the file
	 * written to the result's `write_url`. The server sets `avatar` and sends a
	 * `user` notification once the image is written.
	 */
	uploadAvatar(file: File): Promise<void> {
		const request = this.enqueueRequest('command', {
			body: { text: '/avatar', embeds: uploadEmbeds([{ file }]) }
		}, { visible: true, allowBeforeAuth: false });
		return request.promise.then((result) => this.writeUploads(result, [{ file }]));
	}

	/**
	 * Attaches `files` again to your message `messageId`, as new upload embeds in place of its pending ones `stale`:
	 * an upload's write is had only from the request that made it (§4.8.3), so one whose write was lost or spent
	 * unfinished is made anew, in a save (§4.4, §4.8.2). A tombstone (a message of files only, none of them written in
	 * time) is saved back as `body`, with them. `sent` and `uploaded` as `sendFiles`'.
	 */
	reattachUploads(messageId: string, stale: readonly string[], files: UploadFile[], body: MessageBody, requestId?: string): { sent: Promise<JsonObject>; uploaded: Promise<void> } {
		const current = this.messageBase(messageId);
		const base: MessageBody = current?.deleted !== true && isJsonObject(current?.body) ? (current.body as MessageBody) : body;
		const kept = (Array.isArray(base.embeds) ? base.embeds : []).filter((embed) => !(isJsonObject(embed) && typeof embed.embed_id === 'string' && stale.includes(embed.embed_id)));
		const handle = this.saveMessage(messageId, { body: { ...base, embeds: [...kept, ...uploadEmbeds(files)] }, deleted: false }, requestId);
		return { sent: handle.promise, uploaded: handle.promise.then((result) => this.writeUploads(result, files)) };
	}

	/** Writes each file to the upload embed the result lists for it, in order. */
	private writeUploads(result: JsonObject, files: UploadFile[]): Promise<void> {
		const written = (Array.isArray(result.embeds) ? result.embeds : [])
			.filter((embed): embed is JsonObject => isJsonObject(embed) && embed.kind === 'upload' && typeof embed.write_url === 'string' && typeof embed.embed_id === 'string');
		if (written.length < files.length) return Promise.reject(new Error('The server didn’t accept the attachment'));
		return this.writeFiles(files.map((file, index) => ({ ...file, embedId: written[index].embed_id as string, writeUrl: written[index].write_url as string })));
	}

	/**
	 * Writes each file to its upload embed's `writeUrl` (§4.8.3), side by side, showing how far each has got in the
	 * snapshot's `uploads` (and the file itself, where `preview` is given): rejects with the first failure (a
	 * `WriteError` for the server's refusal), once all have settled.
	 */
	async writeFiles(files: Array<UploadFile & { embedId: string; writeUrl: string }>): Promise<void> {
		const failures: unknown[] = [];
		await Promise.all(files.map(async ({ file, title, width, height, preview, embedId, writeUrl }) => {
			const state: UploadState = { name: title || file.name || 'File', progress: 0, ...(width && height ? { width, height } : {}), ...(preview ? { preview } : {}) };
			this.uploads.set(embedId, state);
			this.emit();
			try {
				await writeEmbed(writeUrl, file, (progress) => {
					state.progress = progress;
					this.emit();
				});
				// Shown from this device a while yet, so it doesn't fall back to a placeholder before the server's copy
				// comes (which shows in its place once it does).
				if (preview) {
					state.progress = 1;
					setTimeout(() => {
						if (this.uploads.get(embedId) !== state) return;
						this.uploads.delete(embedId);
						this.emit();
					}, WRITTEN_PREVIEW_MS);
				} else {
					this.uploads.delete(embedId);
				}
			} catch (cause) {
				state.failed = cause instanceof Error ? cause.message : 'Upload failed';
				failures.push(cause);
			}
			this.emit();
		}));
		if (failures.length) throw failures[0];
	}

	/**
	 * Loads a room's history (§4.3). Threads and rooms opened without joining
	 * never recover automatically: call this when one is opened (a joined
	 * thread loaded before does catch up by itself when a listing says it moved
	 * on, `catchUpThread`, and this then waits for that). It loads the
	 * newest page the first time, and afterwards pages from the previous load's
	 * checkpoint up to the head known at the call, resolving after the last
	 * page. For a joined top-level room, which recovers automatically, it waits
	 * for the running recovery, or retries one that failed. Without capability
	 * `history` it resolves at once.
	 */
	loadRoom(roomId: string): Promise<void> {
		const room = this.rooms.get(roomId);
		if (!room || room.kind === 'pending') return Promise.reject(new Error('Unknown room'));
		if (!this.hasCap('history')) return Promise.resolve();
		// Catching up with the other joined rooms: once that's over, this has only what it left, if anything.
		const together = this.joinedCatchUp;
		if (together?.rooms.has(roomId)) {
			// The page asks again on every snapshot while the room isn't loaded: one load after, not one per ask.
			let wait = together.waits.get(roomId);
			if (!wait) together.waits.set(roomId, (wait = together.done.then(() => this.loadRoom(roomId))));
			return wait;
		}
		if (!this.loadsOnOpen(room)) {
			const head = room.latestLogId;
			const needed = Boolean(room.recovery) || Boolean(head && (room.recoveryError || room.checkpoint === undefined || compareLogIds(head, room.checkpoint) > 0));
			if (!needed) return Promise.resolve();
			// Nothing would move a recovery on (`startRecovery`), nor settle a wait for one.
			if (!room.recovery && !this.historyRoute()) return Promise.reject(new Error('Sign in to load this room'));
			const settled = new Promise<void>((resolve, reject) => room.waiters.push({ resolve, reject }));
			if (!room.recovery && head) {
				this.startRecovery(room, head, this.rebuilds(room));
				this.emit();
			}
			return settled;
		}
		if (room.catchUp) {
			// Catching up by itself already: the reader waits for that load now, which goes as one asked for.
			const run = room.catchUp;
			run.background = false;
			if (run.requestId !== undefined) this.historyQueue.hasten(run.requestId);
			return run.promise;
		}
		return this.loadThread(room);
	}

	/**
	 * Loads a thread's history: its newest page the first time, then forward from its last load's checkpoint.
	 * In the `background` (a joined thread catching up by itself, `catchUpThread`) it waits behind what the reader
	 * waits for, and a failure is no error to show: the thread loads again when opened.
	 */
	private loadThread(room: RoomState, background = false): Promise<void> {
		if (!background) return this.runThreadLoad(room);
		const run: NonNullable<RoomState['catchUp']> = { promise: Promise.resolve(), background: true };
		room.catchUp = run;
		run.promise = this.runThreadLoad(room, run).finally(() => {
			if (room.catchUp === run) room.catchUp = undefined;
		});
		return run.promise;
	}

	private async runThreadLoad(room: RoomState, run?: NonNullable<RoomState['catchUp']>): Promise<void> {
		const background = () => run?.background === true;
		const head = room.latestLogId;
		if (!head) {
			room.resumed = false;
			return;
		}
		const generation = ++room.loadGeneration;
		const stale = () => this.rooms.get(room.id) !== room || room.loadGeneration !== generation;
		room.loading = true;
		room.recoveryError = undefined;
		this.emit();
		try {
			if (room.loadCheckpoint === undefined) {
				// First load: only the newest page, as recovery without a
				// checkpoint may (§4.3.5). Everything up to H is then covered for
				// live delivery, and older pages load on demand.
				const result = await this.requestOlder(room.id, head, THREAD_PAGE_SIZE);
				if (stale()) return;
				if (!validHistoryMetadata(result)) throw new Error('Invalid history response');
				this.observeHistoryResponse(room, result);
				if (stale()) return;
				this.installPage(result, room);
				this.noteOlderPage(room, result);
				room.loadCheckpoint = head;
				room.resumed = false;
				return;
			}
			let checkpoint: string | undefined = room.loadCheckpoint;
			let after = maxDefined(increment(checkpoint), room.floor)!;
			while (compareLogIds(after, head) <= 0) {
				const request = this.historyQueue.request(room.id, historyParams(room.id, after, head), { retry: !background() });
				if (run) run.requestId = request.id;
				const result = await request.promise;
				if (stale()) return;
				if (!validHistoryMetadata(result)) throw new Error('Invalid history response');
				this.observeHistoryResponse(room, result);
				if (stale()) return;
				if (room.floor !== undefined && compareLogIds(room.floor, after) > 0) {
					// History was discarded underneath this load: continue from the bound.
					after = room.floor;
					continue;
				}
				this.installPage(result, room);
				if (!result.more) {
					checkpoint = maxDefined(checkpoint, head);
					room.loadCheckpoint = checkpoint;
					room.resumed = false;
					return;
				}
				const lastId = result.last_log_id;
				if (!isLogId(lastId) || compareLogIds(lastId, after) < 0 || compareLogIds(lastId, head) >= 0) {
					throw new Error('Invalid history continuation');
				}
				after = increment(lastId);
				checkpoint = maxDefined(checkpoint, lastId);
				room.loadCheckpoint = checkpoint;
			}
			// Nothing past the checkpoint (a join that logged nothing, a reconnect to a quiet thread): caught up already.
			room.loadCheckpoint = maxDefined(checkpoint, head);
			room.resumed = false;
		} catch (cause) {
			if (!stale()) {
				if (background()) room.catchUpFailed = true;
				else room.recoveryError = cause instanceof Error ? cause.message : 'History failed';
			}
			throw cause;
		} finally {
			if (!stale()) room.loading = false;
			this.emit();
		}
	}

	/**
	 * Loads the page of a thread's history just before what is loaded, when a
	 * newest-first load left older records (§4.3.2, backward paging). `limit`
	 * entries at most (`THREAD_PAGE_SIZE` unless asked otherwise).
	 */
	async loadOlder(roomId: string, limit = THREAD_PAGE_SIZE): Promise<void> {
		const room = this.rooms.get(roomId);
		if (!room || room.loadingOlder || !this.hasOlderRecords(room)) return;
		const bottom = (room.olderBefore ?? room.floor)!;
		const generation = room.loadGeneration;
		const stale = () => this.rooms.get(room.id) !== room || room.loadGeneration !== generation;
		room.loadingOlder = true;
		this.emit();
		try {
			const before = decrement(bottom);
			// What this device kept first: it says nothing new of the server's log, so only its records apply. Below the
			// floor, where it keeps history there (`localFrom`), it is all there is: installed as it is.
			const kept = this.olderSource ? await this.olderSource(room.id, before, limit).catch(() => undefined) : undefined;
			if (stale()) return;
			if (kept && validHistoryMetadata(kept)) {
				this.installPage(kept, room, room.localFrom !== undefined);
				this.noteOlderPage(room, kept);
				return;
			}
			if (!this.serverHasOlder(room)) {
				// The device has nothing older after all (pruned meanwhile, or it reached its start): its history ends at what
				// is loaded, which stays what only it has.
				room.localFrom = room.olderBefore !== undefined && room.floor !== undefined && compareLogIds(room.olderBefore, room.floor) < 0 ? room.olderBefore : undefined;
				return;
			}
			const result = await this.requestOlder(room.id, before, limit);
			if (stale()) return;
			if (!validHistoryMetadata(result)) throw new Error('Invalid history response');
			this.observeHistoryResponse(room, result);
			if (stale()) return;
			this.installPage(result, room);
			this.noteOlderPage(room, result);
		} finally {
			if (!stale()) room.loadingOlder = false;
			this.emit();
		}
	}

	/**
	 * A page of a room's history from the server, the newest `limit` entries at or before `before` (§4.3.2: without
	 * `after`, which would make it the oldest), without installing it: nothing in the store or on screen changes. For
	 * filling what this device keeps from further back than the room has loaded (`$lib/ui/backfill`). As `loadOlder`,
	 * it waits out a limit and goes on (`retry`); `~private` messages are left out, as they always are.
	 */
	async fetchOlder(roomId: string, before: string, limit: number): Promise<FetchedPage> {
		if (!this.hasCap('history')) throw new Error('This server doesn’t support history');
		const result = await this.requestOlder(roomId, before, limit);
		if (!validHistoryMetadata(result)) throw new Error('Invalid history response');
		const records = decodeHistoryRecords(result);
		const first = isLogId(result.first_log_id) ? result.first_log_id : undefined;
		return {
			messages: records.messages.filter((message) => message.room_id === roomId && message.from.user_id !== '~private'),
			reactions: records.reactions.filter((set) => set.room_id === undefined || set.room_id === roomId),
			memberships: records.memberships.filter((entry) => entry.room_id === roomId),
			...(first !== undefined ? { first } : {}),
			more: result.more && first !== undefined
		};
	}

	/**
	 * The newest `limit` entries of a room's log at or before `before` (§4.3.2), as the server answers: waits out a
	 * limit. The request's own promise, not one more: what awaits it goes on as soon as the answer is in.
	 */
	private requestOlder(roomId: string, before: string, limit: number): Promise<JsonObject> {
		return this.historyQueue.request(roomId, { room_id: roomId, before, limit }, { retry: true }).promise;
	}

	/**
	 * Says where this device keeps `roomId`'s history from, below its floor (`from`), or that it keeps none there
	 * (undefined): what `loadOlder` may page from it once the server's is loaded (`$lib/history`).
	 */
	keptBelow(roomId: string, from: string | undefined): void {
		const room = this.rooms.get(roomId) ?? this.retainedRooms.get(roomId);
		if (!room || room.localFrom === from) return;
		room.localFrom = from;
		this.emit();
	}

	/** Records where a backward page ended: its `first_log_id` bounds the next one. */
	private noteOlderPage(room: RoomState, result: ValidHistoryResponse): void {
		const first = isLogId(result.first_log_id) ? result.first_log_id : undefined;
		if (first !== undefined) room.olderBefore = first;
		room.hasOlder = result.more && first !== undefined;
	}

	/**
	 * Older records remain to load: the server's, above the room's floor, or, below what is loaded, what this device
	 * keeps from below it (`localFrom`).
	 */
	private hasOlderRecords(room: RoomState): boolean {
		// Asked of every room each snapshot: the server's part inline (`serverHasOlder`), the device's only where it keeps any.
		if (room.hasOlder && room.olderBefore !== undefined && (room.floor === undefined || compareLogIds(room.olderBefore, room.floor) > 0)) return true;
		if (room.localFrom === undefined) return false;
		const bottom = room.olderBefore ?? room.floor;
		return bottom !== undefined && this.olderSource !== undefined && compareLogIds(room.localFrom, bottom) < 0;
	}

	/** The server has older records than what is loaded, above the room's floor. */
	private serverHasOlder(room: RoomState): boolean {
		if (!room.hasOlder || room.olderBefore === undefined) return false;
		return room.floor === undefined || compareLogIds(room.olderBefore, room.floor) > 0;
	}

	/**
	 * Opens a room the user has not joined, such as a thread from its card,
	 * without joining it: reading needs no membership (§4.3), and joining would
	 * log a membership for everyone (§4.2.2). It shows in the snapshot with
	 * `joined: false` and loads with `loadRoom`, but nothing about it arrives live
	 * until it is joined, so its head moves only when a listing (`listRooms`
	 * with its parent) reports a newer one. Its record and head come from the
	 * latest listing that named it. Returns false for a room nothing has listed.
	 */
	viewRoom(roomId: string): boolean {
		if (this.rooms.get(roomId)?.kind === 'joined' || this.rooms.get(roomId)?.kind === 'viewed') return true;
		const listing = [...(this.directory ?? []), ...[...this.threadDirectory.values()].flat()].find((known) => known.id === roomId);
		const record = listing?.record ?? this.store.room(roomId);
		if (!record) return false;
		if (this.rooms.get(roomId)?.kind === 'pending') return false;
		const room = this.adoptRetainedRoom(roomId) ?? newRoomState(roomId, 'viewed');
		room.kind = 'viewed';
		this.rooms.set(roomId, room);
		this.installRoom(record);
		this.observeHead(room, listing?.latestLogId);
		if (listing && listing.historyLogId !== undefined) this.observeBoundary(room, listing.historyLogId, listing.latestLogId ?? room.latestLogId);
		this.emit();
		return true;
	}

	/** Rooms that load with `loadRoom` when opened instead of recovering on their own: threads, and rooms not joined. */
	private loadsOnOpen(room: RoomState): boolean {
		return room.kind === 'viewed' || this.isThread(room.id);
	}

	/**
	 * A room that loads on open is loaded when a load reached its checkpoint on
	 * this connection: a joined one stays current live from there, one opened
	 * without joining only until a listing reports a newer head.
	 */
	private threadLoaded(room: RoomState): boolean {
		if (room.loadCheckpoint === undefined || room.resumed) return false;
		return room.kind === 'joined' || room.latestLogId === undefined || compareLogIds(room.latestLogId, room.loadCheckpoint) <= 0;
	}

	/**
	 * The next connection starts (`Transport.connectNow`), as a reconnect when `reconnecting`: what runs before a new
	 * session starts with it.
	 */
	private connecting(reconnecting: boolean): void {
		this.prepareFresh();
		this.status = reconnecting ? 'reconnecting' : 'connecting';
		this.error = undefined;
		this.connectionErrored = false;
		this.emit();
	}

	/**
	 * A new session: what was kept for this server goes in before it signs in (`beforeFreshSession`), while the
	 * connection opens, or as it waits for the network. Once per session.
	 */
	private prepareFresh(): void {
		if (!this.fresh || !this.freshHook || this.rooms.size || this.retainedRooms.size) return;
		this.fresh = false;
		const preparing: Promise<void> = Promise.race([
			this.freshHook().catch(() => undefined),
			new Promise<void>((resolve) => setTimeout(resolve, FRESH_HOOK_MS))
		]).then(() => {
			if (this.preparing === preparing) this.preparing = undefined;
		});
		this.preparing = preparing;
	}

	/** The current socket has opened. */
	private socketOpened(): void {
		startupMark('socket-open');
		this.status = 'connected';
		this.error = undefined;
		this.authRequested = false;
		this.emit();
	}

	/** A socket reported an error; `current`: the current one, whose error shows unless the server already said what was wrong. */
	private socketErrored(current: boolean): void {
		if (current && !this.connectionErrored) this.error = 'WebSocket connection error';
		this.emit();
	}

	/** The current socket closed, or was dropped as if it had (`Transport`): its connection ends, and a reconnect follows while running. */
	private socketClosed(): void {
		// Only a session-only scrollback (no capability `history`) has a gap to mark; recovery fills any other.
		this.showReconnectDivider = (this.rooms.size > 0 || this.showReconnectDivider) && !this.hasCap('history');
		// The protocol view is rebuilt from the next connection's room_list
		// (PROTOCOL.md §4.2.1; see tests/fixtures/wire/session), but each room's
		// records and checkpoint are kept so it resumes where it stopped. The
		// UI keeps the last authenticated view on screen meanwhile, keyed off
		// disconnectedAt.
		this.endConnection({ view: 'suspend', reason: 'Connection closed' });
		if (this.running) {
			this.disconnectedAt ??= this.now();
			this.retryingSince = this.retryingNow();
			this.status = 'reconnecting';
		} else {
			this.status = 'offline';
		}
	}

	/** The server said why the handshake failed (EXT.md §5, `Transport.diagnoseConnection`): its words show, and its wait holds reconnects. */
	private connectionRefused(message: string, until: number | undefined): void {
		this.error = message;
		if (until !== undefined) this.retryAfterUntil = Math.max(this.retryAfterUntil, until);
	}

	/** The page shown or hidden, for as long as the client runs: keeps `retryingSince` in step. */
	private visibilityChanged(): void {
		// The page may be closing: what you read goes now.
		if (pageHidden()) this.flushReadCursors();
		const since = this.retryingNow();
		if (since === this.retryingSince) return;
		this.retryingSince = since;
		this.emit();
	}

	private handleMessage(raw: unknown): void {
		let value: unknown;
		try {
			value = typeof raw === 'string' ? JSON.parse(raw) : raw;
		} catch {
			this.error = 'The server sent invalid JSON';
			this.emit();
			return;
		}
		if (!isJsonObject(value)) return;
		const frame = value as WireFrame;
		switch (frame.method) {
			case 'server':
				this.handleServer(frame.params);
				return;
			case 'room_update':
				this.handleRoomUpdate(frame.params);
				return;
			case 'message':
				this.handleSnapshot(frame.params);
				return;
			case 'reactions':
				this.handleReactions(frame.params);
				return;
			case 'activity':
				this.handleActivity(frame.params);
				return;
			case 'user':
				this.handleUser(frame.params);
				return;
			case 'pong':
				this.transport.pong();
				return;
			case 'status':
				this.handleStatus(frame.params);
				return;
		}
		if (frame.method !== undefined) return;
		if (typeof frame.id === 'string' && (frame.result !== undefined || frame.error !== undefined)) {
			this.handleResponse(frame.id, isJsonObject(frame.result) ? frame.result : {}, frame.error);
		} else if (frame.id === undefined) {
			// An error without `id` is not tied to a request (§1.1).
			if (isJsonObject(frame.error)) this.handleConnectionError(frame.error);
		}
	}

	/**
	 * An error about the connection as a whole, or a request the server could
	 * not identify (§1.1). The server may close the connection after it; the
	 * client acts on the code: `retry_after` delays the next reconnect, and
	 * `denied` stops reconnecting until the user retries.
	 */
	private handleConnectionError(rpcError: RpcError): void {
		const retryAfter = retryAfterMilliseconds(rpcError);
		if (retryAfter !== undefined) this.retryAfterUntil = Math.max(this.retryAfterUntil, Date.now() + retryAfter);
		if (rpcError.code === -32001) this.reconnectHeld = true;
		this.connectionErrored = true;
		this.error = (typeof rpcError.message === 'string' && rpcError.message.trim()
			? rpcError.message : `Connection error (${rpcError.code})`).slice(0, 300);
		this.emit();
	}

	private handleServer(params: JsonObject | undefined): void {
		const server = parseServerParams(params);
		if (!server) return;
		const auth = server.auth;
		const previousPing = this.server?.ping;
		const previousCapabilities = this.server?.capabilities ?? [];
		this.server = server;
		this.keptServer = server;
		// Greeted: the socket is open and the server on it. From here pings (§1) and request timeouts watch it.
		this.transport.greeted(previousPing !== this.server.ping);
		// Each frame fully replaces the last (§3.1): features are worth trying again.
		this.memberChangesUnsupported = false;
		if (this.authenticated || this.authRequested) {
			if (this.authenticated) this.startAddedCapabilities(previousCapabilities);
			// A replacing frame may add capability `status`: attendance goes once signed in (§4.5).
			this.syncIdle();
			this.syncPush();
			this.emit();
			return;
		}
		// What runs before a new session (`beforeFreshSession`) goes first: signing in lists and resumes rooms.
		const preparing = this.preparing;
		if (preparing) {
			const socket = this.socket;
			void preparing.then(() => {
				if (this.socket === socket && !this.authenticated && !this.authRequested) this.authenticate(auth);
			});
			return;
		}
		this.authenticate(auth);
	}

	/**
	 * A replacing `server` frame after sign-in added capability `rooms` or `history` (§3.1): what signing in would
	 * have started for it starts now. With `rooms`, the joined rooms are listed, in place of the default room
	 * (§3.4), each recovering as it is shown; with `history` alone, each room shown recovers.
	 */
	private startAddedCapabilities(before: string[]): void {
		if (this.hasCap('rooms') && !before.includes('rooms')) {
			this.defaultRoom = undefined;
			this.hideRoom(DEFAULT_ROOM_ID);
			if (!this.joinedListing) this.listJoinedRooms();
		} else if (this.hasCap('history') && !before.includes('history')) {
			for (const room of this.rooms.values()) this.recoverIfBehind(room, false);
		}
	}

	/**
	 * The connection's own sign-in: resume the kept session with its token,
	 * else as a guest. A registered user never silently becomes a guest:
	 * without a token to resume with, the client holds the connection and
	 * waits for the user to sign in again from the sign-in screen (a passkey
	 * prompt only ever follows a tap).
	 */
	private authenticate(auth: string[]): void {
		const resume = Boolean(this.sessionToken && auth.includes('token'));
		const linked = this.signedInWith === 'email' || this.signedInWith === 'external' || this.signedInWith === 'link';
		const passkeyWayBack = !linked || this.addedMethods.has('webauthn');
		if (!resume && this.passkeyRequired && auth.includes('webauthn') && passkeyWayBack) {
			// Servers without bearer-token resume need a passkey login after a transport
			// reconnect so a registered user keeps the server identity. It waits for a
			// tap: the connection stays open for it, and nothing reconnects meanwhile.
			this.reconnectHeld = true;
			this.signInNeeded = 'webauthn';
			this.error = 'Sign in with your passkey to continue.';
			this.emit();
			return;
		}
		if (!resume && linked) {
			// An email or external sign-in with nothing to resume it by: signed out, not a guest.
			// A `link` one (an email link, from before links said which): named as neither, and the connect screen opens on email.
			const way = this.signedInWith === 'link' ? undefined : this.signedInWith as 'email' | 'external';
			const again = way ? (auth.includes(way) ? way : undefined) : PROPOSAL_SCHEMES.find((scheme) => auth.includes(scheme));
			this.reconnectHeld = true;
			this.signInNeeded = again ?? (auth.includes('webauthn') ? 'webauthn' : undefined);
			this.error = again ? `Sign in ${way === 'email' ? 'with your email ' : way === 'external' ? 'with the server’s sign-in page ' : ''}again from the connect screen.`
				: `This server doesn’t sign back in with ${way === 'email' ? 'email' : way === 'external' ? 'its sign-in page' : 'email or its sign-in page'}. Sign in another way from the connect screen.`;
			this.emit();
			return;
		}
		// A guest listed only in `signup` isn't a way to sign in (§3.2: `auth` lists those).
		if (!resume && (this.passkeyRequired || !auth.includes('guest'))) {
			this.error = signInAdvice(auth, this.server?.signup ?? []);
			this.emit();
			return;
		}
		this.authRequested = true;
		const socket = this.socket;
		const request = this.enqueueRequest('auth', {
			...(resume ? { scheme: 'token', token: this.sessionToken } : { scheme: 'guest' }),
			...(resume && this.tokenName && this.tokenName.token === this.sessionToken ? { name: this.tokenName.name } : {}),
			agent: AGENT
		}, { visible: false, allowBeforeAuth: true });
		// `auth` is a barrier (§3.2): the server finishes it before reading on, so
		// the rooms and their recovery go right behind it instead of waiting a
		// round trip, and run as whoever it signed in. If it fails they run as the
		// connection was, signed in as no one, and the listing is dropped.
		this.requestRooms(resume);
		request.promise.then((result) => {
			if (socket !== this.socket) return;
			// A guest sign-in without a token to resume by is not a registered session.
			if (!resume && typeof result.token !== 'string') this.registeredSession = false;
			if (resume) this.tokenName = undefined;
			this.handleAuth(result);
		}).catch((cause: Error) => {
			if (socket !== this.socket) return;
			// The token itself stays out of the console.
			console.warn(`[apron] sign-in ${resume ? 'by saved session' : 'as a guest'} failed: ${cause.message}`, { server: this.serverUrl, error: describeError(cause) });
			this.authRequested = false;
			this.error = cause.message;
			// The connection's own sign-in put off: the next connection waits it out (`scheduleReconnect`).
			if (cause instanceof RateLimitError) this.retryAfterUntil = Math.max(this.retryAfterUntil, cause.retryAt);
			// Never silently downgrade a passkey session to a different guest identity.
			if (resume) {
				const code = (cause as Error & { code?: number }).code;
				if (code === -32001 || code === -32602) {
					// The session is over. Signing in again takes a passkey prompt (or a code,
					// or a new token), which waits for the user's tap on the sign-in screen.
					this.sessionToken = undefined;
					this.storeSession(undefined);
					this.reconnectHeld = true;
					this.signInNeeded = this.signedInWith === 'email' || this.signedInWith === 'external' || this.signedInWith === 'token' ? this.signedInWith
						: this.signedInWith === 'link' ? PROPOSAL_SCHEMES.find((scheme) => this.server?.auth.includes(scheme)) ?? 'email' : 'webauthn';
					// A passkey signs in again on this connection: it stays open for that tap.
					if (this.signInNeeded === 'webauthn' && this.server?.auth.includes('webauthn')) {
						this.emit();
						return;
					}
				}
				// A limit or timeout keeps the token: reconnect, after any retry_after, and resume again.
				socket?.close(1000, 'resume failed');
			} else if ((cause as Error & { code?: number }).code !== -32001) {
				// A guest sign-in the server put off (`retry_after`, §1.1), that went unanswered, or that failed
				// for a reason of the moment: left as it is, the connection would sit signed in as no one until
				// the server drops it, and a late result is ignored. Reconnect, once any wait is over
				// (`scheduleReconnect` honours it), and sign in as a guest again. Only `denied` stands: a server
				// that will not have guests would refuse every attempt.
				socket?.close(1000, cause instanceof RateLimitError ? 'guest sign-in limited' : 'guest sign-in failed');
			}
			this.emit();
		});
	}

	/**
	 * A successful `auth` result (§3.2), whatever the scheme: the connection
	 * acts as `you` from now on, and a `token` in it, the latest the server
	 * offered (a rotation of the one presented, or one issued at sign-in),
	 * replaces any saved one. `signedIn` names a sign-in ceremony that made
	 * this a registered session.
	 */
	private handleAuth(result: JsonObject, signedIn?: SignInMethod, added = false): boolean {
		const identity = result.you;
		if (!isIdentity(identity)) {
			this.error = 'The server didn’t say who you signed in as';
			this.emit();
			return false;
		}
		// The server's waits were for whoever was signed in: another identity has its own.
		if (this.limitsUserId !== identity.user_id) this.clearLimits();
		// A sign-in signs the connection in as a user it isn't already signed in
		// as (§3.2). A passkey added on this signed-in connection (`added`) is
		// not one, nor is a repeat `auth` as the same user: the server sends no
		// mutes or statuses after those, and what is kept stands. (An added
		// address never comes here: its result is `{}`.)
		const signIn = !added && !(this.authenticated && this.you?.user_id === identity.user_id);
		// Every notification a sign-in causes comes after its result (§3.2). So
		// at each sign-in the kept mutes and statuses go, and the `status` and
		// `user` notifications that follow bring back those in effect, applied
		// as they arrive like any other (§4.5).
		if (signIn) this.resetMutes();
		const previousUserId = this.you?.user_id ?? this.resumingUserId;
		// What a restore brought in is for the account it was kept for: anyone else sees none of it.
		if (this.restoredUserId !== undefined && signIn && identity.user_id !== this.restoredUserId) this.dropRestored();
		this.restoredUserId = undefined;
		this.setYou(cloneJson(identity as Identity), true);
		if (signIn) this.dropKeptStatuses(identity.user_id === this.resumingUserId);
		// The listings made for who was signed in, on this connection or before a drop: another identity lists its own.
		// So do read cursors still waiting to go out: they are the previous identity's.
		if (signIn && previousUserId !== undefined && identity.user_id !== previousUserId) {
			this.forgetListedRooms();
			this.clearReadCursors();
			// Another account's: what it asked for isn't this one's, nor shown for it.
			this.dropHeldMutes();
			this.resetMutes();
		}
		this.resumingUserId = undefined;
		if (signedIn && added && this.registeredSession) {
			// Added to the account (§4.10, §4.11): another way back in, not how this session signed in,
			// and never a reason to drop its token.
			this.noteAdded(signedIn);
		} else if (signedIn) {
			// Signed in another way (a passkey, a link): a sign-in code proposed meanwhile is for nothing now.
			this.cancelSignInCode();
			this.registeredSession = true;
			this.passkeyRequired = true;
			this.noteSignIn(signedIn);
			// A sign-in that gives no token of its own leaves nothing of the previous
			// account's to resume: its token would silently bring that account back.
			if (typeof result.token !== 'string' && this.sessionToken !== undefined) {
				this.sessionToken = undefined;
				this.storeSession(undefined);
			}
		} else if (typeof result.token === 'string' && this.signedInWith === undefined) {
			// A token without a ceremony: a guest's, or an invite's (Appendix B).
			this.noteSignIn('token');
		}
		if (typeof result.token === 'string') {
			this.sessionToken = result.token;
			this.passkeyRequired = true;
			this.registeredSession = true;
			// Persist only when the server can actually resume with it, so a reload
			// against a ceremony-only server does not turn into an unprompted
			// passkey request at load time.
			if (this.server?.auth.includes('token')) this.storeSession(result.token, identity.user_id);
		}
		this.error = undefined;
		this.retryAfterUntil = 0;
		// Signed in: a connection held for this sign-in reconnects on its own again.
		this.reconnectHeld = false;
		this.signInNeeded = undefined;
		this.authenticated = true;
		startupMark('signed-in');
		this.authRequested = false;
		// The backoff starts over only once this connection has stayed up.
		this.transport.stayUp(() => this.authenticated);
		this.disconnectedAt = undefined;
		this.retryingSince = undefined;
		// A reconnect keeps each room's records, and a server with capability `history`
		// fills the gap through recovery; only a session-only scrollback (§4
		// fallback) has a real gap to mark.
		this.showReconnectDivider = (this.showReconnectDivider || this.rooms.size > 0) && !this.hasCap('history');
		// Requests queued while this connection was authenticating go out now, and read cursors that waited.
		for (const request of this.requests.values()) this.sendRequest(request);
		this.flushReadCursors();
		this.sendHeldMutes();
		// Renaming is a logged mutation on some servers: send the saved name only
		// when the server doesn't already have it, and not again after it was
		// denied, unless this sign-in is a registered one that may now be allowed.
		const registered = signedIn !== undefined || typeof result.token === 'string';
		// A welcome sent before auth speaks to whoever connected, typically about
		// signing in; once signed in with a passkey or token, it no longer applies.
		if (registered) this.dropWelcomes();
		const name = this.displayName;
		const wanted = Boolean(name) && name !== this.you?.name && (registered || this.declinedName !== name);
		this.authNameRequest = wanted ? this.sendName() : undefined;
		// Rooms come by request (§4.2.1), usually already sent behind `auth`;
		// without capability `rooms` there is the default room.
		if (this.hasCap('rooms')) {
			if (!this.joinedListing) this.requestRooms(false);
		} else {
			// No joined listing will come to settle the statuses held through a resume: what arrives stands now.
			this.settleHeldStatuses();
			if (!this.rooms.size) this.showDefaultRoom();
		}
		this.syncIdle();
		this.pushSent = false;
		this.pushOffSent = false;
		this.syncPush();
		this.emit();
		return true;
	}

	/**
	 * Asks for the joined rooms (capability `rooms`) and resumes the rooms kept from
	 * the last connection: those opened without joining come back as they
	 * were, and joined ones wait, hidden, for the listing to say whether they
	 * still are, while their recovery (capability `history`) already pages forward
	 * from their checkpoints (§4.3). `sameIdentity`: this sign-in resumes the
	 * kept rooms' identity, so the listing may ask only for what changed since
	 * the rooms' checkpoints (§4.2.1).
	 */
	private requestRooms(sameIdentity: boolean): void {
		if (!this.hasCap('rooms')) return;
		const since = sameIdentity ? this.keptPosition() : undefined;
		this.listJoinedRooms(since);
		// When some kept room is complete up to recently, the changed ones may catch up together: they wait for the
		// listing to say which; otherwise each resumes right behind `auth`.
		const together = since !== undefined && this.hasCap('history') && this.joinedHistoryUnsupportedOn !== this.serverUrl && this.someRecent()
			? new Set<string>() : undefined;
		for (const [roomId, kept] of [...this.retainedRooms]) {
			if (this.rooms.has(roomId)) continue;
			const room = this.adoptRetainedRoom(roomId)!;
			this.rooms.set(roomId, room);
			if (kept.kind === 'viewed') continue;
			room.kind = 'pending';
			if (together) together.add(roomId);
			else if (this.recoversAutomatically(room) && room.checkpoint !== undefined && !room.recovery) this.startRecovery(room, undefined, false);
		}
		this.joinedPlanned = together?.size ? together : undefined;
	}

	/**
	 * The listing of changes since arrived (`result`, not yet applied): the kept rooms it lists catch up together
	 * from the oldest of their checkpoints, if that is recent enough (`catchesUpTogether`); the others have nothing
	 * new. Otherwise, as when the listing fails, each room catches up by itself.
	 */
	private startPlannedCatchUp(result: JsonObject | undefined): void {
		const planned = this.joinedPlanned;
		this.joinedPlanned = undefined;
		if (!planned) return;
		const listed = new Set<string>();
		for (const value of Array.isArray(result?.joined) ? result.joined : []) {
			if (isJsonObject(value) && typeof value.room_id === 'string' && planned.has(value.room_id)) listed.add(value.room_id);
		}
		// Where each is complete up to, as for the listing's `latest_log_id` (`keptPosition`).
		const positions = new Map<string, string>();
		for (const roomId of listed) {
			const room = this.rooms.get(roomId);
			const synced = room ? this.syncedPosition(room) : undefined;
			if (synced !== undefined) positions.set(roomId, synced);
		}
		// Together: the ones complete up to within JOINED_SPREAD_MS of the newest; the others, and any without a
		// position, each by itself (`showRoom`, as the listing applies).
		let newest: string | undefined;
		for (const synced of positions.values()) if (newest === undefined || compareLogIds(synced, newest) > 0) newest = synced;
		const newestAt = newest === undefined ? NaN : Number(newest);
		const together = new Set<string>();
		let position: string | undefined;
		for (const [roomId, synced] of positions) {
			const at = Number(synced);
			if (Number.isSafeInteger(newestAt) && Number.isSafeInteger(at) && newestAt - at > JOINED_SPREAD_MS) continue;
			together.add(roomId);
			if (position === undefined || compareLogIds(synced, position) < 0) position = synced;
		}
		if (result && position !== undefined && this.catchesUpTogether(position)) {
			this.catchUpJoined(position, together);
			return;
		}
		// Each by itself: a listed room as the listing shows it (`showRoom`), one not listed as it would have behind `auth`.
		if (!result) this.resumeEach(planned);
	}

	/** Whether some joined room kept from the last connection is complete up to recently enough to catch up together. */
	private someRecent(): boolean {
		for (const room of this.retainedRooms.values()) {
			const synced = room.kind === 'viewed' ? undefined : this.syncedPosition(room);
			if (synced !== undefined && this.catchesUpTogether(synced)) return true;
		}
		return false;
	}

	/**
	 * Whether the changed joined rooms kept from the last connection, all complete up to `position`, catch up
	 * together, with one `history` without `room_id` (§4.3): when `position` is recent enough (JOINED_CATCH_UP_MS) on
	 * a server whose `log_id`s are times. Older, the other joined rooms' records since would be mostly ones this has.
	 */
	private catchesUpTogether(position: string): boolean {
		const at = Number(position);
		return !Number.isSafeInteger(at) || Date.now() - at <= JOINED_CATCH_UP_MS;
	}

	/** Kept rooms that didn't catch up together resume on their own, as they would have right behind `auth`. */
	private resumeEach(roomIds: Iterable<string>): void {
		for (const roomId of roomIds) {
			const room = this.rooms.get(roomId);
			if (!room || room.kind === 'viewed') continue;
			if (room.kind === 'pending') {
				// Not listed yet: resumes as it would have behind `auth`, its listing then fixing its head.
				if (this.recoversAutomatically(room) && room.checkpoint !== undefined && !room.recovery) this.startRecovery(room, undefined, false);
				continue;
			}
			this.recoverIfBehind(room, false);
			this.catchUpThread(room);
		}
	}

	/**
	 * Catches up every joined room kept from the last connection, each complete up to `position`, with one log:
	 * `history` without `room_id` (§4.3), which pages the logs of every room the connection receives as one, from
	 * `position + 1`. The first page fixes the head H; each page moves every room's checkpoint (a thread's last
	 * load, where it reached `position`) to its last record, so whatever ends it early (`unsupported`, an error, a
	 * wait, a bound past `position`, the page limit), each room goes on by itself from there (`resumeEach`).
	 */
	private catchUpJoined(position: string, rooms: Set<string>): void {
		let settle!: () => void;
		const done = new Promise<void>((resolve) => (settle = resolve));
		const run = { rooms, position, pages: 0, done, settle, waits: new Map<string, Promise<void>>() };
		this.joinedCatchUp = run;
		this.requestJoinedPage(run, increment(position));
	}

	private requestJoinedPage(run: NonNullable<ChatClient['joinedCatchUp']>, after: string): void {
		const params: JsonObject = { after, ...(run.head !== undefined ? { before: run.head } : {}), limit: HISTORY_PAGE_SIZE };
		this.historyQueue.request(JOINED_LOG, params).promise.then((result) => {
			if (this.joinedCatchUp !== run) return;
			this.applyJoinedPage(run, after, result);
		}, (cause: Error & { code?: number }) => {
			if (this.joinedCatchUp !== run) return;
			if (cause.code === UNSUPPORTED) this.joinedHistoryUnsupportedOn = this.serverUrl;
			this.endJoinedCatchUp(run, false);
		});
	}

	private applyJoinedPage(run: NonNullable<ChatClient['joinedCatchUp']>, after: string, result: JsonObject): void {
		if (!validHistoryMetadata(result)) {
			this.endJoinedCatchUp(run, false);
			return;
		}
		// The server's log starts past where this goes on from: what was between is gone, and each room finds its own bound.
		if (result.history_log_id !== null && compareLogIds(result.history_log_id, after) > 0) {
			this.endJoinedCatchUp(run, false);
			return;
		}
		const head = (run.head ??= result.latest_log_id);
		this.installPage(result);
		run.pages += 1;
		if (!result.more) {
			this.advanceJoined(run, head);
			this.endJoinedCatchUp(run, true);
			return;
		}
		const last = isLogId(result.last_log_id) ? result.last_log_id : undefined;
		if (!last || compareLogIds(last, after) < 0 || compareLogIds(last, head) >= 0) {
			this.endJoinedCatchUp(run, false);
			return;
		}
		this.advanceJoined(run, last);
		if (run.pages >= JOINED_CATCH_UP_PAGES) {
			this.endJoinedCatchUp(run, false);
			return;
		}
		this.requestJoinedPage(run, increment(last));
		this.emit();
	}

	/**
	 * The joined rooms' log is in up to `through`: each room complete up to the catch-up's position is now complete
	 * up to there. A thread whose last load is older than that position may have missed what came between, and
	 * keeps its last load, to go on from by itself.
	 */
	private advanceJoined(run: NonNullable<ChatClient['joinedCatchUp']>, through: string): void {
		for (const roomId of run.rooms) {
			const room = this.rooms.get(roomId);
			if (!room || room.kind === 'viewed') continue;
			if (this.isThread(roomId)) {
				if (room.loadCheckpoint !== undefined && compareLogIds(room.loadCheckpoint, run.position) >= 0) room.loadCheckpoint = maxDefined(room.loadCheckpoint, through);
			} else if (room.checkpoint !== undefined && compareLogIds(room.checkpoint, run.position) >= 0) {
				room.checkpoint = maxDefined(room.checkpoint, through);
			}
			room.dirty = true;
		}
	}

	/**
	 * The joined rooms' catch-up is over. `complete`: every room is current up to its head, live delivery covering
	 * what came after, and only a thread it couldn't vouch for (its last load older than where this began) goes on
	 * by itself. Otherwise each room goes on by itself from where this got to. A room still waiting for its listing
	 * goes on once listed.
	 */
	private endJoinedCatchUp(run: NonNullable<ChatClient['joinedCatchUp']>, complete: boolean): void {
		this.joinedCatchUp = undefined;
		for (const roomId of run.rooms) {
			const room = this.rooms.get(roomId);
			if (!room) continue;
			room.dirty = true;
			if (!complete || run.head === undefined) continue;
			if (this.isThread(roomId)) {
				if (room.loadCheckpoint !== undefined && compareLogIds(room.loadCheckpoint, run.head) >= 0) room.resumed = false;
			} else if (!room.recovery && room.checkpoint !== undefined && compareLogIds(room.checkpoint, run.head) >= 0) {
				// Complete up to H, and live from there: what arrives now moves its checkpoint (`noteLive`).
				room.synced = true;
			}
		}
		if (complete) {
			for (const roomId of run.rooms) {
				const room = this.rooms.get(roomId);
				if (room && room.kind !== 'pending' && this.isThread(roomId)) this.catchUpThread(room);
			}
		} else {
			this.resumeEach(run.rooms);
		}
		run.settle();
		this.emit();
	}

	/**
	 * Where every joined room kept from the last connection is known to be
	 * complete: its recovery checkpoint (a room that recovers) or its head (a
	 * thread, which delivers live and loads on open). Undefined when a listing of
	 * changes since would not do: nothing kept, the kept set incomplete, or a
	 * room without such a position.
	 */
	private keptPosition(): string | undefined {
		if (!this.joinedComplete || !this.hasCap('history') || this.keptUserId === undefined) return undefined;
		let position: string | undefined;
		for (const room of this.retainedRooms.values()) {
			if (room.kind === 'viewed') continue;
			const synced = this.syncedPosition(room);
			if (synced === undefined) return undefined;
			if (position === undefined || compareLogIds(synced, position) < 0) position = synced;
		}
		return position;
	}

	/** Where a joined room is complete up to: its checkpoint (a room that recovers, unless that failed) or its head (a thread). */
	private syncedPosition(room: RoomState): string | undefined {
		return this.isThread(room.id) ? room.latestLogId : room.recoveryError ? undefined : room.checkpoint;
	}

	/**
	 * Takes this connection's identity: `complete` for the `you` of an `auth`
	 * or `me` result, which replaces the kept object, or else a `user`
	 * notification's, which merges into it (§3.3).
	 */
	private setYou(identity: Identity, complete: boolean): void {
		const changed = this.you?.user_id !== identity.user_id;
		// A pending addition belongs to the account that proposed it (§4.11.3): another identity needs a new code. The
		// same account again, after a reconnect, keeps it: its code works there with its state (§4.11.2).
		if (this.addition && this.addition.account !== identity.user_id) this.addition = undefined;
		this.you = this.noteUser(identity, { own: true, complete });
		// `mine` in every reaction summary depends on the viewer.
		if (changed) for (const room of this.rooms.values()) room.dirty = true;
	}

	/**
	 * A `user` notification (§3.3), about identity only: `you` merges into
	 * this connection's identity, and a new `user_id` there brings its own
	 * rooms; `new` is another user's current object, and with `old` the old
	 * `user_id` now stands for the new identity. Joins and leaves are
	 * memberships, not `user` notifications.
	 */
	private handleUser(params: JsonObject | undefined): void {
		if (!params) return;
		if (isIdentity(params.you)) {
			const previous = this.you?.user_id;
			this.setYou(cloneJson(params.you), false);
			// The connection now acts as another identity, with its own rooms (§3.3).
			if (previous !== undefined && previous !== params.you.user_id && this.authenticated && this.hasCap('rooms')) this.listJoinedRooms();
		} else if (isIdentity(params.new)) {
			const current = this.noteUser(cloneJson(params.new));
			if (isIdentity(params.old) && params.old.user_id !== current.user_id) this.retireUserId(params.old.user_id, current.user_id);
		} else if (isJsonObject(params.new) && Object.keys(params.new).length === 0 && isIdentity(params.old)) {
			this.removeUser(params.old.user_id);
		} else {
			return;
		}
		this.emit();
	}

	/**
	 * A user the server removed with their records (`new` of `{}`, §3.3.3): forgotten here, with what they sent,
	 * reacted and joined, so nobody shows under their name any more, a rebuild's held live records included (its
	 * first page would bring them back). A `user_id` retired into them only stops showing as them: what was logged
	 * under it stays, as the server keeps it. Never you: the server closes your own connections instead.
	 */
	private removeUser(userId: string): void {
		if (userId === this.you?.user_id) return;
		const unaliased = new Set<string>();
		for (const [retired, current] of [...this.userAliases]) {
			if (current !== userId) continue;
			this.userAliases.delete(retired);
			unaliased.add(retired);
		}
		if (unaliased.size) this.store.sendersRetired(unaliased);
		this.users.delete(userId);
		this.recordedUsers.delete(userId);
		this.sawOffline.delete(userId);
		for (const readers of this.reads.values()) readers.delete(userId);
		for (const typing of [...this.typing.values()]) if (typing.from.user_id === userId) this.removeTyping(typing.room, userId);
		const gone = this.store.removeUser(userId);
		const recovering = [...this.rooms.values(), ...this.retainedRooms.values()].flatMap((room) => (room.recovery ? [room.recovery] : []));
		for (const recovery of recovering) {
			for (const live of recovery.buffer) if (live.kind === 'message' && live.record.from.user_id === userId) gone.add(live.record.message_id);
		}
		for (const recovery of recovering) {
			const kept = recovery.buffer.filter((live) => live.record.from.user_id !== userId && !gone.has(live.record.message_id));
			if (kept.length === recovery.buffer.length) continue;
			recovery.buffer = kept;
			recovery.bufferBytes = kept.reduce((bytes, live) => bytes + recordBytes(live.record), 0);
		}
	}

	/**
	 * A membership record (§4.2.2): one entry per user, each replacing that
	 * user's membership of the room when newer. It advances the room's head.
	 * Its `user` is a recorded object: never merged into the kept one.
	 */
	private applyMembership(value: unknown): void {
		const entries = decodeMembership(value);
		if (!entries.length) return;
		const { log_id: logId, room_id: roomId } = entries[0];
		this.observeLogId(logId);
		const room = this.rooms.get(roomId);
		if (room) {
			this.observeHead(room, logId);
			this.noteLive(room, logId);
		}
		for (const entry of entries) {
			this.noteRecorded(entry.user, logId);
			this.store.putMembership(entry);
		}
	}

	/**
	 * At each sign-in (§3.2, §4.5.4) the other users' kept `status` values, and
	 * the `seen` of each (§4.5.2), are dropped: those users show no status (not
	 * `offline`) until the server sends it again, as it does after the result
	 * for each connected user who shares a room, and as `room_list` and
	 * `room_update` carry it. Your own comes from this `auth`'s `you`.
	 * Resuming as the same user (`hold`), they still show until the joined
	 * listing arrives (`settleHeldStatuses`), with the fresh ones in place as
	 * they come.
	 */
	private dropKeptStatuses(hold = false): void {
		const held = new Map<string, { status: string; seen?: string }>();
		for (const [userId, user] of this.users) {
			if (userId === this.you?.user_id || (!Object.hasOwn(user, 'status') && !Object.hasOwn(user, 'seen'))) continue;
			// `seen` goes with the status it came with (§4.5.2, §4.5.4).
			const { status, seen, ...rest } = user;
			if (typeof status === 'string') held.set(userId, { status, ...(status === 'offline' && typeof seen === 'string' ? { seen } : {}) });
			this.users.set(userId, rest);
		}
		this.heldStatuses = hold && held.size ? held : undefined;
		// What this page saw of others is about them as this identity sees them: another's sign-in starts afresh.
		if (!hold) this.sawOffline.clear();
	}

	/**
	 * The resume's joined listing has arrived, or won't: the held statuses stop showing. A user the
	 * server said nothing of since the sign-in keeps an `offline` or `""` it had, which is what that
	 * silence means (§4.5.4: the server sends every other status); any other goes, unknown.
	 *
	 * Not the held `seen`, though: that silence says they are offline now, not since when. They may
	 * have come back and gone again while this page was away, which nothing would say: the sign-in
	 * sends no `offline`, and a resume's listing is only what changed since `latest_log_id` (§4.2.1),
	 * which a change of status isn't. So, as the sign-in rule has it, it stays dropped until an object
	 * that arrives sets it again (a listing or a `user` notification).
	 */
	private settleHeldStatuses(): void {
		const held = this.heldStatuses;
		if (!held) return;
		this.heldStatuses = undefined;
		for (const [userId, { status }] of held) {
			const user = this.users.get(userId);
			if (user && !Object.hasOwn(user, 'status') && (status === 'offline' || status === '')) this.users.set(userId, { ...user, status });
			// Nor the time this page saw them go, for the same reason: it would be as stale as that `seen`.
			if (user && !Object.hasOwn(user, 'status')) this.sawOffline.delete(userId);
		}
	}

	/** The kept users, with a held status (and its `seen`) for each of `showing` (those with none of their own yet). */
	private usersWithHeldStatuses(showing = this.showingHeldStatuses()): Record<string, Identity> {
		const users = Object.fromEntries(this.users);
		for (const userId of showing) {
			const { status, seen } = this.heldStatuses!.get(userId)!;
			users[userId] = { ...users[userId], status, ...(seen !== undefined && !Object.hasOwn(users[userId], 'seen') ? { seen } : {}) };
		}
		return users;
	}

	/** The users whose held status shows: those with none of their own yet. */
	private showingHeldStatuses(): string[] {
		if (!this.heldStatuses) return [];
		return [...this.heldStatuses.keys()].filter((userId) => {
			const user = this.users.get(userId);
			return user !== undefined && !Object.hasOwn(user, 'status');
		});
	}

	/**
	 * Takes a current user object into the one kept for its `user_id` (§3.3).
	 * A `complete` one (`you` in an `auth` or `me` result, a listing's
	 * `users`) replaces the kept object. Any other (`you` and `new` in a
	 * `user` notification, a room's `members`) merges into it field by field:
	 * a present field replaces, an empty one (`""`, `[]`, `{}`) clears, `ext`
	 * merges by its keys, and a missing one is left alone. Returns the kept
	 * object, which is replaced only when it changes.
	 *
	 * `own` is a `you` (§3.2, §3.3): its `status` is the one you chose
	 * (§4.5). Others' view of you, in a `new`, a room's `members` or a
	 * listing's `users`, carries the status they see (`offline` while you are
	 * invisible, `idle`), so its `status` never replaces yours, and its
	 * `seen` (§4.5.2), which goes with that shown `offline`, is never kept for
	 * you. (`you` itself never carries `seen`.)
	 */
	private noteUser(identity: Identity, { own = false, complete = false }: { own?: boolean; complete?: boolean } = {}): Identity {
		const current = this.users.get(identity.user_id);
		if (Object.hasOwn(identity, 'seen') && (own || identity.user_id === this.you?.user_id)) {
			const { seen: _shown, ...rest } = identity;
			identity = rest as Identity;
		}
		if (!own && identity.user_id === this.you?.user_id) {
			const { status: _shown, ...rest } = identity;
			identity = rest as Identity;
			// A complete object of yours still keeps the status `you` set, and the
			// permissions only `you` carries (ext:permissions), so a listing of
			// your rooms doesn't take away what you may do.
			if (complete && current && Object.hasOwn(current, 'status')) identity.status = current.status;
			const permissions = complete && isJsonObject(current?.ext) ? current.ext.permissions : undefined;
			if (permissions !== undefined) identity.ext = { ...(isJsonObject(identity.ext) ? identity.ext : {}), permissions };
		}
		const merged = complete ? replaceIdentity(current, identity) : mergeIdentity(current, identity);
		if (merged !== current) this.users.set(identity.user_id, merged);
		// Saw them go offline: from a status kept on this connection that showed (not `offline`, not `""`).
		const before = current?.status;
		if (!own && identity.user_id !== this.you?.user_id && merged.status === 'offline' && typeof before === 'string' && before !== '' && before !== 'offline') {
			this.sawOffline.set(identity.user_id, Date.now());
		}
		if (this.you?.user_id === identity.user_id) this.you = merged;
		return merged;
	}

	/**
	 * Records a `user_id` change (§3.3), keeping every alias one step from a
	 * current ID: those of IDs retired into `old` follow it to `next`, and
	 * `next`, current again (a user changing back), is no one's alias.
	 */
	private retireUserId(old: string, next: string): void {
		// Told again (a resuming client is told the changes since): nothing changes.
		if (this.userAliases.get(old) === next) return;
		this.store.noteRetired(old, next);
		const moved = new Set([old, next]);
		this.userAliases.delete(next);
		for (const [retired, current] of this.userAliases) {
			if (current !== old) continue;
			this.userAliases.set(retired, next);
			moved.add(retired);
		}
		this.userAliases.set(old, next);
		// Their messages show as sent by `next` (`ProtocolStore.shown`); those of `next`, current again, as its own.
		this.store.sendersRetired(moved);
		// The same person, so when this page saw them go offline goes with them.
		const saw = this.sawOffline.get(old);
		if (saw !== undefined) {
			this.sawOffline.delete(old);
			if (!this.sawOffline.has(next)) this.sawOffline.set(next, saw);
		}
	}

	/**
	 * An untitled private room's title (`peopleTitle`): its members other than
	 * you, each by the name kept for them, else the one listed, else their
	 * `user_id`. "Private room" while its members aren't known.
	 */
	private membersTitle(members: Identity[] | undefined): string {
		if (!members) return PRIVATE_ROOM;
		const you = this.you?.user_id;
		return peopleTitle(members.filter((member) => member.user_id !== you).map((member) => this.users.get(member.user_id)?.name || member.name || member.user_id));
	}

	/**
	 * A room's members under their current `user_id`s (§3.3): a membership of
	 * an ID retired by a `user_id` change (a guest that became an account) stays
	 * in the store until the room is listed again, beside the new ID's own, so
	 * it shows as the identity that replaced it, once. The same array when no
	 * member's ID is retired.
	 */
	private currentMembers(members: Identity[] | undefined): Identity[] | undefined {
		if (!members || !members.some((member) => this.userAliases.has(member.user_id))) return members;
		// The new ID's own membership, where it has one, is the one listed.
		const seen = new Set(members.filter((member) => !this.userAliases.has(member.user_id)).map((member) => member.user_id));
		const current: Identity[] = [];
		for (const member of members) {
			const id = this.userAliases.get(member.user_id) ?? member.user_id;
			if (id === member.user_id) current.push(member);
			else if (!seen.has(id)) {
				seen.add(id);
				current.push({ ...member, user_id: id });
			}
		}
		return current;
	}

	/**
	 * Remembers the latest recorded object of a user (a `from`, a membership's
	 * `user`) by its record's `log_id`, apart from the kept one: a fallback
	 * where no frame carries one, and what tells apart users sharing a name.
	 */
	private noteRecorded(identity: Identity, logId: string): void {
		const current = this.recordedUsers.get(identity.user_id);
		if (current && compareLogIds(logId, current.log_id) <= 0) return;
		const same = current !== undefined && canonicalJson(current.identity) === canonicalJson(identity);
		this.recordedUsers.set(identity.user_id, { identity: same ? current.identity : identity, log_id: logId });
	}

	/** Remembers the greatest `log_id` received: where a notice sits in its room's timeline. */
	private observeLogId(logId: unknown): void {
		if (isLogId(logId) && (this.greatestLogId === undefined || compareLogIds(logId, this.greatestLogId) > 0)) this.greatestLogId = logId;
	}

	/**
	 * Read receipts (`ext.settings.read_receipts` `'private'`): the others'
	 * read cursors in a private room, by `user_id`, for the room snapshot.
	 */
	private readersOf(roomId: string): { readers?: Array<{ user_id: string; message_id: string }> } {
		if (serverSettings(this.server).read_receipts !== 'private') return {};
		const you = this.you?.user_id;
		const readers = [...(this.reads.get(roomId) ?? [])]
			.filter(([userId]) => userId !== you)
			.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
			.map(([user_id, message_id]) => ({ user_id, message_id }));
		return readers.length ? { readers } : {};
	}

	private readCursor(roomId: string): string | undefined {
		const you = this.you?.user_id;
		return you === undefined ? undefined : this.reads.get(roomId)?.get(you);
	}

	/** Keeps a read cursor only when it moves forward. */
	private setReadCursor(roomId: string, userId: string, messageId: string): boolean {
		let room = this.reads.get(roomId);
		if (!room) this.reads.set(roomId, room = new Map());
		const current = room.get(userId);
		if (current !== undefined && compareLogIds(messageId, current) <= 0) return false;
		room.set(userId, messageId);
		return true;
	}

	/**
	 * The server offers `scheme` at all: to sign in (`auth`) or to create an
	 * account (`signup`, §3.1). Where it matters that a scheme signs back in
	 * (a resume, a passkey login), `auth` alone is checked.
	 */
	private offers(scheme: string): boolean {
		return this.server?.auth.includes(scheme) === true || this.server?.signup?.includes(scheme) === true;
	}

	private hasCap(cap: Capability): boolean {
		return this.server?.capabilities?.includes(cap) === true;
	}

	/** Whether the server keeps this `ext`: with capability `ext`, or each key's own extension, such as `ext:editors` (§4.12). */
	private mayWriteExt(ext: JsonObject): boolean {
		const keys = Object.keys(ext);
		return this.hasCap('ext') || (keys.length > 0 && keys.every((key) => this.server?.capabilities?.includes(`ext:${key}`) === true));
	}

	private isThread(roomId: string): boolean {
		return typeof this.store.room(roomId)?.parent_room_id === 'string';
	}

	/** Automatic recovery applies to joined top-level rooms when the server keeps history. */
	private recoversAutomatically(room: RoomState): boolean {
		return this.hasCap('history') && !this.loadsOnOpen(room);
	}

	/**
	 * A `room_update` (§4.2.3): `joined` rooms become visible with their
	 * members and recover, `updated` records replace a visible room's (or
	 * describe a new or edited thread of one) and carry no members,
	 * `memberships` records apply once any room they belong to is visible, and
	 * `left` rooms go. `users` merges last.
	 */
	private handleRoomUpdate(params: JsonObject | undefined): void {
		if (!params) return;
		for (const value of Array.isArray(params.joined) ? params.joined : []) {
			const decoded = decodeRoom(value);
			if (!decoded) continue;
			this.observeLogId(decoded.delivery.latest_log_id);
			this.noteMembers(decoded.record.room_id, decoded.delivery);
			this.showRoom(decoded, 'joined');
		}
		for (const value of Array.isArray(params.updated) ? params.updated : []) {
			const decoded = decodeRoom(value);
			if (!decoded) continue;
			this.observeLogId(decoded.delivery.latest_log_id);
			const shown = this.rooms.get(decoded.record.room_id);
			if (shown) {
				// Its record came live too: only a head past it then says live delivery missed something.
				if (decoded.record.log_id !== undefined) this.noteLive(shown, decoded.record.log_id);
				this.showRoom(decoded);
			} else {
				this.installRoom(decoded.record);
				this.noteUnjoinedRoom(decoded.record, decoded.delivery);
			}
		}
		for (const value of Array.isArray(params.memberships) ? params.memberships : []) this.applyMembership(value);
		for (const value of Array.isArray(params.left) ? params.left : []) {
			if (isJsonObject(value) && typeof value.room_id === 'string') this.hideRoom(value.room_id);
		}
		this.noteUsers(params.users);
		this.emit();
	}

	/**
	 * Refreshes a room from its latest record frame, making it visible first
	 * as `kind` (a joined room's, or one opened without joining), or turning a
	 * room viewed or kept from the last connection into a joined one: installs
	 * the record, takes its delivery fields, and starts or resumes its
	 * automatic recovery (§4.3).
	 */
	private showRoom(decoded: { record: RoomRecord; delivery: RoomDelivery }, kind?: 'joined', joinedId?: string): void {
		const roomId = decoded.record.room_id;
		this.installRoom(decoded.record);
		const existing = this.rooms.get(roomId) ?? this.adoptRetainedRoom(roomId);
		if (!existing) this.forgetListings(decoded.record.parent_room_id, joinedId);
		const room = existing ?? newRoomState(roomId, kind ?? 'joined');
		this.rooms.set(roomId, room);
		if (kind === 'joined') this.markJoined(room);
		const listedHead = decoded.delivery.latest_log_id;
		this.observeHead(room, listedHead);
		// Record the head before the bound so a new recovery captures it. An
		// active recovery keeps its original fixed head.
		if (Object.hasOwn(decoded.delivery, 'history_log_id')) {
			this.observeBoundary(room, decoded.delivery.history_log_id, listedHead ?? room.latestLogId);
		}
		this.recoverIfBehind(room, !existing);
		// A joined thread current on this connection whose head is past what it has missed records live delivery didn't
		// bring: it catches up on them.
		if (room.kind === 'joined' && !room.resumed && !room.loading && room.loadCheckpoint !== undefined && listedHead !== undefined &&
			compareLogIds(listedHead, room.loadCheckpoint) > 0 && this.isThread(roomId)) room.resumed = true;
		this.catchUpThread(room);
		if (listedHead !== undefined) this.settleQueuedResume(room, room.latestLogId);
	}

	/**
	 * A joined thread loaded before (on this connection or kept on this device) whose head moved past that load
	 * while the connection was away, a reconnect or a reload: it loads what it missed now, in the background,
	 * rather than when it is next opened, so its row's latest reply and unread count are current meanwhile.
	 * Live delivery covers it from the listing on. A thread never loaded here still waits to be opened.
	 */
	private catchUpThread(room: RoomState): void {
		const head = room.latestLogId;
		if (room.kind !== 'joined' || !room.resumed || room.loading || room.loadCheckpoint === undefined || head === undefined) return;
		if (!this.isThread(room.id) || !this.authenticated || !this.hasCap('history')) return;
		if (this.joinedCatchUp?.rooms.has(room.id)) return;
		if (compareLogIds(head, room.loadCheckpoint) <= 0) return;
		// One that failed on this connection waits to be opened, or the next connection: no retry on every listing of it.
		if (room.catchUpFailed) return;
		this.loadThread(room, true).catch(() => undefined);
	}

	/**
	 * A kept room's resume, sent right behind `auth` before any head was known
	 * (`requestRooms`), that is still waiting its turn in the history queue,
	 * now that a frame says the room's head: at the checkpoint it needs no
	 * request at all; past it, it pages forward to that head (§4.3.5).
	 */
	private settleQueuedResume(room: RoomState, head: string | undefined): void {
		const recovery = room.recovery;
		if (!recovery || recovery.head !== undefined || recovery.newest || head === undefined || recovery.requestId === undefined) return;
		const job = this.historyQueue.queued(recovery.requestId);
		if (!job) return;
		if (room.checkpoint !== undefined && compareLogIds(head, room.checkpoint) <= 0) {
			recovery.requestId = undefined;
			this.historyQueue.cancel(job.id, 'Nothing to recover');
			this.finishRecovery(room);
			return;
		}
		recovery.head = head;
		job.params = historyParams(room.id, recovery.nextAfter, head);
	}

	/**
	 * The room is joined now: visible and live. A thread read before without
	 * joining it has missed what happened since its last load, which the next
	 * `loadRoom` catches up on. A top-level room read before keeps what was read
	 * (the pages scrolled back through too): its recovery goes on from its last
	 * load rather than starting over from the newest page, which would drop them.
	 */
	private markJoined(room: RoomState): void {
		if (room.kind === 'viewed') {
			if (room.loadCheckpoint !== undefined) {
				room.resumed = true;
				if (!this.isThread(room.id)) room.checkpoint ??= room.loadCheckpoint;
			}
			this.forgetListings(this.store.room(room.id)?.parent_room_id);
		}
		room.kind = 'joined';
		if (!this.isThread(room.id)) this.activeRoomId ??= room.id;
	}

	/** Starts or resumes a top-level room's automatic recovery when its head is past the checkpoint. */
	private recoverIfBehind(room: RoomState, fresh: boolean): void {
		const head = room.latestLogId;
		if (!this.recoversAutomatically(room) || room.recovery || head === undefined) return;
		// Catching up with the other joined rooms: that goes on from where it gets to, if it ends early.
		if (this.joinedCatchUp?.rooms.has(room.id)) return;
		// One rule for whether it rebuilds (`rebuilds`): a room refused for a history wait keeps what it recovered.
		const rebuild = fresh || this.rebuilds(room);
		if (rebuild || compareLogIds(head, room.checkpoint!) > 0) this.startRecovery(room, head, rebuild);
	}

	/**
	 * A room left, removed, no longer visible, or deleted (§4.2.3). A room
	 * kept from the last connection and not joined on this one goes back to
	 * being kept, so joining it later resumes where it stopped.
	 */
	private hideRoom(roomId: string): void {
		const room = this.rooms.get(roomId);
		if (!room) return;
		this.discardRoom(room, 'Room left');
		this.rooms.delete(roomId);
		if (room.kind === 'pending') this.retainedRooms.set(roomId, room);
		this.forgetListings(this.store.room(roomId)?.parent_room_id);
		if (this.activeRoomId === roomId) this.activeRoomId = this.defaultRoomId();
	}

	/** A listing of a room not joined, from its record and delivery fields. */
	private unjoinedListing(record: RoomRecord, delivery: RoomDelivery, members: Identity[]): RoomListing {
		const first = this.store.firstRoomLogId(record.room_id);
		const movedIn = this.store.movedIn.get(record.room_id);
		return {
			id: record.room_id,
			title: roomTitle(record.room_id, record),
			...(untitledThread(record) ? { untitled: true as const } : {}),
			record,
			...(first !== undefined ? { firstRecordLogId: first } : {}),
			...(movedIn !== undefined ? { movedInLogId: movedIn } : {}),
			...(record.parent_room_id !== undefined ? { parentRoomId: record.parent_room_id } : {}),
			...(delivery.latest_log_id !== undefined ? { latestLogId: delivery.latest_log_id } : {}),
			...(Object.hasOwn(delivery, 'history_log_id') ? { historyLogId: delivery.history_log_id } : {}),
			members,
			joined: false
		};
	}

	/**
	 * A record of a room not joined, such as a new thread in a joined room: listings that show it take it. A moved
	 * thread's (§4.2.4) has left its other rooms' listings already (`installRoom`).
	 */
	private noteUnjoinedRoom(record: RoomRecord, delivery: RoomDelivery): void {
		const listing = (members: Identity[]): RoomListing => this.unjoinedListing(record, delivery, members);
		// A record without `members` leaves the listed members, and a truncated list's total, as they were (§4.2.1).
		const replace = (listings: RoomListing[]) => listings.map((known) => known.id === record.room_id ? { ...listing(known.members), ...(known.memberCount !== undefined ? { memberCount: known.memberCount } : {}) } : known);
		if (this.directory) this.directory = replace(this.directory);
		const parent = record.parent_room_id;
		if (parent === undefined) return;
		const threads = this.threadDirectory.get(parent);
		if (threads?.some((known) => known.id === record.room_id)) this.threadDirectory.set(parent, replace(threads));
		else if (threads || this.rooms.has(parent)) this.threadDirectory.set(parent, [...(threads ?? []), listing([])]);
		this.forgetListings(parent);
	}

	/**
	 * Without capability `rooms` there is one default room (§3.4): shown under
	 * `DEFAULT_ROOM_ID` and posted to without `room_id` until a message reveals
	 * its `room_id`.
	 */
	private showDefaultRoom(): void {
		const roomId = this.defaultRoom ?? DEFAULT_ROOM_ID;
		if (!this.rooms.has(roomId)) this.rooms.set(roomId, this.adoptRetainedRoom(roomId) ?? newRoomState(roomId));
		this.activeRoomId ??= roomId;
	}

	/** The default room's `room_id` is known: it takes the place of `DEFAULT_ROOM_ID`. */
	private learnDefaultRoom(roomId: string): void {
		if (this.hasCap('rooms') || roomId === DEFAULT_ROOM_ID) return;
		this.defaultRoom = roomId;
		if (!this.rooms.has(DEFAULT_ROOM_ID)) return;
		this.rooms.delete(DEFAULT_ROOM_ID);
		const notices = this.notices.get(DEFAULT_ROOM_ID);
		if (notices) {
			this.notices.delete(DEFAULT_ROOM_ID);
			this.notices.set(roomId, [...(this.notices.get(roomId) ?? []), ...notices.map((notice) => ({ ...notice, room_id: roomId }))]);
		}
		this.showMessageRoom(roomId);
		if (this.activeRoomId === DEFAULT_ROOM_ID) this.activeRoomId = roomId;
	}

	/**
	 * A room a message or notice arrived in. Without capability `rooms` every such
	 * room is shown, titled by its `room_id` (§3.4), and the first one takes the
	 * default room's place.
	 */
	private showMessageRoom(roomId: string): void {
		if (this.rooms.has(roomId) || !this.authenticated || this.hasCap('rooms')) return;
		if (this.rooms.has(DEFAULT_ROOM_ID) && ![...this.rooms.keys()].some((id) => id !== DEFAULT_ROOM_ID)) {
			this.learnDefaultRoom(roomId);
			return;
		}
		const existing = this.adoptRetainedRoom(roomId);
		const room = existing ?? newRoomState(roomId);
		this.rooms.set(roomId, room);
		this.activeRoomId ??= roomId;
	}

	/** Where a notice without `room_id` shows: the default room, else the room in view; undefined while there is none. */
	private noticeRoom(): string | undefined {
		if (this.defaultRoom !== undefined) return this.defaultRoom;
		if (!this.hasCap('rooms')) return DEFAULT_ROOM_ID;
		return this.activeRoomId ?? this.defaultRoomId();
	}

	/**
	 * Shows a transient notice in a room for this session (§3.5). It sits
	 * after everything received so far: any message created later has a
	 * greater `message_id`, and history loaded later sorts above it. Without a
	 * room, it waits for the first one.
	 */
	private addNotice(roomId: string | undefined, from: Identity, body?: MessageBody, welcome = false): void {
		if (roomId === undefined) {
			this.orphanNotices.push({ from, ...(body ? { body } : {}), ...(welcome ? { welcome } : {}) });
			return;
		}
		this.showMessageRoom(roomId);
		const room = this.rooms.get(roomId);
		const after = maxDefined(this.greatestLogId, room?.latestLogId) ?? String(Date.now());
		const notice: Notice = {
			key: `notice:${++this.noticeCount}`, room_id: roomId, from, ...(body ? { body } : {}), after, at: Date.now(), ...(welcome ? { welcome } : {})
		};
		this.notices.set(roomId, [...(this.notices.get(roomId) ?? []), notice]);
	}

	/** Forgets the notices that came before authentication on an earlier connection. */
	private dropWelcomes(): void {
		this.orphanNotices = this.orphanNotices.filter((notice) => !notice.welcome);
		for (const [roomId, notices] of this.notices) {
			const kept = notices.filter((notice) => !notice.welcome);
			if (kept.length !== notices.length) this.notices.set(roomId, kept);
		}
	}

	/** Notices that waited for a room go to the first one there is. */
	private placeOrphanNotices(): void {
		if (!this.orphanNotices.length) return;
		const roomId = this.noticeRoom();
		if (roomId === undefined) return;
		for (const { from, body, welcome } of this.orphanNotices.splice(0)) this.addNotice(roomId, from, body, welcome);
	}

	private handleSnapshot(raw: JsonObject | undefined): void {
		let params = raw;
		// `~private` messages are never logged or installed (Appendix A.1), whatever they carry.
		if (isJsonObject(params) && isIdentity(params.from) && params.from.user_id === '~private' && params.message_id !== undefined) {
			params = { ...params, message_id: undefined, log_id: undefined };
		}
		const decoded = decodeMessage(params);
		if (!decoded) {
			// A message without `message_id` is a transient notice, never a snapshot (§3.5).
			const notice = decodeNotice(params);
			if (!notice) return;
			// Notifications may come before auth (§3.2); a welcome replaces the last connection's.
			const welcome = !this.authenticated;
			if (welcome) this.dropWelcomes();
			this.addNotice(notice.room_id ?? this.noticeRoom(), notice.from, notice.body, welcome);
			this.emit();
			return;
		}
		const record = decoded.record;
		this.observeLogId(record.log_id);
		for (const embedded of decoded.embedded) this.observeLogId(embedded.log_id);
		this.noteRecorded(record.from, record.log_id);
		for (const embedded of decoded.embedded) this.noteRecorded(embedded.from, embedded.log_id);
		if (this.defaultPosts.delete(record.message_id)) this.learnDefaultRoom(record.room_id);
		this.showMessageRoom(record.room_id);
		// A room shown for its messages has no record to say where its log
		// ends: its first message on a connection does, and it recovers up to
		// that (§4.3), buffering the message meanwhile.
		const room = this.rooms.get(record.room_id);
		if (room && !this.store.room(room.id) && room.recoveredOn !== this.connectionId && isLogId(record.log_id)) {
			room.recoveredOn = this.connectionId;
			if (room.floor === undefined || compareLogIds(record.log_id, room.floor) >= 0) this.observeHead(room, record.log_id);
			this.recoverIfBehind(room, false);
		}
		this.acceptLiveMessage(record, true);
		for (const embedded of decoded.embedded) this.acceptLiveMessage(embedded, false);
		// A new message from a user ends their typing indicator in that room (§4.6).
		if (record.log_id === record.message_id) {
			this.removeTyping(record.room_id, record.from.user_id);
			// A server-wide notice reaches every user, joined to its room or not
			// (Appendix A.1): one for a room that is not shown shows where you are.
			if (systemScope(record.from.user_id) === 'server' && room?.kind !== 'joined' && this.hasCap('rooms')) {
				this.addNotice(this.noticeRoom(), record.from, record.body);
			}
		}
		this.emit();
	}

	private handleReactions(params: JsonObject | undefined): void {
		const sets = decodeReactions(params);
		if (!sets.length) return;
		const room = sets[0].room_id !== undefined ? this.rooms.get(sets[0].room_id) : undefined;
		if (room) {
			if (room.floor !== undefined && compareLogIds(sets[0].log_id, room.floor) < 0) return;
			this.observeHead(room, sets[0].log_id);
		}
		this.observeLogId(sets[0].log_id);
		if (room) this.noteLive(room, sets[0].log_id);
		for (const set of sets) {
			this.noteRecorded(set.from, set.log_id);
			if (room?.recovery && !this.bufferLive(room, { kind: 'reaction', record: set })) return;
			this.store.putReaction(set);
			if (set.from.user_id === this.you?.user_id) {
				const intent = this.reactionIntents.get(set.message_id);
				if (intent && sameEmojiSet(set.emojis, intent.emojis)) this.reactionIntents.delete(set.message_id);
			}
		}
		this.emit();
	}

	/**
	 * Install a live message record. Records for a visible room below its
	 * bound are dropped; during the room's recovery they are also buffered.
	 * Records for rooms that are not visible still install, so a move out of a
	 * visible room re-homes the message instead of leaving a stale copy.
	 */
	private acceptLiveMessage(record: MessageRecord, delivered: boolean): void {
		const room = this.rooms.get(record.room_id);
		if (room) {
			// Embedded reference snapshots are not live records of their room: they
			// install regardless of its bound.
			if (delivered && room.floor !== undefined && compareLogIds(record.log_id, room.floor) < 0) return;
			if (delivered) this.observeHead(room, record.log_id);
			if (room.recovery && !this.bufferLive(room, { kind: 'message', record, embedded: !delivered })) return;
			if (delivered) this.noteLive(room, record.log_id);
		}
		this.installMessage(record);
	}

	/** Returns false when the buffer overflowed and the recovery was restarted. */
	private bufferLive(room: RoomState, live: LiveRecord): boolean {
		const recovery = room.recovery!;
		if (!recoveryBufferFits(recovery.buffer.length, recovery.bufferBytes, live.record)) {
			this.restartRecoveryAfterOverflow(room);
			return false;
		}
		recovery.buffer.push(live);
		recovery.bufferBytes += recordBytes(live.record);
		return true;
	}

	/**
	 * How a `history` page goes out on this connection now: `signed-in`, or `pipelined` right behind an `auth`
	 * not yet answered (§3.2). Undefined when none can: no connection, or one signed in as no one (an `auth`
	 * that failed, the connection held open for a sign-in).
	 */
	private historyRoute(): 'signed-in' | 'pipelined' | undefined {
		if (this.authenticated) return 'signed-in';
		return this.authRequested ? 'pipelined' : undefined;
	}

	/**
	 * Starts the room's recovery (§4.3.5), returning whether it did. A recovery is under way only while its pages
	 * can be asked for (`historyRoute`): one that couldn't ask would hold the room recovering, its timeline
	 * frozen, with nothing to move it on. Without a route, nothing starts, and the next sign-in's listing
	 * recovers the room from where it is (`recoverIfBehind`).
	 */
	private startRecovery(room: RoomState, head: string | undefined, rebuild: boolean, preserveBuffer = false): boolean {
		if (!this.historyRoute()) return false;
		room.limited = false;
		room.synced = false;
		const retained = preserveBuffer
			? (room.recovery?.buffer ?? []).filter((live) => isEmbedded(live) || room.floor === undefined || compareLogIds(live.record.log_id, room.floor) >= 0)
			: [];
		this.retireRecoveryRequest(room);
		const generation = ++room.recoveryGeneration;
		if (rebuild) {
			// Older pages loaded before go with the rest: a load of one still to go is for nothing.
			this.historyQueue.dropRoom(room.id, 'History recovery superseded');
			room.olderBefore = undefined;
			room.hasOlder = false;
			room.loadingOlder = false;
			room.loadGeneration += 1;
		}
		// Without a known bound, start at the lowest possible log_id.
		const nextAfter = (rebuild
			? room.floor
			: maxDefined(room.checkpoint === undefined ? undefined : increment(room.checkpoint), room.floor)) ?? FIRST_LOG_ID;
		room.recovery = {
			...(head !== undefined ? { head } : {}),
			nextAfter,
			...(rebuild && this.historyStart === 'newest' ? { newest: true } : {}),
			...(rebuild ? { rebuild: true } : {}),
			buffer: retained,
			bufferBytes: retained.reduce((bytes, live) => bytes + recordBytes(live.record), 0),
			generation
		};
		room.recoveryError = undefined;
		if (head !== undefined && compareLogIds(nextAfter, head) > 0) {
			this.clearForRebuild(room);
			this.finishRecovery(room);
			return true;
		}
		this.requestHistoryPage(room, generation);
		return true;
	}

	/**
	 * A rebuild replaces what the room had once its first page is in, not when
	 * it starts: until then (hours, when a history wait holds the page) the
	 * room shows what it had. Live records since then come back with the page.
	 */
	private clearForRebuild(room: RoomState): void {
		const recovery = room.recovery;
		if (!recovery?.rebuild) return;
		recovery.rebuild = false;
		this.store.clearRoom(room.id, room.floor);
		// What was paged back meanwhile (from the device, below the floor) went with the rest: paged again from the floor.
		room.olderBefore = undefined;
		room.hasOlder = false;
		for (const live of recovery.buffer) this.applyLive(live);
		room.timeline = createTimeline(room.id);
	}

	/**
	 * Whether a room's next recovery rebuilds it rather than going on from its
	 * checkpoint: it has none, its last recovery failed, or the floor has
	 * passed it. A recovery refused for the history wait failed only for now:
	 * it left the checkpoint where it stopped (`abortRecovery`).
	 */
	private rebuilds(room: RoomState): boolean {
		if (room.checkpoint === undefined) return true;
		if (!room.limited) return Boolean(room.recoveryError);
		return room.floor !== undefined && compareLogIds(increment(room.checkpoint), room.floor) < 0;
	}

	private requestHistoryPage(room: RoomState, generation: number): void {
		const recovery = room.recovery;
		if (!recovery || recovery.generation !== generation) return;
		// A room kept from the last connection resumes right behind `auth` (§3.2).
		const route = this.historyRoute();
		if (!route) {
			// The `auth` this ran behind failed: the next page can't go (`startRecovery`).
			this.pauseRecovery(room, 'Sign in to load this room');
			return;
		}
		const pipelined = route === 'pipelined';
		// Without a checkpoint, the newest page (§4.3.5): up to H, or to the head the page reports when H isn't known yet.
		const params = recovery.newest
			? { room_id: room.id, ...(recovery.head !== undefined ? { before: recovery.head } : {}), limit: THREAD_PAGE_SIZE }
			: historyParams(room.id, recovery.nextAfter, recovery.head);
		const request = this.historyQueue.request(room.id, params, { allowBeforeAuth: pipelined });
		recovery.requestId = request.id;
		request.promise.then((result) => {
			if (room.recovery?.requestId !== request.id || room.recovery.generation !== generation) return;
			this.applyHistoryPage(room, result, generation);
		}).catch((cause: Error) => {
			if (!room.recovery || room.recovery.requestId !== request.id || room.recovery.generation !== generation) return;
			// A page refused with `retry_after` (§1.1) is only a wait: what was recovered shows
			// meanwhile, and the room recovers again by itself once it is over (`endLimit`).
			room.limited = cause instanceof RateLimitError && cause.scope === 'history';
			this.abortRecovery(room, cause.message);
		});
	}

	private applyHistoryPage(room: RoomState, result: JsonObject, generation: number): void {
		const recovery = room.recovery;
		if (!recovery || recovery.generation !== generation) return;
		if (!validHistoryMetadata(result)) {
			this.abortRecovery(room, 'Invalid history response');
			return;
		}
		// A recovery started without a head takes the first page's (§4.3.5).
		recovery.head ??= result.latest_log_id;
		this.observeHistoryResponse(room, result);
		if (room.recovery !== recovery || recovery.generation !== generation) return;
		this.clearForRebuild(room);
		this.installPage(result, room);
		if (recovery.newest) {
			// Everything up to H is covered for live delivery; what is older loads as the reader scrolls back.
			this.noteOlderPage(room, result);
			this.finishRecovery(room);
			this.emit();
			return;
		}
		const lastId = isLogId(result.last_log_id) ? result.last_log_id : undefined;
		if (result.more) {
			if (!lastId || (recovery.nextAfter !== undefined && compareLogIds(lastId, recovery.nextAfter) < 0) || compareLogIds(lastId, recovery.head) >= 0) {
				this.abortRecovery(room, 'History pagination did not provide a valid continuation');
				return;
			}
			recovery.nextAfter = increment(lastId);
			recovery.requestId = undefined;
			this.requestHistoryPage(room, generation);
			this.emit();
			return;
		}
		this.finishRecovery(room);
		this.emit();
	}

	/**
	 * Installs a page's records, message and reaction records only at or above their room's bound: `room`'s for a
	 * page of its log, else (a page of every joined room's log, `history` without `room_id`) each record's own
	 * room's, whose head the record moves as a live one does. Memberships keep a room's member list current; a
	 * listing's members already cover the ones at or below its head.
	 */
	private installPage(result: JsonObject, room?: RoomState, kept = false): void {
		// `~private` messages are never installed (Appendix A.1), from history either.
		const page = Array.isArray(result.messages)
			? { ...result, messages: result.messages.filter((message) => !(isJsonObject(message) && isIdentity(message.from) && message.from.user_id === '~private')) }
			: result;
		const records: DecodedRecords = decodeHistoryRecords(page);
		for (const record of [...records.rooms, ...records.messages, ...records.embedded, ...records.reactions, ...records.memberships]) this.observeLogId(record.log_id);
		for (const record of [...records.messages, ...records.embedded, ...records.reactions]) this.noteRecorded(record.from, record.log_id);
		for (const record of records.memberships) this.noteRecorded(record.user, record.log_id);
		const retained = room
			// A page this device kept (`olderSource`) may reach below the floor: history only it has, all of it.
			? (record: { log_id: string }) => kept || room.floor === undefined || compareLogIds(record.log_id, room.floor) >= 0
			: (record: { room_id?: string; log_id: string }) => {
				const own = record.room_id === undefined ? undefined : this.rooms.get(record.room_id);
				if (own?.floor !== undefined && compareLogIds(record.log_id, own.floor) < 0) return false;
				if (own) this.observeHead(own, record.log_id);
				return true;
			};
		for (const record of records.rooms) {
			if (room && record.room_id !== room.id) this.noteMoveIn(room, record);
			this.installRoom(record);
		}
		for (const record of records.messages) if (retained(record)) this.installMessage(record);
		for (const record of records.reactions) if (retained(record)) this.store.putReaction(record);
		for (const record of records.memberships) this.store.putMembership(record);
		// Embedded reference snapshots install regardless of any room's bound.
		for (const record of records.embedded) this.installMessage(record);
	}

	/**
	 * Another room's record in `room`'s log is a thread's move (§4.3.1): one with `room` as its parent moved it here,
	 * which its card's place needs even when no record from before the move was seen.
	 */
	private noteMoveIn(room: RoomState, record: RoomRecord): void {
		if (record.parent_room_id !== room.id || record.log_id === undefined || !this.store.noteMove(record.room_id, record.log_id, room.id)) return;
		const movedInLogId = this.store.movedIn.get(record.room_id);
		const listings = this.threadDirectory.get(room.id);
		if (listings?.some((known) => known.id === record.room_id)) this.threadDirectory.set(room.id, listings.map((known) => (known.id === record.room_id ? { ...known, movedInLogId } : known)));
	}

	private applyLive(live: LiveRecord): void {
		if (live.kind === 'message') this.installMessage(live.record);
		else this.store.putReaction(live.record);
	}

	private finishRecovery(room: RoomState): void {
		const recovery = room.recovery;
		if (!recovery) return;
		// A response may report a newer head than this recovery's fixed H. That
		// metadata must not turn H+1 and later live records into a checkpoint.
		room.checkpoint = maxDefined(room.checkpoint, recovery.head);
		// What arrived live meanwhile did arrive, in order, after live delivery started (before H was fixed): the room
		// is complete up to the newest of them.
		for (const live of recovery.buffer) if (!isEmbedded(live)) room.checkpoint = maxDefined(room.checkpoint, live.record.log_id);
		room.synced = true;
		room.recovery = undefined;
		room.dirty = true;
		for (const waiter of room.waiters.splice(0)) waiter.resolve();
	}

	/**
	 * A record delivered live for `room` (a snapshot, a reaction set, a membership, its room record): once the room is
	 * complete up to its checkpoint on this connection, live delivery keeps it complete (a connection's live records
	 * come in log order, §3.5.3), so the checkpoint moves with it and a reconnect asks only for what came after. A
	 * thread loaded on this connection moves the point its last load reached the same way. Not while anything is still
	 * to fill in: a recovery or load under way, one that failed or waits, a thread not loaded since the last connection,
	 * the joined rooms' catch-up. A room record frame whose head is past it still reveals what live delivery missed
	 * (`recoverIfBehind`, `showRoom`); a record a server dropped below a later live one is not recovered.
	 */
	private noteLive(room: RoomState, logId: string): void {
		if (room.kind !== 'joined' || this.joinedCatchUp?.rooms.has(room.id)) return;
		if (room.synced) {
			if (!room.recovery && room.checkpoint !== undefined && compareLogIds(logId, room.checkpoint) > 0) room.checkpoint = logId;
		} else if (room.loadCheckpoint !== undefined && !room.resumed && !room.loading && compareLogIds(logId, room.loadCheckpoint) > 0 && this.isThread(room.id)) {
			room.loadCheckpoint = logId;
		}
	}

	private observeHead(room: RoomState, advertised: unknown): void {
		if (!isLogId(advertised)) return;
		if (room.latestLogId === undefined || compareLogIds(advertised, room.latestLogId) > 0) room.latestLogId = advertised;
	}

	private observeHistoryResponse(room: RoomState, result: ValidHistoryResponse): void {
		this.observeHead(room, result.latest_log_id);
		this.observeBoundary(room, result.history_log_id, result.latest_log_id);
	}

	/**
	 * Apply an advertised lower bound (`history_log_id`, or the same frame's or
	 * page's `latest_log_id + 1` when null) monotonically, evicting what fell
	 * below it and rebuilding a recovery the bound overtook.
	 */
	private observeBoundary(room: RoomState, advertised: string | null | undefined, responseHead: string | undefined): void {
		if (advertised === undefined) return;
		const effective = advertised === null ? (responseHead === undefined ? undefined : increment(responseHead)) : advertised;
		if (effective === undefined) return;
		if (room.floor !== undefined && compareLogIds(effective, room.floor) <= 0) {
			if (compareLogIds(effective, room.floor) === 0 && (room.historyLogId === undefined || (room.historyLogId === null && advertised !== null))) {
				room.historyLogId = advertised;
			}
			return;
		}
		room.floor = effective;
		room.historyLogId = advertised;
		this.store.evictBefore(room.id, effective);
		// What was loaded from below the new floor went with it: what this device keeps of it pages in again from there.
		if (room.olderBefore !== undefined && compareLogIds(room.olderBefore, effective) < 0) {
			room.olderBefore = effective;
			room.hasOlder = false;
		}
		const recovery = room.recovery;
		if (!recovery) {
			if (this.recoversAutomatically(room) && room.latestLogId !== undefined &&
				(room.checkpoint === undefined || compareLogIds(increment(room.checkpoint), effective) < 0)) {
				this.startRecovery(room, room.latestLogId, true);
			}
			return;
		}
		recovery.buffer = recovery.buffer.filter((live) => isEmbedded(live) || compareLogIds(live.record.log_id, effective) >= 0);
		recovery.bufferBytes = recovery.buffer.reduce((bytes, live) => bytes + recordBytes(live.record), 0);
		// The newest page needs no position the bound could pass: the server keeps it to what is retained, and
		// what it sends below the bound is skipped (`installPage`).
		if (recovery.newest) return;
		// `nextAfter` is the first unprocessed position. Equality is safe; a
		// strictly larger bound means a retained gap was discarded underneath us.
		if (recovery.nextAfter === undefined || compareLogIds(effective, recovery.nextAfter) > 0) {
			// Keep this recovery's fixed H. Buffered live records at or above the
			// bound survive the rebuild.
			this.startRecovery(room, recovery.head ?? room.latestLogId, true, true);
		}
	}

	private restartRecoveryAfterOverflow(room: RoomState): void {
		const head = room.latestLogId ?? room.recovery!.head;
		this.startRecovery(room, head, true);
		this.error = 'History is arriving faster than the client can recover; reconnecting.';
		this.transport.scheduleReconnect();
		if (this.socket && this.socket.readyState === WebSocket.OPEN) this.socket.close(1008, 'history recovery overflow');
	}

	private abortRecovery(room: RoomState, message: string): void {
		const recovery = room.recovery;
		if (!recovery) return;
		// Only a wait: once it is over the room goes on from what this recovered.
		if (room.limited) this.keepRecovered(room, recovery);
		this.retireRecoveryRequest(room);
		room.recoveryError = message;
		room.synced = false;
		// Live delivery remains authoritative even when history is incomplete:
		// publish it without advancing the checkpoint past an unrecovered gap.
		room.recovery = undefined;
		room.dirty = true;
		for (const waiter of room.waiters.splice(0)) waiter.reject(new Error(message));
		this.emit();
	}

	/**
	 * A recovery that stops before its end without failing keeps what it recovered: the checkpoint moves to where
	 * its pages reached, so the next recovery goes on from there; a rebuild that hadn't replaced what the room
	 * had yet starts again.
	 */
	private keepRecovered(room: RoomState, recovery: NonNullable<RoomState['recovery']>): void {
		if (recovery.rebuild) room.checkpoint = undefined;
		else if (recovery.nextAfter !== undefined && compareLogIds(recovery.nextAfter, FIRST_LOG_ID) > 0) room.checkpoint = decrement(recovery.nextAfter);
	}

	/**
	 * A recovery whose next page can no longer go (`historyRoute`): it ends where it got to, keeping what it
	 * recovered and without failing the room, which the next sign-in's listing recovers again from there
	 * (`recoverIfBehind`). Whoever waited for it hears `reason`.
	 */
	private pauseRecovery(room: RoomState, reason: string): void {
		const recovery = room.recovery;
		if (!recovery) return;
		this.keepRecovered(room, recovery);
		this.retireRecoveryRequest(room);
		room.synced = false;
		room.recovery = undefined;
		room.dirty = true;
		for (const waiter of room.waiters.splice(0)) waiter.reject(new Error(reason));
		this.emit();
	}

	private retireRecoveryRequest(room: RoomState): void {
		const id = room.recovery?.requestId;
		if (!id) return;
		room.recovery!.requestId = undefined;
		this.historyQueue.cancel(id, 'History recovery superseded');
	}

	private discardRoom(room: RoomState, reason: string): void {
		this.retireRecoveryRequest(room);
		// A thread's load, an older page: for nothing now, they would only go ahead of what is wanted.
		this.historyQueue.dropRoom(room.id, reason);
		room.limited = false;
		room.recovery = undefined;
		room.loadGeneration += 1;
		room.catchUp = undefined;
		room.synced = false;
		for (const waiter of room.waiters.splice(0)) waiter.reject(new Error(reason));
	}

	/**
	 * After a lost connection: hide every room until the next connection
	 * lists it as joined, but keep its records, floor and checkpoint so it resumes
	 * from there (§4.3.5 recovery from `C + 1`). Everything else scoped to
	 * the connection is forgotten as in `discardProtocolView`.
	 */
	private suspendProtocolView(reason: string): void {
		for (const room of this.rooms.values()) {
			this.discardRoom(room, reason);
			this.retainedRooms.set(room.id, room);
		}
		this.rooms.clear();
		// The listings of rooms to join stay to show, but as the last connection's.
		if (this.directory) this.keptListings.add('');
		for (const parent of this.threadDirectory.keys()) this.keptListings.add(parent);
		// The kept joined rooms stand for this identity's whole set only if its listing arrived.
		this.keptUserId = this.joinedComplete ? this.you?.user_id : undefined;
		this.resumingUserId = this.you?.user_id ?? this.resumingUserId;
		// Lost again before the resume's listing: what was held is still the last word, to hold again.
		for (const [userId, user] of Object.entries(this.heldStatuses ? this.usersWithHeldStatuses() : {})) this.users.set(userId, user);
		this.forgetConnectionState();
	}

	/** A room kept from a lost connection, now joined (or shown) again. */
	private adoptRetainedRoom(roomId: string): RoomState | undefined {
		const room = this.retainedRooms.get(roomId);
		if (!room) return undefined;
		this.retainedRooms.delete(roomId);
		// Anything in flight was cancelled with the old connection.
		room.loading = false;
		room.loadingOlder = false;
		room.recoveryError = undefined;
		room.limited = false;
		room.catchUpFailed = false;
		// A thread's checkpoint predates the gap; the next load catches up from it.
		if (room.loadCheckpoint !== undefined) room.resumed = true;
		// Reaction summaries depend on the viewer, who may be a new guest.
		room.dirty = true;
		return room;
	}

	/** Forget every connection-scoped protocol record; the next connection lists rooms afresh. */
	private discardProtocolView(reason: string): void {
		for (const room of this.rooms.values()) this.discardRoom(room, reason);
		this.rooms.clear();
		this.retainedRooms.clear();
		this.store.clear();
		this.store.takeTouched();
		this.memberCounts.clear();
		this.users.clear();
		this.sawOffline.clear();
		this.recordedUsers.clear();
		this.userAliases.clear();
		this.greatestLogId = undefined;
		this.notices.clear();
		this.orphanNotices = [];
		this.defaultRoom = undefined;
		this.defaultPosts.clear();
		this.joinedComplete = false;
		this.keptUserId = undefined;
		this.resumingUserId = undefined;
		this.fresh = true;
		// A restore taken for the session discarded isn't the next one's to drop (`dropRestored`).
		this.restoredUserId = undefined;
		this.forgetListedRooms();
		this.resetMutes();
		this.forgetConnectionState();
	}

	/**
	 * Forgets what belonged to the connection. Your mutes stay through a lost
	 * connection, so a pause doesn't flicker off while reconnecting: the next
	 * sign-in resets them and the server sends those in effect (§4.5).
	 */
	private forgetConnectionState(): void {
		this.reactionIntents.clear();
		this.pendingMessageSaves.clear();
		this.pendingRoomSaves.clear();
		this.activeRoomId = undefined;
		this.server = undefined;
		this.you = undefined;
		this.reads.clear();
		this.listings.clear();
		this.joinedListing = undefined;
		this.clearIdleRetry();
		this.heldStatuses = undefined;
		this.pushError = undefined;
		this.memberChangesUnsupported = false;
		this.joinedCatchUp?.settle();
		this.joinedCatchUp = undefined;
		this.joinedPlanned = undefined;
	}

	/** The room to show when none is chosen: the first joined top-level room, else the first joined one. */
	private defaultRoomId(): string | undefined {
		const joined = this.orderedRooms().filter((room) => room.kind === 'joined');
		return (joined.find((room) => !this.isThread(room.id)) ?? joined[0])?.id;
	}

	/**
	 * An `activity` broadcast (§4.6): present fields change the user's
	 * transient state, absent ones leave it. `typing` seconds show or refresh
	 * the indicator, `0` removes it. `read_message_id` moves that user's read
	 * cursor forward; yours places the New divider.
	 */
	private handleActivity(params: JsonObject | undefined): void {
		if (!params || typeof params.room_id !== 'string' || !isIdentity(params.from)) return;
		const room = params.room_id;
		// The sender is neither a current nor a recorded object (§3.3): it renders through the kept one.
		const from = cloneJson(params.from);
		const read = isLogId(params.read_message_id) && this.setReadCursor(room, from.user_id, params.read_message_id);
		const seconds = params.typing;
		if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds < 0) {
			if (read) this.emit();
			return;
		}
		this.removeTyping(room, from.user_id);
		if (seconds > 0) {
			const key = typingKey(room, from.user_id);
			this.typing.set(key, {
				room,
				from,
				timer: setTimeout(() => {
					this.typing.delete(key);
					this.emit();
				}, Math.min(seconds, MAX_TYPING_S) * 1000)
			});
		}
		this.emit();
	}

	private removeTyping(room: string, userId: string): void {
		const key = typingKey(room, userId);
		const current = this.typing.get(key);
		if (!current) return;
		clearTimeout(current.timer);
		this.typing.delete(key);
	}

	private handleResponse(id: string, result: JsonObject, rpcError?: RpcError): void {
		const request = this.requests.get(id);
		if (!request) {
			// A history request's answer after it timed out frees its place in the queue.
			this.historyQueue.answered(id);
			return;
		}
		this.requests.delete(id);
		clearTimeout(request.timer);
		if (rpcError) request.reject(this.errorFromRpc(isJsonObject(rpcError) ? rpcError : { code: -32603, message: 'Invalid error' }, request));
		else request.resolve(result);
		this.emit();
	}

	/**
	 * The error a refused `request` rejects with. `retry_after` makes it a
	 * `RateLimitError`: on `auth` it is that sign-in's wait, which holds back
	 * reconnecting only for the connection's own (`authenticate`); on any other
	 * request it is that request's wait, and it holds back what `limitScope`
	 * says until the wait is over (`limits`): the category in `data.ext.limits`
	 * counts only while the server advertises `ext:limits`.
	 */
	private errorFromRpc(rpcError: RpcError, request: PendingRequest): Error {
		const retryAfter = retryAfterMilliseconds(rpcError);
		if (retryAfter === undefined) {
			const error = new Error(userFacingRpcError(rpcError));
			(error as Error & { code?: number }).code = rpcError.code;
			return error;
		}
		const until = Date.now() + retryAfter;
		if (request.method === 'auth') {
			return new RateLimitError(userFacingRpcError(rpcError), rpcError.message ?? '', until);
		}
		const scope = limitScope(request.method, request.params, this.hasCap('ext:limits') ? limitCategory(rpcError) : undefined);
		if (scope) this.noteLimit(scope, until, rpcError.message ?? '', this.you?.user_id ?? this.resumingUserId);
		return new RateLimitError(userFacingRpcError(rpcError), rpcError.message ?? '', until, scope, request.method);
	}

	/**
	 * A wait for `scope` until `until` (at most RETRY_AFTER_MAX_MS away), asked
	 * of `userId` in the server's words `message`: it holds what it covers back
	 * until then, unless one already runs longer.
	 */
	private noteLimit(scope: LimitScope, until: number, message: string, userId: string | undefined): void {
		if (userId !== this.limitsUserId) {
			for (const { timer } of this.limits.values()) clearTimeout(timer);
			this.limits.clear();
			this.limitsUserId = userId;
		}
		const current = this.limits.get(scope);
		if (current && current.until >= until) return;
		if (current) clearTimeout(current.timer);
		const timer = setTimeout(() => this.endLimit(scope), Math.max(0, until - Date.now()));
		this.limits.set(scope, { until, message, timer });
	}

	/**
	 * A wait is over: held history goes now, and rooms whose recovery was
	 * refused for it go on from where it stopped (`rebuilds`).
	 */
	private endLimit(scope: LimitScope): void {
		if (!this.limits.has(scope)) return;
		this.limits.delete(scope);
		if (scope === 'history') {
			this.historyQueue.pump();
			for (const room of [...this.rooms.values()]) {
				if (room.limited && !room.recovery && this.authenticated && this.recoversAutomatically(room)) this.startRecovery(room, room.latestLogId, this.rebuilds(room));
			}
		}
		this.emit();
	}

	/** The wait on `scope`, while it is on. */
	private limited(scope: LimitScope): (LimitWait & { message: string }) | undefined {
		const limit = this.limits.get(scope);
		return limit && limit.until > Date.now() ? limit : undefined;
	}

	/**
	 * A request that a wait holds back (`limitHolds`): refused here rather than
	 * sent, until the longest such wait is over (§1.1). An `ext:limits` wait
	 * keeps the server's words, which say what limit it is.
	 */
	private heldBack(method: string, params: JsonObject): RateLimitError | undefined {
		let held: { scope: LimitScope; wait: LimitWait & { message: string } } | undefined;
		for (const scope of this.limits.keys()) {
			const wait = this.limited(scope);
			if (wait && limitHolds(scope, method, params) && (!held || wait.until > held.wait.until)) held = { scope, wait };
		}
		if (!held) return undefined;
		const { scope, wait } = held;
		const words = scope === 'message' ? 'Sending is paused' : wait.message;
		const seconds = Math.max(1, Math.ceil((wait.until - Date.now()) / 1000));
		return new RateLimitError(userFacingRpcError({ code: -32002, message: words, data: { retry_after: seconds } }), words, wait.until, scope, method);
	}

	/** A room's history waits out a `history` wait: its recovery was refused for it, or a page of it is held. */
	private historyLimited(room: RoomState): boolean {
		if (!this.limited('history')) return false;
		return room.limited || this.historyQueue.holds(room.id);
	}

	/** Ends every wait: a new server or identity, or a stopped client, learns its limits afresh. History held for one goes. */
	private clearLimits(): void {
		if (!this.limits.size) return;
		for (const { timer } of this.limits.values()) clearTimeout(timer);
		this.limits.clear();
		this.historyQueue.pump();
	}

	private enqueueRequest<T extends JsonObject = JsonObject>(
		method: string,
		params: JsonObject,
		options: { visible: boolean; allowBeforeAuth: boolean },
		requestId?: string
	): OperationHandle<T> {
		// The same request again (§1.2), unless it is still waiting for its answer here.
		const id = requestId !== undefined && !this.requests.has(requestId) ? requestId : makeRequestId(method);
		const held = this.heldBack(method, params);
		if (held) return rejectedHandle<T>(method, held, id);
		let resolvePromise!: (result: T) => void;
		let rejectPromise!: (error: Error) => void;
		const promise = new Promise<T>((resolve, reject) => {
			resolvePromise = resolve;
			rejectPromise = reject;
		});
		const request: PendingRequest = {
			id,
			method,
			params,
			visible: options.visible,
			allowBeforeAuth: options.allowBeforeAuth,
			createdAt: Date.now(),
			timer: this.requestTimeout(id),
			resolve: resolvePromise as (result: JsonObject) => void,
			reject: rejectPromise
		};
		this.requests.set(id, request);
		this.sendRequest(request);
		this.emit();
		return { id, promise };
	}

	/**
	 * Whether `request` may go out now. During a sign-in ceremony on this connection (`passkeyAbort`: a passkey,
	 * or an addition) only its `auth` does: whatever else is asked meanwhile waits for it to end (`ceremonyEnded`),
	 * then goes as whoever it left signed in, rather than run as an identity about to change.
	 */
	private canSend(request: PendingRequest): boolean {
		return Boolean(
			this.socket &&
			this.socket.readyState === WebSocket.OPEN &&
			(request.allowBeforeAuth || this.authenticated) &&
			(!this.passkeyAbort || request.method === 'auth')
		);
	}

	/**
	 * Fails request `id` once REQUEST_TIMEOUT_MS pass without an answer. Time spent held back by a sign-in
	 * ceremony (`canSend`) doesn't count: it hasn't gone, and a passkey sheet can stay up far longer. Its time
	 * starts over once the ceremony ends (`ceremonyEnded`).
	 */
	private requestTimeout(id: string): ReturnType<typeof setTimeout> {
		return setTimeout(() => {
			const request = this.requests.get(id);
			if (!request) return;
			if (this.heldForCeremony(request)) {
				request.timer = this.requestTimeout(id);
				return;
			}
			this.requests.delete(id);
			// One that never went out (no connection ready for it) is not out at all, nor can it have been applied.
			request.reject(request.sentConnection === undefined
				? new ConnectionLost(`Not connected in time; ${request.method} request not sent. Please retry`, false)
				: new RequestTimeout(request.method));
			this.emit();
		}, REQUEST_TIMEOUT_MS);
	}

	/** `request` waits for a sign-in ceremony on this connection to end, unsent (`canSend`). */
	private heldForCeremony(request: PendingRequest): boolean {
		return Boolean(this.passkeyAbort) && request.method !== 'auth' && request.sentConnection !== this.connectionId;
	}

	/** A sign-in ceremony ended, however it did: what waited for it goes now (`canSend`), its time starting from now. */
	private ceremonyEnded(): void {
		for (const request of this.requests.values()) {
			if (request.sentConnection === this.connectionId) continue;
			clearTimeout(request.timer);
			request.timer = this.requestTimeout(request.id);
			this.sendRequest(request);
		}
	}

	private sendRequest(request: PendingRequest): void {
		if (!this.canSend(request) || request.sentConnection === this.connectionId) return;
		request.sentConnection = this.connectionId;
		this.sendFrame({ method: request.method, id: request.id, params: request.params });
	}

	private sendFrame(frame: WireFrame): void {
		if (!this.socket || this.socket.readyState !== WebSocket.OPEN) return;
		this.socket.send(JSON.stringify(frame));
	}

	/**
	 * Ends the current connection, however it ends: every way out (`stop`, `restart`, `retryNow`, a sign-in on
	 * another connection, the socket closing or going quiet) comes through here, so nothing scoped to the
	 * connection outlives it. Its requests fail with `requests` (by default, those sent as their delivery
	 * uncertain, and those that never went out as not sent), and its
	 * typing, pings and passkey ceremony go. Its protocol view is either kept to resume from (`suspend`: each
	 * room hidden with its records, floor and checkpoint) or forgotten (`discard`), and never left shown as it
	 * was: a room shown with no connection under it has nothing to recover or load it. The socket, unless it is
	 * closing already, closes with `close`.
	 */
	private endConnection({ view, reason, requests, close }: {
		view: 'suspend' | 'discard';
		reason: string;
		requests?: string;
		close?: string;
	}): void {
		// Its pings, probe, opening wait and standby go with it.
		const socket = this.transport.drop();
		this.authenticated = false;
		this.authRequested = false;
		this.cancelPasskey();
		for (const request of this.requests.values()) {
			clearTimeout(request.timer);
			request.reject(requests !== undefined ? new Error(requests) : request.sentConnection === undefined
				? new ConnectionLost('Connection closed; not sent. Please retry', false) : new ConnectionLost('Connection closed; delivery is uncertain. Please retry', true));
		}
		this.requests.clear();
		this.historyQueue.dropHeld(reason);
		this.clearTyping();
		if (view === 'suspend') this.suspendProtocolView(reason);
		else this.discardProtocolView(reason);
		if (close !== undefined && socket && (socket.readyState === WebSocket.CONNECTING || socket.readyState === WebSocket.OPEN)) socket.close(1000, close);
	}

	private resetSession(reason: string): void {
		this.cancelPasskey();
		for (const request of this.requests.values()) {
			clearTimeout(request.timer);
			request.reject(new Error(reason));
		}
		this.requests.clear();
		this.historyQueue.dropHeld(reason);
		this.clearLimits();
		this.discardProtocolView(reason);
		this.authenticated = false;
		this.authRequested = false;
		this.registeredSession = false;
		this.passkeyRequired = false;
		this.signedInWith = undefined;
		this.addedMethods = new Set();
		this.dropHeldMutes();
		this.error = undefined;
		this.disconnectedAt = undefined;
		this.retryingSince = undefined;
		this.clearTyping();
		this.clearReadCursors();
		this.emit();
	}

	private clearTyping(): void {
		this.sentTypingAt.clear();
		for (const typing of this.typing.values()) clearTimeout(typing.timer);
		this.typing.clear();
	}

	/** The next socket couldn’t be made, for `message` (`Transport.connectNow`); a reconnect follows while running. */
	private handleConnectionFailure(message: string): void {
		this.error = message;
		if (this.running) {
			this.disconnectedAt ??= this.now();
			this.retryingSince = this.retryingNow();
		}
		this.status = this.running ? 'reconnecting' : 'offline';
	}

	/**
	 * `retryingSince` as it stands now: kept while the page is shown, from now if
	 * it wasn't counting; none while hidden (nobody sees it, so the time doesn't
	 * count), or while connected. Offline on a shown page still counts.
	 */
	private retryingNow(): number | undefined {
		if (!this.running || this.disconnectedAt === undefined || pageHidden()) return undefined;
		return this.retryingSince ?? this.now();
	}

	/**
	 * Session tokens are kept per server URL in localStorage so a reload, a new
	 * tab, or a browser restart resumes the passkey identity without another
	 * ceremony, until the server expires the session. Sign-out or a rejected
	 * resume removes the entry.
	 */
	private sessionStorageKey(): string {
		return keptSessionKey(this.serverUrl);
	}

	private loadStoredSession(): void {
		let stored: string | null = null;
		let method: string | null = null;
		let added: string | null = null;
		try {
			this.adoptSessionKeptUnnormalized();
			stored = globalThis.localStorage?.getItem(this.sessionStorageKey()) ?? null;
			method = globalThis.localStorage?.getItem(this.signInMethodKey()) ?? null;
			added = globalThis.localStorage?.getItem(this.addedMethodsKey()) ?? null;
		} catch {
			// Storage can be unavailable (private mode, blocked site data).
		}
		if (!stored) return;
		this.sessionToken = stored;
		this.passkeyRequired = true;
		this.registeredSession = true;
		this.signedInWith = isSignInMethod(method) ? method : undefined;
		this.addedMethods = new Set(readMethods(added));
	}

	/**
	 * A session kept under this server's address as it was written before
	 * addresses were normalized (§1), such as `wss://Chat.Example:443`, moves
	 * to this address's keys, with how it signed in. Only when none is kept here.
	 */
	private adoptSessionKeptUnnormalized(): void {
		const storage = globalThis.localStorage;
		if (!storage || storage.getItem(this.sessionStorageKey()) !== null) return;
		const prefix = 'apron.session:';
		for (let index = 0; index < storage.length; index++) {
			const key = storage.key(index);
			if (!key?.startsWith(prefix)) continue;
			const url = key.slice(prefix.length);
			if (url === this.serverUrl || addressOf(url) !== this.serverUrl) continue;
			for (const kind of [prefix, 'apron.session-user:', 'apron.signin:', 'apron.signin-added:']) {
				const value = storage.getItem(`${kind}${url}`);
				if (value === null) continue;
				storage.setItem(`${kind}${this.serverUrl}`, value);
				storage.removeItem(`${kind}${url}`);
			}
			return;
		}
	}

	private addedMethodsKey(): string {
		return `apron.signin-added:${this.serverUrl}`;
	}

	/**
	 * Whether a session is kept in this browser for the server at `url`, such
	 * as the one a sign-in link would switch to.
	 */
	keptSessionFor(url: string): boolean {
		return hasKeptSession(addressOf(url));
	}

	/** Remembers a way back in that was added to the account. */
	private noteAdded(method: SignInMethod): void {
		this.addedMethods.add(method);
		try {
			globalThis.localStorage?.setItem(this.addedMethodsKey(), [...this.addedMethods].join(','));
		} catch {
			// Best effort, like the token.
		}
	}

	private signInMethodKey(): string {
		return `apron.signin:${this.serverUrl}`;
	}

	/** Remembers how the kept session signed in, beside its token; `undefined` forgets it. */
	private noteSignIn(method: SignInMethod | undefined): void {
		this.signedInWith = method;
		// A new sign-in is a new account, or at least a new story: what was added before is forgotten.
		this.addedMethods.clear();
		try {
			const storage = globalThis.localStorage;
			if (!storage) return;
			storage.removeItem(this.addedMethodsKey());
			if (method) storage.setItem(this.signInMethodKey(), method);
			else storage.removeItem(this.signInMethodKey());
		} catch {
			// Best effort, like the token.
		}
	}

	/** Keeps the session's token, and whose it is (`userId`) where the sign-in said so; a token alone forgets whose. */
	private storeSession(token: string | undefined, userId?: string): void {
		try {
			const storage = globalThis.localStorage;
			if (!storage) return;
			if (token) storage.setItem(this.sessionStorageKey(), token);
			else storage.removeItem(this.sessionStorageKey());
			if (token && userId) storage.setItem(keptSessionUserKey(this.serverUrl), userId);
			else storage.removeItem(keptSessionUserKey(this.serverUrl));
		} catch {
			// Best effort; the in-memory token still covers this page's lifetime.
		}
	}

	private retryAfterRemaining(): number | undefined {
		const remaining = this.retryAfterUntil - Date.now();
		return remaining > 0 ? Math.min(RETRY_AFTER_MAX_MS, remaining) : undefined;
	}

	private isCurrentSocket(id: number, socket: WebSocket): boolean {
		return id === this.connectionId && this.socket === socket;
	}

	private emit(): void {
		this.placeOrphanNotices();
		const snapshot = this.snapshot();
		for (const listener of this.listeners) listener(snapshot);
	}
}

/** A room's sync (`RoomSync`), as `keptState` reports it. */
function roomSync(room: RoomState): RoomSync {
	const fields = {
		latestLogId: room.latestLogId, historyLogId: room.historyLogId, floor: room.floor, checkpoint: room.checkpoint,
		loadCheckpoint: room.loadCheckpoint, olderBefore: room.olderBefore, hasOlder: room.hasOlder
	};
	return { id: room.id, ...Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined)) };
}

/** The sign-in methods kept in storage as a comma-separated list. */
function readMethods(value: string | null): SignInMethod[] {
	return (value ?? '').split(',').filter(isSignInMethod);
}

function isSignInMethod(method: string | null): method is SignInMethod {
	return method === 'webauthn' || method === 'email' || method === 'external' || method === 'link' || method === 'token';
}

/** The history queue's key for the joined rooms' log (`history` without `room_id`, §4.3), which no room's id is. */
const JOINED_LOG = '';

/** The proposals a sign-in link can approve (§4.11.3). */
const PROPOSAL_SCHEMES: ProposalScheme[] = ['email'];

/**
 * What a link of no proposal made here signed in or added with, of the
 * schemes its server `offered`: the only one, else `link`, since either
 * approves it (§4.11.3) and the link doesn't say which it was.
 */
function linkMethod(offered: readonly ProposalScheme[]): ProposalScheme | 'link' {
	return offered.length === 1 ? offered[0] : 'link';
}

/** Why a greeting couldn't be read (`greet`), as the connect screen says it. */
const CANT_REACH = 'Can’t reach the server. Check the address and try again.';
const NO_ANSWER = 'The server didn’t answer. Check the address and try again.';
const NOT_APRON = 'This address answered, but not as an Apron server. Check the whole address, including its path.';

/** The error for a proposal to a server that doesn’t offer its scheme. */
const NOT_OFFERED: Record<ProposalScheme, string> = {
	email: 'This server doesn’t support email sign-in'
};
const EXTERNAL_NOT_OFFERED = 'This server doesn’t support external sign-in';
const EXTERNAL_TOO_OLD = 'This server uses an older external sign-in that this app doesn’t support. Sign in another way, or ask the server’s admin to update it.';

/**
 * Said with a code refused on another connection than the one that proposed
 * it: a server from before an approval's `state` (§4.11.2) takes a short
 * code only on that one, though its link works anywhere.
 */
const CODE_ELSEWHERE_HINT = 'On some servers a code works only in the window that asked for it: use the link in the email, or send a new code.';

/** A refused code's error (`denied`, -32001) with `CODE_ELSEWHERE_HINT` after what the server said, and as its `hint`; any other error as it is. */
function refusedElsewhere(cause: unknown): unknown {
	if (!(cause instanceof Error) || (cause as RpcFailure).code !== -32001) return cause;
	const said = cause.message.trim();
	const message = said ? `${/[.!?…]$/.test(said) ? said : `${said}.`} ${CODE_ELSEWHERE_HINT}` : CODE_ELSEWHERE_HINT;
	return Object.assign(new Error(message, { cause }), { code: -32001, hint: CODE_ELSEWHERE_HINT });
}

/** An email sign-in proposal on a connection of its own (§4.11.1). */
interface SignInProposal {
	/** The connection that proposed it, or the one opened since for its code. */
	connection: SignInConnection;
	scheme: ProposalScheme;
	/** The server it was proposed to. */
	url: string;
	state: string;
	email?: string;
	proposed: boolean;
	/** Epoch milliseconds after which its code is given up (`PROPOSAL_MS`). */
	expires: number;
	/** A fresh connection for its code is being opened (`reopenProposal`). */
	reopening?: Promise<SignInConnection>;
	/** Its code goes on a connection opened since (`reopenProposal`), not the one that proposed it. */
	reopened?: boolean;
}

function signInCodeOf(proposal: SignInProposal): NonNullable<ClientSnapshot['signInCode']> {
	return { scheme: proposal.scheme, url: proposal.url, ...(proposal.email !== undefined ? { email: proposal.email } : {}) };
}

/** A passkey challenge the server issued (`begin`, §4.10). */
interface PasskeyChallenge {
	challengeId: string;
	options: JsonObject;
	publicKey: JsonObject;
}

/** What to tell someone who has to sign in first, from what the server signs in with (`auth`) and joins with (`signup`). */
function signInAdvice(auth: string[], signup: string[]): string {
	const joinByEmail = !auth.includes('email') && signup.includes('email');
	if (auth.includes('email')) return 'Sign in with your email from the connect screen.';
	if (auth.includes('external')) return 'Sign in on the server’s sign-in page from the connect screen.';
	if (auth.includes('webauthn')) return joinByEmail ? 'Sign in with a passkey, or join with your email, from the connect screen.' : 'Sign in with a passkey from the connect screen.';
	if (joinByEmail) return 'Join with your email from the connect screen.';
	return 'No supported authentication scheme';
}

/** Names an embed in a save (§4.8.2): by its `embed_id`, or by its value on a server that stores embeds as given. */
function embedKey(embed: JsonObject): string {
	return typeof embed.embed_id === 'string' ? embed.embed_id : canonicalJson(embed);
}

/**
 * The embed with a new `title`. Its `og.title`, when it showed the old name
 * (the server describes an upload by its title, §4.8.3), follows along for a
 * server that keeps embeds as given; one that hosts the file restores its own.
 */
function renamedEmbed(embed: JsonObject, title: string): JsonObject {
	const og = isJsonObject(embed.og) ? embed.og : undefined;
	const old = typeof embed.title === 'string' ? embed.title : og?.title;
	return { ...embed, title, ...(og && og.title !== undefined && og.title === old ? { og: { ...og, title } } : {}) };
}
