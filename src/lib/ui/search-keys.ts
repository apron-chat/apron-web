/**
 * Search's keys (`SearchDialog`, and the page's `windowKeydown`), where Ctrl/⌘F stays the browser's find, as
 * `/` and Ctrl+Alt+/ leave it: `/` searches messages outside a field (`slash`), Ctrl+Alt+/ (⌘⌥/ on a Mac) from
 * anywhere, and Ctrl/⌘K rooms and threads.
 */
export type SearchKeyEvent = Pick<KeyboardEvent, 'key' | 'code' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey' | 'isComposing'>;

/**
 * The search mode a key opens, or switches to in search: `slash` says whether `/` alone counts (outside a field). Shift
 * may go with `/`, which is Shift+7 on many layouts (German, Nordic, Spanish). With ⌥ a Mac types `÷` for `/`, so the
 * key's place counts too.
 */
export function searchKey(event: SearchKeyEvent, slash: boolean): 'messages' | 'rooms' | undefined {
	if (event.isComposing) return undefined;
	const mod = event.ctrlKey || event.metaKey;
	if (mod && event.altKey && (event.key === '/' || event.code === 'Slash')) return 'messages';
	if (mod && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'k') return 'rooms';
	if (slash && !mod && !event.altKey && event.key === '/') return 'messages';
	return undefined;
}
