import type { ClientSnapshot } from '$lib/protocol/client-types';
import { bioOf, hasRemote, remoteOf, remoteServer, roomRemoteOf, serverMedia, userIn } from '$lib/protocol/client-views';
import { safeLink, serverOrigin } from '$lib/protocol/embeds';
import { mediaGate as gateFor, type MediaGate, type MediaSrc } from './media-gate';
import { shownPerson, withoutBidiOverrides } from '$lib/protocol/plain-text';
import { renderMarkdown, renderPlain, type EmojiResolver, type LinkResolver, type MentionResolver, type MentionTarget, type RoomMentionResolver } from '$lib/protocol/markdown';
import type { Identity, ServerParams } from '$lib/protocol/types';
import type { Federation } from '$lib/design/components/types';
import { idHost, originMention } from '$lib/protocol/remote-text';
import { linksOn, readPlaceLink, withServer, writeApronLink } from './apron-link';
import { serverLabel } from './connection';
import { customEmoji } from './custom-emoji.svelte';
import { mediaSettings } from './media-settings.svelte';
import type { KeyImage } from './reactions';
import { shownSeen } from './user-status';

type Users = Pick<ClientSnapshot, 'users' | 'recordedUsers' | 'userAliases'>;

/**
 * Who and where names refer to on the active backend: the kept user object
 * per `user_id` (§3.3), followed through renames, the latest recorded object
 * as a fallback, room titles for `#room_id` references, the chat server's
 * origin, the only one live text loads from, and the origins besides it that
 * media, avatars and images in messages load from (`ext:media`, and as the
 * viewer chose in Preferences).
 * Every message renders its sender from here, field by field: the kept
 * object, then the `from` the message carries, then the `user_id`. So a
 * rename or a new avatar shows on old messages too.
 */
class Directory {
	origin = $state<string | undefined>();
	/** The chat server's WebSocket URL: what an Apron link in a message names to be one of its rooms (Appendix A.4). */
	server = $state<string | undefined>();
	/** The origins the server names for its media (`ext.media.origins`, EXT.md §6); replaced only when they change. */
	private serverMedia = $state.raw<readonly string[]>([]);
	/**
	 * The origins besides the server's own that media loads from: the server's, this app's, and as the viewer chose
	 * (`mediaSettings`), their trusted origins, or any (`ANY_ORIGIN`). Their blocked origins, which win over these, the
	 * gates leave out.
	 */
	readonly mediaOrigins = $derived(mediaSettings.trusted(this.serverMedia));
	/** URLs the viewer clicked to load, on this page: each loads wherever it is. */
	private loadedOnce = $state.raw<readonly string[]>([]);
	/**
	 * What media loads (`mediaOrigins`, and what was clicked to load): link previews, attachments and their viewer,
	 * images and custom emoji in messages, HTML embeds. Every such URL asks it (`$lib/ui/media-gate`); what it won't
	 * load, the timeline offers to (`ask`).
	 */
	readonly mediaGate = $derived(gateFor(this.origin, this.mediaOrigins, { once: this.loadedOnce, asks: mediaSettings.asks, blocked: mediaSettings.blocked }));
	/** What avatars load (`mediaOrigins`): from anywhere but the server, only `https:` (§4.8.6). */
	readonly avatarGate = $derived(gateFor(this.origin, this.mediaOrigins, { httpsElsewhere: true, blocked: mediaSettings.blocked }));

	/** What the avatar of another server, such as one signed in to before, loads: as its own would, from it. */
	avatarGateFor(server: string): MediaGate {
		return gateFor(serverOrigin(server), mediaSettings.trusted([]), { httpsElsewhere: true, blocked: mediaSettings.blocked });
	}

	/** Loads the media at `url` wherever it is, on this page, as a click on Load asks. */
	loadOnce(url: string): void {
		const link = safeLink(url);
		if (link && !this.loadedOnce.includes(link)) this.loadedOnce = [...this.loadedOnce, link];
	}

	you = $state.raw<Identity | undefined>();
	/**
	 * Whose account this is, for what is kept for it on this device (`notifyAccount`): the user's id, signed in (by
	 * passkey or a kept session); undefined for a guest, whose id changes with each connection.
	 */
	account = $state<string | undefined>();
	private users = $state.raw<Users>({ users: {}, recordedUsers: {}, userAliases: {} });
	/** `users.userAliases`, tracked on its own: what reads only who a retired ID is now draws again only when that changes, not with each user. */
	private userAliases = $state.raw<Readonly<Record<string, string>>>({});
	/**
	 * Whether the server shows other servers' users and rooms as its own (`ext:remote`), tracked: for what decides from
	 * it alone whether to read more, such as a list of rooms, so it reads them once the extension shows up. Set only by
	 * `apply` and `forget`. Everything `ext:remote` draws asks this, or `remoteOn`, before anything else, so a server
	 * without the extension pays a read of a flag for it and nothing more.
	 */
	remoteUsers = $state(false);
	/**
	 * The same, as a plain field: for what draws each message, name or mention, which runs again when `users` (one of
	 * the `pieces`) changes, as it does when this does, so it needn't track it on its own, nor pay a read of state for each.
	 */
	remoteOn = false;
	/** The server frame `remoteOn` was read from: a snapshot of the same frame needn't read its capabilities again. */
	private remoteFrame: ServerParams | undefined;
	/** `federation`'s results by their words, so the same words are the same object. */
	private readonly federations = new Map<string, Federation>();
	/** When this client saw each user go offline (`ClientSnapshot.sawOffline`): a floor under their `seen`. */
	private sawOffline = $state.raw<Record<string, number>>({});
	/** The statuses held through a resume until its listing (`ClientSnapshot.statusesBeforeResume`). */
	private beforeResume = $state.raw<Record<string, string>>({});
	private rooms = $state.raw<Record<string, string>>({});
	/** The rooms among them that are threads without a title, which `rooms` calls "Untitled". */
	private untitled = $state.raw<Record<string, true>>({});
	/** The threads among them, by the room each is in. */
	private parents = $state.raw<Record<string, string>>({});
	/**
	 * Every known `user_id` by the display name it shows under: its kept name,
	 * else (only when nothing is kept for it, not when it was cleared) the name
	 * it was last recorded with, else its `user_id`; as shown, without bidi
	 * embeddings and overrides (§3.5.2), so none tells two alike names apart;
	 * and a remote user's with its server after it (`label`), as it shows.
	 * Retired IDs count as the identity that replaced them.
	 */
	private readonly byName = $derived.by(() => {
		const { users, recordedUsers, userAliases } = this.users;
		const names = new Map<string, Set<string>>();
		const remote = this.remoteOn;
		for (const id of new Set([...Object.keys(users), ...Object.keys(recordedUsers)])) {
			if (userAliases[id] !== undefined) continue;
			const kept = users[id];
			const plain = withoutBidiOverrides((kept && Object.hasOwn(kept, 'name') ? kept.name : recordedUsers[id]?.name) || '') || id;
			const origin = remote ? remoteUser(kept && remoteOf(kept) ? kept : recordedUsers[id]) : undefined;
			const name = origin ? withHost(plain, origin) : plain;
			let ids = names.get(name);
			if (!ids) names.set(name, (ids = new Set()));
			ids.add(id);
		}
		return names;
	});

	/**
	 * Takes an authenticated snapshot; the last one is kept while a reconnect
	 * rebuilds the view. The client emits fresh records on every frame, so
	 * unchanged ones are kept: every message body renders from them, and a
	 * typing notice or an upload's progress should not render them all again.
	 * `frame` is the server frame media loads by (`ext.media`): the session's
	 * (`SessionView.server`), the held view's while it stands in, so a kept
	 * view's avatars draw before the server answers, and through a reconnect.
	 * Without one, the snapshot's own.
	 */
	apply(snapshot: ClientSnapshot, origin: string | undefined, server?: string, frame: ServerParams | undefined = snapshot.server): void {
		this.origin = origin;
		this.server = server;
		const { origins } = serverMedia(frame);
		if (origins.join(' ') !== this.serverMedia.join(' ')) this.serverMedia = origins;
		// Its custom emoji (`ext:emoji`), kept through a reconnect until the next server frame says otherwise.
		if (frame) customEmoji.apply(frame, server, (url) => this.mediaGate.src(url) !== undefined);
		// Kept through a reconnect, as the media origins are, until the next server frame says otherwise.
		if (frame && frame !== this.remoteFrame) {
			this.remoteFrame = frame;
			const remote = hasRemote(frame);
			if (remote !== this.remoteOn) {
				this.remoteUsers = this.remoteOn = remote;
				// How names show changed: what is drawn from the users draws again.
				this.users = { ...this.users };
			}
		}
		if (!snapshot.authenticated) return;
		this.you = snapshot.you;
		const account = snapshot.passkeySession || snapshot.keptSession ? snapshot.you?.user_id : undefined;
		if (account !== this.account) this.account = account;
		const current = this.users;
		if (!sameEntries(current.users, snapshot.users) || !sameEntries(current.recordedUsers, snapshot.recordedUsers) || !sameEntries(current.userAliases, snapshot.userAliases)) {
			this.users = { users: snapshot.users, recordedUsers: snapshot.recordedUsers, userAliases: snapshot.userAliases };
		}
		if (!sameEntries(this.userAliases, snapshot.userAliases)) this.userAliases = snapshot.userAliases;
		const sawOffline = snapshot.sawOffline ?? {};
		if (!sameEntries(this.sawOffline, sawOffline)) this.sawOffline = sawOffline;
		const beforeResume = snapshot.statusesBeforeResume ?? {};
		if (!sameEntries(this.beforeResume, beforeResume)) this.beforeResume = beforeResume;
		const rooms: Record<string, string> = {};
		const untitled: Record<string, true> = {};
		const parents: Record<string, string> = {};
		for (const room of [...(snapshot.directory ?? []), ...Object.values(snapshot.threadDirectory).flat(), ...snapshot.rooms]) {
			rooms[room.id] = room.title; // shown already (`roomTitle`)
			if (room.untitled) untitled[room.id] = true;
			else delete untitled[room.id];
			if (room.parentRoomId !== undefined) parents[room.id] = room.parentRoomId;
		}
		if (!sameEntries(this.rooms, rooms)) this.rooms = rooms;
		if (!sameEntries(this.untitled, untitled)) this.untitled = untitled;
		if (!sameEntries(this.parents, parents)) this.parents = parents;
	}

	/**
	 * Everything names, avatars and mentions are read from, one value per piece:
	 * reading it depends on all of them, and a rendering made from the same
	 * pieces is still current (`samePieces`).
	 */
	get pieces(): readonly unknown[] {
		return [this.origin, this.mediaGate, this.server, this.you, this.users, this.rooms, this.untitled, this.parents, customEmoji.catalog, customEmoji.still];
	}

	/** Draws a custom emoji's key (`ext:emoji`) as its image, once the catalog has it; asks for the catalog the first time one is seen. */
	readonly resolveEmoji: EmojiResolver = (key) => {
		const image = customEmoji.resolve(key);
		return image && this.mediaGate.src(image.src) ? image : undefined;
	};

	/** A custom emoji's image as a reaction chip shows it, where it may load from; else nothing, for a placeholder. */
	readonly emojiImage: KeyImage = (key) => {
		const image = customEmoji.resolve(key);
		const src = image && this.mediaGate.src(image.src);
		return image && src ? { ...image, src } : undefined;
	};

	forget(): void {
		this.you = undefined;
		this.account = undefined;
		this.users = { users: {}, recordedUsers: {}, userAliases: {} };
		this.userAliases = {};
		this.remoteUsers = this.remoteOn = false;
		this.remoteFrame = undefined;
		this.federations.clear();
		this.sawOffline = {};
		this.beforeResume = {};
		this.rooms = {};
		this.untitled = {};
		this.parents = {};
	}

	/**
	 * How to show a user a frame names (a `from`, a member): the kept fields,
	 * else the recorded ones; the name and roles as shown, without bidi
	 * embeddings and overrides (§3.5.2, `shownPerson`).
	 */
	person(from: Identity | undefined): Identity | undefined {
		return from ? shownPerson(userIn(this.users, from)) : undefined;
	}

	/** A display name: the kept `name`, else the recorded one where none is kept; empty or unknown shows the `user_id`. */
	name(from: Identity | undefined): string {
		const person = this.person(from);
		return person?.name || person?.user_id || 'Unknown sender';
	}

	/**
	 * The host of the server or network a remote user is from (`ext:remote`'s `server`, not the link `via` that wrote
	 * them here), from the kept user object, else the recorded one (`person`): shown after their name, which is the
	 * remote server's own, "Sam (chat.example)". Never read from the `user_id`. Undefined for this server's users, for a
	 * link (`linkHost`), and without the extension.
	 */
	remoteHost(from: Identity | undefined): string | undefined {
		return this.remoteOn ? remoteUser(this.person(from)) : undefined;
	}

	/** A display name with the server of a remote user after it (`remoteHost`), as a line of text shows them: "Sam (chat.example)". */
	label(from: Identity | undefined): string {
		if (!this.remoteOn) return this.name(from);
		const origin = remoteUser(this.person(from));
		return origin ? withHost(this.name(from), origin) : this.name(from);
	}

	/**
	 * How a room or thread is shared with other servers (`ext:remote`), in words for its row and header, from its own
	 * record's `ext.remote` (`roomRemoteOf`): one hosted here that links share out (`links` alone) is "Shared host · with"
	 * the hosts of its `links`; a mirror room is "Shared remote · hosted by" the host of its `server`, where the original
	 * room lives, and "also with" its `links`' when it is shared on. A thread reads its own record, which carries its
	 * room's (a private one, which no link joins, carries no `links`). Never from the room's members. Undefined for a
	 * room of this server alone, and without the extension. The same object for the same words, so rows given it
	 * don't draw again. Tracked.
	 */
	federation(room: { record?: { ext?: unknown } } | undefined): Federation | undefined {
		if (!room || !this.remoteUsers) return undefined;
		const remote = roomRemoteOf(room.record);
		if (!remote) return undefined;
		const { hostedBy, sharedWith } = remote;
		const servers = sharedWith.join(', ');
		let shown: Federation;
		if (hostedBy === undefined) shown = { text: `Shared host · with ${servers}`, title: `This room lives here; people on ${servers} read and write in it too`, remote: false };
		else {
			const title = `This room lives on ${hostedBy}: what you write here goes there first`;
			shown = sharedWith.length
				? { text: `Shared remote · hosted by ${hostedBy}, also with ${servers}`, title: `${title}. People on ${servers} read and write in it too`, remote: true }
				: { text: `Shared remote · hosted by ${hostedBy}`, title, remote: true };
		}
		const kept = this.federations.get(shown.text);
		if (kept) return kept;
		this.federations.set(shown.text, shown);
		return shown;
	}

	/**
	 * The host of the server a link writes for (`ext:remote`: a `remote` without `user_id`): the member list leaves links
	 * out. Undefined for anyone else, and without the extension.
	 */
	linkHost(from: Identity | undefined): string | undefined {
		if (!this.remoteOn) return undefined;
		const remote = remoteOf(this.person(from));
		return remote?.link ? remote.host : undefined;
	}

	/**
	 * An avatar this client will load, if the user has one where avatars may load from (`mediaOrigins`, §4.8.6):
	 * from anywhere else, only `https:`, as ever.
	 */
	avatar(from: Identity | undefined): MediaSrc | undefined {
		return this.avatarGate.src(this.person(from)?.avatar);
	}

	/**
	 * A user's `status` (§4.5), from the kept current object only: a recorded
	 * one (a `from`) is as of its record, not now. Undefined when the server
	 * sends none, or cleared it with `""` (§3.3), so nothing is shown.
	 */
	status(from: Identity | undefined): string | undefined {
		const id = this.person(from)?.user_id;
		const status = id === undefined ? undefined : this.users.users[id]?.status;
		return typeof status === 'string' && status !== '' ? status : undefined;
	}

	/**
	 * A user's status as the member list showed it before a resume, until its joined listing arrives
	 * (`ClientSnapshot.statusesBeforeResume`); never yours. Kept here, replaced only when it changes, as the users are,
	 * so a list that reads it doesn't render again with every snapshot.
	 */
	statusBeforeResume(from: Identity | undefined): string | undefined {
		const id = this.person(from)?.user_id;
		return id === undefined || this.you?.user_id === id ? undefined : this.beforeResume[id];
	}

	/**
	 * When a user was last seen (§4.5.2), from the kept current object only,
	 * as their status is: only while that shows `offline`, and never for you
	 * (`shownSeen`). Never earlier than when this client saw them go offline
	 * (`sawOffline`), which shows even where the server kept no `seen`.
	 */
	seen(from: Identity | undefined): string | undefined {
		const id = this.person(from)?.user_id;
		return id === undefined ? undefined : shownSeen(this.users.users[id], this.you?.user_id === id, this.sawOffline[id]);
	}

	/**
	 * A user's bio (extension `ext:bio`), from the kept current object only,
	 * as their status is: a recorded one (a `from`) is as of its record.
	 */
	bio(from: Identity | undefined): string | undefined {
		const id = this.person(from)?.user_id;
		return id === undefined ? undefined : bioOf(this.users.users[id]);
	}

	/**
	 * Whether another known `user_id` shows under the same display name, so
	 * this one must show its `@user_id` beside it (§3.3): no one passes as
	 * someone else. A name that is the user's own `user_id` already says who
	 * they are; whoever else shows under it gets the `@user_id` instead.
	 */
	sharesName(from: Identity | undefined): boolean {
		const person = this.person(from);
		if (!person) return false;
		const name = person.name;
		if (!name || name === person.user_id) return false;
		// As it shows: a remote user's server after the name tells them apart from this server's (`label`).
		const origin = this.remoteOn ? remoteUser(person) : undefined;
		const ids = this.byName.get(origin ? withHost(name, origin) : name);
		if (!ids) return false;
		for (const id of ids) if (id !== person.user_id && id !== from!.user_id) return true;
		return false;
	}

	/** Everyone the session knows (`snapshot.users`), from a record replaced only when they change. */
	known(): Identity[] {
		return Object.values(this.users.users);
	}

	/**
	 * Retired `user_id`s by the one that replaced each (§3.3.3: a guest that
	 * became an account, a rename, an account merged into another), each one
	 * step from a current ID: one lookup gives who a recorded ID shows as.
	 */
	get aliases(): Readonly<Record<string, string>> {
		return this.userAliases;
	}

	isMe(userId: string): boolean {
		return this.you !== undefined && userIn(this.users, { user_id: userId }).user_id === this.you.user_id;
	}

	/** Resolves `#room_id` (Appendix A.3), whatever users share the ID. */
	readonly resolveRoom: RoomMentionResolver = (id) => {
		const title = this.rooms[id];
		if (title === undefined) return undefined;
		return { kind: 'room', id, title, ...(this.untitled[id] ? { untitled: true as const } : {}) };
	};

	/**
	 * Draws an Apron link written as its own URL as a chip that says in words
	 * what it is, from what is known here (Appendix A.4): "Message in #general",
	 * a room's name, a thread's name "in #general", a known user as `@name`. A
	 * room not known here is its `room_id`. One to another server is nothing
	 * here, and opening it opens a new tab, so it is no mention: its server
	 * (`serverLabel`: host and path, as many servers may share a host) first,
	 * then "Message" or "Room", nothing looked up. Another server's
	 * user stays a URL, as does any link not read strictly as a place
	 * (`readPlaceLink`): one with a token, a key it doesn't know, or a
	 * malformed part never looks like one. Under the chip is the link in its
	 * https form with the server, so a copied one opens the same place (Appendix A.4).
	 */
	readonly resolveLink: LinkResolver = (href) => {
		const link = readPlaceLink(href);
		if (!link) return undefined;
		const server = link.server ?? this.server;
		if (server === undefined) return undefined;
		const shared = writeApronLink({ server, room: link.room, message: link.message, user: link.user });
		if (server !== this.server) {
			if (link.user !== undefined) return undefined;
			const label = serverLabel(server) || server;
			const kind = link.message !== undefined ? 'message' : 'room';
			return { kind, elsewhere: true, href: shared, label, detail: kind === 'message' ? ' · Message' : ' · Room', title: `A ${kind} on ${label}, another server: opens in a new tab` };
		}
		const room = this.resolveRoom(link.room)?.title ?? link.room;
		// In a tooltip, as a room mention's: an untitled thread's room_id after its "Untitled".
		const tip = (id: string) => {
			const known = this.resolveRoom(id);
			return known?.untitled ? `${known.title} (#${id})` : known?.title ?? id;
		};
		const parentId = this.parents[link.room];
		const parent = parentId === undefined ? undefined : this.resolveRoom(parentId)?.title ?? parentId;
		if (link.user !== undefined) {
			const user = this.resolve(link.user);
			return user?.kind === 'user' ? { kind: 'user', href: shared, label: `@${user.name}`, title: `${user.name} in #${tip(link.room)}` } : undefined;
		}
		if (link.message !== undefined) return { kind: 'message', href: shared, label: 'Message', detail: ` in #${room}`, title: `A message in #${tip(link.room)}` };
		if (parentId !== undefined) return { kind: 'thread', href: shared, label: room, detail: ` in #${parent}`, title: `Open ${tip(link.room)}, a thread in #${tip(parentId)}` };
		return { kind: 'room', href: shared, label: room, title: `Open #${tip(link.room)}` };
	};

	/** Resolves `@user_id` (Appendix A.3): a known user, marked `shared` when another shows under their name; unknown IDs stay text. */
	readonly resolve: MentionResolver = (id) => {
		const { users, recordedUsers, userAliases } = this.users;
		const recorded = recordedUsers[id];
		const from = recorded ?? { user_id: id };
		const known = users[id] || userAliases[id] !== undefined || recorded ? this.person(from) : undefined;
		if (!known) return undefined;
		const name = known.name || known.user_id;
		const origin = this.remoteOn ? remoteUser(known) : undefined;
		const target: MentionTarget = { kind: 'user', id, name: origin ? withHost(name, origin) : name, me: this.isMe(id) };
		if (this.sharesName(from)) target.shared = true;
		return target;
	};

	/**
	 * How the text of a message by `from` reads (`ext:remote`): as their own server, its origin, wrote it, which
	 * servers never rewrite. An `@id` mentions whom it refers to there, mapped by `body.mentions` (`originMention`),
	 * only where that lists them; `@&role` and `#room` name the origin's roles and rooms, and stay text; an Apron link
	 * without `server` is to the origin. Undefined for this server's users, and without the extension: their text
	 * reads as ever.
	 */
	textOrigin(from: Identity | undefined, mentions: readonly string[]): TextOrigin | undefined {
		if (!this.remoteOn) return undefined;
		const server = remoteServer(this.person(from));
		if (server === undefined) return undefined;
		const host = idHost(server);
		const resolve: MentionResolver = Object.assign((id: string) => {
			const mentioned = originMention(id, host, mentions);
			return mentioned === undefined ? undefined : this.resolve(mentioned);
		}, { roles: false as const });
		return { server, resolve, resolveLink: (href) => this.resolveLink(withServer(href, server)) };
	}

	/**
	 * CommonMark (a description, a server's welcome, a message), rendered and sanitized as a message body is, with the
	 * mentions, room links and emoji known here; empty for blank text. `links`: links to rooms and messages as chips,
	 * as a message draws them; a description draws them plain. `origin`: text written on another server (`textOrigin`).
	 */
	readonly markdown = (text: string | undefined, links = false, origin?: TextOrigin): string => {
		if (!text?.trim()) return '';
		if (!origin) return renderMarkdown(text, this.resolve, this.resolveRoom, links ? this.resolveLink : undefined, this.resolveEmoji, this.mediaGate);
		return linksOn(renderMarkdown(text, origin.resolve, undefined, links ? origin.resolveLink : undefined, this.resolveEmoji, this.mediaGate), origin.server);
	};

	/** Plain text (§3.5) written on another server (`textOrigin`), rendered as a message body is. */
	plain(text: string, origin: TextOrigin): string {
		return linksOn(renderPlain(text, origin.resolve, undefined, origin.resolveLink, this.resolveEmoji, this.mediaGate), origin.server);
	}
}

/**
 * Where a remote user's text was written (`Directory.textOrigin`): its `server`, and how its mentions and links resolve
 * here. Its rooms resolve to none here.
 */
export interface TextOrigin {
	server: string;
	resolve: MentionResolver;
	resolveLink: LinkResolver;
}

/** The host of a remote user's server (`ext:remote`); undefined for a link, or a user of this server. */
function remoteUser(user: Identity | undefined): string | undefined {
	const remote = remoteOf(user);
	return remote && !remote.link ? remote.host : undefined;
}

/** "Name (host)", as clients show a remote user (`ext:remote`). */
export function withHost(name: string, host: string): string {
	return `${name} (${host})`;
}

/** Whether two `pieces` of the directory are the same, so what was rendered from one is current for the other. */
export function samePieces(a: readonly unknown[], b: readonly unknown[]): boolean {
	if (a.length !== b.length) return false;
	// Loops rather than `every`, here and in `sameEntries`: asked for each name drawn, on every snapshot (perf budget).
	for (let index = 0; index < a.length; index++) if (a[index] !== b[index]) return false;
	return true;
}

/** The same keys holding the same values; the client keeps an identity object until that user changes. */
function sameEntries<T>(a: Record<string, T>, b: Record<string, T>): boolean {
	const keys = Object.keys(a);
	if (keys.length !== Object.keys(b).length) return false;
	for (const key of keys) if (!Object.hasOwn(b, key) || a[key] !== b[key]) return false;
	return true;
}

export const directory = new Directory();
