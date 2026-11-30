/* Shared helpers for the presentational components. No protocol state: everything arrives as props. */
import type { Presence } from './types';

declare const mediaSrc: unique symbol;

/**
 * A URL a component may load as media (an image, a video, an audio clip): one the app's media gate let through, by
 * where it is and what the viewer chose to load from. Nothing else makes one, so a component that takes only this
 * can't be handed a URL that wasn't asked about. (The design previews pass plain strings; only the type differs.)
 */
export type MediaSrc = string & { readonly [mediaSrc]: true };

/** A user object (§3.3). `user_id` is stable; `name` falls back to it; `avatar` is optional (§4.8.6). */
export interface Sender {
	user_id: string;
	name?: string;
	avatar?: MediaSrc;
	/** Server-assigned labels such as "admin" or "bot" (§3.3), shown as badges beside the name. */
	roles?: string[];
	ext?: Record<string, unknown>;
}

export function uid(u: { user_id?: string } | undefined | null): string | undefined {
	return u?.user_id || undefined;
}

// What rooms and threads are called: one rule with the client's titles, kept outside the design system.
export { roomName, roomNameTip, titled, UNTITLED } from '../../naming';
export { LONG_WAIT_MS, punctuated, waitLabel, waitWords } from '../../words';

/**
 * The count a stacked badge ends with for the roles behind it ("+2", `.ap-role-more`) is as wide as its characters at
 * this many em each (wide enough for a digit or + in the badge's caps), plus ROLE_MORE_PAD: so its CSS and `fitRoles`
 * agree on its width without measuring it.
 */
export const ROLE_MORE_EM = 0.65;
/** The count's width besides its characters, in px: 4px before them and 5px after, where its corners round. */
export const ROLE_MORE_PAD = 9;

/** The characters in the count for `hidden` roles behind a badge: "+" and the number; none for none. */
export function roleMoreChars(hidden: number): number {
	return hidden > 0 ? String(hidden).length + 1 : 0;
}

/** The width the count adds to a badge, for `hidden` roles behind it, at the badge's font size `em` in px. */
export function roleMore(hidden: number, em: number): number {
	const chars = roleMoreChars(hidden);
	return chars ? ROLE_MORE_PAD + chars * ROLE_MORE_EM * em : 0;
}

/**
 * How many of a row of role badges show, when they are stacked rather than dropped: as many whole badges as fit, the
 * last of them carrying the count of the rest, which adds `more(hidden)` to it (`roleMore`). Where not even the first
 * whole badge and its count fit, the first narrows to `room` besides its count (ellipsized), but never under `min`;
 * below that none show. `widths` are the badges' own widths in order, `gap` the space between them, `available` the row's.
 */
export function fitRoles(widths: number[], available: number, gap: number, min: number, more: (hidden: number) => number): { shown: number; room?: number } {
	const n = widths.length;
	if (!n) return { shown: 0 };
	let used = 0;
	const ends: number[] = [];
	for (const w of widths) ends.push((used += (ends.length ? gap : 0) + w));
	if (ends[n - 1] <= available) return { shown: n };
	for (let k = n - 1; k >= 1; k--) if (ends[k - 1] + more(n - k) <= available) return { shown: k };
	const room = Math.floor(available - more(n - 1));
	return room >= min ? { shown: 1, room } : { shown: 0 };
}

/**
 * A computed CSS length in px, as `getComputedStyle` reports a min-width: a plain length (`96px`), or the math a
 * browser leaves unresolved there, `calc()`, `min()`, `max()`, `clamp()` and `calc-size(<basis>, …)`, over px, em,
 * percentages and calc-size's `size`. `size` is the box's natural width (its basis), `percent` what 100% is, `em` its
 * font size. Anything else (`auto`, an intrinsic keyword outside calc-size) is undefined: the caller decides.
 */
export function cssPx(value: string, context: { size?: number; percent?: number; em?: number }): number | undefined {
	const tokens = value.trim().match(/-?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?(?:px|em|%)?|[a-z-]+\(|[a-z-]+|[(),+*/-]/gi);
	if (!tokens || tokens.join('').replace(/\s/g, '') !== value.replace(/\s/g, '')) return undefined;
	let at = 0;
	const fail = (): never => { throw new Error('unresolved'); };
	const peek = () => tokens[at];
	const take = (expected?: string) => (expected === undefined || tokens[at] === expected ? tokens[at++] : fail());
	function args(): number[] {
		const list = [sum()];
		while (peek() === ',') { take(); list.push(sum()); }
		take(')');
		return list;
	}
	function atom(): number {
		const token = take() ?? fail();
		if (token === '(') { const inner = sum(); take(')'); return inner; }
		if (token === '-') return -atom();
		if (token === 'size') return context.size ?? fail();
		const fn = token.toLowerCase();
		if (fn === 'calc(') { const inner = sum(); take(')'); return inner; }
		if (fn === 'min(') return Math.min(...args());
		if (fn === 'max(') return Math.max(...args());
		if (fn === 'clamp(') { const [lo, mid, hi] = args(); return Math.max(lo, Math.min(mid, hi)); }
		if (fn === 'calc-size(') {
			const basis = take();
			if (!/^(max-content|min-content|fit-content|auto|any)$/.test(basis)) fail();
			take(',');
			const inner = sum();
			take(')');
			return inner;
		}
		const number = token.match(/^(-?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)(px|em|%)?$/i) ?? fail();
		const n = parseFloat(number[1]);
		const unit = (number[2] ?? '').toLowerCase();
		if (unit === 'em') return n * (context.em ?? fail());
		if (unit === '%') return (n / 100) * (context.percent ?? fail());
		// px, or a plain number (a factor, or 0).
		return n;
	}
	function product(): number {
		let left = atom();
		while (peek() === '*' || peek() === '/') left = take() === '*' ? left * atom() : left / atom();
		return left;
	}
	function sum(): number {
		let left = product();
		while (peek() === '+' || peek() === '-') left = take() === '+' ? left + product() : left - product();
		return left;
	}
	try {
		const result = sum();
		return at === tokens.length && Number.isFinite(result) ? result : undefined;
	} catch {
		return undefined;
	}
}

/**
 * One handler from a component's own and a caller's, for an event both listen to (handlers chain rather than
 * replace). The caller's runs first; if it calls `preventDefault()`, the component's own
 * is skipped, which is how a caller replaces a built-in behavior. Either may be absent.
 */
export function chain<E extends Event>(own: ((event: E) => void) | null | undefined, caller: ((event: E) => void) | null | undefined): ((event: E) => void) | undefined {
	if (!own) return caller ?? undefined;
	if (!caller) return own;
	return (event: E) => {
		caller(event);
		if (!event.defaultPrevented) own(event);
	};
}

export function initials(name: string | undefined): string {
	const p = String(name || '?').trim().split(/\s+/);
	return ((p[0] || '?')[0] + (p.length > 1 ? p[p.length - 1][0] : '')).toUpperCase();
}

const TIME = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
const pad2 = (n: number) => (n < 10 ? '0' : '') + n;

export interface Times {
	short?: string;
	compact?: string;
	exact?: string;
	iso?: string;
}

/** Times from a message_id (epoch ms): short in the viewer's locale and 12/24h preference, compact without AM/PM for the grouped hover gutter, and exact local YYYY-MM-DD HH:MM:SS for the tooltip. */
export function times(timestamp?: number, time?: string): Times {
	const ms = Number(timestamp);
	const d = new Date(ms);
	// None, or past the last date a Date holds (an Invalid Date, which formatting throws on): no time of its own.
	if (!(ms > 0) || Number.isNaN(d.getTime())) return { short: time, compact: time };
	return {
		short: time || TIME.format(d),
		compact: TIME.formatToParts(d)
			.filter((p) => p.type !== 'dayPeriod')
			.map((p) => p.value)
			.join('')
			.trim(),
		exact: `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`,
		iso: d.toISOString()
	};
}

const ATTRIBUTE = /[&"<>]/g;
const ENTITY: Record<string, string> = { '&': '&amp;', '"': '&quot;', '<': '&lt;', '>': '&gt;' };
const attribute = (value: string) => value.replace(ATTRIBUTE, (c) => ENTITY[c]);

/** Inline elements a body's last line can close with: the mark goes after them, on that line. */
const INLINE = new Set(['a', 'abbr', 'b', 'bdi', 'cite', 'code', 'del', 'em', 'i', 'ins', 'kbd', 'mark', 's', 'samp', 'small', 'span', 'strong', 'sub', 'sup', 'u']);
const LAST_CLOSE = /<\/([a-z][a-z0-9]*)>\s*$/i;

/**
 * Sanitized body markup with an edited mark at the end of its last line: a dot that opens into a pill saying
 * "edited", or "edited by Name" with `by` (`.ap-msg-edited`). The words are drawn by CSS on empty spans, so selecting
 * and copying the text leaves them out. The mark goes inside the last paragraph or list item, after any inline
 * elements closing there, and floats to the line's far end; where the body ends in another block (a code block, a
 * table, a heading) it takes a row of its own after it.
 */
export function withEditedMark(html: string, by?: string, at?: number, testid?: string): string {
	const when = at === undefined ? undefined : times(at).exact;
	const title = [by ? `Edited by ${by}` : 'Edited', when].filter(Boolean).join(' · ');
	const id = testid ? ` data-testid="${attribute(testid)}"` : '';
	const mark = by
		? `<span class="ap-msg-edited ap-msg-edited-by" title="${attribute(title)}"${id}><span class="ap-msg-edited-pill" data-by="${attribute(by)}"></span></span>`
		: `<span class="ap-msg-edited" title="${attribute(title)}"${id}><span class="ap-msg-edited-pill"></span></span>`;
	// The closing tags the markup ends with, outermost first, walked inward to the last line's container.
	let end = html.length;
	const closes: { tag: string; at: number }[] = [];
	for (let match = LAST_CLOSE.exec(html.slice(0, end)); match; match = LAST_CLOSE.exec(html.slice(0, end))) {
		end = match.index;
		closes.push({ tag: match[1].toLowerCase(), at: end });
	}
	for (let index = closes.length - 1; index >= 0; index--) {
		const { tag, at: before } = closes[index];
		if (tag === 'p' || tag === 'li') return html.slice(0, before) + mark + html.slice(before);
		if (!INLINE.has(tag)) return `${html}<div class="ap-msg-edited-row">${mark}</div>`;
	}
	return html + mark;
}

/** Only https/http, small inline images, local blob: previews and in-page anchors are rendered. */
export function safeHttp(u: unknown): string | undefined {
	return typeof u === 'string' && /^(https?:|data:image\/(png|jpeg|gif|webp);base64,|blob:|#)/i.test(u) ? u : undefined;
}

export function ogRatio(m?: { width?: number; height?: number }): string | undefined {
	return m && m.width && m.height ? `aspect-ratio: ${m.width} / ${m.height}` : undefined;
}

export const count99 = (n: number) => (n > 99 ? '99+' : String(n));

/**
 * A `status` (§4.5) as a StatusDot draws it: absent or empty (none, §3.3)
 * shows nothing, and a value this client doesn't know is `unknown`.
 */
export function presence(status: string | undefined): Presence | undefined {
	if (status === undefined || status === '') return undefined;
	return KNOWN.has(status) ? (status as Presence) : 'unknown';
}

const KNOWN = new Set<string>(['online', 'idle', 'dnd', 'offline', 'invisible']);

/** A `status` in words: its label, or for an unknown one with the value itself (“Unknown status: brb”). Undefined when there is none. */
export function presenceLabel(status: string | undefined): string | undefined {
	const shown = presence(status);
	if (!shown) return undefined;
	return shown === 'unknown' ? `${PRESENCE_LABELS.unknown}: ${String(status).slice(0, 64)}` : PRESENCE_LABELS[shown];
}

/** A status in words, for tooltips and screen readers. */
export const PRESENCE_LABELS: Record<Presence, string> = { online: 'Online', idle: 'Idle', dnd: 'Do not disturb', offline: 'Offline', invisible: 'Invisible', unknown: 'Unknown status' };

/**
 * A click a component may take over, such as opening an image in the viewer:
 * the main button with no modifier. Cmd, Ctrl, Shift and Alt clicks (and the
 * middle button, which fires `auxclick`) keep a link's own behavior: a new tab,
 * a new window, a download.
 */
export function plainClick(event: MouseEvent): boolean {
	return event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey && !event.defaultPrevented;
}


/**
 * A response's body, read until it passes `max` bytes: then the download stops, and undefined. A `content-length`
 * past it stops it before anything is read. (An AudioPlayer's waveform, and a Markdown file shown in a DocViewer.)
 */
export async function readCapped(response: Response, max: number): Promise<ArrayBuffer | undefined> {
	if (Number(response.headers.get('content-length')) > max) {
		void response.body?.cancel();
		return undefined;
	}
	if (!response.body) {
		const whole = await response.arrayBuffer();
		return whole.byteLength > max ? undefined : whole;
	}
	const reader = response.body.getReader();
	const chunks: Uint8Array[] = [];
	let size = 0;
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		size += value.byteLength;
		if (size > max) {
			void reader.cancel();
			return undefined;
		}
		chunks.push(value);
	}
	const bytes = new Uint8Array(size);
	let at = 0;
	for (const chunk of chunks) {
		bytes.set(chunk, at);
		at += chunk.byteLength;
	}
	return bytes.buffer;
}
