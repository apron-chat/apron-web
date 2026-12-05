import { describe, expect, it } from 'vitest';
import { searchKey, type SearchKeyEvent } from './search-keys';

const key = (key: string, mods: Partial<SearchKeyEvent> = {}): SearchKeyEvent => ({ key, code: key === '/' ? 'Slash' : `Key${key.toUpperCase()}`, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, isComposing: false, repeat: false, ...mods });
/** AltGr held, as Windows reports it: Ctrl+Alt, and the AltGraph modifier. */
const altGr = (typed: string, code: string): SearchKeyEvent => ({ ...key(typed), code, ctrlKey: true, altKey: true, getModifierState: (state: string) => state === 'AltGraph' });

describe('searchKey', () => {
	it('searches messages with / outside a field, and with Ctrl+Alt+/ or ⌘⌥/ anywhere', () => {
		expect(searchKey(key('/'), true)).toBe('messages');
		expect(searchKey(key('/'), false)).toBeUndefined();
		// `/` as Shift+7 (German).
		expect(searchKey({ ...key('/', { shiftKey: true }), code: 'Digit7' }, true)).toBe('messages');
		expect(searchKey(key('/', { ctrlKey: true, altKey: true }), false)).toBe('messages');
		// ⌘⌥/ on a Mac, which types ÷.
		expect(searchKey({ ...key('÷', { metaKey: true, altKey: true }), code: 'Slash' }, false)).toBe('messages');
	});

	it('searches rooms and threads with Ctrl/⌘K', () => {
		expect(searchKey(key('k', { ctrlKey: true }), false)).toBe('rooms');
		expect(searchKey(key('K', { metaKey: true }), true)).toBe('rooms');
		expect(searchKey(key('k', { ctrlKey: true, shiftKey: true }), true)).toBeUndefined();
	});

	it('leaves AltGr\'s characters to be typed, and / held down to repeat', () => {
		// `*` on the key where US has `/` (Czech), and `/` itself on AltGr+Q (Brazilian).
		expect(searchKey(altGr('*', 'Slash'), false)).toBeUndefined();
		expect(searchKey(altGr('/', 'KeyQ'), false)).toBeUndefined();
		// Ctrl+Alt on that key typing something else, with no AltGraph reported: not `/`.
		expect(searchKey({ ...key('*', { ctrlKey: true, altKey: true }), code: 'Slash' }, false)).toBeUndefined();
		expect(searchKey(key('/', { repeat: true }), true)).toBeUndefined();
	});

	it('leaves Ctrl/⌘F to the browser, Ctrl/⌘/ to the shortcuts, and keys typed mid-composition alone', () => {
		expect(searchKey(key('f', { ctrlKey: true }), true)).toBeUndefined();
		expect(searchKey(key('f', { metaKey: true }), true)).toBeUndefined();
		expect(searchKey(key('/', { ctrlKey: true }), true)).toBeUndefined();
		expect(searchKey(key('/', { altKey: true }), true)).toBeUndefined();
		expect(searchKey(key('/', { isComposing: true }), true)).toBeUndefined();
	});
});
