/** Pure helpers over client snapshots, capabilities, and server URLs. */
import { parseOrigins, safeAvatar, serverOrigin } from './embeds';
import { isLoopback } from './external';
import { cleanPlainText, withoutBidiOverrides } from './plain-text';
import { timelineEvents, type MembershipRecord } from './reducer';
import { isJsonObject, isString } from './types';
import type {
	JsonObject,
	Capability,
	Identity,
	MessageRecord,
	ServerParams
} from './types';
import type { Capabilities, ClientSnapshot, PushStatus, RoomSnapshot } from './client-types';

const CAPABILITIES: Capability[] = ['history', 'edit', 'rooms', 'reactions', 'activity', 'embed:upload', 'embed:append', 'embed:terminal', 'command', 'status', 'ext', 'ext:settings', 'ext:limits', 'ext:media', 'ext:permissions', 'ext:bio', 'ext:archive', 'ext:editors', 'ext:command_list', 'ext:remote'];

/**
 * A `server` frame's params as this client keeps them (§3.1), or undefined
 * for one it can't use: no `apron` version, or no sign-in scheme in `auth`.
 * The client reads its own connection's greeting with this, and so does the
 * connect screen, which looks a server's greeting up before signing in.
 */
export function parseServerParams(params: JsonObject | undefined): ServerParams | undefined {
	if (!params || typeof params.apron !== 'number' || !Array.isArray(params.auth)) return undefined;
	const auth = params.auth.filter(isString);
	if (!auth.length) return undefined;
	const labels = parseLabels(params.labels);
	return {
		apron: params.apron,
		...(typeof params.agent === 'string' ? { agent: params.agent } : {}),
		capabilities: Array.isArray(params.capabilities) ? params.capabilities.filter(isString) : [],
		auth,
		...(Array.isArray(params.signup) ? { signup: params.signup.filter(isString) } : {}),
		...(typeof params.welcome === 'string' && params.welcome.trim() ? { welcome: params.welcome } : {}),
		...(labels ? { labels } : {}),
		// How it shows itself (§3.1): never what it is known by, its address (§1).
		...(typeof params.title === 'string' ? { title: params.title } : {}),
		...(typeof params.description === 'string' ? { description: params.description } : {}),
		...(typeof params.avatar === 'string' ? { avatar: params.avatar } : {}),
		...(isJsonObject(params.ext) ? { ext: params.ext } : {}),
		...(isJsonObject(params.push) ? { push: params.push } : {}),
		...(Array.isArray(params.status) ? { status: params.status.filter(isString) } : {}),
		...(typeof params.ping === 'number' && Number.isFinite(params.ping) && params.ping > 0 ? { ping: params.ping } : {})
	};
}

/** The longest label a server may give a scheme (§3.2), in characters (code points, so an emoji is one). */
export const MAX_LABEL_CHARS = 64;

/**
 * A `server` frame's `labels` (§3.2) as this client shows them: each a
 * string, as plain text on one line (`cleanPlainText`, line breaks as
 * spaces), cut to `MAX_LABEL_CHARS`. A value that isn't a string, or is
 * empty once cleaned, is dropped, and so is `labels` when it isn't an object
 * or none is left. Keys are kept as sent, for any scheme, known or not; the
 * object has no prototype, so a key such as `__proto__` is only a key.
 */
export function parseLabels(value: unknown): Record<string, string> | undefined {
	if (!isJsonObject(value)) return undefined;
	const labels: Record<string, string> = Object.create(null);
	let any = false;
	for (const [scheme, label] of Object.entries(value)) {
		if (typeof label !== 'string') continue;
		const clean = cleanPlainText(label.replace(/\s+/g, ' '), MAX_LABEL_CHARS);
		if (!clean) continue;
		labels[scheme] = clean;
		any = true;
	}
	return any ? labels : undefined;
}

/**
 * How to render a user (§3.3): field by field, the kept object for its
 * `user_id` (following a retired ID to the identity that replaced it), and
 * the recorded object the frame carries (`from`, a membership's `user`) only
 * for fields the kept object lacks, so a field cleared there (kept as its
 * empty value) stays cleared. Renderers treat an empty field as none, and an
 * empty or unknown name as the `user_id`. Returns the kept object itself
 * when it has every field the recorded one has.
 */
export function userIn(snapshot: Pick<ClientSnapshot, 'users' | 'userAliases'>, recorded: Identity): Identity {
	const id = snapshot.userAliases[recorded.user_id] ?? recorded.user_id;
	const kept = snapshot.users[id] ?? snapshot.users[recorded.user_id];
	if (!kept) return recorded;
	const missing = Object.keys(recorded).filter((key) => key !== 'user_id' && !Object.hasOwn(kept, key) && recorded[key] !== undefined && recorded[key] !== null);
	if (!missing.length) return kept;
	const merged: JsonObject = Object.create(null);
	for (const key of missing) merged[key] = recorded[key];
	return Object.assign(merged, kept) as Identity;
}

/** Messages of a room in timeline order. */
export function timelineMessages(room: RoomSnapshot | undefined): MessageRecord[] {
	return room ? timelineEvents(room.timeline) : [];
}

/** Finds a message in any visible room's published timeline (for example a cross-room reply target). */
export function findMessage(rooms: readonly RoomSnapshot[], messageId: string): MessageRecord | undefined {
	for (const room of rooms) {
		const message = room.timeline.events[messageId];
		if (message) return message;
	}
	return undefined;
}

/** Rooms without a parent, in listing order. */
export function topLevelRooms(rooms: readonly RoomSnapshot[]): RoomSnapshot[] {
	return rooms.filter((room) => room.parentRoomId === undefined);
}

/**
 * Whether two snapshots of a room say the same: every field the same value, `renames`, `members` and `formerMembers` (made afresh
 * each time, or not) item by item.
 */
export function sameRoomSnapshot(a: RoomSnapshot, b: RoomSnapshot): boolean {
	const keys = Object.keys(a) as (keyof RoomSnapshot)[];
	if (keys.length !== Object.keys(b).length) return false;
	// A loop rather than `every`: asked of each room with every snapshot, a call per field adds up (perf budget).
	for (const key of keys) {
		if (a[key] === b[key]) continue;
		if (key === 'renames' && sameItems(a.renames, b.renames, (x, y) => x.log_id === y.log_id && x.title === y.title && x.previous === y.previous)) continue;
		if (key === 'members' && sameItems(a.members, b.members, (x, y) => x === y)) continue;
		if (key === 'formerMembers' && sameItems(a.formerMembers, b.formerMembers, (x, y) => x === y || (x.user_id === y.user_id && x.name === y.name))) continue;
		if (key === 'readers' && sameItems(a.readers, b.readers, (x, y) => x.user_id === y.user_id && x.message_id === y.message_id)) continue;
		return false;
	}
	return true;
}

function sameItems<T>(a: readonly T[] | undefined, b: readonly T[] | undefined, same: (x: T, y: T) => boolean): boolean {
	return Boolean(a && b && a.length === b.length && a.every((item, index) => same(item, b[index])));
}

/** Direct children (threads) of a room, in listing order. */
export function childRooms(rooms: readonly RoomSnapshot[], parentRoomId: string): RoomSnapshot[] {
	return rooms.filter((room) => room.parentRoomId === parentRoomId);
}

/** Whether a `server` frame advertises a capability (§4). Capabilities gate UI, not authorization. */
function hasCapability(server: ServerParams | undefined, cap: Capability): boolean {
	return server?.capabilities?.includes(cap) === true;
}

/** Each `server` frame's capabilities, worked out once: the client's snapshot asks again with every message, of the same frame. */
const capabilitiesByServer = new WeakMap<ServerParams, Capabilities>();

export function capabilitiesOf(server: ServerParams | undefined): Capabilities {
	const known = server && capabilitiesByServer.get(server);
	if (known) return known;
	const capabilities = Object.fromEntries(CAPABILITIES.map((cap) => [cap, hasCapability(server, cap)])) as Capabilities;
	if (server) capabilitiesByServer.set(server, capabilities);
	return capabilities;
}

/** Edit, move, and delete controls (capability `edit`). */
export const canEdit = (server: ServerParams | undefined) => hasCapability(server, 'edit');
/** Sharing a message's text with the users it mentions (extension `ext:editors`). */
export const hasEditors = (server: ServerParams | undefined) => hasCapability(server, 'ext:editors');
/** Room and thread creation and room updates (capability `rooms`). */
export const canManageRooms = (server: ServerParams | undefined) => hasCapability(server, 'rooms');
/** Reaction controls (capability `reactions`). */
export const canReact = (server: ServerParams | undefined) => hasCapability(server, 'reactions');
/** History recovery and paging (capability `history`). */
export const hasHistory = (server: ServerParams | undefined) => hasCapability(server, 'history');

/**
 * The server's settings (extension `ext:settings`, `server.ext.settings`):
 * `read_cursors` is `true` unless the server says `false`, also without the
 * extension; `read_receipts` is `'private'` only where the server says so
 * (members of a private room see each other's read cursors), else `false`;
 * `private_rooms` only as a count. A value of the wrong type takes its
 * default.
 */
export function serverSettings(server: ServerParams | undefined): { read_cursors: boolean; read_receipts: 'private' | false; private_rooms?: number } {
	const ext = hasCapability(server, 'ext:settings') ? server?.ext : undefined;
	const settings = isJsonObject(ext) && isJsonObject(ext.settings) ? ext.settings : {};
	// The most private rooms one user may be a member of. Absent (or not a count) states no limit.
	const limit = settings.private_rooms;
	return {
		read_cursors: settings.read_cursors !== false,
		read_receipts: settings.read_receipts === 'private' ? 'private' : false,
		...(typeof limit === 'number' && Number.isInteger(limit) && limit >= 0 ? { private_rooms: limit } : {})
	};
}

/**
 * What an archive's server says of it (`ext:archive`, ARCHIVE.md §4.1): the server it was saved from and when.
 * Undefined from any other server.
 */
export function serverArchive(server: ServerParams | undefined): { server?: string; exportedAt?: string } | undefined {
	const ext = hasCapability(server, 'ext:archive') ? server?.ext : undefined;
	if (!isJsonObject(ext) || !isJsonObject(ext.archive)) return undefined;
	const { server: from, exported_at: at } = ext.archive;
	return { ...(typeof from === 'string' ? { server: from } : {}), ...(typeof at === 'string' ? { exportedAt: at } : {}) };
}

/** What a room says of who is in it: `members`, which a server may cut short, and `memberCount`, how many there are (§4.2.1). */
type Membership = { members?: readonly Identity[]; memberCount?: number };

/** How many have joined a room: the server's count, which stands where its list of members is cut short. Undefined while neither is known. */
export function memberTotal(room: Membership): number | undefined {
	if (room.memberCount === undefined) return room.members?.length;
	return Math.max(room.memberCount, room.members?.length ?? 0);
}

/** The server listed only some of a room's members (§4.2.1): anyone not among them could be one too. */
export function hasUnlisted(room: Membership): boolean {
	return room.members !== undefined && memberTotal(room)! > room.members.length;
}

const NOBODY: ReadonlySet<string> = new Set();

/** Who is known to have left a room, by `user_id`, from their newest membership record (§4.2.2): for a room whose list doesn't settle it. */
export function leftOf(memberships: readonly MembershipRecord[] | undefined): ReadonlySet<string> {
	if (!memberships?.length) return NOBODY;
	const left = new Set<string>();
	for (const record of memberships) for (const { user, joined } of record.entries) {
		if (joined) left.delete(user.user_id);
		else left.add(user.user_id);
	}
	return left;
}

/** What an untitled private room is called while its other members aren't known (§4.2.4: its `room_id` is no name, §2.4). */
export const PRIVATE_ROOM = 'Private room';

/**
 * The title of an untitled top-level private room (§4.2.4), from its members
 * other than you: their names, sorted and joined with ", ", or "You" when no
 * one else is left. The one naming rule for it, so the sidebar, the header,
 * the page title, notifications and the composer all agree.
 */
export function peopleTitle(names: readonly string[]): string {
	if (!names.length) return 'You';
	// Shown, so without bidi embeddings and overrides (§3.5.2).
	return names.map(withoutBidiOverrides).sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }) || a.localeCompare(b)).join(', ');
}

/** What the client offers the signed-in user (`ext:permissions`, `you.ext.permissions`). */
export interface Permissions {
	/** May send the requests of `ext:limits`' `write` row: post, react, join, leave, and change rooms. */
	write: boolean;
	/** Offer adding other users to any room (`room_join` with a `user_id`); without it, only to the private rooms they are a member of. */
	add_members: boolean;
	/** May move other users' messages; without it, only their own. */
	move_any: boolean;
}

/** The extension's defaults, for each key that is absent. */
const DEFAULT_PERMISSIONS: Permissions = { write: true, add_members: false, move_any: false };

/**
 * Without the extension: what PROTOCOL.md allows. Any member may ask to add
 * others to any room (§4.2.2), and the server answers `denied` or
 * `unsupported` where it doesn't let them; moves stay with your own
 * messages.
 */
const CORE_PERMISSIONS: Permissions = { write: true, add_members: true, move_any: false };

/**
 * What the signed-in user may do that the core leaves to the server
 * (extension `ext:permissions`, `you.ext.permissions`), read from `you`
 * only. Each key that is absent or not a boolean takes its default (`write`
 * on, the rest off); so does every key when `permissions` isn't an object.
 * Without the extension the client offers what PROTOCOL.md allows instead
 * (CORE_PERMISSIONS), and handles the server's refusals.
 */
export function yourPermissions(server: ServerParams | undefined, you: Identity | undefined): Permissions {
	if (!hasCapability(server, 'ext:permissions')) return { ...CORE_PERMISSIONS };
	const ext = you?.ext;
	const granted = isJsonObject(ext) && isJsonObject(ext.permissions) ? ext.permissions : {};
	const flag = (key: keyof Permissions) => (typeof granted[key] === 'boolean' ? (granted[key] as boolean) : DEFAULT_PERMISSIONS[key]);
	return { write: flag('write'), add_members: flag('add_members'), move_any: flag('move_any') };
}

/** The longest bio (extension `ext:bio`), in characters (code points). */
export const MAX_BIO_CHARS = 250;

/** Whether the server keeps a bio (extension `ext:bio`): it advertises `ext:bio`, or `ext`, which keeps any key. */
export const keepsBio = (server: ServerParams | undefined) => hasCapability(server, 'ext:bio') || hasCapability(server, 'ext');

/** A bio (extension `ext:bio`) as clients send and show it: cleaned plain text (cleanPlainText), at most MAX_BIO_CHARS. */
export const cleanBio = (text: string) => cleanPlainText(text, MAX_BIO_CHARS);

/**
 * A user's bio (extension `ext:bio`, `ext.bio`), cleaned (cleanBio).
 * Undefined without one, or for a value that isn't a string, or that is
 * blank, as a cleared one (`""`) is.
 */
export function bioOf(user: Identity | undefined): string | undefined {
	const bio = isJsonObject(user?.ext) ? user.ext.bio : undefined;
	return typeof bio === 'string' ? cleanBio(bio) || undefined : undefined;
}

/** Whether the server shows other servers' users as its own (draft extension `ext:remote`, trusted federation). */
export const hasRemote = (server: ServerParams | undefined) => hasCapability(server, 'ext:remote');

/**
 * The ports that an address of a scheme has when it names none: `URL` drops them only for the schemes it knows (`ws`,
 * `wss`, `http`, `https`), so IRC's, whose networks `ext:remote` bridges, are here too.
 */
const DEFAULT_PORTS: Readonly<Record<string, string>> = { 'irc:': '6667', 'ircs:': '6697' };

/**
 * The host of a server's or a network's address (draft extension `ext:remote`): an Apron server's `wss://a.example/ws`,
 * or a bridged network's URI, such as `ircs://irc.libera.chat:6697` or `https://slack.com`. With its port, unless the
 * port is its scheme's own ("irc.libera.chat"). Undefined for anything without a host, such as `mailto:` or a word.
 */
export function addressHost(address: unknown): string | undefined {
	if (typeof address !== 'string') return undefined;
	let url: URL;
	try {
		url = new URL(address);
	} catch {
		return undefined;
	}
	if (!url.hostname) return undefined;
	const host = url.port && DEFAULT_PORTS[url.protocol] !== url.port ? url.host : url.hostname;
	return withoutBidiOverrides(host) || undefined;
}

/**
 * Where a user comes from (draft extension `ext:remote`, `ext.remote`): the host of `remote.server`, the server or
 * network they are a user of, however many servers they came through (`via`, the link that wrote them here, isn't
 * shown); and whether they are a link, the account that writes for that server (no `remote.user_id`). Undefined for a
 * user of this server, or a `remote` whose `server` has no host. Read only from `ext.remote`, never from the `user_id`,
 * which any server may shape as it likes.
 */
export function remoteOf(user: { ext?: unknown } | undefined): { host: string; link: boolean } | undefined {
	const remote = isJsonObject(user?.ext) ? user.ext.remote : undefined;
	if (!isJsonObject(remote)) return undefined;
	const host = addressHost(remote.server);
	if (host === undefined) return undefined;
	return { host, link: !(typeof remote.user_id === 'string' && remote.user_id !== '') };
}

/**
 * The address of the server or network a user is from (draft extension `ext:remote`): their `ext.remote.server`, as
 * written, where it has a host (`remoteOf`). Undefined for a user of this server.
 */
export function remoteServer(user: { ext?: unknown } | undefined): string | undefined {
	const remote = isJsonObject(user?.ext) ? user.ext.remote : undefined;
	return isJsonObject(remote) && typeof remote.server === 'string' && addressHost(remote.server) !== undefined ? remote.server : undefined;
}

/**
 * How a room or thread is shared with other servers (draft extension `ext:remote`), from its record's `ext.remote`:
 * `hostedBy`, the host of `server`, for a mirror room (the original room's, whatever `via` it came through); and
 * `sharedWith`, the hosts of its `links`, each once, in order. A room can have both: a mirror room that is shared on.
 * Undefined when it has neither.
 */
export function roomRemoteOf(record: { ext?: unknown } | undefined): { hostedBy?: string; sharedWith: string[] } | undefined {
	const remote = isJsonObject(record?.ext) ? record.ext.remote : undefined;
	if (!isJsonObject(remote)) return undefined;
	const hostedBy = addressHost(remote.server);
	const sharedWith = Array.isArray(remote.links) ? [...new Set(remote.links.map(addressHost).filter(isString))] : [];
	if (hostedBy === undefined && !sharedWith.length) return undefined;
	return { ...(hostedBy !== undefined ? { hostedBy } : {}), sharedWith };
}

/** How a server shows itself (§3.1), where people pick it or sign in to it, always beside its address. */
export interface ServerLook {
	/** Its `title`, plain text; absent without one, when clients show its address. */
	title?: string;
	/** Its `description`, CommonMark. */
	description?: string;
	/** Its `avatar`, where the client loads it as a user's (§4.8.6): `https:`, a small image data URL, or its own origin. */
	avatar?: string;
}

/**
 * How the server at `url` shows itself, from its `server` frame (§3.1): each
 * field only as a non-blank string, as shown, without bidi embeddings and
 * overrides (§3.5.2), and the avatar only from a source that avatars load
 * from. A server is never known by these (§1).
 */
export function serverLook(server: ServerParams | undefined, url: string | undefined): ServerLook {
	const text = (value: unknown) => {
		const shown = typeof value === 'string' ? withoutBidiOverrides(value).trim() : '';
		return shown || undefined;
	};
	const title = text(server?.title);
	const description = text(server?.description);
	const avatar = safeAvatar(server?.avatar, url ? serverOrigin(url) : undefined);
	return { ...(title ? { title } : {}), ...(description ? { description } : {}), ...(avatar ? { avatar } : {}) };
}

/** What a server takes of one type of file (`ext:media`): the largest file, and the longest image side it keeps. */
export interface MediaLimit {
	max_bytes?: number;
	max_side?: number;
}

/** A category of files (`ext:media` `upload`, `avatar` or `emoji`): each MIME pattern it takes (`type/subtype`, `type/*`, `*\/*`), with its limits. */
export type MediaTypes = Record<string, MediaLimit>;

/** What a server says about media (`ext:media`): origins besides its own, and the files it takes, by category. */
export interface ServerMedia {
	/** Where embed media may also load from: exact `https:` origins, or `http:` ones on localhost. */
	origins: string[];
	/** Message attachments (§4.8.4). Absent: nothing is known. */
	upload?: MediaTypes;
	/** `/avatar` (§4.8.6). Absent: nothing is known. */
	avatar?: MediaTypes;
	/** Custom emoji images, as `/emoji add` takes them (`ext:emoji`). Absent: nothing is known. */
	emoji?: MediaTypes;
}

const MIME_PATTERN = /^(\*\/\*|[\w!#$&^.+-]+\/(\*|[\w!#$&^.+-]+))$/;
const MEDIA_LIMITS = ['max_bytes', 'max_side'] as const;

/**
 * The server's media (extension `ext:media`, `server.ext.media`), field by
 * field: an origin, a pattern, or a limit of the wrong shape is left out,
 * and so is a category that isn't an object. Without the extension, no
 * origins and no categories.
 */
export function serverMedia(server: ServerParams | undefined): ServerMedia {
	const ext = hasCapability(server, 'ext:media') ? server?.ext : undefined;
	const media = isJsonObject(ext) && isJsonObject(ext.media) ? ext.media : {};
	const upload = mediaTypes(media.upload);
	const avatar = mediaTypes(media.avatar);
	const emoji = mediaTypes(media.emoji);
	return { origins: parseOrigins(media.origins), ...(upload ? { upload } : {}), ...(avatar ? { avatar } : {}), ...(emoji ? { emoji } : {}) };
}

function mediaTypes(value: unknown): MediaTypes | undefined {
	if (!isJsonObject(value)) return undefined;
	const types: MediaTypes = {};
	for (const [pattern, limits] of Object.entries(value)) {
		if (!MIME_PATTERN.test(pattern) || !isJsonObject(limits)) continue;
		const limit: MediaLimit = {};
		for (const name of MEDIA_LIMITS) {
			const amount = limits[name];
			if (typeof amount === 'number' && Number.isSafeInteger(amount) && amount > 0) limit[name] = amount;
		}
		types[pattern.toLowerCase()] = limit;
	}
	return types;
}

/** The extensions a Markdown file goes by, as a file picker's `accept` lists them. */
export const MARKDOWN_EXTENSIONS = ['.md', '.markdown', '.mdown', '.mkd'] as const;

/** Whether a file named `name` is Markdown, as its name says: an upload embed carries no type (§4.8.4). */
export function isMarkdownName(name: string | undefined): boolean {
	const lower = name?.trim().toLowerCase();
	return Boolean(lower && MARKDOWN_EXTENSIONS.some((extension) => lower.endsWith(extension)));
}

/** The extensions a plain text file goes by. */
export const PLAIN_TEXT_EXTENSIONS = ['.txt'] as const;

/** Whether a file named `name` is plain text, as its name says: an upload embed carries no type (§4.8.4). */
export function isPlainTextName(name: string | undefined): boolean {
	const lower = name?.trim().toLowerCase();
	return Boolean(lower && PLAIN_TEXT_EXTENSIONS.some((extension) => lower.endsWith(extension)));
}

/**
 * What a category takes of a file of `type`, the type the client declares
 * for it (`File.type`, or `application/octet-stream` without one): the
 * limits of its most specific pattern, `type/subtype`, then `type/*`, then
 * `*\/*`. Undefined when no pattern matches: the server doesn't take it.
 */
export function mediaLimit(types: MediaTypes, type: string): MediaLimit | undefined {
	const exact = (type.split(';')[0].trim() || 'application/octet-stream').toLowerCase();
	for (const pattern of [exact, `${exact.split('/')[0]}/*`, '*/*']) {
		if (Object.hasOwn(types, pattern)) return types[pattern];
	}
	return undefined;
}

/**
 * Whether a server speaks version 10's push (§4.9): only a server of an earlier version than 11. From it, the client
 * reads `server.push.wake` and `webpush.key` where the version 11 fields are missing, and registers with `wake` and
 * `keys` where version 11 has `triggers` and `subscription_keys` (versions 8 and 9 used the same fields).
 */
function readsVersion10Push(server: ServerParams): boolean {
	return server.apron < 11;
}

/**
 * The server's `webpush` push kind configuration (§4.9.3), if it offers one: its VAPID public key (base64url,
 * `vapid_key`) and the triggers it supports for it (`triggers`, as the server lists them; undefined when it lists
 * none, which version 11 requires it to: its defaults apply). From a server of version 10, which sent the key as
 * `key` and the triggers as wake scopes at `server.push.wake`, those stand in for missing ones.
 */
export function webPushConfig(server: ServerParams | undefined): { key: string; triggers?: unknown[] } | undefined {
	const push = server?.push;
	const webpush = push?.webpush;
	if (!server || !push || !isJsonObject(webpush)) return undefined;
	const old = readsVersion10Push(server);
	const key = typeof webpush.vapid_key === 'string' ? webpush.vapid_key : old ? webpush.key : undefined;
	if (typeof key !== 'string' || !key) return undefined;
	const triggers = Array.isArray(webpush.triggers) ? webpush.triggers : old && Array.isArray(push.wake) ? push.wake : undefined;
	return { key, ...(triggers ? { triggers } : {}) };
}

/**
 * The `push_register` params (§4.9.1) to send `server` for a registration, which is kept in version 11's terms:
 * as they are, or for a server of version 10 (`readsVersion10Push`), with `triggers` sent as `wake` and a
 * `webpush` registration's `subscription_keys` as `keys`.
 */
export function pushRegisterParams<T extends JsonObject>(registration: T, server: ServerParams | undefined): T {
	if (!server || !readsVersion10Push(server)) return registration;
	const { triggers, subscription_keys: keys, ...rest } = registration;
	return {
		...rest,
		...(keys !== undefined ? (registration.kind === 'webpush' ? { keys } : { subscription_keys: keys }) : {}),
		...(triggers !== undefined ? { wake: triggers } : {})
	} as T;
}

/**
 * A `push_register` result's `state` and `reason` (§4.9.1), which every result of version 11 carries. Undefined
 * without a `state`, as a version 10 server's `{}`. A `reason` that isn't a non-empty string is left out.
 */
export function pushStatusOf(result: JsonObject | undefined): PushStatus | undefined {
	const state = result?.state;
	if (typeof state !== 'string' || !state) return undefined;
	const reason = result?.reason;
	return { state, ...(typeof reason === 'string' && reason.trim() ? { reason } : {}) };
}

/** The VAPID public key (base64url) of the server's `webpush` push kind (§4.9.3), if it offers one. */
export function webPushKey(server: ServerParams | undefined): string | undefined {
	return webPushConfig(server)?.key;
}

export function defaultWebSocketUrl(locationLike?: Location): string {
	// `?.`: outside Vite (plain Node) there is no `import.meta.env`.
	const configured = import.meta.env?.VITE_DEFAULT_SERVER_URL;
	if (configured) return configured;
	if (!locationLike) return 'ws://localhost:8080/ws';
	const protocol = locationLike.protocol === 'https:' ? 'wss:' : 'ws:';
	return `${protocol}//${locationLike.host}/ws`;
}

/**
 * A server's address as clients compare it (§1): the URI normalized by RFC
 * 3986 §6.2.2 and §6.2.3. The scheme and host are lowercased, a default port
 * dropped (`80` for `ws:`, `443` for `wss:`), an empty path is `/`, dot
 * segments go, percent-encoded unreserved characters are decoded and the
 * rest's hex digits uppercased. A fragment goes too: it names nothing on the
 * server, and a WebSocket URL can't carry one. `ws:` and `wss:` stay apart.
 * Throws on a value that isn't a URL.
 */
export function serverAddress(value: string): string {
	// WHATWG URL does the case, the port, the empty path and the dot segments for `ws:` and `wss:`.
	const url = new URL(value);
	const percent = (part: string) => part.replace(/%([0-9A-Fa-f]{2})/g, (_, hex: string) => {
		const char = String.fromCharCode(parseInt(hex, 16));
		return /^[A-Za-z0-9._~-]$/.test(char) ? char : `%${hex.toUpperCase()}`;
	});
	url.pathname = percent(url.pathname);
	if (url.search) url.search = percent(url.search);
	url.hash = '';
	return url.toString();
}

/** Whether two addresses are the same server (§1), compared normalized (`serverAddress`); never by title or avatar. */
export function sameServer(a: string | undefined, b: string | undefined): boolean {
	if (a === undefined || b === undefined) return false;
	try {
		return serverAddress(a) === serverAddress(b);
	} catch {
		return a === b;
	}
}

/**
 * What the user typed for a server, as its address (`serverAddress`): a WebSocket URL, an HTTP(S) base URL, a path on
 * this host, or a bare host, `wss:` from an `https:` page (which can't open `ws:` to another device) and `ws:` on this one.
 */
export function normalizeWebSocketUrl(input: string, locationLike?: Location): string {
	const value = input.trim();
	if (!value) return serverAddress(defaultWebSocketUrl(locationLike));
	// Schemes are case-insensitive (RFC 3986 §3.1).
	if (/^wss?:\/\//i.test(value)) return serverAddress(value);
	if (/^https?:\/\//i.test(value)) return serverAddress(value.replace(/^http/i, 'ws'));
	if (value.startsWith('/')) {
		const base = locationLike ? `${locationLike.protocol === 'https:' ? 'wss:' : 'ws:'}//${locationLike.host}` : 'ws://localhost:5173';
		return serverAddress(`${base}${value}`);
	}
	const plain = serverAddress(`ws://${value}`);
	return locationLike?.protocol === 'https:' && !isLoopback(new URL(plain).hostname) ? serverAddress(`wss://${value}`) : plain;
}
