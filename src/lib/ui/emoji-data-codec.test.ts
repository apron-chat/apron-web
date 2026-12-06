import type { EmojiMartData } from '@emoji-mart/data';
import packed from '@emoji-mart/data';
import { describe, expect, it } from 'vitest';
import { packEmojiData, unpackEmojiData } from './emoji-data-codec';

// Node's fs, without Node's types (the app has none).
const fsModule = 'node:fs';
const { readFileSync } = (await import(/* @vite-ignore */ fsModule)) as { readFileSync(path: URL, encoding: 'utf8'): string };

/** emoji-mart's file as the app had it before it was packed: without `unified`. */
function original(): EmojiMartData {
	const data = JSON.parse(readFileSync(new URL('../../../node_modules/@emoji-mart/data/sets/15/native.json', import.meta.url), 'utf8')) as EmojiMartData;
	for (const emoji of Object.values(data.emojis)) for (const skin of emoji.skins) delete (skin as { unified?: string }).unified;
	return data;
}

describe('the emoji data, packed', () => {
	it('unpacks to exactly what emoji-mart’s file gives, key order included', () => {
		const data = original();
		// As text, so the order of every object's keys counts: emoji-mart's search reads the emoji in it.
		expect(JSON.stringify(unpackEmojiData(packEmojiData(data)))).toBe(JSON.stringify(data));
	});

	it('is what the app imports', () => {
		expect(JSON.stringify(packed)).toBe(JSON.stringify(original()));
	});

	it('leaves out what it works out again: names in title case, and skin tones by the usual rule', () => {
		const { e } = packEmojiData(original());
		expect(e.filter(([, name]) => name === 0).length).toBeGreaterThan(800);
		expect(e.filter(([, , , skins]) => Array.isArray(skins) && skins.length === 1).length).toBeGreaterThan(290);
		// The few that don't follow the rule (couples, families) keep each skin.
		expect(e.some(([, , , skins]) => Array.isArray(skins) && skins.length > 1)).toBe(true);
	});
});
