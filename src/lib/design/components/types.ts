import type { Snippet } from 'svelte';
import type { ClassValue } from 'svelte/elements';
import type { MediaSrc, Sender } from './util';
export type { MediaSrc, Sender };

/** OpenGraph description of an embed (§4.8.1), `og:` prefix dropped, structured properties nested. */
export interface OG {
	title?: string;
	description?: string;
	site_name?: string;
	/** Each medium: its `url` where it may load, else what a click may load (`ask`), else neither. */
	/** `animated`: it may be (a GIF, say), so it may be held still (`EmbedProps.autoplay`). */
	image?: { url?: MediaSrc; type?: string; width?: number; height?: number; alt?: string; ask?: MediaAskProps; animated?: boolean };
	video?: { url?: MediaSrc; type?: string; width?: number; height?: number; ask?: MediaAskProps };
	audio?: { url?: MediaSrc; type?: string; ask?: MediaAskProps };
}

/** Media that waits for a click (MediaAsk): where it is, its site, and what Load, Always load and Block do. */
export interface MediaAskProps {
	/** Where it is, in full, for the viewer to judge before loading it. */
	url: string;
	/** The site it is on, as its host. */
	host: string;
	/** Loads it, this once. */
	onload: () => void;
	/** Trusts its site from now on; absent where it can't be (not `https:`). */
	ontrust?: () => void;
	/** Blocks its site from now on, over its trust; absent where it can't be (not `https:`). */
	onblock?: () => void;
}

/** One entry of `body.embeds` (§4.8). `kind` picks the renderer; unknown kinds render from `og`, else EmbedFallback (§3.5). */
export interface EmbedProps {
	embed_id?: string;
	kind: 'upload' | 'terminal' | 'iframe' | 'html' | (string & {});
	url?: string;
	title?: string;
	og?: OG;
	/** upload, sender side only: 0–1 while the HTTP write to `write_url` is in flight (§4.8.3); `failed` if it never completed, a string saying why. */
	progress?: number;
	failed?: boolean | string;
	/**
	 * upload, sender side only, while pending: the image on this device (an object URL), shown in its place until the
	 * server's copy arrives, with `progress` along its foot while it's written.
	 */
	local?: { src: string; width?: number; height?: number };
	/** upload: a detail line under the file name: what it is (size, type) on a file card without og media, or ahead of Uploading… while pending. */
	detail?: string;
	/**
	 * upload with og.image: a plain click (`plainClick`) on the picture calls this instead of following the link,
	 * to show it full screen in a MediaViewer. Other clicks still open the link in a new tab or window.
	 */
	onview?: (event: MouseEvent) => void;
	/**
	 * upload shown as a file card: a plain click (`plainClick`) on it calls this instead of following the link, to show
	 * the file full screen, such as a Markdown file in a DocViewer. Other clicks still open or download it.
	 */
	onpreview?: (event: MouseEvent) => void;
	/**
	 * upload with og.image: what a MediaViewer shows of the picture, on the link around it as `data-viewer-src`,
	 * `-title`, `-alt`, `-detail`, `-width` and `-height`, which a viewer reads to page through a timeline's images.
	 */
	viewer?: Partial<Omit<MediaItem, 'href'>>;
	/**
	 * With an animated og.image (`og.image.animated`): whether it plays by itself (true when omitted), for 5 seconds
	 * (`PLAY_FOR`) before it holds still. One that doesn't shows its first frame. An upload's has a button to play it
	 * on and pause it, whatever this says; a card's, in a link, has none.
	 */
	autoplay?: boolean;
	/** terminal (§4.8.6): live while `url` is set and not `done`. A terminal's plain text without `attach`; on the fallback card, a note in place of a link (EmbedFrame's, for an address it can't use). */
	text?: string;
	done?: boolean;
	/** terminal: what the header says once it isn't live, in place of Finished (such as Ended). */
	status?: string;
	/** terminal: an attachment that draws the screen in the box it is given, such as an xterm.js terminal; `text` otherwise. */
	attach?: (screen: HTMLElement) => void | (() => void);
	/**
	 * terminal: shows Expand in the header, which calls this with that button (focus goes back to it), to show the
	 * terminal full screen in a TerminalViewer. On a touch screen, a tap on the screen calls it too.
	 */
	onexpand?: (expand: HTMLButtonElement) => void;
	/** terminal: shows Copy in the header, which calls this to copy the screen's text; resolves whether it did, which Copy then says for a moment. */
	oncopy?: () => boolean | Promise<boolean>;
	/** terminal: shows Close in the header, which calls this to close it: hide its screen, and stop reading its stream. */
	onclose?: () => void;
	/** terminal: closed, so only its header shows, saying Closed, with Show (which calls `onshow`) in place of Close; only with `onshow`. */
	closed?: boolean;
	/** terminal, while `closed`: shows Show in the header, which calls this to show it again. */
	onshow?: () => void;
	/** terminal: the stream on a page of its own (such as terminal.apron.chat's), linked from the header, opening in a new tab. */
	page?: string;
	/** iframe: `height` is a suggestion, clamped to iframe-max-h; `live` false shows the paused placeholder. */
	height?: number;
	live?: boolean;
	onactivate?: () => void;
	/** html: ALREADY SANITIZED markup (DOMPurify or equivalent). */
	html?: string;
}

/** What an Embed component takes for its root, beside the embed's own fields. */
export interface EmbedAttributes {
	/** Classes for its root, added to its own. */
	class?: ClassValue;
	/** A `data-testid` for its root. */
	testid?: string;
}

/** An Embed component's props: the embed's fields, and its root's class and test id. */
export type EmbedComponentProps = EmbedProps & EmbedAttributes;

/** One chip per emoji, aggregated by you from the reaction sets (§4.7). */
export interface ReactionChip {
	/** The entry (§4.7): an emoji sequence, or a key such as `:partyparrot:`. Toggling sends it as it is. */
	emoji: string;
	/** A key shown as its image, such as a custom emoji's (`ext:emoji`). */
	image?: { src: MediaSrc; alt: string; width?: number; height?: number };
	/** A key the client can't show: a placeholder shape, the key its tooltip. */
	placeholder?: boolean;
	/** A key shown as text, such as `[Accept]`: one line, cut with an ellipsis where long. */
	text?: string;
	count: number;
	mine?: boolean;
	/** "You, Ada and Bob" for the tooltip */
	who?: string;
	/** The whole tooltip, in place of the one made from `who`. */
	title?: string;
	/** What a screen reader hears, in place of the emoji, count and what a click does. */
	label?: string;
	/** Your change to it waits to be confirmed: dimmed, as it isn't so yet. */
	pending?: boolean;
	/** Suggested by the message's sender and nobody's yet (`ext:suggest_reactions`): shown at a count of 0, faded; a click reacts with it. */
	suggested?: boolean;
}

/**
 * One of your actions the server hasn't confirmed yet, as a mark at the end of the row's text line (`PendingMarks`):
 * `waiting` (grey clock) goes by itself; `retrying` (orange) goes again by itself after a wait; `failed` (red) needs you.
 */
export interface PendingMark {
	/** Its action's id: what opening its menu names. */
	id: string;
	/** `sending` is a `waiting` one going now, connected: its answer not back yet. */
	state: 'waiting' | 'sending' | 'retrying' | 'failed';
	/** Its accessible name and tooltip, such as "Edit: queued". */
	label: string;
}

/** One pending action's part of a PendingMenu: what it is and waits for, in its state's tone, and what you can do. */
export interface PendingMenuSection {
	/** Its action's id: what choosing an item names. */
	id: string;
	/** What it is ("Message", "Reaction"), top left; and its status ("Queued", "Retrying", "Failed"), top right. */
	kind: string;
	status: string;
	/** One line of what it does, cut short to fit: its text, or the reaction and its message. */
	preview?: string;
	/** Whether it can be taken back: a trash button in its corner (Discard queued action), chosen as `discard`. */
	discardable?: boolean;
	/** Its request is out, its answer not back: a spinner in the corner, where the trash would be. */
	busy?: boolean;
	detail?: string;
	tone: PendingMark['state'];
	items: readonly { command: string; label: string }[];
	note?: string;
}

/** One button of a MessageActions toolbar. A new field goes in DockedActions' FIELDS too (a type error until it does). */
export interface MessageAction {
	id?: string;
	/** What a screen reader hears. */
	label: string;
	/** A short text glyph; omitted, the label shows. */
	glyph?: string;
	/**
	 * An icon (Icons'): the toolbar shows it alone, its name in the tooltip, and touch's menu shows it
	 * beside the glyph or label.
	 */
	icon?: Snippet;
	/** The key that does it while the message is focused (`R`): in the tooltip, and badged on it for the keyboard. */
	key?: string;
	/** The tooltip; none when omitted. */
	title?: string;
	/** A press. One that returns a promise resolving true, on an action with `done`, says so for a moment. */
	onclick?: (event: MouseEvent) => unknown;
	/** What the button says for a moment after its press worked, before the ⋯ actions close (Copy link: Copied). */
	done?: { label: string; glyph?: string };
	/** A toggle (`aria-pressed`), such as a quick reaction that is already yours. */
	pressed?: boolean;
	/** It opens a dialog beside it (`aria-haspopup`); `expanded` says whether that is open. */
	popup?: boolean;
	expanded?: boolean;
	/** An attachment for the button, such as one that closes the popup it opened when the button goes. */
	attach?: (button: HTMLElement) => void | (() => void);
	testid?: string;
	danger?: boolean;
	hidden?: boolean;
	/** Shown, and not for now: pressing it does nothing, and its tooltip (`title`) says why. */
	disabled?: boolean;
}

/** A backend the viewer connected. `label` defaults to the `server` frame's `name` or the host; `icon` is a viewer setting. */
export interface BackendEntry {
	id: string;
	label: string;
	icon?: MediaSrc;
	unread?: boolean;
	mentions?: number;
	state?: 'online' | 'offline';
}

/** waiting: `retry_after` · denied: don't reconnect until the user acts (§1.1) · reconnecting: also when a `pong` stops coming (§1) */
export type ConnectionState = 'connected' | 'connecting' | 'reconnecting' | 'waiting' | 'offline' | 'denied' | 'error';

/**
 * A user's `status` (§4.5) as a StatusDot draws it: here now, connected but
 * not looking, do not disturb, or gone (others see an invisible user as
 * offline); `invisible` is your own choice as `you` shows it, and `unknown`
 * any value this client doesn't know.
 */
export type Presence = 'online' | 'idle' | 'dnd' | 'offline' | 'invisible' | 'unknown';

/** One image in the MediaViewer. */
export interface MediaItem {
	/** The image to show: the full file where it may load, else its preview. */
	src: MediaSrc;
	alt?: string;
	/** What it is called, such as its file name. */
	title: string;
	/** One more line, such as who sent it and when. */
	detail?: string;
	/** The original, which Open original opens in a new tab. */
	href?: string;
	/**
	 * The original as an image to load, where it may load from: drawn in place of `src` (a preview, §4.8.4) once the
	 * image is zoomed past the preview's own pixels and the original has loaded.
	 */
	original?: MediaSrc;
	/** Its size, so the image keeps its shape while it loads. */
	width?: number;
	height?: number;
}

/** Where a Popover sits, in viewport px: beside what opened it on wide screens, a bottom sheet on narrow ones. */
export interface PopoverPlacement {
	/** `popover`: at `top` and `left`, `width` wide. `sheet`: along the bottom, full width, rounded only where it meets the page. */
	mode?: 'popover' | 'sheet';
	top?: number;
	left?: number;
	/** As a popover; a sheet is full width. */
	width?: number;
	/** Either way; omitted, it fits its content. */
	height?: number;
}

/** Someone who reacted, in a ReactorsPopover. */
export interface Reactor extends Sender {
	/** The viewer: "(you)" follows the name. */
	you?: boolean;
	/** Show `@user_id` under the name, where it tells people apart: another user listed or shown has the same name. Off by default. */
	handle?: boolean;
	/** The host of the server a remote user comes from (`ext:remote`), in parentheses after the name. */
	origin?: string;
}

/** A file on a draft (§4.8.4), as Attachments shows it. */
export interface AttachmentFile {
	name: string;
	/** The size it goes out at, after an image is shrunk; until it is known pass `preparing`. */
	size?: string;
	preparing?: boolean;
	kind?: 'image' | 'audio' | 'file';
	/** Previews an image or audio clip (an object URL). */
	src?: MediaSrc;
}

/** What a Composer hands its `field` snippet: how your own field reads, as its textarea would. */
export interface ComposerField {
	/** The placeholder: the Composer's `placeholder`, else "Message {room}" or "Reply in {thread}". */
	placeholder: string;
	disabled: boolean;
	/**
	 * The draft is a command (`canCommand`): the Composer sets the field in monospace and, by its `ap-composer-field`
	 * class, `autocapitalize="none"`, `autocorrect="off"` and `spellcheck="false"` on it while the Command tag shows.
	 */
	command: boolean;
	/** The field's accessible name: "Message", "Command", or "Edit message" where the Composer edits a sent message (`oncancel`). */
	label: string;
}

/** What a MarkdownEditor gives your own `field`: its class, for the editor's look, and its name, placeholder and state. */
export interface MarkdownEditorField {
	/** The field's class, `ap-mdedit-field`. */
	class: string;
	/** The field's accessible name, the editor's `label`. */
	label: string;
	placeholder: string;
	disabled: boolean;
}

/** What a RoomForm's own description field (`field`) is drawn with. */
export interface RoomFormField {
	/** The description's accessible name: "Room description" or "Thread description". */
	label: string;
	placeholder: string;
	/** Saving: it takes no typing until it's done. */
	disabled: boolean;
	/** How many lines tall it starts. */
	rows: number;
	/** Submits the form, as Ctrl+Enter (⌘+Enter) in the field may. */
	submit: () => void;
}

/**
 * What a room's or thread's description field is drawn with, wherever it is written (RoomForm, creating; the
 * DescriptionSheet, editing): its name and placeholder, saving or not, how tall it starts, and how it submits.
 */
export function descriptionField(thread: boolean, field: Omit<RoomFormField, 'label' | 'placeholder'>): RoomFormField {
	return {
		label: thread ? 'Thread description' : 'Room description',
		placeholder: thread ? 'What this thread is about, or what it settled. Shows on its card and at the top of the thread.' : 'What this room is for.',
		...field
	};
}

/**
 * What RoomForm draws a new thread's first message with: its name and placeholder, with the height and submit it's
 * given. Started on a message, it's a reply to that message's sender.
 */
export function firstMessageField(replyTo: string | undefined, field: Omit<RoomFormField, 'label' | 'placeholder'>): RoomFormField & { heading: string } {
	return replyTo !== undefined
		? { label: 'Reply', heading: `Reply to ${replyTo}`, placeholder: 'Your reply', ...field }
		: { label: 'First message', heading: 'First message', placeholder: 'The thread’s first message', ...field };
}

/** A room or thread a `#` can name, in the MentionPicker. */
export interface PickerRoom {
	id: string;
	title: string;
}

/** A role an `@` can name, in the MentionPicker: everyone else in the room who holds it (`@&role`). */
export interface PickerRole {
	role: string;
	/** How many people it mentions. */
	count: number;
	/** Held only by people who aren't here: faded, with this beside it ("Not in room"). */
	outside?: string;
}

/** An emoji a `:shortcode` can put in, in the MentionPicker. */
export interface PickerEmoji {
	/** The shortcode, without its colons. */
	id: string;
	/** The emoji itself, or what picking it inserts. */
	native: string;
	name: string;
	/** A custom emoji's image, shown in place of `native`. */
	image?: MediaSrc;
}

/**
 * A command in the CommandReference and the composer's CommandCard: its words after `/`, its hint (what follows the
 * name) and description, shown as written; `required`, what it fails without, each a word such as "reply" or
 * "attachment", shown as "Required: reply, attachment"; `inRoom`, one that acts on the room it's sent in ("In this
 * room"); `noRoom`, one that requires a room where there's none to name ("Needs a room", and not used); and
 * `replaced`, one of apron-web's own that a command the server lists by the same name takes the place of, crossed out
 * and saying so. A form (`emoji add`) is a command of its own.
 */
export interface ReferenceCommand {
	name: string;
	hint?: string;
	description?: string;
	required?: string[];
	inRoom?: boolean;
	noRoom?: boolean;
	replaced?: boolean;
}

/**
 * A command a `/` can name, in the MentionPicker, as the reference shows it, and the words its forms go on with (`add`
 * and `remove` after `emoji`). `browse`: not a command, the row after them that opens every command (a
 * CommandReference).
 */
export interface PickerCommand extends ReferenceCommand {
	forms?: string[];
	browse?: boolean;
}

/** A titled section of the CommandReference, such as the commands everyone can use. */
export interface ReferenceSection {
	title: string;
	commands: ReferenceCommand[];
}

/** Someone in a MemberList (§4.2.1). */
export interface MemberListPerson {
	user_id: string;
	/** Falls back to `user_id`. */
	name?: string;
	avatar?: MediaSrc;
	/** Their `status` (§4.5): a dot on the avatar; offline (or invisible) dims the row. */
	status?: Presence | (string & {});
	/** The status in words, instead of its own, such as for your own ("Invisible · others see you as offline"). */
	statusLabel?: string;
	roles?: string[];
	/** Show `@user_id` after the name, where someone else has the same one (§3.3). */
	handle?: boolean;
	/** The host of the server a remote user comes from (`ext:remote`), in parentheses after the name. */
	origin?: string;
	/** With `origin`: a muted hint after the name, such as when they last wrote here ("5m ago"); `statusLabel` says it in words. */
	hint?: string;
	/** You: marked "(you)", and never offered for removal. */
	you?: boolean;
	/** A system identity (`~`, Appendix A.1): nothing is sent to it, so its menu offers no Direct message. */
	system?: boolean;
}

/** One group of a MemberList: Online, Offline, or with key `members` the one list of a server without status (§4.5), which has no heading and never folds. */
export interface MemberListSection {
	key: string;
	label: string;
	people: MemberListPerson[];
}

/** What the viewer may do to a message, from the server's capabilities and who sent it: only real actions show. */
export interface MessageCaps {
	reply: boolean;
	edit: boolean;
	startThread: boolean;
	/** Pick it in select mode, to move it. */
	select: boolean;
	removeReply: boolean;
	/** Capability `reactions`: the React action and chips that toggle. */
	react: boolean;
	/** Copy link, under ⋯: a URL that opens this message where it is. */
	link: boolean;
	/**
	 * `edit` changes only the text: someone else's message that shares it with you (`ext:editors`). No delete,
	 * reply reference removal, or embed changes.
	 */
	textOnly?: boolean;
	/**
	 * Tick its task list checkboxes: on your own message, or one that shares its text with you (`ext:editors`).
	 * Saving it is an edit, which the server may refuse; the box goes back if it does.
	 */
	check?: boolean;
	/**
	 * Not connected: what asks the server and can't wait in the queue (starting a thread, removing a reply reference)
	 * shows as it would, disabled, saying it's for when you're back online, rather than going away. Reacting, editing
	 * and deleting are queued, and what stays here (Reply, Copy) works.
	 */
	waiting?: boolean;
}

/** Who sent a message, as its row shows them (§3.3): the kept user object, else the one it was posted under. */
export interface MessageSender {
	user_id: string;
	/** The display name; for a scoped notice, its title as the server names its sender. */
	name: string;
	/** `@user_id` beside the name, set only where it tells people apart: another user shows under the same name. */
	handle?: string;
	/** The host of the server a remote user comes from (`ext:remote`), in parentheses after the name: "Sam (chat.example)". */
	origin?: string;
	/** Badges beside the name (never part of it); absent when there are none. */
	roles?: string[];
	/** An avatar this client will load (§4.8.6); without one, initials. */
	avatar?: MediaSrc;
	/** The initials' tint, 0–360; absent keeps the denim placeholder. */
	hue?: number;
}

/** A mention in a reply's snippet (Appendix A.3), as a Mention that only reads: a user, or a room. */
export type MessageMention = { user_id: string; name: string; me?: boolean } | { roomId: string; name?: string; thread?: boolean; hash?: boolean } | { role: string };

/** The message a reply quotes (§3.5), resolved by you, maybe in another room. Without `id` it couldn't be found: "Message unavailable". */
export interface MessageReply {
	/** The quoted message's `message_id`, to jump to. */
	id?: string;
	name?: string;
	/** The host of the server its remote sender comes from (`ext:remote`), after the name: "Sam (chat.example)". */
	origin?: string;
	avatar?: MediaSrc;
	hue?: number;
	/** One line of its text (~120 chars, first line, no Markdown), mentions picked out. */
	snippet?: (string | MessageMention)[];
	deleted?: boolean;
	/** Without an `id`: it isn't found yet, but is being looked for. */
	loading?: boolean;
	/** With its `id`: it isn't loaded, and following it looks for it. */
	unloaded?: boolean;
}

/**
 * A link in a message to a message, room or thread (Appendix A.4), as a card under its text in the shape of a link
 * preview (EmbedCard): where it is as a path, server › room › what it is, then what you already know of it. Nothing
 * is fetched to draw it; one that would be its path alone is left to the link's chip. Following the link opens it.
 */
export interface MessageLinkCard {
	/** The link, in the https form with its server, also the list's key. */
	href: string;
	kind: 'message' | 'room' | 'thread';
	/** The server's host, first on the path. */
	server: string;
	/** The room a message, or a thread, is in: next on the path. */
	in?: LinkCardPlace;
	/** A room or thread itself: its name is the title. */
	room?: LinkCardPlace;
	/** Who sent a message, once it's loaded here: the title. */
	sender?: { name: string; avatar?: MediaSrc; hue?: number };
	/** Epoch ms of a loaded message's `message_id`: the tooltip on `time`. */
	timestamp?: number;
	/** When a loaded message was, pre-formatted, with its day when that isn't today. */
	time?: string;
	/** Up to three lines of a loaded message's text (no Markdown), mentions picked out. */
	snippet?: (string | MessageMention)[];
	deleted?: boolean;
	/** A room's or thread's description (§3.4) as plain text. */
	description?: string;
	members?: number;
	/** Only its members see it (§4.2.4). */
	private?: boolean;
}

/** A room or thread on a card's path or as its title, by the one rule (`roomName`); one not known here is its `room_id`. */
export interface LinkCardPlace {
	id: string;
	title?: string;
	thread?: boolean;
	unknown?: boolean;
}

/** A file being written to an upload embed, sender side (§4.8.3). */
export interface MessageUpload {
	name: string;
	width?: number;
	height?: number;
	/** 0–1 once the write started. */
	progress?: number;
	/** The write failed: why, where the sender's client knows, else just that it did. */
	failed?: string | true;
	/** The image on this device, as an object URL, shown until the server's copy arrives. */
	preview?: string;
}

/** One of a message's embeds (§4.8), as its row lists it. */
export interface MessageEmbed {
	/** Keys the list: the `embed_id`, else its place. */
	key: string;
	embed: EmbedProps;
	upload?: MessageUpload;
	/** Who sent it and when, for an image shown full screen. */
	detail?: string;
	/** Your own, and not the last thing in the message nor still being written: an (x) on its corner takes it off. */
	removable?: boolean;
}

/**
 * A message as its row draws it, plain data made from the record and what the viewer knows (who people are, what
 * they may do, what is selected). Build it once per change and pass it whole: nothing in it is derived again.
 */
export interface MessageView {
	/** The `message_id`; absent on a transient notice (§3.5), which is rendered, never stored. */
	id?: string;
	/** Read receipts (§4.6, a private room's members): those who have read up to this message and no further. */
	seenBy?: Face[];
	sender: MessageSender;
	/** Epoch ms of the creation `log_id` (the `message_id`): the time and its tooltip. */
	timestamp?: number;
	/** The short time, pre-formatted; without a timestamp it's all that shows. */
	time?: string;
	/** ALREADY SANITIZED markup of the text; absent when a message has none. `code` when it holds code blocks to decorate, `tasks` task list checkboxes. */
	body?: { html: string; markdown?: boolean; code?: boolean; tasks?: boolean };
	/** Who saved its text, by name, when someone other than its sender did (`ext:editors`): an amber edited dot that opens to "edited by Name", so their words don't read as the sender's. */
	editedBy?: string;
	/** Changed after it was posted (a snapshot later than its creation: a save, a file or output arriving, a move): a grey dot at the end of its last line that opens to "edited" when pointed at, or the message is focused or held. */
	edited?: boolean;
	/** Epoch ms of the edit, for the mark's tooltip. */
	editedAt?: number;
	reply?: MessageReply;
	/** The messages, rooms and threads its links point to, as cards under its text; none on a tombstone. */
	linkCards?: MessageLinkCard[];
	embeds?: MessageEmbed[];
	/** Chips under the message; none on a tombstone. */
	reactions?: ReactionChip[];
	/** Continuation of the previous sender's group: no avatar or header, the time on hover. Ignored on a reply. */
	grouped?: boolean;
	/** Tombstone (§4.4): body and reactions hidden. */
	deleted?: boolean;
	/** A system message (Appendix A.1): a quiet line, or with `scope` a card titled by its sender. Neither has actions. */
	system?: boolean;
	/** Who else got a system message: everyone on the server, the room, or only you. */
	scope?: 'server' | 'room' | 'private';
	/** `body.mentions` lists the viewer (§3.5). */
	mention?: boolean;
	/** First render after the mention arrived: one ring pulse. */
	pinged?: boolean;
	highlighted?: boolean;
	/** Select mode is on for the pane: a message you may `select` shows a check, and clicks pick it. */
	selecting?: boolean;
	selected?: boolean;
	/** Its editor is open: no toolbar. */
	editing?: boolean;
	/** Its text is still arriving (an `append` embed, §4.8.5): a quiet Writing… after it. */
	writing?: boolean;
	/** Its text waits for its writer to start (an `append` embed without `url`, §4.8.5): a quiet Waiting to stream… after it. */
	waiting?: boolean;
	/** Your actions on it not yet confirmed, oldest first: marks at the end of its text line, each opening its menu (`on.pending`). */
	pending?: readonly PendingMark[];
	/** Its text (or its tombstone) is yours not yet confirmed (unsent, an edit, a delete): dimmed slightly. */
	unconfirmed?: boolean;
	caps?: MessageCaps;
}

/**
 * What a Message's controls do, one object for every row. Each gets the row's view; leave out what you don't offer.
 * The rest is yours to wire up: what a click on a person or a room opens, and how code blocks are decorated.
 */
export interface MessageHandlers {
	reply?: (view: MessageView) => void;
	/** Toggle your reaction with this emoji (a chip, or a pick). */
	react?: (view: MessageView, emoji: string) => void;
	/**
	 * The emoji the toolbar offers to react with in one press, ahead of React, such as the ones you used last. Read as
	 * the pointer or focus reaches the row, so they keep their places while it is there.
	 */
	quick?: () => readonly string[];
	/** The React action: open your picker beside its button. */
	pick?: (view: MessageView, anchor: HTMLElement) => void;
	/** Whether that picker is open for this message, for the button's `aria-expanded`. */
	picking?: (view: MessageView) => boolean;
	/** An attachment for the React action's button, such as one that closes your picker when the button goes. */
	pickAnchor?: (button: HTMLElement) => void | (() => void);
	/** A right-click or long press on a chip: show who reacted, beside it. */
	reactors?: (view: MessageView, emoji: string, chip: HTMLElement) => void;
	edit?: (view: MessageView) => void;
	delete?: (view: MessageView) => void;
	startThread?: (view: MessageView) => void;
	/** A pending mark (`view.pending`) was pressed: open its menu beside it. */
	pending?: (view: MessageView, id: string, anchor: HTMLElement) => void;
	/** Copy the message's link; resolves whether it was copied, and Copy link says so for a moment. */
	copyLink?: (view: MessageView) => Promise<boolean>;
	/** Copy text, under ⋯ below Copy link: the message's text as written (a markdown body's Markdown); resolves whether it was copied. */
	copyText?: (view: MessageView) => Promise<boolean>;
	/** In select mode: toggle this message, or with `range` fill the selection to it. */
	select?: (view: MessageView, range: boolean) => void;
	/** Enter select mode with this message picked: Select under ⋯, a shift-click, `x`, or a long press. */
	beginSelect?: (view: MessageView) => void;
	removeReply?: (view: MessageView) => void;
	removeEmbed?: (view: MessageView, embed: EmbedProps) => void;
	/** A room mention was clicked (Appendix A.3). */
	openRoom?: (roomId: string) => void;
	/** A click outside select mode, such as on a mention or the sender: open their profile if it names someone, and say whether it did. */
	openProfile?: (target: EventTarget | null) => boolean;
	/** The reply's (`view`'s) quote: go to the message it quotes, looking for it if it isn't loaded. */
	jump?: (messageId: string, view: MessageView) => void;
	/** A transient notice's ×: put it away. Offered only for notices that were never stored, which are gone on reload anyway. */
	dismiss?: (view: MessageView) => void;
	/** Decorate the code blocks in a body (highlighting; `copy` adds Copy buttons, on a notice). Runs again when the body changes. */
	code?: (body: HTMLElement, copy: boolean) => void | (() => void);
	/**
	 * A task list item's checkbox was checked or unchecked, on a message whose `caps.check` allows it: save the text with it so. `line` is its
	 * `data-task-line`. Resolves whether it was saved (false puts the box back); offering it enables the boxes.
	 */
	toggleTask?: (view: MessageView, line: number, checked: boolean) => boolean | Promise<boolean>;
}

/** The `data-testid`s a Message puts on its parts, for whoever queries them. */
export interface MessageTestids {
	row?: string;
	handle?: string;
	reply?: string;
	/** Each card for a message, room or thread its links point to. */
	linkCard?: string;
	reactions?: string;
	chip?: string;
	select?: string;
	/** Its edited dot. */
	edited?: string;
	/** The Writing… of a message whose text is still arriving. */
	writing?: string;
	/** The Waiting to stream… of a message whose text waits for its writer. */
	waiting?: string;
	/** Each pending mark (`PendingMarks`). */
	pending?: string;
	/** Its read receipts (`seenBy`). */
	receipts?: string;
}

/** A status line's tone: StatusBanner colors its line with it. */
export type Tone = 'ok' | 'warn' | 'danger';

/** One option of a CheckList: its value, a title, and optionally a line saying what it does (without one, the row is a single line). */
export interface CheckOption {
	value: string;
	title: string;
	text?: string;
	/** Can't be changed here; `note` can say why. */
	disabled?: boolean;
	/** A short muted note beside the title, such as why it is disabled, or "Desktop only". */
	note?: string;
}

/** One choice of a MenuButton: its value, a label, and an optional muted hint after it. */
export interface MenuChoice {
	value: string;
	label: string;
	hint?: string;
	/** A `data-testid` for its item. */
	testid?: string;
	/** A submenu: the item opens these choices beneath it, and is not a choice itself. */
	choices?: MenuChoice[];
}

/** A ContextMenu's choice: a MenuChoice, led by an `icon` (a snippet drawing a 16px icon, hidden from assistive tech) and `danger` for one that takes something away. */
export interface ContextMenuChoice extends MenuChoice {
	icon?: Snippet;
	danger?: boolean;
}

/** What a wait the server asked for (`retry_after`, §1.1) holds back: pages of history (`history`), sending (`message`), or files (`upload`). */
export type LimitScope = 'history' | 'message' | 'upload';

/** A person's face, in Faces: their avatar, or initials tinted by `hue`, and their `status` where one face shows alone. */
export interface Face {
	user_id: string;
	/** Falls back to `user_id`. */
	name?: string;
	/** An avatar this client will load (§4.8.6). */
	src?: MediaSrc;
	/** The initials' tint, 0–360, such as one made from the `user_id`. */
	hue?: number;
	/** Their `status` (§4.5), on a face shown alone. */
	status?: Presence | (string & {});
	/** The status's words instead of its own. */
	statusLabel?: string;
	/** The host of the server a remote user comes from (`ext:remote`): a globe in place of the status, on a face shown alone. */
	remote?: string;
}

/** Someone in a PeoplePicker's list of people to pick (PrivateRoomForm, AddMembersForm). */
export interface PickPerson extends Face {
	/** Shown under the name, such as why they can't be picked. Defaults to `@user_id`. */
	detail?: string;
	/** Words at the row's end while they aren't picked, such as "Already talking · Open". */
	tag?: string;
	/** You already have a conversation with just them: picking them alone opens it ("Already talking · Open"). */
	existing?: boolean;
	/**
	 * A set of people rather than one, such as everyone with a role (`@mod`): the `user_id`s it picks together, and its
	 * row has a check once they're all picked. Its own `user_id` names the set, such as the role, and is no one's.
	 */
	group?: string[];
}

/** A message a SearchPanel found: where and when, by whom, and a line of it with the words searched for marked. */
export interface SearchResult {
	kind?: 'message';
	/** Its `message_id`. */
	id: string;
	/** A heading over it where it differs from the result before's. */
	group?: string;
	/** The room it is in, or "Thread title · Room" for a thread's. */
	room: string;
	/** The sender's display name. */
	who: string;
	/** When it was posted, such as "Mar 3, 14:02". */
	when?: string;
	/** The exact time, for the tooltip. */
	exact?: string;
	/** Its text around a match, in runs, each match marked. */
	parts: { text: string; match: boolean }[];
}

/** A room or thread a SearchPanel found: its title with what matched marked, where it is, and whether you're in it. */
export interface RoomResult {
	kind: 'room';
	/** Its `room_id`. */
	id: string;
	/** A heading over it where it differs from the result before's, such as "Joined" or "Not joined". */
	group?: string;
	/** Its title, in runs, each match marked. */
	parts: { text: string; match: boolean }[];
	/** It is a thread, drawn as a ThreadItem; else a room, drawn as a RoomItem. */
	thread?: boolean;
	/** A thread's room, on a line under its title, where it isn't the room searched. */
	parent?: string;
	/** What it's about, as one line of text. */
	description?: string;
	/** A line under its title in place of its room or what it's about, such as "Back to the room". */
	detail?: string;
	/** What it's named to a screen reader, in place of its title, such as "Back to General". */
	label?: string;
	/** You joined it: one you haven't is drawn as the rooms list draws one listed to join. */
	joined: boolean;
	private?: boolean;
	/** Who a private room is with (RoomItem's `faces`). */
	faces?: Face[];
	/** What's new in it, as the rooms list counts it. */
	unread?: number;
	mentions?: number;
	muted?: boolean;
	/** When a thread you haven't joined was last active (ThreadItem's `ago`). */
	ago?: { text: string; datetime?: string; title?: string };
}

/** What a SearchPanel can be switched between, such as rooms and messages: a name, and its shortcut. */
export interface SearchMode {
	id: string;
	label: string;
	/** Its shortcut, as the platform writes it ("Ctrl K"), shown after its label. */
	keys?: string;
	/** The same, as `aria-keyshortcuts` names it ("Control+K", "Meta+K"). */
	shortcut?: string;
}

/** A line after a SearchPanel's results, such as what was searched, and a button beside it, such as to load more. */
export interface SearchFoot {
	note?: string;
	/** The button, if any, and what pressing it does. */
	label?: string;
	onclick?: () => void;
	/** Under way: the button waits, and says so. */
	busy?: boolean;
}

/** One of your private rooms, offered to leave in a PrivateRoomForm at the limit. */
export interface PickRoom {
	id: string;
	name: string;
	faces: Face[];
	/** One more line, such as when it was last active. */
	detail?: string;
	/** Leaving it is in flight. */
	leaving?: boolean;
}

/** A backend signed in to before, as the connect screen offers it again (ConnectPage `recent`). */
export interface RecentBackend {
	/** Its address (§1): what it is known by, always shown. */
	url: string;
	/** What to call it: its `title` (§3.1), else its host. */
	label?: string;
	/** Its `avatar` (§3.1), loaded as a user's is (§4.8.6); initials without one. */
	avatar?: MediaSrc;
	/** Starred: kept at the top of the list until unstarred. */
	starred?: boolean;
	/** Picking it opens it in a new tab (Connect to another server…): a new-tab icon ends its row. */
	newTab?: boolean;
}

/** The server in the connect screen's Server field, once it has answered: how it shows itself (§3.1), beside its address. */
export interface ConnectServer {
	/** Its `title`, else its host. */
	name: string;
	/** Its address (§1), always shown with the name, since a title and an avatar can be copied (§5.3). */
	address: string;
	avatar?: MediaSrc;
}

/** A keyboard shortcut, as KeyboardShortcuts lists it: what it does, where, and its keys. */
export interface Shortcut {
	/** What it does, such as "Search local history". */
	label: string;
	/** Where it works, when not everywhere, such as "In an empty composer". */
	where?: string;
	/** Its keys: each alternative a combination pressed together, each key as written on it (`['⌘', 'K']`, `['Esc']`). */
	keys: string[][];
}

/** A titled group of KeyboardShortcuts' shortcuts, such as those of the composer. */
export interface ShortcutGroup {
	title: string;
	/** Where all of its shortcuts work, when not everywhere, such as "On a message": said once, under the title. */
	where?: string;
	shortcuts: Shortcut[];
}

/**
 * How a room or thread is shared with other servers (`ext:remote`): its words ("Shared host · with b.example", "Shared
 * remote · hosted by a.example"), a longer line for a tooltip, and whether it lives on another server (`remote`, a
 * mirror room) rather than this one, which shares it out. Rows draw a globe for it: outlined for a room hosted here,
 * shaded for a remote one.
 */
export interface Federation {
	text: string;
	title: string;
	remote: boolean;
}
