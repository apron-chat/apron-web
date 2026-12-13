import { SPOILER, SPOILER_LABEL, SPOILER_SHOWN } from '$lib/protocol/spoiler';

/** A spoiler not yet shown. */
const HIDDEN = `.${SPOILER}:not(.${SPOILER_SHOWN})`;
/** A spoiler shown, which a click or key on its own text hides again. */
const SHOWN = `.${SPOILER}.${SPOILER_SHOWN}`;
/** What keeps its click in or around a shown spoiler: a link, a mention, a checkbox. */
const OWN_CLICK = 'a, button, input, label, .ap-chip';

/** Shows a spoiler: its text drawn and read, and no longer a button. It keeps the focus, if it had it. */
export function showSpoiler(spoiler: Element): void {
	spoiler.classList.add(SPOILER_SHOWN);
	spoiler.setAttribute('tabindex', '-1');
	for (const name of ['role', 'aria-label', 'title']) spoiler.removeAttribute(name);
}

/** Hides a shown spoiler again, a button as `markdown.ts` writes it. It keeps the focus, if it had it. */
export function hideSpoiler(spoiler: Element): void {
	spoiler.classList.remove(SPOILER_SHOWN);
	spoiler.setAttribute('tabindex', '0');
	spoiler.setAttribute('role', 'button');
	spoiler.setAttribute('aria-label', SPOILER_LABEL);
	spoiler.setAttribute('title', SPOILER_LABEL);
}

/**
 * Shows each spoiler (`||text||`) clicked, or pressed with Enter or Space, wherever markup shows one: a message, a
 * description, a document; and hides a shown one again the same way: a click on its own text (not on a link, a mention
 * or a checkbox in or around it, and not one that ends selecting its text), or a key while it has the focus if a key
 * showed it (one a click showed keeps the focus too, where Space scrolls). Listened for once, on the whole document,
 * ahead of everything else: the click or key only shows or hides it, so it opens no message, profile or link under it,
 * which its hidden parts don't take anyway; in select mode, or as a long press ends, the click is the message's. A
 * spoiler shown stays so until it is hidden or its markup is drawn again.
 */
export function listenForSpoilers(doc: Document): () => void {
	const click = (event: MouseEvent): void => {
		const target = event.target as Element | null;
		const hidden = target?.closest?.(HIDDEN);
		if (hidden) return toggle(event, hidden);
		const shown = target?.closest?.(SHOWN);
		// Its own text only, not a link or chip in it or around it, and not as a drag that selects some of it ends.
		if (shown && !target!.closest(OWN_CLICK) && doc.getSelection()?.isCollapsed !== false) toggle(event, shown);
	};
	const key = (event: KeyboardEvent): void => {
		if (event.key !== 'Enter' && event.key !== ' ') return;
		const target = event.target as Element | null;
		// A shown one only if a key showed it: one shown by a click keeps the focus too, and Space there scrolls the page.
		if (target?.matches?.(HIDDEN) || (target && byKey.has(target))) return toggle(event, target, true);
		// A link whose label hides a spoiler shows it first, rather than going where the reader can't yet see.
		if (event.key === 'Enter') toggle(event, target?.closest?.('a')?.querySelector(HIDDEN), true);
	};
	doc.addEventListener('click', click, true);
	doc.addEventListener('keydown', key, true);
	return () => {
		doc.removeEventListener('click', click, true);
		doc.removeEventListener('keydown', key, true);
	};
}

/** Where a click picks a message (select mode) or ends a long press (its menu), the message has it, not the spoiler. */
const MESSAGE_TAKES = '.ap-msg-selectable, .ap-msg-held';

/** The spoilers last shown or hidden with a key, which a key may hide again. */
const byKey = new WeakSet<Element>();

function toggle(event: Event, spoiler: Element | null | undefined, key = false): void {
	if (!spoiler || spoiler.closest(MESSAGE_TAKES)) return;
	event.preventDefault();
	event.stopPropagation();
	if (key) byKey.add(spoiler);
	else byKey.delete(spoiler);
	if (spoiler.classList.contains(SPOILER_SHOWN)) hideSpoiler(spoiler);
	else showSpoiler(spoiler);
}
