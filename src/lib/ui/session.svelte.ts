import type { ChatClient } from '$lib/protocol/client';
import type { ClientSnapshot, ConnectionStatus, RoomSnapshot } from '$lib/protocol/client-types';
import { canEdit, canManageRooms, canReact, capabilitiesOf, hasEditors } from '$lib/protocol/client-views';
import type { Identity, ServerParams } from '$lib/protocol/types';
import { connectionStateOf, isSessionReady, reconnectErrorOf } from './connection';

/** The last authenticated view, held while a reconnect rebuilds it, and kept on the device for the next visit (`session-cache.ts`). */
export type HeldSession = { rooms: RoomSnapshot[]; activeRoom?: string; you?: Identity; server?: ServerParams; threadDirectory?: ClientSnapshot['threadDirectory'] };

/** How long a reconnect may run quietly before the UI escalates and offers a manual retry. */
const RECONNECT_STALL_MS = 10_000;
/**
 * How long the way back from a dropped connection shows nothing at all: no "Reconnecting…" or "Checking for new
 * messages…" pill, no loading marks on the rooms. A reconnect that's done by then (most are) goes unseen.
 */
export const RECONNECT_QUIET_MS = 1_500;
/**
 * How long the connection has to be in doubt before the room header's line says something is under way: a check
 * of a socket that may have died while the page was away, or the way back from one that did. A live socket answers
 * well within it, even on a phone's network just woken, so a check that finds it alive shows nothing; nor does a
 * quick way back, as switching apps on a phone often brings. Past the reconnect's quiet moments (`RECONNECT_QUIET_MS`).
 */
export const CONNECTION_LINE_AFTER_MS = 2_000;
/**
 * How long the connection has to be in doubt before it's said in words outside the account bar (the start screen, and
 * to screen readers): "Connecting…" or "Reconnecting…".
 */
export const CONNECTION_WORDS_AFTER_MS = 5_000;

/** A live room with nothing to show yet: recovering, or not loaded on this connection. Not once loading failed. */
const showsNothingYet = (live: RoomSnapshot): boolean => live.timeline.order.length === 0 && !live.recoveryError && (!live.loaded || live.recovering);

export const blankSnapshot = (): ClientSnapshot => ({
	status: 'idle', authenticated: false, capabilities: capabilitiesOf(undefined), rooms: [], pending: [], typing: [], users: {}, recordedUsers: {}, userAliases: {}, uploads: {}, threadDirectory: {}, showReconnectDivider: false
});

/** The same values in the same order, item by item: the same list, though the client made it afresh. */
const sameItems = <T>(a: readonly T[] | undefined, b: readonly T[] | undefined, same: (x: T, y: T) => boolean = (x, y) => x === y): boolean =>
	a === b || Boolean(a && b && a.length === b.length && a.every((item, index) => same(item, b[index])));

/** The same keys holding the same values, as `same` compares them: the same record, though the client made it afresh. */
const sameEntries = <T>(a: Readonly<Record<string, T>> | undefined, b: Readonly<Record<string, T>> | undefined, same: (x: T, y: T) => boolean = (x, y) => x === y): boolean => {
	if (a === b) return true;
	if (!a || !b) return false;
	const keys = Object.keys(a);
	return keys.length === Object.keys(b).length && keys.every((key) => key in b && same(a[key], b[key]));
};

/** An object the client made afresh with the same fields holding the same values: a listing, a typing indicator, a wait. */
const sameFields = (a: object, b: object): boolean => sameEntries(a as Record<string, unknown>, b as Record<string, unknown>);

/** One listed room, as state of its own (`SnapshotParts.room`). */
class RoomPart {
	room = $state.raw<RoomSnapshot | undefined>();
	constructor(room: RoomSnapshot) {
		this.room = room;
	}
}

/**
 * The parts of the client's snapshot that the session's own views read, each as state of its own. Each snapshot is a
 * new object, and setting state marks everything that reads it, and everything below that however deep, to be
 * checked again, even where nothing comes out different: holding the snapshot whole, every message marked the rooms
 * pane, the open room, the server's capabilities and each message's controls with them. A part set to what it
 * already was (the same object, or a fresh copy of equal value: the capabilities, the sign-in methods, a list of the
 * same rooms) marks nothing.
 */
class SnapshotParts {
	status = $state.raw<ConnectionStatus>('idle');
	authenticated = $state.raw(false);
	you = $state.raw<ClientSnapshot['you']>();
	error = $state.raw<string | undefined>();
	server = $state.raw<ClientSnapshot['server']>();
	capabilities = $state.raw<ClientSnapshot['capabilities']>(capabilitiesOf(undefined));
	rooms = $state.raw<RoomSnapshot[]>([]);
	/** Whether any room is listed: what the views that only ask that read, rather than the rooms, which change with each message. */
	anyRooms = $state.raw(false);
	activeRoom = $state.raw<string | undefined>();
	roomsListed = $state.raw<boolean | undefined>();
	readOnly = $state.raw<boolean | undefined>();
	passkeySession = $state.raw<boolean | undefined>();
	signedInWith = $state.raw<ClientSnapshot['signedInWith']>();
	signInMethods = $state.raw<ClientSnapshot['signInMethods']>();
	signInNeeded = $state.raw<ClientSnapshot['signInNeeded']>();
	held = $state.raw<boolean | undefined>();
	disconnectedAt = $state.raw<number | undefined>();
	retryingSince = $state.raw<number | undefined>();
	checkingConnection = $state.raw<boolean | undefined>();
	authBusy = $state.raw<boolean | undefined>();
	showReconnectDivider = $state.raw(false);
	keptRestores = $state.raw(0);
	uploads = $state.raw<ClientSnapshot['uploads']>({});
	limits = $state.raw<ClientSnapshot['limits']>();
	typing = $state.raw<ClientSnapshot['typing']>([]);
	directory = $state.raw<ClientSnapshot['directory']>();
	threadDirectory = $state.raw<ClientSnapshot['threadDirectory']>({});
	/** Each room listed now, or before (then undefined), by id. Not state: only take() adds to it. */
	private byId = new Map<string, RoomPart>();

	/**
	 * The listed room with this id, read on its own: what reads it is marked when that room changes, not when any
	 * does. A room never listed yet is looked up in the rooms, so its reader is marked once it is.
	 */
	room(id: string): RoomSnapshot | undefined {
		const part = this.byId.get(id);
		return part ? part.room : this.rooms.find((room) => room.id === id);
	}

	take(next: ClientSnapshot): void {
		this.status = next.status;
		this.authenticated = next.authenticated;
		this.you = next.you;
		this.error = next.error;
		this.server = next.server;
		const capabilities = this.capabilities;
		// The same object while the server's frame is (`capabilitiesOf`); a new frame's is compared.
		if (next.capabilities !== capabilities && (Object.keys(next.capabilities) as (keyof typeof capabilities)[]).some((key) => next.capabilities[key] !== capabilities[key])) this.capabilities = next.capabilities;
		if (!sameItems(this.rooms, next.rooms)) {
			const listed = new Set<string>();
			for (const room of next.rooms) {
				// The first of an id, as `find` would have it.
				if (listed.has(room.id)) continue;
				listed.add(room.id);
				const part = this.byId.get(room.id);
				if (part) part.room = room;
				else this.byId.set(room.id, new RoomPart(room));
			}
			for (const [id, part] of this.byId) if (!listed.has(id)) part.room = undefined;
			this.rooms = next.rooms;
		}
		this.anyRooms = next.rooms.length > 0;
		this.activeRoom = next.activeRoom;
		this.roomsListed = next.roomsListed;
		this.readOnly = next.readOnly;
		this.passkeySession = next.passkeySession;
		this.signedInWith = next.signedInWith;
		if (!sameItems(this.signInMethods, next.signInMethods)) this.signInMethods = next.signInMethods;
		this.signInNeeded = next.signInNeeded;
		this.held = next.held;
		this.disconnectedAt = next.disconnectedAt;
		this.retryingSince = next.retryingSince;
		this.checkingConnection = next.checkingConnection;
		this.authBusy = next.authBusy;
		this.showReconnectDivider = next.showReconnectDivider;
		if (next.keptRestores !== undefined) this.keptRestores = next.keptRestores;
		// Each made afresh with every snapshot: kept while it says the same.
		if (!sameEntries(this.uploads, next.uploads, sameFields)) this.uploads = next.uploads;
		if (!sameEntries(this.limits, next.limits, sameFields)) this.limits = next.limits;
		if (!sameItems(this.typing, next.typing, sameFields)) this.typing = next.typing;
		if (!sameItems(this.directory, next.directory, sameFields)) this.directory = next.directory;
		if (!sameEntries(this.threadDirectory, next.threadDirectory, (a, b) => sameItems(a, b, sameFields))) this.threadDirectory = next.threadDirectory;
	}
}

/**
 * The page's view of the protocol client. The client rebuilds its rooms and
 * identity from each new connection, so while a reconnect is in flight (and
 * until the fresh rooms have arrived) this keeps showing the last authenticated
 * view instead of collapsing to an empty shell, and re-selects the room the
 * viewer was in once the reconnected server lists it again.
 */
export class SessionView {
	// Snapshots are immutable values from the client: raw state avoids proxying them and keeps identity comparisons honest.
	// Each is new, so whatever reads it is checked again with every one: the views here read its parts (`live`) instead.
	snapshot = $state.raw<ClientSnapshot>(blankSnapshot());
	private live = new SnapshotParts();
	/**
	 * Parts of the snapshot, each kept while it says the same (`SnapshotParts`): what reads one of these isn't checked
	 * again with every message, as what reads `snapshot` is.
	 */
	get error(): string | undefined {
		return this.live.error;
	}
	/** A sign-in is under way (a passkey's, or an approval's). */
	get authBusy(): boolean {
		return Boolean(this.live.authBusy);
	}
	get showReconnectDivider(): boolean {
		return this.live.showReconnectDivider;
	}
	/** Changes as the client brings in what this device kept (`ClientSnapshot.keptRestores`): `keptTimeline` has more then. */
	get keptRestores(): number {
		return this.live.keptRestores;
	}
	get uploads(): ClientSnapshot['uploads'] {
		return this.live.uploads;
	}
	get limits(): ClientSnapshot['limits'] {
		return this.live.limits;
	}
	get typing(): ClientSnapshot['typing'] {
		return this.live.typing;
	}
	get directory(): ClientSnapshot['directory'] {
		return this.live.directory;
	}
	get threadDirectory(): ClientSnapshot['threadDirectory'] {
		return this.live.threadDirectory;
	}
	/** True once a dropped connection has stayed down for RECONNECT_STALL_MS while someone could see it. */
	stalled = $state(false);
	/** True once the connection has been in doubt (`connectionInDoubt`) for CONNECTION_WORDS_AFTER_MS. */
	doubtLong = $state(false);
	/**
	 * The first RECONNECT_QUIET_MS of a reconnect's way back, from when it began trying where someone could see it
	 * (`retryingSince`): reconnecting, then catching up, show nothing yet.
	 */
	reconnectQuiet = $state(false);
	private held = $state.raw<HeldSession | undefined>();
	/** The held view came from this device (`prime`), not from this page's own session: it isn't worth keeping again. */
	private primed = $state(false);
	/** The open room whose threads aren't listed yet on this connection: its held copy stays up until they are. */
	private awaitingThreads = $state<string | undefined>();
	private pendingActiveRoom: string | undefined;
	private stallTimer: ReturnType<typeof setTimeout> | undefined;
	private wordsTimer: ReturnType<typeof setTimeout> | undefined;
	private wordsSince: number | undefined;
	private quietTimer: ReturnType<typeof setTimeout> | undefined;
	private quietSince: number | undefined;
	/** Try Again was pressed: the attempt it starts shows at once, with no quiet moment first. */
	private retryAsked = false;
	/** When the browser's network last came back (`setNetwork`): the way back counts from here, as from a drop. */
	private networkBackAt: number | undefined;
	/**
	 * When the connection came into doubt (`connectionInDoubt`), while the doubt lasts: a socket's check, and the
	 * reconnect that follows one gone unanswered, whose stall counts from here, so coming back to a dead socket says
	 * "Still trying" as soon as coming back to a closed one does. Over once ready again, while a hidden tab waits, or
	 * stopped.
	 */
	private doubtSince = $state<number | undefined>();
	/** When the connection came into doubt, while it lasts (`doubtSince`): one stalled check's pill from the next's. */
	get doubtStart(): number | undefined {
		return this.doubtSince;
	}
	/** The last ready snapshot of this session: what a reconnect keeps showing of how you're signed in. */
	private lastReady = $state.raw<ClientSnapshot | undefined>();

	readonly ready = $derived(isSessionReady(this.live));
	/** The server has listed the rooms on this connection: read on its own, unlike `snapshot`, which changes with each message. */
	readonly roomsListed = $derived(Boolean(this.live.roomsListed));
	readonly connection = $derived(connectionStateOf(this.live));
	readonly reconnectError = $derived(reconnectErrorOf(this.live));
	/**
	 * The browser says it has no network (`navigator.onLine`, `setNetwork`): reconnecting waits for it to come back
	 * (`Transport`), and nothing you could do would help meanwhile.
	 */
	networkOffline = $state(false);
	/**
	 * Not connected, and the browser has no network: the page shows what it has, and says it's offline rather than
	 * that it's reconnecting. Not for a client stopped (`offline` status: a Disconnect) or a session signed out.
	 */
	readonly offline = $derived(this.networkOffline && this.connection !== 'connected' && this.live.status !== 'offline' && !this.live.held);
	/** A reconnect that has stalled past the quiet window, or one the server refused. Offline, nothing needs you: it waits for the network. */
	readonly reconnectNeedsAttention = $derived(!this.networkOffline && ((this.connection === 'reconnecting' && (this.stalled || Boolean(this.reconnectError))) || (this.stalled && Boolean(this.live.checkingConnection))));
	/**
	 * The session is still coming up: its rooms aren't listed yet, and nothing has gone wrong (offline, a refused
	 * sign-in, a stalled reconnect). The page shows placeholders then, not "Not signed in" or "No rooms yet".
	 */
	readonly starting = $derived(!this.live.roomsListed && this.live.status !== 'offline' && !this.live.signInNeeded && !this.reconnectNeedsAttention && !this.reconnectError);
	// `held` is read last: hold() replaces it with each snapshot, and a ready session with its rooms listed, which
	// doesn't depend on it then, isn't marked to be checked again (with everything that reads the rooms) each time.
	private readonly holding = $derived((!this.ready || !this.live.anyRooms) && this.live.status !== 'offline' && Boolean(this.held));
	readonly rooms = $derived(this.live.anyRooms ? this.live.rooms : this.holding ? this.held!.rooms : []);
	readonly activeRoomId = $derived(this.live.anyRooms ? this.live.activeRoom : this.holding ? this.held!.activeRoom : undefined);
	readonly you = $derived(this.live.you ?? (this.holding ? this.held!.you : undefined));
	readonly server = $derived(this.live.server ?? (this.holding ? this.held!.server : undefined));
	/** The whole view is the held one: the rooms aren't listed again yet. */
	readonly showingHeld = $derived(this.holding && !this.live.anyRooms);
	/**
	 * Disconnected while the page is hidden: the client waits for it to be shown before connecting again, and nobody
	 * is watching, so nothing says a reconnect is under way.
	 */
	readonly waitingToReconnect = $derived(this.live.disconnectedAt !== undefined && this.live.retryingSince === undefined);
	/**
	 * The connection is in doubt where you can see it: the socket being checked after the page came back, or the
	 * network did, open as far as the browser knows but maybe dead (`ClientSnapshot.checkingConnection`),
	 * or reconnecting, other than while a hidden tab waits; or connecting with the view from before up (`showingHeld`,
	 * after a reload), which looks as if it were there. One value, so what reads it isn't checked again as the parts
	 * change, nor with each message.
	 */
	readonly connectionInDoubt = $derived(Boolean(this.live.checkingConnection) || (this.connection === 'reconnecting' && !this.waitingToReconnect) || (this.connection === 'connecting' && this.showingHeld));
	/**
	 * The connection's state in words, once it has been in doubt for CONNECTION_WORDS_AFTER_MS, for the start screen
	 * and screen readers: "Reconnecting…", or "Connecting…" while a socket is checked or a first connection comes up.
	 * None offline, whose own pill and account bar say so.
	 */
	readonly connectionWords = $derived(!this.doubtLong || this.offline ? undefined : this.connection === 'reconnecting' ? 'Reconnecting…' : 'Connecting…');
	/**
	 * Not connected, and coming back as whoever is signed in: what you send waits for the connection, queued above the
	 * composer. Not signed out, nor stopped (a Disconnect), nor before anyone has signed in.
	 */
	readonly away = $derived(!this.ready && this.you !== undefined && this.live.status !== 'offline' && !this.live.held && !this.live.signInNeeded);
	/** `offline`, as the page says it: not for a reconnect's first moments, nor while a hidden tab waits. */
	readonly offlineShown = $derived(this.offline && !this.reconnectQuiet && !this.waitingToReconnect);
	/**
	 * Not connected for more than a moment: offline, or a way back past its first moments, however the network says it
	 * is (a bad connection looks online to the browser). The page reads what this device holds then, rather than
	 * waiting on the server: a room or thread shows the history kept of it, and nothing sits loading.
	 */
	// The connection first: connected or still coming up, nothing else is read, so the page doesn't recheck it as they change.
	readonly readingLocally = $derived(this.offline || (this.connection === 'reconnecting' && !this.reconnectQuiet && !this.waitingToReconnect && this.away));
	/**
	 * A reconnect from a ready session, short of being signed out: the page keeps everything as it was meanwhile,
	 * however long it takes, stalled or refused, as it does offline. Who you are, and how you signed in, don't change
	 * with how the way back is going.
	 */
	readonly reconnectingKept = $derived(this.connection === 'reconnecting' && !this.live.held && this.lastReady !== undefined);
	/**
	 * Ready, or reconnecting as before: controls that come and go with the session (a room's +, the member list's
	 * sections) stay as they were, rather than blinking out and back with a drop, short or long.
	 * Anything they ask for waits for the connection, as requests do (`ready` says whether it is there now).
	 */
	readonly steady = $derived(this.ready || this.reconnectingKept);
	/**
	 * The server answers now, or is expected back in a moment (a reconnect not yet read locally): what needs its
	 * answer there and then (creating a room, joining, leaving, editing a description) can be asked, and waits that
	 * moment. Otherwise it says when it can be, rather than hanging until the request gives up.
	 */
	readonly reachable = $derived(this.ready || (this.reconnectingKept && !this.readingLocally));
	/** The server's capabilities, kept from before through a reconnect until the new connection says otherwise. */
	readonly capabilities = $derived(this.live.server || !this.holding ? this.live.capabilities : capabilitiesOf(this.server));
	/** Signed in to an account (passkey, email, token), kept through a reconnect. */
	readonly passkeySession = $derived(this.live.passkeySession || (this.reconnectingKept && Boolean(this.lastReady?.passkeySession)));
	/** How this account signs in, as `ClientSnapshot.signInMethods`, kept through a reconnect. */
	readonly signInMethods = $derived(this.live.signInMethods ?? (this.reconnectingKept ? this.lastReady?.signInMethods : undefined));
	/** How this session signed in, as `ClientSnapshot.signedInWith`, kept through a reconnect. */
	readonly signedInWith = $derived(this.live.signedInWith ?? (this.reconnectingKept ? this.lastReady?.signedInWith : undefined));
	/**
	 * A freshly listed room starts empty while history recovers; its held copy
	 * stays on screen until the recovered timeline replaces it.
	 */
	private readonly standIn = $derived.by(() => {
		const live = this.room(this.activeRoomId);
		// Only a room with nothing to show yet, or waiting for its threads, has a stand-in: the held view isn't read
		// otherwise, so replacing it (each snapshot) doesn't mark the open room, and all that reads it, to check again.
		if (!live || (!showsNothingYet(live) && this.awaitingThreads !== live.id)) return undefined;
		const copy = this.held?.rooms.find((room) => room.id === live.id);
		if (!copy || live === copy) return undefined;
		return this.heldCopy(live) ?? (this.awaitingThreads === live.id ? copy : undefined);
	});

	/**
	 * The copy held from before of a live room with nothing to show yet: one
	 * recovering, or a thread (or a room open without joining) not loaded on
	 * this connection. The pane shows it in the live room's place until the
	 * history arrives, as it does the open room's. Not once loading failed.
	 */
	heldCopy(live: RoomSnapshot | undefined): RoomSnapshot | undefined {
		if (!live || !showsNothingYet(live)) return undefined;
		const copy = this.held?.rooms.find((room) => room.id === live.id);
		return copy && copy !== live ? copy : undefined;
	}
	// The open room on its own (`room`), not found in the rooms: a message in another room doesn't mark it, and all
	// that reads it (the timeline, the composer, the member list), to be checked again.
	readonly activeRoom = $derived(this.standIn ?? this.room(this.activeRoomId));

	/**
	 * The room with this id in `rooms`, read on its own: a view of one room (a row in the rooms list) is checked
	 * again when that room changes, rather than with every change to any of them, as it would reading `rooms`.
	 */
	room(id: string | undefined): RoomSnapshot | undefined {
		if (id === undefined) return undefined;
		return this.live.anyRooms ? this.live.room(id) : this.rooms.find((room) => room.id === id);
	}
	/** The open room on screen is a copy held from before, while the live one catches up: a reconnect, or a reload. */
	readonly activeRoomHeld = $derived(Boolean(this.standIn) || (this.showingHeld && this.activeRoomId !== undefined));
	/**
	 * Where the open room's thread cards come from: the held view while its copy is on screen, so its messages
	 * and their cards change over together, else the live rooms and the room's thread listing.
	 */
	threadSource(roomId: string | undefined): { rooms: RoomSnapshot[]; directory: ClientSnapshot['threadDirectory'][string] | undefined } {
		if (roomId !== undefined && this.activeRoomHeld && this.held) return { rooms: this.held.rooms, directory: this.held.threadDirectory?.[roomId] };
		return { rooms: this.rooms.map((room) => this.currentCopy(room) ?? room), directory: roomId !== undefined ? this.live.threadDirectory[roomId] : undefined };
	}

	/**
	 * A thread not loaded on this connection, with the messages its held copy
	 * had, while nothing has happened in it since (the same head): its card
	 * keeps its faces and newest reply instead of losing them once the live
	 * rooms take over, and is still true. Anything newer, and it shows as the
	 * live one does until it is opened.
	 */
	private currentCopy(live: RoomSnapshot): RoomSnapshot | undefined {
		if (live.parentRoomId === undefined || live.loaded || live.latestLogId === undefined) return undefined;
		const copy = this.heldCopy(live);
		return copy && copy.latestLogId === live.latestLogId ? { ...live, timeline: copy.timeline } : undefined;
	}

	/** The open room's threads aren't listed yet on this connection (or are, with undefined). */
	awaitThreads(roomId: string | undefined): void {
		if (this.awaitingThreads === roomId) return;
		this.awaitingThreads = roomId;
		if (roomId === undefined) this.hold(this.snapshot);
	}

	/**
	 * Holds `next` as the view to show through the next reconnect (and to keep on the device): a ready session
	 * whose rooms all have something to show. Not while the open room waits for its threads: its held copy is
	 * still on screen, and replacing it would show the room's messages without their cards.
	 */
	private hold(next: ClientSnapshot): void {
		if (!isSessionReady(next) || next.disconnectedAt !== undefined || next.rooms.length === 0 || this.awaitingThreads !== undefined) return;
		if (next.rooms.some((room) => room.recovering && room.timeline.order.length === 0)) return;
		// Threads (and rooms open without joining) load only when opened: until one is, its held copy stays, to
		// stand in when it opens, and to keep on the device, rather than an empty room in its place.
		const rooms = next.rooms.map((room) => {
			const copy = this.heldCopy(room);
			return copy?.timeline.order.length ? copy : room;
		});
		this.held = { rooms, activeRoom: next.activeRoom, you: next.you, server: next.server, threadDirectory: next.threadDirectory };
		this.primed = false;
	}

	/** Edit, move, and delete (capability `edit`). */
	readonly canEdit = $derived(canEdit(this.server));
	/** Share a message's text with the users it mentions, and save the text others share (`ext:editors`). */
	readonly editors = $derived(hasEditors(this.server));
	/** Create and update rooms and threads (capability `rooms`). */
	readonly canManageRooms = $derived(canManageRooms(this.server));
	/**
	 * You only read (`ext:permissions` with `write: false`): no composer, reactions, joins, or new threads. Kept through
	 * any reconnect from a ready session short of being signed out, quiet or not: a slow way back changes nothing you
	 * may do, and the composer, which takes typing however the connection is, mustn't show meanwhile.
	 */
	readonly readOnly = $derived(Boolean(this.live.readOnly) || (this.connection === 'reconnecting' && !this.live.held && Boolean(this.lastReady?.readOnly)));
	/** Reaction chips and the React action (capability `reactions`). */
	readonly canReact = $derived(canReact(this.server));

	/**
	 * The held view to keep on this device for the next visit: one this page's session made, not one it was
	 * primed with.
	 */
	readonly keepable = $derived(this.primed ? undefined : this.held);

	/**
	 * Shows a view kept on this device (`session-cache.ts`) while the session comes up, as a reconnect shows the
	 * one it held: the rooms and messages from before, then each live room in its place once it has recovered.
	 * Its open room opens again when the server lists it. Too late once the session is ready.
	 */
	prime(view: HeldSession): void {
		if (isSessionReady(this.snapshot) || this.held) return;
		this.held = view;
		this.primed = true;
		this.pendingActiveRoom = view.activeRoom;
	}

	/** Takes the client's next snapshot and keeps the held view in step with it. */
	apply(next: ClientSnapshot, client: ChatClient): void {
		const wasReady = isSessionReady(this.snapshot) && this.snapshot.rooms.length > 0;
		this.snapshot = next;
		this.live.take(next);
		// A view held for someone else (kept on this device for the account that was signed in) isn't this one's.
		if (this.held?.you && next.you && this.held.you.user_id !== next.you.user_id) this.forget();
		// The server's own frame replaces the kept view's: what it says holds through a drop before the session is ready.
		if (this.primed && this.held && next.server && this.held.server !== next.server) this.held = { ...this.held, server: next.server };
		// Kept only through a drop (`disconnectedAt`): a restart, a sign-out or a sign-in elsewhere starts over.
		if (isSessionReady(next)) this.lastReady = next;
		else if (next.disconnectedAt === undefined || next.status === 'offline' || next.held || (this.lastReady?.you && next.you && this.lastReady.you.user_id !== next.you.user_id)) this.lastReady = undefined;
		if (next.status === 'offline' || (wasReady && isSessionReady(next) && next.rooms.length === 0)) {
			// Offline, or a ready session that left its last room: nothing is being rebuilt.
			this.held = undefined;
		} else {
			this.hold(next);
		}
		if (next.disconnectedAt !== undefined && this.held) this.pendingActiveRoom = this.held.activeRoom;
		const target = this.pendingActiveRoom;
		if (target && isSessionReady(next) && next.rooms.some((room) => room.id === target)) {
			this.pendingActiveRoom = undefined;
			if (next.activeRoom !== target) client.selectRoom(target);
		}
		// Until then, the room on screen catches up first: its history goes before the other rooms'.
		client.awaitRoom(this.pendingActiveRoom);
		if (this.connectionInDoubt) this.doubtSince ??= Date.now();
		else if (isSessionReady(next) || (next.disconnectedAt !== undefined && next.retryingSince === undefined) || next.status === 'offline') this.doubtSince = undefined;
		this.trackStall(next);
		this.trackWords();
		this.trackQuiet(next);
	}

	/** Selects a room, remembering it for the reconnect if the server is currently away. */
	chooseRoom(client: ChatClient, roomId: string): void {
		client.selectRoom(roomId);
		if (this.holding && this.held) this.held = { ...this.held, activeRoom: roomId };
		this.pendingActiveRoom = this.holding ? roomId : undefined;
		client.awaitRoom(this.pendingActiveRoom);
	}

	/** Drops the held view: the next connection is a different session (a new server, or a sign-out). */
	forget(): void {
		this.held = undefined;
		this.lastReady = undefined;
		this.primed = false;
		this.pendingActiveRoom = undefined;
	}

	/**
	 * The browser's network went (`offline`) or came back. Back, the way there starts over as a reconnect's does: its
	 * first moments quiet, and "Still trying" only once it has taken as long from here, not from when the network went.
	 */
	setNetwork(offline: boolean): void {
		if (this.networkOffline === offline) return;
		this.networkOffline = offline;
		if (offline || isSessionReady(this.snapshot)) return;
		this.networkBackAt = Date.now();
		this.trackStall(this.snapshot);
		this.trackQuiet(this.snapshot);
		this.trackWords();
	}

	retryNow(client: ChatClient): void {
		this.stalled = false;
		this.retryAsked = true;
		// The attempt it starts is a fresh doubt: its stall counts from here, not from the check or drop before it.
		this.doubtSince = undefined;
		client.retryNow();
		// The client answers at once; one that started nothing (a `retry_after` still running) leaves no flag behind.
		this.retryAsked = false;
	}

	dispose(): void {
		if (this.stallTimer) clearTimeout(this.stallTimer);
		if (this.wordsTimer) clearTimeout(this.wordsTimer);
		if (this.quietTimer) clearTimeout(this.quietTimer);
	}

	/** A new run of reconnecting where someone can see it starts RECONNECT_QUIET_MS of quiet; it runs out on its own. */
	private trackQuiet(next: ClientSnapshot): void {
		// A run that ended (back, or waiting hidden) is done with: the next starts its own quiet, even at the same time.
		if (next.retryingSince === undefined) {
			this.quietSince = undefined;
			return;
		}
		// The network back during it starts its quiet over, from then (`setNetwork`).
		const since = Math.max(next.retryingSince, this.networkBackAt ?? 0);
		if (since === this.quietSince) return;
		this.quietSince = since;
		if (this.quietTimer) clearTimeout(this.quietTimer);
		const remaining = this.retryAsked ? 0 : RECONNECT_QUIET_MS - (Date.now() - since);
		this.reconnectQuiet = remaining > 0;
		this.quietTimer = remaining > 0 ? setTimeout(() => {
			this.quietTimer = undefined;
			this.reconnectQuiet = false;
		}, remaining) : undefined;
	}

	/** CONNECTION_WORDS_AFTER_MS from when the doubt began (or the network came back during it): `doubtLong`. */
	private trackWords(): void {
		const since = this.doubtSince === undefined || !this.connectionInDoubt ? undefined : Math.max(this.doubtSince, this.networkBackAt ?? 0);
		if (since === this.wordsSince) return;
		this.wordsSince = since;
		if (this.wordsTimer) clearTimeout(this.wordsTimer);
		this.wordsTimer = undefined;
		const remaining = since === undefined ? 0 : CONNECTION_WORDS_AFTER_MS - (Date.now() - since);
		this.doubtLong = since !== undefined && remaining <= 0;
		if (since !== undefined && remaining > 0) this.wordsTimer = setTimeout(() => {
			this.wordsTimer = undefined;
			this.doubtLong = true;
		}, remaining);
	}

	private trackStall(next: ClientSnapshot): void {
		if (this.stallTimer) clearTimeout(this.stallTimer);
		this.stallTimer = undefined;
		// Counted from when the reconnect began trying where someone could see it: not the time a hidden tab waited.
		// Where a check of the socket gone unanswered began it, from that check (`doubtSince`): its wait counts too.
		// A check that waits longer than the stall (`PROBE_PATIENT_MS`) stalls while it still waits, from its start.
		// Counted from the network coming back, where it has since this run began: offline, no try could have stalled.
		const checking = Boolean(next.checkingConnection);
		const start = checking ? this.doubtSince : next.retryingSince === undefined ? undefined : Math.min(next.retryingSince, this.doubtSince ?? Infinity);
		const since = start === undefined ? undefined : Math.max(start, this.networkBackAt ?? 0);
		if (since === undefined || (isSessionReady(next) && !checking)) {
			this.stalled = false;
			return;
		}
		const remaining = RECONNECT_STALL_MS - (Date.now() - since);
		this.stalled = remaining <= 0;
		if (this.stalled) return;
		this.stallTimer = setTimeout(() => (this.stalled = true), remaining);
	}
}
