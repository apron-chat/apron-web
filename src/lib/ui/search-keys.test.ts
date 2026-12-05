import { describe, expect, it } from 'vitest';
import { searchKey, type SearchKeyEvent } from './search-keys';

const key = (key: string, mods: Partial<SearchKeyEvent> = {}): SearchKeyEvent => ({ key, code: key === '/' ? 'Slash' : `Key${key.toUpperCase()}`, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, isComposing: false, ...mods });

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

	it('leaves Ctrl/⌘F to the browser, Ctrl/⌘/ to the shortcuts, and keys typed mid-composition alone', () => {
		expect(searchKey(key('f', { ctrlKey: true }), true)).toBeUndefined();
		expect(searchKey(key('f', { metaKey: true }), true)).toBeUndefined();
		expect(searchKey(key('/', { ctrlKey: true }), true)).toBeUndefined();
		expect(searchKey(key('/', { altKey: true }), true)).toBeUndefined();
		expect(searchKey(key('/', { isComposing: true }), true)).toBeUndefined();
	});
});
