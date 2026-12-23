import { loadableOg } from '$lib/components/embeds/og';
import type { Notice, RoomListing, RoomSnapshot, UploadState } from '$lib/protocol/client';
import { memberTotal } from '$lib/protocol/client-views';
import { markdownText, mentionLabel, mentionSegments, renderPlain } from '$lib/protocol/markdown';
import { editedBy } from '$lib/protocol/editors';
import { withoutBidiOverrides } from '$lib/protocol/plain-text';
import { systemScope, type Embed, type Identity, type MessageBody, type MessageRecord } from '$lib/protocol/types';
import type { EmbedProps, Face, MessageCaps, MessageEmbed, MessageUpload, LinkCardPlace, MessageLinkCard, MessageMention, MessageReply, MessageSender, MessageView, PendingMark, ReactionChip as Chip } from '$lib/design/components/types';
import type { ReactionChip } from './reactions';
import { placeLinksIn, readPlaceLink, writeApronLink, type ApronLink } from './apron-link';
import { serverLabel } from './connection';
import { directory, samePieces, type TextOrigin } from './directory.svelte';
import type { MediaGate } from './media-gate';
import { embedsOf, hueOf, isSystem, mentionsOf, messageSnippet, textOf } from './messages';
import { sameOriginMedia } from '$lib/protocol/embeds';
import { liveAppend } from './live-append.svelte';
import { settleMarkdown } from './live-markdown';
import { minuteNow } from './clock.svelte';
import { eventTime, idMillis, idWhen } from './time';

export type { MessageCaps, MessageView };

/** A room or thread a link names, as the page knows it: joined or listed. */
export interface LinkedRoom {
	id: string;
	/** Its parent, for a thread. */
	parentRoomId?: string;
	/** Its description (§3.4), CommonMark by convention. */
	description?: string;
	members?: number;
	private?: boolean;
}

/** Where a message sits in the open pane, and what the viewer may do to it: the page knows these, the record doesn't. */
export interface MessageRow {
	/** A follower in its sender's group. */
	grouped: boolean;
	/** Its reaction chips (`reactionChips`). */
	reactions: ReactionChip[];
	/** `body.mentions` lists the viewer (`mentionsMe`). */
	mention: boolean;
	pinged: boolean;
	highlighted: boolean;
	/** Select mode is on for the pane. */
	selecting: boolean;
	selected: boolean;
	editing: boolean;
	caps: MessageCaps;
	/** Read receipts under it (`receiptsByMessage`): kept the same array while unchanged (`steadyReceipts`). */
	seenBy?: Face[];
	/** Your actions on it not yet confirmed (`PendingIndex.marks`): the same array while they're the same. */
	pending?: readonly PendingMark[];
	/** Its text or tombstone is yours not yet confirmed (an edit, a delete, or a message not yet sent). */
	unconfirmed?: boolean;
}

/** What every row reads from: one object for the page, its fields read only where a row needs them. */
export interface MessageContext {
	/** The quoted message of a reply, in any room (`reply_to` may cross rooms). */
	resolve(messageId: string): MessageRecord | undefined;
	/**
	 * A reply's (`event`'s) quoted message that isn't found: `loading` while it is looked for (in what this device
	 * kept, or by paging back), `findable` while paging back may find it, else undefined: unavailable. Read only when
	 * it isn't found.
	 */
	unresolved?(event: MessageRecord, messageId: string): 'loading' | 'findable' | undefined;
	/**
	 * The message a link in a message names (Appendix A.4), asked only of a
	 * link to the server the page is on: where it is loaded here. Read only for
	 * a message with such links.
	 */
	linked(link: ApronLink): MessageRecord | undefined;
	/** The room or thread a link names, likewise: where it is joined or listed (`linkedRoomIn`). */
	linkedRoom(link: ApronLink): LinkedRoom | undefined;
	/** The WebSocket URL of that server: what a link without `server` refers to. */
	readonly server: string | undefined;
	/** Files this client is writing to upload embeds, by `embed_id`: read only for a message with embeds. */
	readonly uploads: Record<string, UploadState>;
	/**
	 * The server has `ext:editors`, so a snapshot's `edited_by` is the server's word, and shows: read only for a
	 * message that has one.
	 */
	readonly editors?: boolean;
}

/**
 * A body's markup, rendered from its text with the directory's mentions (§3.5: an absent format is plain).
 * `text` in place of the body's own, such as with live text appended; `settle` for Markdown still arriving; `origin`
 * for a remote user's, written on their server (`ext:remote`, `Directory.textOrigin`).
 */
function bodyOf(body: MessageBody | undefined, text = typeof body?.text === 'string' ? body.text : '', settle = false, origin?: TextOrigin): NonNullable<MessageView['body']> {
	const markdown = body?.format === 'markdown';
	const html = markdown
		? directory.markdown(settle ? settleMarkdown(text) : text, true, origin)
		: origin
			? directory.plain(text, origin)
			: renderPlain(text, directory.resolve, directory.resolveRoom, directory.resolveLink, directory.resolveEmoji, directory.mediaGate);
	return { html, markdown, code: html.includes('<pre'), ...(markdown && html.includes('class="ap-task"') ? { tasks: true } : {}) };
}

/**
 * A message's `append` embed (§4.8.5) while it is live: its `url` where the client may load it (the chat server's
 * own), or `waiting` while it has none, its write not started.
 */
export function liveAppendOf(event: MessageRecord): { url?: string; waiting: boolean } | undefined {
	if (event.deleted) return undefined;
	const embed = embedsOf(event).find((entry) => entry.kind === 'append');
	if (!embed) return undefined;
	const url = sameOriginMedia(embed.url, directory.origin);
	return url ? { url, waiting: false } : { waiting: embed.url === undefined };
}

/** The body with an `append` embed's text so far after its own text, as one text in its format, kept per record while it's the same. */
const appended = new WeakMap<MessageRecord, { pieces: readonly unknown[]; streamed: string; live: boolean; body: NonNullable<MessageView['body']> }>();

function appendedBody(event: MessageRecord, streamed: string, live: boolean): NonNullable<MessageView['body']> {
	const pieces = directory.pieces;
	const kept = appended.get(event);
	if (kept && kept.streamed === streamed && kept.live === live && samePieces(kept.pieces, pieces)) return kept.body;
	// While it is still arriving, Markdown cut off mid-construct is settled; once `GET url` ended, the text is whole.
	const body = bodyOf(event.body, textOf(event) + streamed, live, directory.remoteOn ? originOf(event) : undefined);
	appended.set(event, { pieces, streamed, live, body });
	return body;
}

/** A scoped notice's title: its sender as the server names it (§3.3), `Name (~id)`, the name as shown (§3.5.2). */
function noticeTitle(from: Identity): string {
	const name = withoutBidiOverrides(from.name ?? '');
	return name && name !== from.user_id ? `${name} (${from.user_id})` : from.user_id;
}

/** What a record's row shows that depends only on the record and the directory: kept per record, rendered again only when either changes. */
interface Drawn {
	pieces: readonly unknown[];
	sender: MessageSender;
	noticeTitle: string;
	text: string;
	body?: MessageView['body'];
	/** The links to messages, rooms and threads in its body as rendered (`placeLinksIn`). */
	links: ApronLink[];
	time: string;
	timestamp?: number;
	/** Who saved this snapshot, by name, when someone it mentions did (`ext:editors`). */
	editedBy?: string;
	/** A later snapshot than its creation: changed after it was posted, by whatever (`draw`). */
	edited?: true;
	/** That snapshot's time, from its `log_id`, where the log ID is one. */
	editedAt?: number;
}

/** At most this many link cards under one message. */
export const LINK_CARDS_MAX = 3;
/** Links looked at for those cards: a card shows only for a link more is known of, so more than that many. */
const LINKS_READ = 10;

const drawn = new WeakMap<MessageRecord, Drawn>();
/** The last view made for each record, handed out again while nothing in it changed. */
const made = new WeakMap<MessageRecord, MessageView>();

function draw(event: MessageRecord): Drawn {
	// Read every time, so a caller that tracks what it reads (a $derived) follows renames and new rooms.
	const pieces = directory.pieces;
	const kept = drawn.get(event);
	if (kept && samePieces(kept.pieces, pieces)) return kept;
	const person = directory.person(event.from);
	const userId = person?.user_id ?? event.from.user_id;
	const roles = Array.isArray(person?.roles) ? [...new Set(person.roles.filter((role) => typeof role === 'string' && role.trim()))] : [];
	const avatar = directory.avatar(event.from);
	const sender: MessageSender = { user_id: userId, name: directory.name(event.from) };
	// A remote user's server after their name (`ext:remote`): "Sam (chat.example)".
	const origin = directory.remoteOn ? directory.remoteHost(event.from) : undefined;
	if (origin) sender.origin = origin;
	// Name (@user_id) (§3.3): only where it tells people apart, when another user shows under the same name.
	if (userId && directory.sharesName(event.from)) sender.handle = userId;
	if (roles.length) sender.roles = roles;
	if (avatar) sender.avatar = avatar;
	const hue = hueOf(person?.user_id);
	if (hue !== undefined) sender.hue = hue;
	const body = event.deleted ? undefined : bodyOf(event.body, undefined, false, directory.remoteOn ? originOf(event) : undefined);
	const next: Drawn = {
		pieces,
		sender,
		noticeTitle: noticeTitle(event.from),
		text: textOf(event),
		body,
		links: body ? placeLinksIn(body.html, LINKS_READ) : [],
		time: eventTime(event),
		timestamp: idMillis(event.message_id)
	};
	// Most messages carry no `ext`: they read nothing more.
	const by = event.ext && !event.deleted ? editedBy(event) : undefined;
	// Name (@user_id) where another user shows under the same name (§3.3), so no editor passes as the sender.
	if (by) next.editedBy = directory.sharesName({ user_id: by }) ? `${directory.label({ user_id: by })} (@${by})` : directory.label({ user_id: by });
	// Edited: any snapshot later than the one that created the message (§2.2: `log_id == message_id` marks the
	// creation), whatever changed it: a save, a file or output arriving, a move. History keeps only the latest, so what
	// changed can't be told.
	if (body && event.log_id !== event.message_id) {
		next.edited = true;
		const at = idMillis(event.log_id);
		if (at !== undefined) next.editedAt = at;
	}
	drawn.set(event, next);
	return next;
}

/**
 * Where a message's text was written, for a remote user's (`Directory.textOrigin`); undefined for this server's users.
 * Asked only where the server has `ext:remote` (`directory.remoteOn`), so a message drawn without it pays no call.
 */
function originOf(event: MessageRecord): TextOrigin | undefined {
	return directory.textOrigin(event.from, mentionsOf(event));
}

/** A quote of a message's text with its mentions of known users and rooms picked out, as Mentions that only read. */
function snippetOf(target: MessageRecord, lines?: number, max?: number): (string | MessageMention)[] {
	const origin = directory.remoteOn ? originOf(target) : undefined;
	const text = messageSnippet(target, lines, max);
	return mentionSegments(text, origin?.resolve ?? directory.resolve, origin ? undefined : directory.resolveRoom).map((segment) => {
		if (typeof segment === 'string') return segment;
		const { target, hash } = segment;
		if (target.kind === 'role') return { role: target.id };
		if (target.kind === 'room') return { roomId: target.id, name: target.untitled ? undefined : target.title, thread: target.untitled, hash };
		return { user_id: target.id, name: mentionLabel(segment).slice(1), me: target.me };
	});
}

/** The quote of the message `reply_to` names; else one that says it's being looked for, can be, or is unavailable. */
function replyOf(event: MessageRecord, context: MessageContext): MessageReply | undefined {
	const id = event.reply_to?.message_id;
	if (!id || event.deleted) return undefined;
	const target = context.resolve(id);
	if (!target) {
		const state = context.unresolved?.(event, id);
		return state === 'loading' ? LOADING_REPLY : state === 'findable' ? { id, unloaded: true } : UNAVAILABLE_REPLY;
	}
	const reply: MessageReply = { id: target.message_id, name: directory.name(target.from), avatar: directory.avatar(target.from), hue: hueOf(directory.person(target.from)?.user_id) };
	// Which Sam: a remote sender's server, as on their own message (`ext:remote`).
	const origin = directory.remoteOn ? directory.remoteHost(target.from) : undefined;
	if (origin) reply.origin = origin;
	if (target.deleted) reply.deleted = true;
	else reply.snippet = snippetOf(target);
	return reply;
}

const LOADING_REPLY: MessageReply = { loading: true };
const UNAVAILABLE_REPLY: MessageReply = {};

/** A room or thread on a card: named as the directory knows it, else by its `room_id`. */
function placeOf(roomId: string, thread = false): LinkCardPlace {
	const known = directory.resolveRoom(roomId);
	const place: LinkCardPlace = { id: roomId };
	if (!known) place.unknown = true;
	else if (!known.untitled) place.title = known.title;
	if (thread || known?.untitled) place.thread = true;
	return place;
}

/**
 * The card for a link to this server, where more is known of what it names
 * than where it is, which its chip says already: a loaded message, or a
 * joined or listed room with a description, a size or privacy. Nothing
 * otherwise; nothing is looked up for one.
 */
function linkCardOf(link: ApronLink & { room: string }, server: string, context: MessageContext): MessageLinkCard | undefined {
	// The https form with its server, so a link without one opens the same place in a new tab too.
	const base = { href: writeApronLink({ server, room: link.room, message: link.message }), server: serverLabel(server) || server };
	if (link.message !== undefined) {
		const target = context.linked(link);
		if (!target) return undefined;
		const sender: MessageLinkCard['sender'] = { name: directory.name(target.from) };
		const avatar = directory.avatar(target.from);
		const hue = hueOf(directory.person(target.from)?.user_id);
		if (avatar) sender.avatar = avatar;
		if (hue !== undefined) sender.hue = hue;
		const card: MessageLinkCard = { ...base, kind: 'message', in: placeOf(target.room_id), sender, timestamp: idMillis(target.message_id), time: idWhen(target.message_id) };
		if (target.deleted) card.deleted = true;
		else card.snippet = snippetOf(target, 3, 280);
		return card;
	}
	const room = context.linkedRoom(link);
	const description = room?.description ? markdownText(room.description) : '';
	if (!room || (!description && room.members === undefined && !room.private)) return undefined;
	const thread = room.parentRoomId !== undefined;
	const card: MessageLinkCard = { ...base, kind: thread ? 'thread' : 'room', room: placeOf(room.id, thread) };
	if (room.parentRoomId !== undefined) card.in = placeOf(room.parentRoomId);
	if (description) card.description = description;
	if (room.members !== undefined) card.members = room.members;
	if (room.private) card.private = true;
	return card;
}

/**
 * A card for each link in it to a message, room or thread on this server that
 * has more to show than where it is (`linkCardOf`), up to `LINK_CARDS_MAX`.
 * Another server's link is its chip alone, and a link to the message itself has none.
 */
function linkCardsOf(event: MessageRecord, seen: Drawn, context: MessageContext): MessageLinkCard[] | undefined {
	const server = context.server;
	if (!server) return undefined;
	const cards: MessageLinkCard[] = [];
	for (const link of seen.links) {
		const room = link.room;
		if (cards.length >= LINK_CARDS_MAX || room === undefined || (link.server !== undefined && link.server !== server) || link.message === event.message_id) continue;
		const card = linkCardOf({ ...link, room }, server, context);
		// The same place written twice, with its server and without, is one card.
		if (card && !cards.some((other) => other.href === card.href)) cards.push(card);
	}
	return cards.length ? cards : undefined;
}

/**
 * Whether an embed previews a place one of `cards` already shows: an embed
 * whose `url` is a link to the same message, room or thread, written the way
 * the card's `href` is (`writeApronLink`), so the same place written with its
 * server or without, or with its keys in another order, is the same. Another
 * client may send its own preview of a link this one draws as a card; one of
 * the two is enough. A link with no card here keeps its embed.
 */
function previewedByCard(embed: Embed, cards: readonly MessageLinkCard[] | undefined, server: string | undefined): boolean {
	if (!cards || !server || typeof embed.url !== 'string') return false;
	const link = readPlaceLink(embed.url);
	if (!link || link.user !== undefined || (link.server !== undefined && link.server !== server)) return false;
	const href = writeApronLink({ server, room: link.room, message: link.message });
	return cards.some((card) => card.href === href);
}

/**
 * A room or thread a link names, as the page knows it: joined or opened
 * (`rooms`), else listed (`listed`, by `room_id`), else not at all.
 */
export function linkedRoomIn(rooms: readonly RoomSnapshot[], listed: ReadonlyMap<string, RoomListing>, roomId: string): LinkedRoom | undefined {
	const room = rooms.find((candidate) => candidate.id === roomId);
	if (room) return { id: roomId, parentRoomId: room.parentRoomId, description: room.description, members: memberTotal(room), private: room.private };
	const listing = listed.get(roomId);
	if (!listing) return undefined;
	// A listing without members asked for has none: its size isn't known.
	return { id: roomId, parentRoomId: listing.parentRoomId, description: listing.record.description, members: listing.memberCount ?? (listing.members.length || undefined), private: listing.record.private === true };
}

/**
 * How long a message's upload may pend before it shows as failed. Its write URL expires if it isn't used, and the
 * server drops a write that fails or doesn't start in time (§4.8.3); one still pending this long after its message
 * was sent won't finish (its sender left, or the server never dropped it), so it stops saying it's uploading.
 */
export const UPLOAD_STALE_MS = 10 * 60_000;

/** The embeds `embedProps` made, each with the embed it was made from. */
const embedSources = new WeakMap<EmbedProps, Embed>();
/** What `embedProps` made of each embed, and with which gate: the same embed under the same gate is the same props, so an unchanged row stays (`sameEmbed`). */
const madeProps = new WeakMap<Embed, { gate: MediaGate; props: EmbedProps }>();

/**
 * What the design system's Embed may draw of an embed: its media only where link previews may load from, and no
 * HTML, which only a sanitizer may hand it. The page draws each embed itself (`sourceEmbed`), but whatever draws it,
 * it draws nothing a gate hasn't seen.
 */
function embedProps(embed: Embed): EmbedProps {
	const gate = directory.mediaGate;
	const made = madeProps.get(embed);
	if (made?.gate === gate) return made.props;
	const { embed_id, kind, url, title, height, og } = embed;
	const props: EmbedProps = { embed_id, kind, url, title, height, ...(og ? { og: loadableOg(og, gate) } : {}) };
	embedSources.set(props, embed);
	madeProps.set(embed, { gate, props });
	return props;
}

/** The embed, as its message holds it, that a MessageView's embed was made from. */
export function sourceEmbed(props: EmbedProps): Embed | undefined {
	return embedSources.get(props);
}

/**
 * Its embeds with what each upload is doing: this client's own writes as they go, and one pending past
 * UPLOAD_STALE_MS as failed. Your own can be removed, but not the last thing in a message (§3.5: a message has text
 * or embeds; delete it instead), nor an upload still being written.
 */
function embedsIn(event: MessageRecord, row: MessageRow, context: MessageContext, seen: Drawn, name: string, cards?: readonly MessageLinkCard[]): MessageEmbed[] | undefined {
	const embeds = embedsOf(event);
	if (!embeds.length) return undefined;
	const uploads = context.uploads;
	// Not while waiting for the connection: removing one saves the message, which can't wait in the queue.
	const removable = row.caps.edit && !row.caps.textOnly && !row.caps.waiting && !row.selecting && (Boolean(seen.text.trim()) || embeds.length > 1);
	const detail = seen.time ? `${name} · ${seen.time}` : name;
	const shown = embeds.flatMap((embed, index) => {
		// An `append` embed has no card: its text continues the body (§4.8.5).
		if (embed.kind === 'append' || previewedByCard(embed, cards, context.server)) return [];
		const upload = (embed.embed_id ? uploads[embed.embed_id] : undefined) ?? stalled(embed, seen.timestamp);
		const item: MessageEmbed = { key: embed.embed_id ?? String(index), embed: embedProps(embed), detail };
		if (upload) item.upload = upload;
		if (removable && !(upload && !upload.failed)) item.removable = true;
		return [item];
	});
	return shown.length ? shown : undefined;
}

/**
 * An upload no one here is writing that is still pending UPLOAD_STALE_MS after its message was sent, as a failed
 * one: just that it failed, since why is only its sender's to know. Only such a row reads the clock, so it alone is
 * redone each minute.
 */
function stalled(embed: Embed, sent: number | undefined): MessageUpload | undefined {
	if (embed.kind !== 'upload' || embed.url || sent === undefined) return undefined;
	return minuteNow() - sent >= UPLOAD_STALE_MS ? { name: embed.title || 'File', failed: true } : undefined;
}

/**
 * A message's row as plain data (MessageView), from its record, where it sits
 * and what the viewer may do: everything the row shows is decided here, once
 * per change. The sender, body and time are kept per record until it or the
 * directory changes, and while nothing in the result changed the previous
 * view is handed back, so a row whose message didn't change doesn't redraw.
 */
export function messageView(event: MessageRecord, row: MessageRow, context: MessageContext): MessageView {
	const seen = draw(event);
	// A system message shows as a line, or as a card titled by its sender when scoped (Appendix A.1); in select mode as any other.
	const system = isSystem(event) && !row.selecting;
	const scope = systemScope(event.from.user_id);
	const notice = system && scope !== undefined;
	const sender = notice ? { user_id: event.from.user_id, name: seen.noticeTitle } : seen.sender;
	const view: MessageView = { id: event.message_id, sender, timestamp: seen.timestamp, time: seen.time, caps: row.caps };
	// A system line shows its text whatever it is; a message only text it has.
	if (seen.body && (system || seen.text)) view.body = seen.body;
	// Live text that continues the body (§4.8.5): the body and the text so far, as one, until a snapshot finishes it.
	const append = system ? undefined : liveAppendOf(event);
	if (append?.url) {
		const live = liveAppend(append.url);
		const streamed = live.text;
		if (streamed) view.body = appendedBody(event, streamed, live.live);
		if (live.live) view.writing = true;
	} else if (append?.waiting) {
		view.waiting = true;
	}
	const reply = replyOf(event, context);
	if (reply) view.reply = reply;
	if (!event.deleted && !system) {
		const cards = linkCardsOf(event, seen, context);
		if (cards) view.linkCards = cards;
	}
	if (!event.deleted) {
		const embeds = embedsIn(event, row, context, seen, seen.sender.name, view.linkCards);
		if (embeds) view.embeds = embeds;
		if (row.reactions.length) view.reactions = row.reactions;
	}
	if (row.grouped) view.grouped = true;
	if (event.deleted) view.deleted = true;
	if (system) view.system = true;
	if (scope) view.scope = scope;
	if (row.mention) view.mention = true;
	if (row.pinged) view.pinged = true;
	if (row.highlighted) view.highlighted = true;
	if (row.selecting) view.selecting = true;
	if (row.selected) view.selected = true;
	if (row.editing) view.editing = true;
	if (row.seenBy?.length) view.seenBy = row.seenBy;
	if (row.pending?.length) view.pending = row.pending;
	if (row.unconfirmed) view.unconfirmed = true;
	if (seen.editedBy && !system && context.editors) view.editedBy = seen.editedBy;
	if (seen.edited) {
		view.edited = true;
		if (seen.editedAt !== undefined) view.editedAt = seen.editedAt;
	}
	const last = made.get(event);
	if (last && sameView(last, view)) return last;
	made.set(event, view);
	return view;
}

/** A transient notice (§3.5, Appendix A.1) as a scoped notice's row: a card titled by its sender, dashed when only you got it. */
export function noticeView(notice: Notice): MessageView {
	return {
		sender: { user_id: notice.from.user_id, name: noticeTitle(notice.from) },
		timestamp: idMillis(String(notice.at)),
		body: bodyOf(notice.body),
		system: true,
		scope: systemScope(notice.from.user_id) ?? 'private'
	};
}

const KEYS = ['id', 'timestamp', 'time', 'grouped', 'deleted', 'system', 'scope', 'mention', 'pinged', 'highlighted', 'selecting', 'selected', 'editing', 'writing', 'waiting', 'editedBy', 'edited', 'editedAt', 'pending', 'unconfirmed'] as const;

function sameFields<T extends object>(a: T | undefined, b: T | undefined): boolean {
	if (a === b) return true;
	if (!a || !b) return false;
	const keys = Object.keys(a) as (keyof T)[];
	if (keys.length !== Object.keys(b).length) return false;
	// Loops rather than `every`, here and in `sameView`: asked of each row on every snapshot, a call per field adds up (perf budget).
	for (const key of keys) if (a[key] !== b[key]) return false;
	return true;
}

function sameList<T>(a: readonly T[] | undefined, b: readonly T[] | undefined, same: (x: T, y: T) => boolean): boolean {
	if (a === b) return true;
	if (!a || !b || a.length !== b.length) return false;
	return a.every((item, index) => same(item, b[index]));
}

const sameChip = (a: Chip, b: Chip) => a.emoji === b.emoji && a.count === b.count && a.mine === b.mine && a.title === b.title && a.label === b.label && a.pending === b.pending && a.suggested === b.suggested
	&& a.placeholder === b.placeholder && a.text === b.text && a.image?.src === b.image?.src && a.image?.width === b.image?.width && a.image?.height === b.image?.height;
const samePart = (a: string | MessageMention, b: string | MessageMention) => (typeof a === 'string' || typeof b === 'string' ? a === b : sameFields(a, b));

const sameSender = (a: MessageSender, b: MessageSender) =>
	a.user_id === b.user_id && a.name === b.name && a.handle === b.handle && a.avatar === b.avatar && a.hue === b.hue && sameList(a.roles, b.roles, Object.is);
const sameReply = (a: MessageReply, b: MessageReply) =>
	a.id === b.id && a.name === b.name && a.avatar === b.avatar && a.hue === b.hue && a.deleted === b.deleted && a.loading === b.loading && a.unloaded === b.unloaded && sameList(a.snippet, b.snippet, samePart);
const sameCard = (a: MessageLinkCard, b: MessageLinkCard) =>
	a.href === b.href && a.kind === b.kind && a.server === b.server && sameFields(a.in, b.in) && sameFields(a.room, b.room) && sameFields(a.sender, b.sender)
	&& a.timestamp === b.timestamp && a.time === b.time && a.deleted === b.deleted && sameList(a.snippet, b.snippet, samePart)
	&& a.description === b.description && a.members === b.members && a.private === b.private;
const sameEmbed = (a: MessageEmbed, b: MessageEmbed) => a.key === b.key && a.embed === b.embed && a.detail === b.detail && a.removable === b.removable && sameFields(a.upload, b.upload);

/** Whether two views of one record draw the same row. */
export function sameView(a: MessageView, b: MessageView): boolean {
	for (const key of KEYS) if (a[key] !== b[key]) return false;
	return a.body === b.body
		&& (a.sender === b.sender || sameSender(a.sender, b.sender))
		&& sameFields(a.caps, b.caps)
		&& a.seenBy === b.seenBy
		&& sameList(a.reactions, b.reactions, sameChip)
		&& sameList(a.linkCards, b.linkCards, sameCard)
		&& sameList(a.embeds, b.embeds, sameEmbed)
		&& (a.reply === b.reply || (a.reply !== undefined && b.reply !== undefined && sameReply(a.reply, b.reply)));
}
