import { untrack } from 'svelte';
import { mentionClass, mentionLabel, type Mention, type MentionPerson } from '$lib/protocol/markdown';
import { chipTasks, chipText, collapseMentions, deleteAtTask, draftLength, draftMentions, draftText, insertMention, insertText, mentionQuery, normalizeDraft, partLength, unchip, type DraftChip, type DraftPart } from './draft';
import { continueList, continueQuote, expandTask, quotePasted } from './list-continue';
import { outsideRoles, roomRoles, searchRoles, type RoleSuggestion } from './role-mentions';
import { isAutocompleteDismissed, type DismissedAutocomplete } from './autocomplete-dismiss';
import { emojiQuery as findEmojiQuery, searchEmoji, withCustomEmoji, type EmojiQuery, type EmojiSuggestion } from './emoji-autocomplete';
import { customEmoji } from './custom-emoji.svelte';
import { roomQuery as findRoomQuery, searchRooms, type RoomQuery, type RoomSuggestion } from './room-autocomplete';
import { BROWSE_COMMANDS, commandQuery as findCommandQuery, type CommandOffer, type CommandQuery, type CommandSuggestion } from './command-query';
import type { EmojiMartData } from '@emoji-mart/data';
import { loadEmojiData } from './emoji-picker.svelte';
import { directory } from './directory.svelte';
import { enterAction, handheld } from './handheld';
import { draftFacts, isCommand, sameFacts, type DraftFacts } from '$lib/design/components/compose';
import type { TextEdit } from './text-edit';

/**
 * Where a message is written, the composer's and the message editor's
 * alike: a plain-text editable (`ComposerEditable`) whose mentions are
 * non-editable name chips, `@user_id` in the text (Appendix A.3), or `@&role`
 * for everyone here with a role, and the autocomplete for `@` people and
 * roles, `#` rooms, `:` emoji and, in the composer, `/` commands. One of these per
 * field, made as its component (`MessageField`) starts, which draws the
 * field and the picker from it.
 */

const MENTION_MATCHES_MAX = 8;
/** At most this many of the `@` picker's places go to roles, after anyone named exactly. */
const ROLE_MATCHES_MAX = 3;

/** A suggestion in the `@` picker: a person, or a role (`@&role`). */
export type MentionMatch = MentionPerson | RoleSuggestion;

/** The draft as the field holds it, and the caret in it: what one read of the field gives. */
type Read = { parts: DraftPart[]; caret: number | undefined };

/** A change that takes at least this many words out of the draft at once keeps the draft as it was, to restore (`DraftLoss`). */
export const LOSS_MIN_WORDS = 8;
/** Restoring offers back the draft it replaced only when that takes at least this many words out: more than a stray key. */
export const SWAP_MIN_WORDS = 3;
/** No change takes `LOSS_MIN_WORDS` out while it shortens the draft by less, a word being a character at least: most keys stop here. */
const LOSS_MIN_CHARS = LOSS_MIN_WORDS;

/**
 * The draft as it was before one change took a lot of it out (`LOSS_MIN_WORDS`): selecting it all and typing over it,
 * cutting or deleting it. Restore (`DraftField.restore`) puts it back: on a phone too, where there's no Ctrl+Z, and after
 * the changes the field draws itself, which the browser's undo doesn't know of. Restoring keeps the draft it replaces
 * the same way, so the two swap back and forth and nothing is lost.
 */
export interface DraftLoss {
	/** The draft as it was. */
	readonly parts: DraftPart[];
	/** Its length in caret positions (`positionText`: a chip as its `@user_id`). */
	readonly length: number;
	/** Its text, as `commit` publishes it (`draftText`): the draft coming back to it (the browser's own undo) lets it go. */
	readonly text: string;
	/** Where the caret goes as it's put back: the end of what the change took out. */
	readonly caret: number;
	/** How many words the change took out (`countWords`): what the bar says. */
	readonly words: number;
}

/** Where `after` differs from `before`: past what both start with, up to what both end with, as positions in `before`. */
function changed(before: string, after: string): { from: number; to: number } {
	let from = 0;
	while (from < after.length && from < before.length && before[from] === after[from]) from++;
	let same = 0;
	while (same < after.length - from && same < before.length - from && before[before.length - 1 - same] === after[after.length - 1 - same]) same++;
	return { from, to: before.length - same };
}

/** The words in `text`, as the reader's language splits them (`Intl.Segmenter`, which a language written without spaces needs). */
export function countWords(text: string): number {
	if (typeof Intl.Segmenter !== 'function') return text.split(/\s+/).filter(Boolean).length;
	let words = 0;
	for (const segment of new Intl.Segmenter(undefined, { granularity: 'word' }).segment(text)) if (segment.isWordLike) words++;
	return words;
}

/** How far back an `@` can start a mention query: `mentionQuery` takes up to 64 characters after it. */
const MENTION_REACH = 65;

/**
 * Whether the line before the caret, as far back as a query can start, holds an `@`, `#` or `:`: else no mention,
 * room or emoji query can be open at it (`mentionQuery`, `roomQuery`, `emojiQuery`). `text` has one character per caret
 * position (`positionText`), a chip as its `@id`.
 */
function nearTrigger(text: string, caret: number): boolean {
	const from = Math.max(text.lastIndexOf('\n', caret - 1) + 1, caret - MENTION_REACH);
	for (let at = caret - 1; at >= from; at--) {
		const char = text[at];
		if (char === '@' || char === '#' || char === ':') return true;
	}
	return false;
}

/** How the field's component takes part. */
export interface DraftHost {
	/** The draft as sent; set as it is typed, and drawn with its mentions as chips when set from outside. */
	value: string;
	/** The `user_id`s the draft mentions, for `body.mentions` (§3.5): one per chip. */
	mentions: string[];
	/** Who an `@` can name. */
	readonly people: MentionPerson[];
	/** Who else an `@` can name though they aren't here (`outside`): read only once something is typed after it. */
	readonly outsiders?: MentionPerson[];
	/**
	 * The mentions that won't reach anyone as the draft would go: a `user_id`, or `&role` for a role's chip. Their chips
	 * are greyed (`ap-mention-quiet`); `markQuiet` redraws them as it changes.
	 */
	readonly quiet?: ReadonlySet<string>;
	/** Rooms and threads a `#` can name. */
	readonly rooms: RoomSuggestion[];
	/** More `user_id`s that are people, beyond `people` and the directory: an `@` of one is a mention. */
	readonly known?: readonly string[];
	/**
	 * Which pane's draft the field holds, where one field writes each room's and thread's in turn (the composer): a
	 * draft kept to restore stays with its pane, shown again as the field comes back to it. Unset, one draft.
	 */
	readonly pane?: string;
	readonly disabled: boolean;
	/** Enter where it sends (or saves): `enterAction`, with no picker taking it. */
	submit(): void;
	/**
	 * A key no picker took that types no character (Escape, an arrow, Enter), before Enter's: the caller's own, such as
	 * ↑ in an empty composer. True when it took it. Typing doesn't ask.
	 */
	key?(event: KeyboardEvent): boolean;
	/**
	 * Enter starts a new line, and Ctrl+Enter or ⌘+Enter sends: for writing at length (the composer's full panel),
	 * where a message has many lines. Unset, Enter sends (`enterAction`).
	 */
	readonly newlineOnEnter?: boolean;
	/** The draft changed by typing or a pick, not set from outside. */
	oninput?(): void;
	/** The draft was emptied from outside, as sending it does: not by typing. */
	oncleared?(): void;
	/** The mention picker opened: a moment to refresh who can be named. */
	onmention?(): void;
	/**
	 * The commands a `/` at the draft's start can name (`ext:command_list`, with apron-web's own: `mergeCommands`):
	 * only the composer offers them. While they are on their way (no `complete`), the picker waits for them.
	 */
	readonly commands?: CommandOffer;
	/**
	 * Whether the picker can show, read only once one would open: false while its code is still on its way (it loads
	 * on demand), when the keys stay the field's, as what shows says. Unset, it always can.
	 */
	readonly pickerShown?: boolean;
}

export class DraftField {
	private readonly host: DraftHost;
	/** The open picker's ID, which the field names in `aria-controls`. */
	readonly pickerId: string;
	/** The field; `bind:element` on its `ComposerEditable`. */
	element = $state<HTMLDivElement | undefined>();
	/** Nothing is in the field: its placeholder shows. */
	empty = $state(true);
	/**
	 * What the composer asks of the draft (blank, past one line, a command, with a link): replaced only as one of them
	 * changes, so what reads them isn't asked again on every key, as it would be reading the draft itself.
	 */
	facts = $state.raw<DraftFacts>(draftFacts(''));
	/** `facts` as last set, a plain copy: reading the state itself would cost each key what it is here to save. */
	private lastFacts = draftFacts('');
		/** The text after `@` at the caret, or undefined when the picker is closed. */
	query = $state<string | undefined>();
	/** The `:shortcode` or `#room` at the caret, while its picker is open. */
	emojiFound = $state<EmojiQuery | undefined>();
	roomFound = $state<RoomQuery | undefined>();
	/** The command at the draft's start, while the caret is in its words (`commandQuery`). */
	commandFound = $state.raw<CommandQuery | undefined>();
	/** The draft (after its `/`) while a command's arguments are typed, which `commandInfo` names the command of. */
	private infoText = $state<string | undefined>();
	/**
	 * A command's arguments are being typed (`infoText` is set): what the field's picker reads before `commandInfo`,
	 * so that a draft that is no command reads no more than it did.
	 */
	infoOpen = $state(false);
	/**
	 * The command the draft names while its arguments are typed (`CommandOffer.describe`): its entry alone, shown and
	 * kept shown as they are, and as the commands arrive or change, to inform. No listbox: the field keeps its keys.
	 */
	commandInfo: CommandSuggestion | undefined;
	/** The command name Escape put its list or entry away for: it stays away till the name typed changes. */
	private commandDismissed: string | undefined;
	/**
	 * Whether `commandFound` or `commandInfo` is set, as a plain field: the check on every key typed reads this, as reading the state
	 * costs the type-composer probes a call a key.
	 */
	private commanded = false;
	/** The keyboard moved through the list (↑ ↓): only then does Enter take Browse all commands, its last row. */
	private arrowed = false;
	private dismissedAutocomplete = $state<DismissedAutocomplete | undefined>();
	private emojiData = $state.raw<EmojiMartData | undefined>();
	private active = $state(0);
	/** Where the `@` being completed starts, in the draft text. */
	private anchor = 0;
	/** The draft text the field shows, and the field showing it. */
	private shown: { field: HTMLElement; text: string } | undefined;
	/** The draft's parts as last published (`commit`): what a loss keeps to put back. */
	private shownParts: DraftPart[] = [];
	/** The draft kept from a change that took a lot of it out, which Restore puts back: its bar is drawn over the field. */
	loss = $state.raw<DraftLoss | undefined>();
	/** `loss`, as a plain field: what `commit` and `restore` read, where reading the state would cost a call. */
	private lost: DraftLoss | undefined;
	/**
	 * The draft as it was when a composition began (an input method's, or a phone keyboard's word): a loss is measured
	 * against it as the composition ends, not at each step of it, where turning kana into kanji shortens the text.
	 */
	private composedFrom: { parts: DraftPart[]; text: string } | undefined;
	/**
	 * The change on its way is a paste or a drop (`beforeinput`): it can put in more than it takes out, so it is looked at
	 * whatever the lengths, and a loss counts every word it took out (`noteLoss`). Set at each `beforeinput`, and cleared
	 * by the next change published (`commit`), whatever it is.
	 */
	private pasting = false;
	/** A paste being typed in again, its lines quoted (`quotePaste`): the change it makes is still a paste. */
	private requoting = false;
	/** The pane `lost` is kept for (`DraftHost.pane`). */
	private lostPane: string | undefined;
	/** The drafts kept to restore for the other panes, each shown again as the field comes back to its pane. */
	private readonly paneLosses = new Map<string | undefined, DraftLoss>();
	/**
	 * The draft another pane opened on (`reset`), until it is drawn or typed in: drawn, it is that pane's, not a draft
	 * sent. Read as the pane changes, not in an effect, which would run with every key.
	 */
	private opened: string | undefined;
	/** The selection in the draft text when the field last lost focus: where a picked emoji or a mention goes. */
	private lastSelection: { start: number; end: number } | undefined;
	/** A phone or tablet, where Enter starts a new line (`enterAction`). */
	private readonly onHandheld = handheld();

	matches: MentionMatch[];
	/** The roles someone else here holds, which an `@` can name. */
	roles: RoleSuggestion[];
	private roleIds: string[];
	/**
	 * The roles only people who aren't here hold (`outsideRoles`): a chip and a picker's suggestion like any, its chip
	 * mentioning them. Read only for a draft that might name one (`@&`), or a picker with something typed.
	 */
	private outsideRoles: RoleSuggestion[];
	private allRoleIds: string[];
	/** The server's custom emoji first (`ext:emoji`, once their catalog has arrived), then the standard ones. */
	emojiMatches: EmojiSuggestion[];
	/** The IDs a typed `#room_id` collapses into a chip for. */
	private roomIds: string[];
	roomMatches: RoomSuggestion[];
	/** The commands the one at the caret can be, and whether Enter takes one: undefined where none shows. */
	private commandCompletion: { suggestions: CommandSuggestion[]; enter: boolean } | undefined;
	commandMatches: CommandSuggestion[];
	pickerOpen: boolean;
	roomPickerOpen: boolean;
	/** Opens once the commands are known, rather than showing "no match" meanwhile. */
	commandPickerOpen: boolean;
	/** Opens once the emoji data has loaded, rather than showing "no match" meanwhile. */
	emojiPickerOpen: boolean;
	/**
	 * The open picker (at most one is): how many suggestions it has, how to
	 * take one, and whether Enter does (Tab always does). A bare `#` lists
	 * rooms to browse, but Enter there still sends or breaks the line.
	 */
	private completion: { count: number; take: (index: number) => void; enter: boolean; enterAt?: number } | undefined;
	activeIndex: number;
	/** The field's autocomplete attributes, naming the open picker. */
	aria: { 'aria-autocomplete': 'list'; 'aria-controls': string | undefined; 'aria-activedescendant': string | undefined };

	/** Made as the field's component starts: it draws a draft set from outside (a saved draft, a cleared field) with its mentions as chips. */
	constructor(host: DraftHost, pickerId: string) {
		this.host = host;
		this.pickerId = pickerId;
		// The draft the field opens on (one kept, or written before a recording), before it is drawn and first committed.
		this.facts = this.lastFacts = draftFacts(untrack(() => host.value));
		this.lostPane = untrack(() => host.pane);
		this.roles = $derived(roomRoles(host.people));
		this.roleIds = $derived(this.roles.map((suggestion) => suggestion.role));
		this.outsideRoles = $derived(host.outsiders?.length ? outsideRoles(host.outsiders, this.roleIds) : []);
		this.allRoleIds = $derived(this.outsideRoles.length ? [...this.roleIds, ...this.outsideRoles.map((suggestion) => suggestion.role)] : this.roleIds);
		this.matches = $derived(this.query === undefined ? [] : this.matching(this.query));
		this.emojiMatches = $derived(this.emojiFound && this.emojiData ? withCustomEmoji(customEmoji.catalog, this.emojiFound.query, searchEmoji(this.emojiData, this.emojiFound.query), (emoji) => directory.mediaGate.src(customEmoji.image(emoji).src)) : []);
		this.roomIds = $derived(host.rooms.map((room) => room.id));
		this.roomMatches = $derived(this.roomFound ? searchRooms(host.rooms, this.roomFound.query) : []);
		this.commandCompletion = $derived(this.commandFound && host.commands?.ready ? host.commands.complete(this.commandFound) : undefined);
		this.commandInfo = $derived.by(() => {
			if (this.infoText === undefined || !host.commands?.ready) return undefined;
			const info = host.commands.describe(this.infoText);
			// Put away with Escape: it stays away while the same command is named.
			if (info && info.name === this.commandDismissed) return undefined;
			this.commandDismissed = undefined;
			return info;
		});
		this.commandMatches = $derived(this.commandCompletion ? [...this.commandCompletion.suggestions, BROWSE_COMMANDS] : []);
		this.pickerOpen = $derived(this.query !== undefined && !host.disabled);
		this.roomPickerOpen = $derived(this.roomFound !== undefined && !host.disabled);
		this.commandPickerOpen = $derived(this.commandCompletion !== undefined && !host.disabled);
		this.emojiPickerOpen = $derived(this.emojiFound !== undefined && this.emojiData !== undefined && !host.disabled);
		this.completion = $derived.by(() => {
			if (!this.pickerOpen && !this.roomPickerOpen && !this.emojiPickerOpen && !this.commandPickerOpen) return undefined;
			// A picker that isn't drawn yet takes no keys, and the field names none: Enter sends, as nothing on screen says otherwise.
			if (host.pickerShown === false) return undefined;
			if (this.pickerOpen) return { count: this.matches.length, take: (index: number) => this.pick(this.matches[index]), enter: true };
			if (this.roomPickerOpen) return { count: this.roomMatches.length, take: (index: number) => this.pickRoom(this.roomMatches[index]), enter: this.roomFound?.query !== '' };
			// Enter takes Browse all commands, the last row, whenever the keyboard is on it.
			// A command's entry alone, while its arguments are typed, takes no keys.
			if (this.commandPickerOpen) return { count: this.commandMatches.length, take: (index: number) => this.pickCommand(this.commandMatches[index]), enter: this.commandCompletion?.enter ?? false, enterAt: this.commandMatches.length - 1 };
			return { count: this.emojiMatches.length, take: (index: number) => this.pickEmoji(this.emojiMatches[index]), enter: true };
		});
		this.activeIndex = $derived(Math.min(this.active, Math.max(0, (this.completion?.count ?? 0) - 1)));
		this.aria = $derived({
			'aria-autocomplete': 'list' as const,
			'aria-controls': this.completion ? pickerId : undefined,
			'aria-activedescendant': this.completion?.count ? `${pickerId}-${this.activeIndex}` : undefined
		});
		// Copy and cut are listened for once per field, not passed as its props, which are applied again on every key.
		// And the commands arriving while one is typed: it is read again, so that a form's list (`/emoji r`) or the card
		// (`/nick Ada`) shows at once. In a root of its own, which the page's every key doesn't go through while it is
		// clean, as it does an effect of the field's; stopped with the field.
		$effect(() => {
			const field = this.element;
			if (!field) return;
			field.addEventListener('copy', this.copy);
			field.addEventListener('cut', this.cut);
			let offered = false;
			let ready = false;
			const stop = $effect.root(() => {
				$effect(() => {
					const offer = host.commands;
					const arrived = offer?.ready ?? false;
					// The offer itself coming (with the commands' code, on demand) as well: a command typed before it wasn't
					// read as one, so nothing has asked for the commands yet (`started`), which reading it again does.
					if ((offer && !offered) || (arrived && !ready)) untrack(() => { if (this.commanded || isCommand(host.value)) this.refresh(); });
					offered = offer !== undefined;
					ready = arrived;
				});
			});
			return () => {
				stop();
				field.removeEventListener('copy', this.copy);
				field.removeEventListener('cut', this.cut);
			};
		});
		$effect(() => {
			const current = this.element;
			const text = this.host.value;
			if (!current || (this.shown?.field === current && this.shown.text === text)) return;
			untrack(() => {
				const cleared = !text && Boolean(this.shown?.text);
				this.lastSelection = undefined;
				// Another pane's draft (`reset` shows its kept draft as the page opens it): else sent, or set anew, with
				// nothing left to restore.
				const opened = this.opened === text;
				this.opened = undefined;
				this.composedFrom = undefined;
				if (!this.showPane(this.host.pane) && !opened) this.setLoss(undefined);
				// Nobody typed it: its `@user_id`s become chips, the last one too, and a name in plain text stays text.
				const collapsed = collapseMentions([text], this.host.people, { caret: text.length, final: true, names: false, isUser: this.isUser, rooms: this.roomIds, roles: this.chipRoles(text) });
				const parts = chipTasks(collapsed.parts);
				this.draw(current, parts, document.activeElement === current ? collapsed.caret : undefined);
				this.commit(current, parts, false);
				if (cleared) {
					// Sent, say: whatever showed for the draft goes with it, a command's entry too.
					this.closeCompletions();
					this.host.oncleared?.();
				}
			});
		});
	}

	/** Puts away the kept draft of the pane the field leaves, and shows `pane`'s; false when it is the same pane. */
	private showPane(pane: string | undefined): boolean {
		if (pane === this.lostPane) return false;
		if (this.lost) this.paneLosses.set(this.lostPane, this.lost);
		const kept = this.paneLosses.get(pane);
		this.paneLosses.delete(pane);
		this.lostPane = pane;
		this.setLoss(kept);
		return true;
	}

	/** Hovering a suggestion makes it the active one. */
	hover(index: number): void {
		this.active = index;
	}

	/** Focuses the field, the caret at the end unless it is already in there (or, with `end`, wherever it is). */
	focus(end = false): void {
		const field = this.element;
		if (!field) return;
		field.focus();
		const selection = document.getSelection();
		if (end || !selection || !field.contains(selection.anchorNode)) placeCaret(field, draftLength(readDraft(field).parts));
		revealCaret(field);
	}

	/** The caret is at the draft's end, with nothing selected: where Ctrl/⌘+↑ leaves it, so the key may bring back another. */
	caretAtEnd(): boolean {
		const field = this.element;
		if (!field) return false;
		const { parts, caret, anchor } = readDraft(field);
		return caret === draftLength(parts) && (anchor === undefined || anchor === caret);
	}

	/**
	 * Puts a mention chip for this user where the caret was (else at the end), as picking them would, and focuses the
	 * field. A selection the field had as it lost focus stays, the chip after it: it no longer shows once something else
	 * is clicked, and Mention on a profile card is never meant to write over the draft. A space goes before the chip
	 * where it would run on from a word.
	 */
	mention(userId: string): void {
		const field = this.element;
		if (!field || this.host.disabled) return;
		const { parts } = readDraft(field);
		const at = this.kept(parts);
		const before = positionText(parts)[at - 1];
		const spaced = before === undefined || /\s/.test(before) ? { parts, caret: at } : insertText(parts, at, at, ' ');
		const inserted = insertMention(spaced.parts, spaced.caret, spaced.caret, userId);
		this.lastSelection = undefined;
		this.closeCompletions();
		field.focus();
		this.draw(field, inserted.parts, inserted.caret);
		this.commit(field, inserted.parts, true);
	}

	/**
	 * Puts text (a picked emoji) where the caret was, and the caret after it, as typing it would. A selection the field
	 * had as it lost focus stays, the text after it, as `mention` leaves it.
	 */
	insert(text: string): void {
		const field = this.element;
		if (!field || this.host.disabled) return;
		const { parts } = readDraft(field);
		const at = this.kept(parts);
		const inserted = insertText(parts, at, at, text);
		this.lastSelection = undefined;
		field.focus();
		this.draw(field, inserted.parts, inserted.caret);
		this.refresh(this.collapse(false));
	}

	/** Where what's put in from outside the field goes: the end of the selection it had as it lost focus, else the draft's end. */
	private kept(parts: DraftPart[]): number {
		const end = draftLength(parts);
		return Math.min(this.lastSelection?.end ?? end, end);
	}

	/**
	 * Restore: puts back the draft kept from a change that took a lot of it out (`loss`), the caret where that change
	 * was, and focuses the field. The draft it replaces is kept the same way, to restore in turn, unless it takes fewer
	 * than `SWAP_MIN_WORDS` out (a stray key typed over everything): nothing is lost, back and forth.
	 */
	restore = (): void => {
		const field = this.element;
		const lost = this.lost;
		if (!field || !lost || this.host.disabled) return;
		const replaced = this.shownParts;
		const now = positionText(replaced);
		const { from, to } = changed(now, positionText(lost.parts));
		const words = countWords(now.slice(from, to));
		this.closeCompletions();
		this.lastSelection = undefined;
		field.focus();
		this.draw(field, lost.parts, lost.caret);
		this.commit(field, lost.parts, true);
		// After `commit`, which may take the swap for a loss of its own: this is what it is.
		this.setLoss(words >= SWAP_MIN_WORDS ? { parts: replaced, length: now.length, text: draftText(replaced), caret: to, words } : undefined);
		revealCaret(field);
	};

	/** ✕: lets the kept draft go, and its bar with it. */
	forgetLoss = (): void => {
		this.setLoss(undefined);
	};

	private setLoss(loss: DraftLoss | undefined): void {
		if (loss === this.lost) return;
		this.lost = loss;
		this.loss = loss;
	}

	/**
	 * A typed change to `parts` that shortens the draft by `LOSS_MIN_CHARS` or more, or a paste or a drop of any length
	 * (`commit`, or a composition's end):
	 * when it took `LOSS_MIN_WORDS` or more out, net of what it put in, the draft as it was is kept to restore, unless
	 * the one kept already holds more. A paste or a drop (`pasted`) counts every word it took out: what it puts in is
	 * other writing, not the same words retyped, so a longer paste over the draft is a loss too.
	 */
	private noteLoss(parts: DraftPart[], beforeParts = this.shownParts, beforeText = this.shown?.text ?? '', pasted = false): void {
		// In caret positions, where the caret goes back to: the published text adds a space beside a chip.
		const before = positionText(beforeParts);
		if (this.lost && this.lost.length >= before.length) return;
		const after = positionText(parts);
		const { from, to } = changed(before, after);
		// A loss when the words taken out, less those put in their place, reach the cutoff (markup taken off what stays
		// isn't one); the bar names the words taken out, as it does a restore's.
		const words = countWords(before.slice(from, to));
		if (words >= LOSS_MIN_WORDS && (pasted || words - countWords(after.slice(from, after.length - (before.length - to))) >= LOSS_MIN_WORDS)) this.setLoss({ parts: beforeParts, length: before.length, text: beforeText, caret: to, words });
	}

	/**
	 * Makes a formatting change (`markdown-format.ts`) to the draft and its selection: the field is drawn anew from the
	 * changed draft, its `@user_id`s, `#room_id`s and `@&role`s as chips, as a draft set from outside is, and the
	 * change's selection is set. The browser's Undo doesn't take it back (as it doesn't a picked mention); pressing the
	 * format again does. Out of the field (a toolbar button reached with Tab), it reads the selection the field had as it
	 * lost focus. False when the change has nothing to do.
	 */
	apply(change: (edit: TextEdit) => TextEdit | undefined): boolean {
		const field = this.element;
		if (!field || this.host.disabled) return false;
		const { parts, caret, anchor } = readDraft(field);
		const kept = caret === undefined ? this.lastSelection : undefined;
		const focus = caret ?? kept?.end ?? draftLength(parts);
		const other = anchor ?? kept?.start ?? focus;
		const changed = change({ text: positionText(parts), start: Math.min(focus, other), end: Math.max(focus, other) });
		if (!changed) return false;
		this.closeCompletions();
		this.lastSelection = undefined;
		const next = chipTasks(collapseMentions([changed.text], this.host.people, { caret: changed.end, final: true, names: false, isUser: this.isUser, rooms: this.roomIds, roles: this.chipRoles(changed.text) }).parts);
		field.focus();
		this.draw(field, next, undefined);
		placeSelection(field, changed.start, changed.end);
		// Never a loss: the same format pressed again takes it back.
		this.commit(field, next, true, false);
		return true;
	}

	/**
	 * Makes a change at a bare caret (`continueList`, `continueQuote`, `expandTask`) as typing it would: the text it replaces is selected
	 * and the new text typed over it, so the browser's Undo takes it back and the chips around it stay as they are. The
	 * change keeps everything after the caret; false when it makes none.
	 */
	private typeChange(change: (edit: TextEdit) => TextEdit | undefined): boolean {
		const field = this.element;
		if (!field || this.host.disabled) return false;
		const { parts, caret, anchor } = readDraft(field);
		if (caret === undefined || (anchor !== undefined && anchor !== caret)) return false;
		const before = positionText(parts);
		const changed = change({ text: before, start: caret, end: caret });
		if (!changed) return false;
		const kept = before.length - caret;
		let from = 0;
		while (from < caret && before[from] === changed.text[from]) from++;
		// A selection is placed among the field's own text and chips: lines the browser wrapped in blocks (Chrome's
		// `<div>` for Enter) are drawn flat first.
		if (!isFlat(field)) this.draw(field, parts, caret);
		placeSelection(field, from, caret);
		return document.execCommand('insertText', false, changed.text.slice(from, changed.text.length - kept));
	}

	/** Closes the picker and forgets where the caret was: the field is changing under it, perhaps to another pane's draft. */
	reset(): void {
		this.closeCompletions();
		// Another pane, its draft open: its kept draft shows, even where its draft reads the same as the last (both empty).
		if (this.showPane(this.host.pane)) this.opened = this.host.value;
		this.dismissedAutocomplete = undefined;
		this.commandDismissed = undefined;
		this.lastSelection = undefined;
	}

	/** Before the draft goes (sent or saved): the picker closes and finished mentions become chips, one at the very end too. */
	finish(): void {
		this.closeCompletions();
		this.dismissedAutocomplete = undefined;
		this.commandDismissed = undefined;
		this.collapse(true);
	}

	// --- The field's handlers, named rather than arrows in its markup: the field keeps one listener as its attributes change while typing ---

	keydown = (event: KeyboardEvent): void => {
		const completion = this.completion;
		// A key the input method takes, as part of a composition: it sends nothing. compose.ts's `composing()`, written out
		// here: this runs on every key typed, and the call costs the type-composer probes a call a key.
		const composing = event.isComposing || event.keyCode === 229;
		// A command's entry shown alone takes Escape, which puts it away, and nothing else. `commanded` first: it is a
		// plain field, which costs other drafts' keys nothing.
		if (this.commanded && !completion && !composing && event.key === 'Escape' && this.host.pickerShown !== false && !this.host.disabled && this.commandInfo) {
			event.preventDefault();
			this.dismissAutocomplete();
			return;
		}
		if (completion && !composing) {
			if (event.key === 'Escape') {
				event.preventDefault();
				this.dismissAutocomplete();
				return;
			}
			if (completion.count > 0) {
				if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
					event.preventDefault();
					const step = event.key === 'ArrowDown' ? 1 : completion.count - 1;
					this.active = (this.activeIndex + step) % completion.count;
					this.arrowed = true;
					return;
				}
				// Browse all commands takes Enter only once the arrows went to it; Enter on a command no row names sends it.
				const enter = this.activeIndex === completion.enterAt ? this.arrowed : completion.enter;
				if (event.key === 'Tab' || (event.key === 'Enter' && !event.shiftKey && enter)) {
					event.preventDefault();
					completion.take(this.activeIndex);
					return;
				}
			}
		}
		// Restore offered (`loss`): Escape puts the offer away, as its ✕ does, before anything the field's own Escape does
		// (a reply's cancel, the full panel's close, an edit's). It shows only with no picker, which takes Escape first.
		if (event.key === 'Escape' && this.lost && !composing) {
			event.preventDefault();
			this.forgetLoss();
			return;
		}
		if (composing || (event.key.length > 1 && this.host.key?.(event))) return;
		if (event.key === 'Enter') {
			event.preventDefault();
			const send = this.host.newlineOnEnter ? event.ctrlKey || event.metaKey : enterAction(event, this.onHandheld) === 'send';
			if (send) this.host.submit();
			// A new line on a list item or a quoted line carries the list or the quote on (a task unticked), or ends it on
			// an empty one.
			else if (!this.typeChange(continueList) && !this.typeChange(continueQuote)) document.execCommand('insertText', false, '\n');
		}
	};

	/**
	 * Backspace against a chip turns it back into the text it showed, to edit.
	 * Handled as the delete it asks for rather than the key, since phone
	 * keyboards often send no Backspace keydown. Lines pasted on a quoted line
	 * are quoted too (`quotePaste`).
	 */
	beforeinput = (event: InputEvent): void => {
		const type = event.inputType;
		if (this.requoting) return;
		this.pasting = type === 'insertFromPaste' || type === 'insertFromDrop' || type === 'insertFromPasteAsQuotation';
		if (event.isComposing) return;
		if (type === 'insertFromPaste' && this.quotePaste(event)) {
			event.preventDefault();
			return;
		}
		const forward = event.inputType === 'deleteContentForward';
		if ((forward || event.inputType === 'deleteContentBackward') && this.deleteTask(forward)) event.preventDefault();
		else if (event.inputType === 'deleteContentBackward' && this.backspaceChip()) event.preventDefault();
	};

	/**
	 * Lines pasted on a quoted line are quoted too (`quotePasted`), so all of them stay in the quote: typed in, as the
	 * browser would paste them, so its Undo takes the paste back whole. False for any other paste, which is the browser's.
	 */
	private quotePaste(event: InputEvent): boolean {
		const field = this.element;
		// A plain-text field gets it as `data` (Chrome); a rich one, as `dataTransfer`.
		const pasted = event.data ?? event.dataTransfer?.getData('text/plain');
		if (!field || this.host.disabled || !pasted || !/[\r\n]/.test(pasted)) return false;
		const { parts, caret, anchor } = readDraft(field);
		if (caret === undefined) return false;
		const quoted = quotePasted(positionText(parts), Math.min(caret, anchor ?? caret), pasted);
		if (quoted === undefined) return false;
		// The selection set again, as it is: Chrome would otherwise take this as more of what was typed before it (the
		// quote's `> `), and Undo would take that out with the paste.
		const selection = document.getSelection();
		const range = selection?.rangeCount ? selection.getRangeAt(0) : undefined;
		if (selection && range) {
			selection.removeAllRanges();
			selection.addRange(range);
		}
		this.requoting = true;
		try {
			return document.execCommand('insertText', false, quoted);
		} finally {
			this.requoting = false;
		}
	}

	/**
	 * Copying a selection with a checkbox in it copies its Markdown (`- [ ] `), which the browser would leave out (the
	 * checkbox draws no text); mentions copy as they show. Any other selection is the browser's to copy.
	 */
	copy = (event: ClipboardEvent): void => {
		const text = this.selectedMarkdown();
		if (text === undefined || !event.clipboardData) return;
		event.preventDefault();
		event.clipboardData.setData('text/plain', text);
	};

	/** Cutting copies as `copy` does, then deletes the selection, as the browser would. */
	cut = (event: ClipboardEvent): void => {
		this.copy(event);
		if (event.defaultPrevented) document.execCommand('delete');
	};

	/** The selected text, each checkbox as its Markdown and each mention as it shows; undefined without a checkbox in it. */
	private selectedMarkdown(): string | undefined {
		const field = this.element;
		if (!field || !field.querySelector('[data-task]')) return undefined;
		const { parts, caret, anchor } = readDraft(field);
		if (caret === undefined || anchor === undefined || caret === anchor) return undefined;
		const [start, end] = caret < anchor ? [caret, anchor] : [anchor, caret];
		let text = '';
		let tasks = false;
		let offset = 0;
		for (const part of parts) {
			const length = partLength(part);
			if (offset + length > start && offset < end) {
				if (typeof part === 'string') text += part.slice(Math.max(0, start - offset), end - offset);
				else if (part.task) {
					text += chipText(part);
					tasks = true;
				} else text += part.role ? chipText(part) : mentionLabel(this.chipMention(part));
			}
			offset += length;
		}
		return tasks ? text : undefined;
	}

	/** A delete against a checkbox at its line's start (`deleteAtTask`), done here: the browser would take the checkbox. */
	private deleteTask(forward: boolean): boolean {
		const field = this.element;
		if (!field || !field.querySelector('[data-task]')) return false;
		const { parts, caret, anchor } = readDraft(field);
		if (caret === undefined || (anchor !== undefined && anchor !== caret)) return false;
		const done = deleteAtTask(parts, caret, forward);
		if (!done) return false;
		this.draw(field, done.parts, done.caret);
		this.commit(field, done.parts, true);
		return true;
	}

	input = (event: Event): void => {
		const field = this.element;
		if (!field) return;
		if ((event as InputEvent).isComposing) {
			if (this.composedFrom === undefined) this.composedFrom = { parts: this.shownParts, text: this.shown?.text ?? '' };
			this.commit(field, readDraft(field).parts, true, false);
			return;
		}
		const read = this.collapse(false);
		// A space after `[]` at a line's start may finish a checklist item typed short (`-[] `): only then is it looked at.
		if ((event as InputEvent).data === ' ' && read?.caret !== undefined && positionText(read.parts).slice(read.caret - 2, read.caret) === '] ' && this.typeChange(expandTask)) return;
		this.refresh(read);
	};

	/** A composition ended: what it took out, from the draft as it began, is a loss like any change typed. */
	compositionend = (): void => {
		const from = this.composedFrom;
		this.composedFrom = undefined;
		const read = this.collapse(false);
		if (from && read && from.text.length - draftText(read.parts).length >= LOSS_MIN_CHARS) this.noteLoss(read.parts, from.parts, from.text);
	};

	/** Leaving the field (for the emoji button, say) remembers the selection, since the picker takes focus. */
	blur = (): void => {
		this.closeCompletions();
		this.dismissedAutocomplete = undefined;
		const field = this.element;
		if (!field) return;
		const { caret, anchor } = readDraft(field);
		this.lastSelection = caret === undefined ? undefined : { start: Math.min(caret, anchor ?? caret), end: Math.max(caret, anchor ?? caret) };
	};

	/** Reads the `@`, `#`, `:` or command token at the caret; anything else closes its picker. */
	refreshQuery = (): void => this.refresh();

	/** A click: on a checkbox, ticks or unticks it in the draft, the caret where it was; anywhere, reads the query again. */
	click = (event: MouseEvent): void => {
		const box = (event.target as HTMLElement | null)?.closest?.<HTMLElement>('[data-task]');
		const field = this.element;
		if (box && field && field.contains(box) && !this.host.disabled) {
			event.preventDefault();
			const { parts, caret } = readDraft(field);
			// The draft reads its checkboxes in document order, as the field holds them.
			const index = [...field.querySelectorAll('[data-task]')].indexOf(box);
			let seen = -1;
			const toggled = parts.map((part): DraftPart => {
				if (typeof part === 'string' || !part.task) return part;
				seen += 1;
				return seen === index ? { ...part, task: part.task === 'x' ? ' ' : 'x' } : part;
			});
			this.draw(field, toggled, caret);
			this.commit(field, toggled, true);
			return;
		}
		this.refresh();
	};

	/**
	 * A key let go: the caret may have moved (arrows, Home, End), so the query is read again. A key that typed a
	 * character was read at its `input`, so it isn't read twice.
	 */
	keyup = (event: KeyboardEvent): void => {
		if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) return;
		this.refresh();
	};

	/** `refreshQuery`, with the draft `collapse` just read, where it has, rather than read the field again. */
	private refresh(read?: Read): void {
		const field = this.element;
		if (!field || this.host.disabled || document.activeElement !== field) {
			this.closeCompletions();
			this.dismissedAutocomplete = undefined;
			return;
		}
		const { parts, caret } = read ?? readDraft(field);
		const text = draftText(parts);
		const position = caret ?? draftLength(parts);
		// Most keys are far from any `@`, `#` or `:`, in a draft that is no command: with nothing open or dismissed, there's
		// nothing to look for.
		// `isCommand`, written out: no call a key.
		const commanding = text[0] === '/' && text[1] !== '/' && this.host.commands !== undefined;
		if (!this.query && !this.emojiFound && !this.roomFound && !this.commanded && !this.dismissedAutocomplete && !commanding && !nearTrigger(parts.length > 1 ? positionText(parts) : text, position)) return;
		if (isAutocompleteDismissed(this.dismissedAutocomplete, text, position)) {
			this.closeCompletions();
			return;
		}
		if (this.dismissedAutocomplete) this.dismissedAutocomplete = undefined;
		// A command: the commands its name can be while it is typed, else the entry of the one it names, while its
		// arguments are (shown last, if no `@`, `#` or `:` picker opens). Escape puts either away for that name.
		let info: string | undefined;
		if (commanding) {
			const typed = positionText(parts);
			const foundCommand = caret === undefined ? undefined : this.commandAt(typed, caret);
			if (foundCommand && foundCommand.typed !== this.commandDismissed) {
				this.commandDismissed = undefined;
				const started = this.commandFound === undefined && this.infoText === undefined;
				// The highlight goes back to the best match as what's typed changes, so Enter never takes a row it fell onto.
				if (this.commandFound?.typed !== foundCommand.typed) this.active = 0;
				this.arrowed = false;
				this.closeCompletions();
				this.commandFound = foundCommand;
				this.commanded = true;
				if (started) this.host.commands?.started();
				return;
			}
			if (!foundCommand) {
				info = typed;
				// Read as a command for the first time with its arguments already there (pasted, or typed before the offer
				// came): it started all the same, so the commands are asked for.
				if (!this.commanded) this.host.commands?.started();
			}
		} else this.commandDismissed = undefined;
		if (this.commanded) this.closeCommand();
		this.commanded = false;
		const foundEmoji = caret === undefined ? undefined : findEmojiQuery(parts, caret);
		if (foundEmoji) {
			if (this.emojiFound?.start !== foundEmoji.start) this.active = 0;
			this.closeCompletions();
			this.emojiFound = foundEmoji;
			customEmoji.need();
			void loadEmojiData().then((data) => { this.emojiData = data; }).catch(() => { this.emojiFound = undefined; });
			return;
		}
		this.emojiFound = undefined;
		const foundRoom = caret === undefined ? undefined : findRoomQuery(parts, caret);
		if (foundRoom) {
			if (this.roomFound?.start !== foundRoom.start) this.active = 0;
			this.closeCompletions();
			this.roomFound = foundRoom;
			return;
		}
		this.roomFound = undefined;
		const found = caret === undefined ? undefined : mentionQuery(parts, caret);
		// A query with a space stays open only while it still names someone.
		if (!found || (/\s/.test(found.query) && this.matching(found.query).length === 0)) {
			this.query = undefined;
			if (info !== undefined) {
				this.infoText = info;
				this.commanded = true;
				if (!this.infoOpen) this.infoOpen = true;
			}
			return;
		}
		if (this.query === undefined) {
			this.active = 0;
			this.host.onmention?.();
		}
		this.anchor = found.start;
		this.query = found.query;
	}

	/**
	 * The command at the caret, where a list would show for it: its first word always (as the commands arrive, if they
	 * are on their way), a later word only while it starts a form of the words before it (`commandCompletion`).
	 */
	private commandAt(text: string, caret: number): CommandQuery | undefined {
		const found = findCommandQuery(text, caret);
		if (!found || found.words.length === 0) return found;
		const commands = this.host.commands;
		return commands?.ready && commands.complete(found) ? found : undefined;
	}

	/** Swaps the typed `@…` for a chip: the person's name on screen, `@user_id` on the wire (Appendix A.3); a role's, `@&role`. */
	pick(item: MentionMatch): void {
		const field = this.element;
		if (!field) return;
		const { parts, caret } = readDraft(field);
		const end = caret ?? draftLength(parts);
		this.picked(field, 'role' in item ? insertMention(parts, this.anchor, end, item.role, 'role') : insertMention(parts, this.anchor, end, item.id));
	}

	pickRoom(room: RoomSuggestion): void {
		const field = this.element;
		if (!field || !this.roomFound) return;
		this.picked(field, insertMention(readDraft(field).parts, this.roomFound.start, this.roomFound.end, room.id, 'room'));
	}

	pickEmoji(item: EmojiSuggestion): void {
		const field = this.element;
		if (!field || !this.emojiFound) return;
		this.picked(field, insertText(readDraft(field).parts, this.emojiFound.start, this.emojiFound.end, item.native));
	}

	/**
	 * Puts `/name ` in place of the command's words as far as the one at the caret, the caret after its space (one
	 * already there is kept, not doubled). Its forms show next, if it has any.
	 */
	pickCommand(item: CommandSuggestion): void {
		const field = this.element;
		if (!field || !this.commandFound) return;
		if (item.browse) {
			this.browseCommands();
			return;
		}
		const { parts } = readDraft(field);
		const end = this.commandFound.end;
		const spaced = positionText(parts)[end] === ' ';
		const inserted = insertText(parts, 0, end, `/${item.name}${spaced ? '' : ' '}`);
		const found = this.commandFound;
		this.picked(field, spaced ? { parts: inserted.parts, caret: inserted.caret + 1 } : inserted);
		// The same command goes on: it was started already (`started`).
		this.commandFound = found;
		this.commanded = true;
		this.refresh();
	}

	/** Where the command Browse all commands was taken from ends: what `putCommand` puts a command in place of. */
	private browsed: number | undefined;

	/** Browse all commands: every command opens (`CommandOffer.browse`), and the draft stays as it is till one is used. */
	private browseCommands(): void {
		this.browsed = this.commandFound?.end;
		this.closeCompletions();
		this.host.commands?.browse();
	}

	/**
	 * Puts `/name ` at the draft's start, in place of the command text already there: as far as Browse all commands was
	 * taken from, else the draft's first word, when the draft is a command. The caret goes after its space (one already
	 * there is kept, not doubled), and the field takes the focus. A reply and files stay, as they aren't the draft's
	 * text. Its forms show next, if it has any.
	 */
	putCommand(name: string): void {
		const field = this.element;
		if (!field || this.host.disabled) return;
		const { parts } = readDraft(field);
		const text = positionText(parts);
		const word = /^\/\S*/.exec(text)?.[0].length ?? 0;
		const end = !isCommand(text) ? 0 : Math.min(this.browsed ?? word, text.length);
		this.browsed = undefined;
		const spaced = text[end] === ' ';
		const inserted = insertText(parts, 0, end, `/${name}${spaced ? '' : ' '}`);
		this.picked(field, spaced ? { parts: inserted.parts, caret: inserted.caret + 1 } : inserted);
		this.refresh();
	}

	private picked(field: HTMLElement, inserted: { parts: DraftPart[]; caret: number }): void {
		this.closeCompletions();
		this.dismissedAutocomplete = undefined;
		this.active = 0;
		field.focus();
		this.draw(field, inserted.parts, inserted.caret);
		this.commit(field, inserted.parts, true);
	}

	private isUser = (id: string): boolean => this.host.people.some((person) => person.id === id) || (this.host.known?.includes(id) ?? false) || directory.resolve(id)?.kind === 'user';

	/**
	 * People whose name or ID starts with the query, and roles whose name
	 * does: whoever or whatever it names exactly first, then people, then
	 * roles, which keep up to `ROLE_MATCHES_MAX` places when the people fill
	 * the list and take whatever room is left otherwise. `@&` asks for roles alone.
	 * People who aren't here (`outside`) come after those who are at each step, and
	 * only once something is typed: a bare `@` offers who's here.
	 */
	private matching(text: string): MentionMatch[] {
		const roles = searchRoles(text.replace(/^&/, '') && this.outsideRoles.length ? [...this.roles, ...this.outsideRoles] : this.roles, text);
		if (text.startsWith('&')) return roles.slice(0, MENTION_MATCHES_MAX);
		const lower = text.toLowerCase();
		const exact = lower.trimEnd();
		const pool = lower && this.host.outsiders?.length ? [...this.host.people, ...this.host.outsiders] : this.host.people;
		const scored = pool
			.map((person) => {
				const name = (person.name ?? '').trim().toLowerCase();
				const id = person.id.toLowerCase();
				if (exact && (name === exact || id === exact)) return { person, rank: 0 };
				if (!lower || name.startsWith(lower) || id.startsWith(lower)) return { person, rank: 1 };
				return undefined;
			})
			.filter((entry) => entry !== undefined);
		const people = scored.sort((a, b) => a.rank - b.rank || Number(a.person.outside ?? false) - Number(b.person.outside ?? false)).map((entry) => entry.person);
		const exactRoles = roles.filter((suggestion) => exact && suggestion.role.toLowerCase() === exact);
		// Roles held only outside take only what room is left: never a place a person or role here would have.
		const otherRoles = roles.filter((suggestion) => !exactRoles.includes(suggestion) && !suggestion.outside);
		const outsideOnly = roles.filter((suggestion) => !exactRoles.includes(suggestion) && suggestion.outside);
		const named = people.filter((_, index) => scored[index].rank === 0);
		const rest = people.slice(named.length);
		const free = MENTION_MATCHES_MAX - named.length - exactRoles.length - rest.length;
		const roleCount = Math.min(otherRoles.length, Math.max(ROLE_MATCHES_MAX, free));
		const listed = [...named, ...exactRoles, ...rest.slice(0, Math.max(0, MENTION_MATCHES_MAX - named.length - exactRoles.length - roleCount)), ...otherRoles.slice(0, roleCount)];
		return [...listed, ...outsideOnly].slice(0, MENTION_MATCHES_MAX);
	}

	/** Closes whichever picker is open. */
	private closeCompletions(): void {
		if (this.query !== undefined) this.query = undefined;
		if (this.emojiFound !== undefined) this.emojiFound = undefined;
		if (this.roomFound !== undefined) this.roomFound = undefined;
		if (this.commanded) this.closeCommand();
		this.commanded = false;
		this.arrowed = false;
	}

	/** Closes a command's list or card, as `closeCompletions` does. */
	private closeCommand(): void {
		this.commandFound = undefined;
		this.infoText = undefined;
		if (this.infoOpen) this.infoOpen = false;
	}

	/**
	 * The card's attachment (`{@attach}`): the field names it (`${pickerId}-card`) in `aria-describedby` for as long as
	 * it is drawn, which is only while it shows: a command named and not put away, the field enabled, its code in. Set
	 * on the field directly, not with `aria` on every key.
	 */
	describeCard = (): (() => void) => {
		const field = this.element;
		field?.setAttribute('aria-describedby', `${this.pickerId}-card`);
		return () => field?.removeAttribute('aria-describedby');
	};

	private dismissAutocomplete(): void {
		// A command's list or entry stays away while the same name is typed, its arguments and all.
		const found = this.commandFound;
		if (this.commanded) this.commandDismissed = found ? found.typed : this.commandInfo?.name;
		const field = this.element;
		if (field) {
			const { parts, caret } = readDraft(field);
			this.dismissedAutocomplete = { text: draftText(parts), caret: caret ?? draftLength(parts) };
		}
		this.closeCompletions();
	}

	/** Reverts the chip right before a bare caret; false when there's none. */
	private backspaceChip(): boolean {
		const field = this.element;
		if (!field) return false;
		const { parts, caret, anchor } = readDraft(field);
		if (caret === undefined || (anchor !== undefined && anchor !== caret)) return false;
		// A role's chip goes back to what it's written as, `@&role`, so it can become a chip again.
		// A checkbox goes back to its Markdown less the space after it, to edit: whole, it would be drawn again at once.
		const reverted = unchip(parts, caret, (part) => (part.task ? chipText(part).trimEnd() : part.role ? chipText(part) : mentionLabel(this.chipMention(part))));
		if (!reverted) return false;
		this.draw(field, reverted.parts, reverted.caret);
		this.commit(field, reverted.parts, true);
		this.refreshQuery();
		return true;
	}

	/** Chips finished mentions; `final` when sending, so one at the very end counts too. */
	private collapse(final: boolean): Read | undefined {
		const field = this.element;
		if (!field) return undefined;
		const { parts, caret } = readDraft(field);
		const collapsed = collapseMentions(parts, this.host.people, { caret: caret ?? draftLength(parts), final, isUser: this.isUser, rooms: this.roomIds, roles: this.chipRoles(draftText(parts)) });
		// A checklist item's `- [ ] ` is drawn as its checkbox; its length is its Markdown's, so the caret stays put.
		const tasked = chipTasks(collapsed.parts);
		const changed = collapsed.changed || tasked !== collapsed.parts;
		if (changed) this.draw(field, tasked, caret === undefined ? undefined : collapsed.caret);
		this.commit(field, tasked, changed || draftText(tasked) !== this.host.value);
		return { parts: tasked, caret: caret === undefined ? undefined : collapsed.caret };
	}

	/** Publishes what the field shows as the draft; `loses` false for a typed change that is never a loss (`noteLoss`). */
	private commit(root: HTMLElement, parts: DraftPart[], typed: boolean, loses = typed): void {
		const text = draftText(parts);
		const before = this.shown?.text;
		// A change that takes a lot out keeps the draft as it was, to restore. Most keys compare two lengths; a paste,
		// which can make the draft longer as it replaces it, is looked at whatever they are.
		const pasted = this.pasting;
		this.pasting = false;
		// Back as it was, by the browser's own undo, say: there's nothing left to restore. Looked at first, since undoing
		// a longer paste shortens the draft as a loss would.
		if (this.lost !== undefined && text.length === this.lost.text.length && text === this.lost.text) this.setLoss(undefined);
		else if (loses && before !== undefined && (before.length - text.length >= LOSS_MIN_CHARS || (pasted && before.length >= LOSS_MIN_CHARS))) this.noteLoss(parts, undefined, undefined, pasted);
		if (typed) this.opened = undefined;
		this.shownParts = parts;
		this.shown = { field: root, text };
		this.empty = parts.length === 0;
		const facts = draftFacts(text);
		if (!sameFacts(facts, this.lastFacts)) this.facts = this.lastFacts = facts;
		const mentioned = draftMentions(parts, this.roleMembers);
		if (mentioned.join('\u0000') !== this.host.mentions.join('\u0000')) this.host.mentions = mentioned;
		if (this.empty && root.childNodes.length > 0) root.replaceChildren();
		if (this.host.value !== text) this.host.value = text;
		if (typed) this.host.oninput?.();
	}

	/** Redraws the field from draft parts; with a caret, puts the selection there. */
	private draw(root: HTMLElement, parts: DraftPart[], caret: number | undefined): void {
		const nodes: Node[] = parts.map((part) => (typeof part === 'string' ? document.createTextNode(part) : this.chip(part)));
		// A trailing line break needs a placeholder to show the empty line.
		if (draftText(parts).endsWith('\n')) nodes.push(document.createElement('br'));
		root.replaceChildren(...nodes);
		if (caret !== undefined) placeCaret(root, caret);
	}

	/** The roles an `@&role` in `text` becomes a chip for: those held here, and, only if it might name one, those held only outside. */
	private chipRoles(text: string): string[] {
		return text.includes('@&') ? this.allRoleIds : this.roleIds;
	}

	/** Who a role's chip mentions: everyone else here who holds it, as the room lists them; for one held only outside, they. */
	private roleMembers = (role: string): string[] => (this.roles.find((suggestion) => suggestion.role === role) ?? this.outsideRoles.find((suggestion) => suggestion.role === role))?.members ?? [];

	/** Greys the chips of mentions that won't reach anyone (`quiet`), and ungreys the rest. */
	markQuiet(quiet: ReadonlySet<string>): void {
		for (const element of this.element?.querySelectorAll<HTMLElement>('.ap-mention[data-user-id], .ap-mention[data-role]') ?? []) {
			const key = element.dataset.role !== undefined ? `&${element.dataset.role}` : element.dataset.userId ?? '';
			element.classList.toggle('ap-mention-quiet', quiet.has(key));
		}
	}

	/** What a chip names, as the Mention component every rendered mention uses. */
	private chipMention(part: DraftChip): Mention {
		if (part.role) return { target: { kind: 'role', id: part.id }, hash: false };
		if (part.room) return { target: directory.resolveRoom(part.id) ?? { kind: 'room', id: part.id, title: part.id }, hash: true };
		const person = this.host.people.find((entry) => entry.id === part.id) ?? directory.person({ user_id: part.id });
		const target: Mention['target'] = { kind: 'user', id: part.id, name: person?.name?.trim() || part.id, me: directory.isMe(part.id) };
		if (directory.sharesName({ user_id: part.id })) target.shared = true;
		return { target, hash: false };
	}

	/** A chip: the Mention component as a non-editable span, its ID on hover. */
	private chip(part: DraftChip): HTMLSpanElement {
		if (part.task) {
			// The check in the span a rendered one comes in (`.ap-task-box`), which keeps its first word beside it.
			const box = document.createElement('span');
			box.className = 'ap-task-box';
			const ring = document.createElement('span');
			ring.className = part.task === 'x' ? 'ap-task-chip ap-task-chip-done' : 'ap-task-chip';
			box.append(ring);
			box.contentEditable = 'false';
			box.dataset.task = part.task;
			// Named for what it is; the keyboard can't tick it, so it doesn't claim to be a checkbox.
			box.setAttribute('role', 'img');
			box.setAttribute('aria-label', part.task === 'x' ? 'Checklist item, done' : 'Checklist item');
			box.title = part.task === 'x' ? 'Done: click to untick' : 'Click to tick';
			return box;
		}
		const mention = this.chipMention(part);
		const label = mentionLabel(mention);
		const element = document.createElement('span');
		element.className = mentionClass(mention);
		if (untrack(() => this.host.quiet)?.has(part.role ? `&${part.id}` : part.id)) element.classList.add('ap-mention-quiet');
		element.contentEditable = 'false';
		if (part.room) element.dataset.roomId = part.id;
		else if (part.role) element.dataset.role = part.id;
		else element.dataset.userId = part.id;
		if (part.role) element.title = roleChipTip(this.roleMembers(part.id).length, part.id, this.outsideRoles.some((suggestion) => suggestion.role === part.id));
		else if (label !== draftText([part])) element.title = draftText([part]);
		element.textContent = label;
		return element;
	}
}

/** The chip a field's element draws, if it is one. */
function chipOf(element: HTMLElement): DraftChip | undefined {
	const { userId, roomId, role, task } = element.dataset;
	if (task === ' ' || task === 'x') return { id: '', task };
	if (userId) return { id: userId };
	if (roomId) return { id: roomId, room: true };
	if (role) return { id: role, role: true };
	return undefined;
}

/** A role chip's tooltip in the field: who sending it mentions. */
function roleChipTip(count: number, role: string, outside = false): string {
	if (count === 0) return `No one else here has the role ${role}`;
	if (outside) return `${count === 1 ? 'The 1 person' : `The ${count} people`} with the role ${role} ${count === 1 ? 'isn’t' : 'aren’t'} in this room`;
	return `Mentions ${count === 1 ? 'the 1 person' : `all ${count} people`} here with the role ${role}`;
}

/**
 * Reads the field back into draft parts, and the caret (the selection's
 * focus) and the selection's other end as positions in the draft text. Exported for its tests.
 */
export function readDraft(root: HTMLElement): { parts: DraftPart[]; caret: number | undefined; anchor: number | undefined } {
	const selection = document.getSelection();
	const selected = selection !== null && selection.rangeCount > 0;
	const focusNode = selected ? selection.focusNode : null;
	const focusOffset = selection?.focusOffset ?? 0;
	const anchorNode = selected ? selection.anchorNode : null;
	const anchorOffset = selection?.anchorOffset ?? 0;
	const parts: DraftPart[] = [];
	let length = 0;
	let caret: number | undefined;
	let anchor: number | undefined;
	/**
	 * Whether the text so far ends a line (`draftText(parts).endsWith('\n')`), kept as it is read: working it out at each
	 * block would join the draft so far once per line, on every key.
	 */
	let lineEnded = false;
	// Read on every key, through every line of the draft (each its own `<div>`, as Chrome writes them): plain loops, with
	// no call per node but `walk`'s for each block.
	const walk = (node: Node) => {
		const children = node.childNodes;
		const count = children.length;
		for (let index = 0; index < count; index++) {
			const child = children[index];
			if (node === focusNode && index === focusOffset) caret = length;
			if (node === anchorNode && index === anchorOffset) anchor = length;
			if (child.nodeType === Node.TEXT_NODE) {
				if (child === focusNode) caret = length + focusOffset;
				if (child === anchorNode) anchor = length + anchorOffset;
				const chunk = child.textContent ?? '';
				parts.push(chunk);
				length += chunk.length;
				if (chunk) lineEnded = chunk.endsWith('\n');
			} else if (child instanceof HTMLElement) {
				// A chip carries its `data-*`: an element with no attributes (a line's block) is none.
				const chip = child.hasAttributes() ? chipOf(child) : undefined;
				const tag = child.tagName;
				if (chip) {
					parts.push(chip);
					length += partLength(chip);
					lineEnded = false;
				} else if (tag === 'BR') {
					// A break that ends its block is the browser's placeholder for an empty line, not a line.
					if (index < count - 1) {
						parts.push('\n');
						length += 1;
						lineEnded = true;
					}
				} else {
					const block = tag === 'DIV' || tag === 'P';
					if (block && length > 0 && !lineEnded) {
						parts.push('\n');
						length += 1;
						lineEnded = true;
					}
					const start = length;
					walk(child);
					// A block holding only its placeholder break is an empty line (Chrome draws a blank line typed between
					// two as `<div><br></div>`): with more after it, it ends its own line, so the next block doesn't take its
					// line break for its own. Ending the field, it is the line the caret sits on, which the break before it made.
					if (block && length === start && index < count - 1) {
						parts.push('\n');
						length += 1;
						lineEnded = true;
					}
				}
			}
		}
		if (node === focusNode && focusOffset >= count && caret === undefined) caret = length;
		if (node === anchorNode && anchorOffset >= count && anchor === undefined) anchor = length;
	};
	walk(root);
	return { parts: normalizeDraft(parts), caret, anchor };
}

/** The draft's text with each chip as it is written (`chipText`) and nothing added: one character per caret position. */
function positionText(parts: DraftPart[]): string {
	return parts.map((part) => (typeof part === 'string' ? part : chipText(part))).join('');
}

/**
 * Scrolls the field, not the page, to show the caret's line. A browser follows the caret as you type, but not as the
 * field changes size around it (the full panel opening or closing, a keyboard coming up), which can leave the line being
 * written out of view. Reads the layout: for a focus, not a keystroke.
 */
function revealCaret(field: HTMLElement): void {
	if (field.scrollHeight <= field.clientHeight) return;
	const selection = document.getSelection();
	const node = selection?.focusNode;
	if (!selection || !node || !field.contains(node)) return;
	const range = document.createRange();
	range.setStart(node, selection.focusOffset);
	let caret = range.getBoundingClientRect();
	if (!caret.height) {
		// A caret between elements (after a line break, beside a chip, on an empty line the browser made a block of) has no
		// box of its own: what follows it stands in, on its line; else a chip before it, or the block it is in; else it is at
		// the field's start or end.
		const inside = node instanceof Element ? node : undefined;
		const at = inside?.childNodes[selection.focusOffset];
		const before = inside?.childNodes[selection.focusOffset - 1];
		if (at instanceof Text) range.setStart(at, 0);
		else if (at) range.selectNode(at);
		const stand = at ? range.getBoundingClientRect()
			: before instanceof Element && !(before instanceof HTMLBRElement) ? before.getBoundingClientRect()
			: inside && inside !== field ? inside.getBoundingClientRect() : undefined;
		if (!stand?.height) {
			field.scrollTop = before ? field.scrollHeight : 0;
			return;
		}
		caret = stand;
	}
	const box = field.getBoundingClientRect();
	const style = getComputedStyle(field);
	const top = box.top + parseFloat(style.paddingTop);
	const bottom = box.bottom - parseFloat(style.paddingBottom);
	if (caret.bottom > bottom) field.scrollTop += caret.bottom - bottom;
	else if (caret.top < top) field.scrollTop -= top - caret.top;
}

/** Puts the caret at a draft-text position; a position inside a chip lands after it. */
function placeCaret(root: HTMLElement, caret: number): void {
	placeSelection(root, caret, caret);
}

/** Selects the draft text from `start` to `end` in a field drawn from its parts (`draw`); equal, a bare caret. */
function placeSelection(root: HTMLElement, start: number, end: number): void {
	const selection = document.getSelection();
	if (!selection) return;
	const from = pointIn(root, start);
	const to = start === end ? from : pointIn(root, end);
	selection.setBaseAndExtent(from.node, from.offset, to.node, to.offset);
}

/** The point at a draft-text position among the field's text and chips; a position inside a chip lands after it. */
function pointIn(root: HTMLElement, position: number): { node: Node; offset: number } {
	let offset = 0;
	for (const [index, node] of [...root.childNodes].entries()) {
		const chip = node instanceof HTMLElement ? chipOf(node) : undefined;
		const length = node.nodeType === Node.TEXT_NODE ? (node.textContent ?? '').length : chip ? partLength(chip) : 0;
		if (node.nodeType === Node.TEXT_NODE && position <= offset + length) return { node, offset: position - offset };
		if (position < offset + length) return { node: root, offset: index + 1 };
		offset += length;
	}
	const last = root.lastChild;
	return { node: root, offset: last instanceof HTMLBRElement ? root.childNodes.length - 1 : root.childNodes.length };
}

/** Whether the field holds only text, line breaks and chips, as `draw` leaves it, with no blocks the browser added. */
function isFlat(field: HTMLElement): boolean {
	for (const node of field.childNodes) {
		if (node.nodeType === Node.TEXT_NODE || node instanceof HTMLBRElement) continue;
		if (!(node instanceof HTMLElement) || !chipOf(node)) return false;
	}
	return true;
}
