import type { EmojiMartData } from '@emoji-mart/data';

/**
 * emoji-mart's data (`@emoji-mart/data`'s native set, without `unified`: see `emojiDataPacked` in vite.config.ts),
 * packed at build time into what the app fetches, and unpacked when it arrives into exactly the object emoji-mart's
 * file gives, key order included (emoji-mart's search reads the emoji in it): 51.7 KB brotli down to 33 KB. What it
 * leaves out it can work out again:
 * - each emoji's `id`, which is its key;
 * - its `name` where it's the id in title case (`thumbs_up`, Thumbs Up), about half of them;
 * - its skin tones where they follow the rule most do: a tone after the first code point, in place of a U+FE0F there;
 * - its keywords as one string (none has a space), and its fields by position rather than name;
 * - each category's list of emoji as where they are among the emoji, as steps from the one before (mostly 1).
 */
export interface PackedEmojiData {
	/** Each category: its id, then its emoji's places among `e`, the first as is and each after as a step from the last. */
	c: Array<[string, ...number[]]>;
	/** Each emoji, in the data's order: id, name (0 for the id in title case), keywords, skins, version, emoticons. */
	e: Array<[id: string, name: string | 0, keywords: string, skins: string | [string] | string[], version: number, emoticons?: string[]]>;
	a: EmojiMartData['aliases'];
	s: EmojiMartData['sheet'];
}

type Emoji = EmojiMartData['emojis'][string];

const TONES = ['\u{1F3FB}', '\u{1F3FC}', '\u{1F3FD}', '\u{1F3FE}', '\u{1F3FF}'];

const titled = (id: string) =>
	id
		.split(/[_-]/)
		.filter(Boolean)
		.map((word) => word[0].toUpperCase() + word.slice(1))
		.join(' ');

/** The emoji `native` in each skin tone, as most are: the tone after its first code point, in place of a U+FE0F there. */
function toned(native: string): string[] {
	const first = String.fromCodePoint(native.codePointAt(0)!);
	const rest = native.slice(first.length).replace(/^️/, '');
	return [native, ...TONES.map((tone) => first + tone + rest)];
}

/** Packs the data (at build time). `unpackEmojiData` gives it back as it was. */
export function packEmojiData(data: EmojiMartData): PackedEmojiData {
	const ids = Object.keys(data.emojis);
	const place = new Map(ids.map((id, i) => [id, i]));
	return {
		c: data.categories.map(({ id, emojis }) => [id, ...emojis.map((emoji, i) => place.get(emoji)! - (i ? place.get(emojis[i - 1])! : 0))]),
		e: ids.map((id) => {
			const { name, keywords, skins, version, emoticons } = data.emojis[id] as Emoji & { emoticons?: string[] };
			const natives = skins.map((skin) => skin.native);
			const packed = natives.length === 1 ? natives[0] : toned(natives[0]).join() === natives.join() ? [natives[0]] : natives;
			return [id, name === titled(id) ? 0 : name, keywords.join(' '), packed, version, ...(emoticons ? [emoticons] : [])] as PackedEmojiData['e'][number];
		}),
		a: data.aliases,
		s: data.sheet
	};
}

/** The data as emoji-mart's file has it, from `packEmojiData`'s. */
export function unpackEmojiData(packed: PackedEmojiData): EmojiMartData {
	const emojis: Record<string, Emoji> = {};
	for (const [id, name, keywords, skins, version, emoticons] of packed.e) {
		const natives = typeof skins === 'string' ? [skins] : skins.length === 1 ? toned(skins[0]) : skins;
		emojis[id] = { id, name: name || titled(id), ...(emoticons ? { emoticons } : {}), keywords: keywords ? keywords.split(' ') : [], skins: natives.map((native) => ({ native })), version } as Emoji;
	}
	return {
		categories: packed.c.map(([id, ...steps]) => {
			let at = 0;
			return { id, emojis: steps.map((step) => packed.e[(at += step)][0]) };
		}),
		emojis,
		aliases: packed.a,
		sheet: packed.s
	} as EmojiMartData;
}
