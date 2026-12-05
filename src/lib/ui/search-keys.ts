/**
 * Search's keys (`SearchDialog`, and the page's `windowKeydown`), where Ctrl/⌘F stays the browser's find, as
 * `/` and Ctrl+Alt+/ leave it: `/` searches messages outside a field (`slash`), Ctrl+Alt+/ (⌘⌥/ on a Mac) from
 * anywhere, and Ctrl/⌘K rooms and threads.
 */
export type SearchKeyEvent = Pick<KeyboardEvent, 'key' | 'code' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey' | 'isComposing' | 'repeat'> & Partial<Pick<KeyboardEvent, 'getModifierState'>>;

/**
 * The search mode a key opens, or switches to in search: `slash` says whether `/` alone counts (outside a field), once
 * per press, not as it repeats. Shift may go with `/`, which is Shift+7 on many layouts (German, Nordic, Spanish). With
 * ⌥ a Mac types `÷` for `/`, so there ⌘⌥ counts the key's place too. AltGr, which Windows reports as Ctrl+Alt, types a
 * character (`*` on that key in Czech, `/` itself in Brazilian), so it is never search's.
 */
export function searchKey(event: SearchKeyEvent, slash: boolean): 'messages' | 'rooms' | undefined {
	if (event.isComposing || event.getModifierState?.('AltGraph')) return undefined;
	const mod = event.ctrlKey || event.metaKey;
	if (mod && event.altKey && (event.key === '/' || (event.metaKey && event.code === 'Slash'))) return 'messages';
	if (mod && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'k') return 'rooms';
	if (slash && !mod && !event.altKey && !event.repeat && event.key === '/') return 'messages';
	return undefined;
}
