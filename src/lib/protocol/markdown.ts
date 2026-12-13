import MarkdownIt from 'markdown-it';
import { emojiKeySegments } from './custom-emoji';
import { withoutBidiOverrides } from './plain-text';
import { canSanitize, NOWHERE, sanitizeHtml, type MediaCheck } from './sanitize';
import { SPOILER, SPOILER_LABEL, SPOILER_TEXT } from './spoiler';

/**
 * A body's `markdown` format is CommonMark (§3.5). This renders CommonMark
 * with the extensions §3.5 allows: GitHub tables and strikethrough, and
 * `breaks: true`, so a typed line break is meant: soft breaks render as hard
 * breaks (`<br>`), not as a space. Raw HTML in a message is shown as text, never
 * markup (`html: false`, §3.5), and links with unsafe schemes (`javascript:`,
 * `data:` other than images, ...) are not linked.
 */
/** A task list item's marker at the start of its text: `[ ]`, `[x]` or `[X]`, then a space or the end of the line. */
const TASK_TEXT = /^\[([ xX])\](?:[ \t]+|$)/;

const md = new MarkdownIt({ html: false, breaks: true, linkify: false, typographer: false });

// Table alignment as a class, so no `style` attribute has to be let through.
md.core.ruler.push('align_class', (state) => {
	for (const token of state.tokens) {
		if (token.type !== 'th_open' && token.type !== 'td_open') continue;
		const align = String(token.attrGet('style') ?? '').match(/^text-align:(left|center|right)$/)?.[1];
		token.attrs = align ? [['class', `ap-align-${align}`]] : null;
	}
});
/**
 * GitHub task list items: a list item whose text starts with `[ ]` or `[x]` and a space shows a checkbox in their
 * place. Each carries the source line its marker is on (`data-task-line`), so checking it can rewrite that marker
 * (`toggleTask`). It renders disabled: where whoever views it may edit the message, the page enables it.
 */
md.core.ruler.after('inline', 'task_lists', (state) => {
	const tokens = state.tokens;
	for (let index = 2; index < tokens.length; index += 1) {
		const inline = tokens[index];
		const paragraph = tokens[index - 1];
		const item = tokens[index - 2];
		if (inline.type !== 'inline' || paragraph.type !== 'paragraph_open' || item.type !== 'list_item_open') continue;
		const children = inline.children ?? [];
		const first = children[0];
		const marker = first?.type === 'text' ? TASK_TEXT.exec(first.content) : null;
		const line = paragraph.map?.[0];
		// A marker with nothing after it is text, as on GitHub.
		if (!marker || line === undefined || (marker[0].length === first.content.length && children.length < 2)) continue;
		first.content = first.content.slice(marker[0].length);
		const box = new state.Token('html_inline', '', 0);
		box.content = `<input type="checkbox" class="ap-task" data-task-line="${line}"${marker[1] === ' ' ? '' : ' checked'} disabled>`;
		children.unshift(box);
		item.attrJoin('class', marker[1] === ' ' ? 'ap-task-item' : 'ap-task-item ap-task-done');
		// Its list, once: drawn without its own indent, so its checks line up with the text above it.
		for (let back = index - 3; back >= 0; back -= 1) {
			const list = tokens[back];
			if (list.level >= item.level || (list.type !== 'bullet_list_open' && list.type !== 'ordered_list_open')) continue;
			if (!list.attrGet('class')) list.attrSet('class', 'ap-task-list');
			break;
		}
	}
});
/**
 * A link whose text isn't simply where it goes, drawn in a colour of its own: one written `[label](href)` (even when
 * its label is its URL), and one written as its URL whose host reads otherwise (`hostMisleads`). An autolink
 * (`<https://…>`) and a bare URL show where they go, so they stay plain links.
 */
const LABELLED = 'ap-link-labelled';

md.core.ruler.push('link_class', (state) => {
	for (const block of state.tokens) {
		for (const token of block.children ?? []) {
			if (token.type === 'link_open' && (token.markup !== 'autolink' || hostMisleads(String(token.attrGet('href') ?? '')))) token.attrJoin('class', LABELLED);
		}
	}
});

/**
 * Whether a URL's host reads otherwise than where it goes: an internationalized one, which is sent as punycode
 * (`xn--…`) and can pass letter for letter for another (`yоutube.com` with a Cyrillic `о`), whether written in
 * Unicode or as punycode; or one with a user name in front of it (`https://bank.example@evil.example`).
 * markdown-it gives an autolink's `href` its host in punycode, and shows it in Unicode.
 */
function hostMisleads(url: string): boolean {
	const host = /^[a-z][a-z0-9+.-]*:\/\/([^/?#]*)/i.exec(url)?.[1] ?? /^mailto:[^?]*@([^?]*)/i.exec(url)?.[1];
	return host !== undefined && (host.includes('@') || /[^\x00-\x7f]|(?:^|\.)xn--/i.test(host));
}

/**
 * Spoilers: `||text||` hides its text until it is clicked (`$lib/ui/spoilers`). Their delimiters follow strikethrough's
 * (`~~`), whose rules these are with `|` for `~`: they nest with emphasis and each other, a run of four is two, and
 * an odd run leaves one `|` as text. `a || b`, flanked by spaces, is no spoiler. Inline only, so a table cell needs
 * its bars escaped (`\|\|`), as any `|` in one does.
 */
const BAR = 0x7c;
/** The text rule's terminators (markdown-it's `isTerminatorChar`), with `|`, which markdown-it otherwise reads as text. */
const TEXT_END = /[\n!#$%&*+\-:<=>@[\\\]^_`{}~|]/g;

md.inline.ruler.at('text', (state, silent) => {
	TEXT_END.lastIndex = state.pos;
	const end = Math.min(TEXT_END.exec(state.src)?.index ?? state.posMax, state.posMax);
	if (end === state.pos) return false;
	if (!silent) state.pending += state.src.slice(state.pos, end);
	state.pos = end;
	return true;
});

md.inline.ruler.before('emphasis', 'spoiler', (state, silent) => {
	if (silent || state.src.charCodeAt(state.pos) !== BAR) return false;
	const scanned = state.scanDelims(state.pos, true);
	let length = scanned.length;
	if (length < 2) return false;
	if (length % 2) {
		state.push('text', '', 0).content = '|';
		length -= 1;
	}
	for (let index = 0; index < length; index += 2) {
		state.push('text', '', 0).content = '||';
		state.delimiters.push({ marker: BAR, length: 0, token: state.tokens.length - 1, end: -1, open: scanned.can_open, close: scanned.can_close });
	}
	state.pos += scanned.length;
	return true;
});

type InlineState = Parameters<Parameters<typeof md.inline.ruler2.push>[1]>[0];

/** The pairs `balance_pairs` matched, as a spoiler's span; a lone `|` before a close moves after it, as `~` does. */
function pairSpoilers(state: InlineState, delimiters: InlineState['delimiters']): void {
	const lone: number[] = [];
	for (const start of delimiters) {
		if (start.marker !== BAR || start.end === -1) continue;
		const end = delimiters[start.end];
		Object.assign(state.tokens[start.token], { type: 'spoiler_open', tag: 'span', nesting: 1, markup: '||', content: '' });
		state.tokens[start.token].attrs = [['class', SPOILER], ['tabindex', '0'], ['role', 'button'], ['aria-label', SPOILER_LABEL], ['title', SPOILER_LABEL]];
		Object.assign(state.tokens[end.token], { type: 'spoiler_close', tag: 'span', nesting: -1, markup: '||', content: '' });
		const before = state.tokens[end.token - 1];
		if (before.type === 'text' && before.content === '|') lone.push(end.token - 1);
	}
	for (let at = lone.pop(); at !== undefined; at = lone.pop()) {
		let last = at + 1;
		while (last < state.tokens.length && state.tokens[last].type === 'spoiler_close') last += 1;
		last -= 1;
		if (at !== last) [state.tokens[at], state.tokens[last]] = [state.tokens[last], state.tokens[at]];
	}
}

md.inline.ruler2.before('emphasis', 'spoiler', (state) => {
	pairSpoilers(state, state.delimiters);
	for (const meta of state.tokens_meta) if (meta?.delimiters) pairSpoilers(state, meta.delimiters);
	return false;
});

/** Whether Markdown holds a task list item that renders as a checkbox (`task_lists`): parsed as it would render. */
export function hasTaskItems(source: string): boolean {
	return md.parse(withoutBidiOverrides(source), {}).some((token) => token.type === 'list_item_open' && String(token.attrGet('class') ?? '').split(' ').includes('ap-task-item'));
}

// Wide tables scroll inside the message rather than widening it.
md.renderer.rules.table_open = () => '<div class="ap-table"><table>\n';
md.renderer.rules.table_close = () => '</table></div>\n';

/**
 * What a prefixed ID in text names (Appendix A.3): `@id` a known user,
 * rendered with their latest name, and `#id` a known room, rendered as a link
 * showing its title. Unknown IDs render as written. System identities (`~`)
 * appear only as senders, never in text.
 */
/** `untitled`: a thread without a title, whose `title` is "Untitled"; its chip names its `room_id` on hover. */
export type RoomMentionTarget = { kind: 'room'; id: string; title: string; untitled?: true };
/**
 * `@&role`: everyone in the room with a role (§3.3.4) the sender's client
 * listed in `body.mentions` one by one. An `&` can't start an ID (Appendix
 * A.3), so other clients read the text as no mention at all; this client
 * draws it as a role chip, whoever holds the role now.
 */
export type RoleMentionTarget = { kind: 'role'; id: string };
/** `shared` marks a user whose display name another known user also shows under, so their ID shows beside it. */
export type MentionTarget = { kind: 'user'; id: string; name: string; me?: boolean; shared?: boolean } | RoomMentionTarget | RoleMentionTarget;

/**
 * Looks an `@id` up; only a user answers it. A resolver may also answer rooms, for `#id` without a `RoomMentionResolver`.
 * `roles: false`: an `@&role` names no role here, as in text written on another server (`ext:remote`), and stays text.
 */
export type MentionResolver = ((id: string) => MentionTarget | undefined) & { readonly roles?: false };
/** Resolves a `#room_id`. */
export type RoomMentionResolver = (id: string) => RoomMentionTarget | undefined;

/**
 * A link drawn as a chip in place of its URL, such as an Apron link to a room,
 * thread, message or user (Appendix A.4): an icon for what it is (none for a
 * user, who reads as a mention), its label, quieter words after it, and its tooltip.
 */
export interface LinkChip {
	kind: 'room' | 'thread' | 'message' | 'user';
	/** On another server: not a mention but a chip of its own, its server first, that says it opens in a new tab. */
	elsewhere?: boolean;
	/** The link under it, in place of the one written: its https form with the server, even for a relative one. */
	href: string;
	label: string;
	detail?: string;
	title: string;
}
/** Says how to draw a link shown as its own URL, or nothing to leave it a URL. */
export type LinkResolver = (href: string) => LinkChip | undefined;

/** A custom emoji as text shows it (`ext:emoji`): its image, its hover and screen reader text, and its aspect ratio. */
export interface CustomEmojiImage {
	src: string;
	alt: string;
	/** Together, the aspect ratio; square without them. */
	width?: number;
	height?: number;
}
/** Says how to draw a key (`:name:`), or nothing to leave it text. */
export type EmojiResolver = (key: string) => CustomEmojiImage | undefined;


/** Someone a composer can mention: a room member or a recent sender. */
export interface MentionPerson {
	id: string;
	name?: string;
	avatar?: string;
	/** The viewer. */
	me?: boolean;
	/** Their roles (§3.3.4), for `@&role` mentions. */
	roles?: string[];
	/** Not in the room or thread: the picker offers them after those who are, once something is typed, and fades them. */
	outside?: boolean;
}

/**
 * The ID after an `@` or `#` in text (Appendix A.3): the longest run of
 * `[A-Za-z0-9_.+@:-]` that starts and ends with a letter, a digit, or `_`, so
 * `@ada@example.com.` names `ada@example.com`.
 */
export const TEXT_ID = /[A-Za-z0-9_](?:[A-Za-z0-9_.+@:-]*[A-Za-z0-9_])?/;
const LEADING_ID = new RegExp(`^${TEXT_ID.source}`);

/** The ID that text after an `@` or `#` starts with (Appendix A.3), if any. */
export function textId(text: string): string | undefined {
	return LEADING_ID.exec(text)?.[0];
}

/** Whether a role can be written `@&role`: it reads whole as one ID (Appendix A.3). */
export function isMentionableRole(role: string): boolean {
	return textId(role) === role;
}

/** `@&role`, `@user_id` or `#room_id`, its prefix not right after a letter or digit (Appendix A.3). */
const MENTION = new RegExp(`(?<![A-Za-z0-9])(?:@&(${TEXT_ID.source})|@(${TEXT_ID.source})|#(${TEXT_ID.source}))`, 'g');
/** The same in escaped text, where the `&` of `@&role` is `&amp;`. */
const ESCAPED_MENTION = new RegExp(`(?<![A-Za-z0-9])(?:@&amp;(${TEXT_ID.source})|@(${TEXT_ID.source})|#(${TEXT_ID.source}))`, 'g');

/**
 * A bare `http(s)://` link, or an Apron link in its `apron:?` form (Appendix
 * A.4), in escaped text: it runs to whitespace or an escaped `<`, `>` or `"`,
 * which can't appear in a URL as typed. `apron:` is a scheme only where one
 * could start, so `web+apron:?`, a form Apron doesn't have, links nothing.
 */
const BARE_URL = /(?:\bhttps?:\/\/|(?<![A-Za-z0-9_+.-])apron:\?)(?:(?!&(?:lt|gt|quot);)[^\s<])+/gi;

/**
 * An emoji as the picker draws it: a flag (two regional indicators), a keycap,
 * or a pictograph shown as emoji by default or by its U+FE0F selector, with
 * skin tones, ZWJ joins and flag tags. A bare text-default pictograph (©, ❤
 * without U+FE0F) stays text.
 */
const EMOJI =
	/\p{Regional_Indicator}{2}|[#*0-9]\uFE0F?\u20E3|(?:\p{Emoji_Presentation}|\p{Extended_Pictographic}\uFE0F)(?:\p{Emoji_Modifier}|\uFE0F|[\u{E0020}-\u{E007F}])*(?:\u200D\p{Extended_Pictographic}(?:\p{Emoji_Modifier}|\uFE0F)*)*/gu;

/** Every link in a message opens in a new tab, without telling the site where it came from. */
const LINK_ATTRS = ' rel="noreferrer noopener" target="_blank"';

/** Sources rendered to HTML (before mentions are linked) kept for reuse, least recently used first. */
const CACHE_SIZE = 2000;
const rendered = new Map<string, string>();

/**
 * Markdown output for a source. A body renders every time its message row
 * is created, and again to find its mentions, so reopening a room would parse
 * it all anew; mentions are linked afterwards, so names stay current.
 */
function markdown(source: string): string {
	let html = rendered.get(source);
	if (html !== undefined) {
		rendered.delete(source);
	} else {
		html = md.render(source);
		if (rendered.size >= CACHE_SIZE) rendered.delete(rendered.keys().next().value!);
	}
	rendered.set(source, html);
	return html;
}

/**
 * The roles `@&role` names in `text` as written, once each in order: a quick scan, without rendering it, so it also
 * finds those in code or links, which `markdownRoles` leaves out. For telling, as text is typed, whether the roles it
 * names changed.
 */
export function writtenRoles(text: string): string[] {
	if (!text.includes('@&')) return [];
	const roles = new Set<string>();
	for (const match of text.matchAll(MENTION)) if (match[1] !== undefined) roles.add(match[1]);
	return [...roles];
}

/**
 * The roles a markdown body mentions (`@&role`, Appendix A.3) where it renders them: outside code and links, as
 * `linkText` skips them. Once each, in order. A role typed whole counts though no chip names it.
 */
export function markdownRoles(source: string): string[] {
	const roles = new Set<string>();
	let codeDepth = 0;
	for (const part of markdown(withoutBidiOverrides(source)).split(/(<[^>]*>)/)) {
		if (part.startsWith('<')) {
			if (/^<(code|pre|a)[\s>]/i.test(part)) codeDepth += 1;
			else if (/^<\/(code|pre|a)\s*>$/i.test(part) && codeDepth > 0) codeDepth -= 1;
		} else if (codeDepth === 0) {
			for (const match of part.matchAll(ESCAPED_MENTION)) if (match[1] !== undefined) roles.add(match[1]);
		}
	}
	return [...roles];
}

/**
 * Markdown rendering with raw HTML and unsafe URL schemes disabled, keeping
 * typed line breaks. Without a DOM to sanitize with (tests, prerendering) the
 * body is rendered as plain text instead, which needs no sanitizing. Like
 * every render here, it shows the text without bidi embeddings and overrides
 * (§3.5.2); the text itself stays as written.
 */
export function renderMarkdown(text: string, resolve?: MentionResolver, resolveRoom?: RoomMentionResolver, resolveLink?: LinkResolver, resolveEmoji?: EmojiResolver, media: MediaCheck = NOWHERE): string {
	const source = withoutBidiOverrides(text);
	if (!canSanitize) return linkifyText(escapeHtml(source), resolve, resolveRoom, false, resolveLink, resolveEmoji);
	return sanitizeHtml(linkText(markdown(source), resolve, resolveRoom, resolveLink, resolveEmoji), 'message', media);
}

/** A link with a scheme or a host of its own (`https:`, `mailto:`, `//host`): one a file read away from where it lives can follow. */
const PLACED = /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i;

/**
 * A Markdown file as HTML (an upload the document viewer shows): rendered and sanitized as a message body is, but a
 * file isn't a message, so `@names`, `#rooms` and `:emoji:` stay as written. Its links: one to a heading in it
 * (`#install`) stays, for the viewer to follow; one relative to where the file lives (`./setup.md`, `/docs`) has
 * nowhere to lead from here, so its text stays and the link goes. Kept in neither cache: a file is opened seldom and
 * can be as large as the viewer reads (a megabyte), which the caches, sized for messages, would hold long after.
 */
export function renderDocument(source: string, media: MediaCheck): string {
	const text = withoutBidiOverrides(source);
	if (!canSanitize) return linkifyText(escapeHtml(text));
	// markdown-it writes each link as `<a href="…">` (a title after), never one inside another.
	const html = md.render(text).replace(/<a href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/g, (link, href: string, inner: string) => (PLACED.test(href) || href.startsWith('#') ? link : inner));
	return sanitizeHtml(linkText(html), 'message', media, false);
}

/** A plain body as HTML: escaped, with bare links and mentions linked. Line breaks are kept by CSS (`pre-wrap`). */
export function renderPlain(source: string, resolve?: MentionResolver, resolveRoom?: RoomMentionResolver, resolveLink?: LinkResolver, resolveEmoji?: EmojiResolver, media: MediaCheck = NOWHERE): string {
	const html = linkifyText(escapeHtml(withoutBidiOverrides(source)), resolve, resolveRoom, false, resolveLink, resolveEmoji);
	return canSanitize ? sanitizeHtml(html, 'message', media) : html;
}

/**
 * A bio (`ext:bio`) as HTML: escaped, with bare `http(s)` links linked, each
 * opening in a new tab. Mentions and Apron links stay text: a bio isn't a
 * message, and nothing on a profile card opens rooms. Line breaks are kept by
 * CSS (`pre-line`).
 */
export function renderBio(source: string): string {
	const html = linkifyText(escapeHtml(withoutBidiOverrides(source)), undefined, undefined, true);
	return canSanitize ? sanitizeHtml(html, 'message', NOWHERE) : html;
}

/**
 * Markdown as plain text, for a one-line or clamped preview such as a thread
 * card's description: rendered, then its tags dropped (block ends become line
 * breaks) and entities decoded. The result is text, never markup.
 */
export function markdownText(source: string): string {
	return unescapeHtml(hideSpoilers(markdown(withoutBidiOverrides(source)))
		.replace(/<br\s*\/?>|<\/(?:p|li|h[1-6]|pre|blockquote|tr)>/gi, '\n')
		.replace(/<[^>]*>/g, ''))
		.replace(/\n{2,}/g, '\n')
		.trim();
}

/** Rendered markup with each spoiler, nested ones and all, as `SPOILER_TEXT`. Markdown writes no other `span`. */
function hideSpoilers(html: string): string {
	if (!html.includes(`<span class="${SPOILER}"`)) return html;
	let depth = 0;
	return html.replace(new RegExp(`<span class="${SPOILER}"[^>]*>|</span>|[^<]+|<[^>]*>`, 'g'), (part) => {
		if (part.startsWith('<span')) return depth++ ? '' : SPOILER_TEXT;
		if (part === '</span>') {
			depth = Math.max(0, depth - 1);
			return '';
		}
		return depth ? '' : part;
	});
}

/** Text as markup holds it, in an element or a double-quoted attribute. */
export function escapeHtml(value: string): string {
	return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** A mention found in text: what it names, and whether it was written `#room_id`. */
export interface Mention {
	target: MentionTarget;
	hash: boolean;
}

/** Text with its mentions of known users and rooms picked out. */
export type MentionSegment = string | Mention;

/**
 * The design system's Mention component, which every mention renders as (in
 * messages, reply quotes and composer chips): its text is `@name`, with the
 * `user_id` after it in parentheses when another known user shares the name,
 * or a room's title, `#title` when written `#room_id`.
 */
export function mentionLabel({ target, hash }: Mention): string {
	if (target.kind === 'role') return `@${target.id}`;
	if (target.kind === 'user') return target.shared && target.name !== target.id ? `@${target.name} (${target.id})` : `@${target.name}`;
	return `${hash ? '#' : ''}${target.title}`;
}

export function mentionClass({ target, hash }: Mention): string {
	if (target.kind === 'role') return 'ap-mention ap-mention-role';
	if (target.kind === 'user') return target.me ? 'ap-mention ap-mention-me' : 'ap-mention';
	return `ap-mention ap-mention-room${hash ? ' ap-mention-hash-room' : ''}`;
}

/** A user as a button that opens their profile card, with their ID on hover when their name differs; a room as a button that opens it; a role as a chip that only reads. */
function mentionChip(mention: Mention): string {
	const { target } = mention;
	const label = escapeHtml(mentionLabel(mention));
	// A chip in text (apron.css: .ap-chip); the composer draws its own with mentionClass alone.
	const className = `ap-chip ${mentionClass(mention)}`;
	if (target.kind === 'role') return `<span class="${className}" title="${escapeHtml(roleMentionTip(target.id))}">${label}</span>`;
	if (target.kind === 'room') {
		return `<button type="button" class="${className}" data-room-id="${escapeHtml(target.id)}" title="Open ${escapeHtml(target.title)}${target.untitled ? ` (#${escapeHtml(target.id)})` : ''}">${label}</button>`;
	}
	const title = target.name !== target.id ? ` title="@${escapeHtml(target.id)}"` : '';
	return `<button type="button" class="${className}" data-user-id="${escapeHtml(target.id)}"${title}>${label}</button>`;
}

/**
 * Links bare URLs, `@user_id`, and `#room_id` in rendered text, leaving tags,
 * attributes, code and existing links alone (which open in a new tab): an ID inside `<code>` is code,
 * not a mention. A link written as its own URL (`<https://…>`) may become a chip (`resolveLink`).
 */
function linkText(html: string, resolve?: MentionResolver, resolveRoom?: RoomMentionResolver, resolveLink?: LinkResolver, resolveEmoji?: EmojiResolver): string {
	let out = '';
	let index = 0;
	let codeDepth = 0;
	while (index < html.length) {
		const tagStart = html.indexOf('<', index);
		const text = html.slice(index, tagStart === -1 ? undefined : tagStart);
		out += codeDepth > 0 ? text : linkifyText(text, resolve, resolveRoom, false, resolveLink, resolveEmoji);
		if (tagStart === -1) break;
		const tagEnd = html.indexOf('>', tagStart);
		if (tagEnd === -1) {
			out += html.slice(tagStart);
			break;
		}
		const autolink = resolveLink && codeDepth === 0 ? /^<a href="([^"]*)">([^<]*)<\/a>/.exec(html.slice(tagStart)) : null;
		if (autolink && asWritten(autolink[1]) === asWritten(autolink[2])) {
			const chip = linkChip(autolink[1], resolveLink!);
			if (chip) {
				out += chip;
				index = tagStart + autolink[0].length;
				continue;
			}
		}
		let tag = html.slice(tagStart, tagEnd + 1);
		// A link in chat opens in a new tab, leaving the conversation where it was.
		if (/^<a\s/i.test(tag)) tag = `${tag.slice(0, -1)}${LINK_ATTRS}>`;
		if (/^<(code|pre|a)[\s>]/i.test(tag)) codeDepth += 1;
		else if (/^<\/(code|pre|a)\s*>$/i.test(tag) && codeDepth > 0) codeDepth -= 1;
		out += tag;
		index = tagEnd + 1;
	}
	return out;
}

/**
 * Links bare URLs in escaped text, then mentions in the text between them. The
 * match is already escaped, so it serves as both the `href` and the label.
 * Trailing punctuation is left out, as is a closing `)` with no opening one in
 * the link, so "(see https://example.com)." links just the URL.
 */
function linkifyText(text: string, resolve?: MentionResolver, resolveRoom?: RoomMentionResolver, webOnly = false, resolveLink?: LinkResolver, resolveEmoji?: EmojiResolver): string {
	let out = '';
	let index = 0;
	for (const match of text.matchAll(BARE_URL)) {
		let url = match[0];
		for (;;) {
			const trimmed = url.replace(/(?:[.,:;!?'*_~]|&amp;|&#39;)+$/, '');
			const opens = trimmed.split('(').length, closes = trimmed.split(')').length;
			url = trimmed.endsWith(')') && closes > opens ? trimmed.slice(0, -1) : trimmed;
			if (url === trimmed) break;
		}
		if (!(webOnly ? /^https?:\/\/[^/?#]/i : /^(?:https?:\/\/[^/?#]|apron:\?.)/i).test(url)) continue;
		out += chipText(emojiText(text.slice(index, match.index)), resolve, resolveRoom, resolveEmoji);
		out += (resolveLink && linkChip(url, resolveLink)) || `<a href="${url}"${hostMisleads(unescapeHtml(url)) ? ` class="${LABELLED}"` : ''}${LINK_ATTRS}>${url}</a>`;
		index = match.index + url.length;
	}
	return out + chipText(emojiText(text.slice(index)), resolve, resolveRoom, resolveEmoji);
}

/**
 * A link as the chip `resolveLink` draws it, or undefined to leave it a URL. It stays a link, to the
 * chip's `href`, so the page opens it, and copying it or a modified click works as on any link. `href` is escaped.
 */
function linkChip(href: string, resolveLink: LinkResolver): string | undefined {
	const chip = resolveLink(unescapeHtml(href));
	if (!chip) return undefined;
	// A user's reads as a user mention; the rest on this server as a room mention, with their kind's icon in front; another server's as neither.
	const className = chip.elsewhere ? 'ap-chip ap-linkchip ap-linkchip-elsewhere'
		: chip.kind === 'user' ? 'ap-chip ap-mention ap-linkchip' : `ap-chip ap-mention ap-mention-room ap-linkchip ap-linkchip-${chip.kind}`;
	const detail = chip.detail ? `<span class="ap-linkchip-detail">${escapeHtml(chip.detail)}</span>` : '';
	return `<a href="${escapeHtml(chip.href)}"${LINK_ATTRS} class="${className}" title="${escapeHtml(chip.title)}">${escapeHtml(chip.label)}${detail}</a>`;
}

/**
 * A link's `href` or text in rendered markup as it reads: unescaped, and with
 * the percent-encoding Markdown gives an autolink's `href` (not its text)
 * decoded, so `<https://link.apron.chat/#room=général>` is its own URL.
 */
function asWritten(value: string): string {
	const text = unescapeHtml(value);
	try {
		return decodeURI(text);
	} catch {
		return text;
	}
}

/** Escaped text, as rendered markup holds it, back to the text: the entities `escapeHtml` and DOMPurify write. */
export function unescapeHtml(value: string): string {
	return value.replace(/&(lt|gt|quot|#39|amp);/g, (_, entity: string) => ({ lt: '<', gt: '>', quot: '"', '#39': "'", amp: '&' })[entity] ?? '');
}

/**
 * Wraps each emoji in escaped text so it renders in the picker's color emoji
 * faces (`--font-emoji`) rather than whatever glyph the text face carries.
 */
function emojiText(text: string): string {
	return text.replace(EMOJI, (emoji) => `<span class="ap-emoji">${emoji}</span>`);
}

/**
 * Replaces known users and rooms in escaped text, then the keys of custom
 * emoji in the text between them; entities never contain ID or key characters.
 */
function chipText(text: string, resolve?: MentionResolver, resolveRoom?: RoomMentionResolver, resolveEmoji?: EmojiResolver): string {
	return mentionSegments(text, resolve, resolveRoom, true)
		.map((segment) => (typeof segment === 'string' ? customEmojiText(segment, resolveEmoji) : mentionChip(segment)))
		.join('');
}

/** The keys of custom emoji (`ext:emoji`) in escaped text as their images, scanned left to right (`emojiKeySegments`); unknown keys stay text. */
function customEmojiText(text: string, resolveEmoji?: EmojiResolver): string {
	if (!resolveEmoji || !text.includes(':')) return text;
	const found = new Map<string, CustomEmojiImage | undefined>();
	const image = (key: string) => {
		if (!found.has(key)) found.set(key, resolveEmoji(key));
		return found.get(key);
	};
	return emojiKeySegments(text, (key) => image(key) !== undefined)
		.map((segment) => (typeof segment === 'string' ? segment : customEmojiTag(image(segment.key)!)))
		.join('');
}

/**
 * A custom emoji's image in text: loaded as an image only (§4.8.6), with its
 * hover and screen reader text, scaled to the line by CSS, its aspect ratio
 * from `width` and `height`, else square.
 */
export function customEmojiTag(emoji: CustomEmojiImage): string {
	const ratio = emoji.width && emoji.height ? `${emoji.width} / ${emoji.height}` : '1 / 1';
	const alt = escapeHtml(emoji.alt);
	return `<img class="ap-cemoji" src="${escapeHtml(emoji.src)}" alt="${alt}" title="${alt}" style="aspect-ratio: ${ratio}">`;
}

/** A role chip's tooltip. */
export function roleMentionTip(role: string): string {
	return `Everyone with the role ${role}`;
}

/**
 * Splits text around its mentions of known users (`@user_id`), of roles
 * (`@&role`, wherever mentions are resolved at all, unless `resolve.roles` is false), and references to known
 * rooms (`#room_id`). Unknown IDs, and an `@` or `#` right after a letter or
 * digit, stay text. `escaped`: the text is HTML-escaped, as it is on its way to markup.
 */
export function mentionSegments(written: string, resolve?: MentionResolver, resolveRoom?: RoomMentionResolver, escaped = false): MentionSegment[] {
	// Shown, so without bidi embeddings and overrides (§3.5.2).
	const text = withoutBidiOverrides(written);
	if (!resolve && !resolveRoom) return [text];
	const segments: MentionSegment[] = [];
	let last = 0;
	for (const match of text.matchAll(escaped ? ESCAPED_MENTION : MENTION)) {
		const [whole, role, user, room] = match;
		const offset = match.index;
		const target: MentionTarget | undefined = role !== undefined ? (resolve?.roles === false ? undefined : { kind: 'role', id: role }) : user !== undefined ? resolve?.(user) : resolveRoom?.(room) ?? resolve?.(room);
		if (!target || target.kind !== (role !== undefined ? 'role' : user !== undefined ? 'user' : 'room')) continue;
		if (offset > last) segments.push(text.slice(last, offset));
		segments.push({ target, hash: room !== undefined });
		last = offset + whole.length;
	}
	if (last < text.length) segments.push(text.slice(last));
	return segments;
}
