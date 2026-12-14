import type { ReactionChip as DesignReactionChip } from '$lib/design/components/types';
import type { ReactionSummary } from '$lib/protocol/client';
import { EMOJI_KEY, isEmojiSequence, reactionKey } from '$lib/protocol/custom-emoji';
import type { Suggestion } from '$lib/protocol/suggest-reactions';
import type { Identity } from '$lib/protocol/types';
import { withoutBidiOverrides } from '$lib/protocol/plain-text';

/** A reactor's display name; callers pass the directory's, which prefers the kept object (§3.3). */
export type NameOf = (user: Identity) => string;

const recordedName: NameOf = (user) => withoutBidiOverrides(user.name || '') || user.user_id;

/** How many names a chip's tooltip lists before summing up the rest. */
const NAMES_MAX = 8;

/** A key's image, where it may load from (`directory.emojiImage`). */
export type KeyImageShown = NonNullable<DesignReactionChip['image']>;

/** How to show a key (§4.7), such as a custom emoji's (`ext:emoji`): its image, or nothing for a placeholder. */
export type KeyImage = (key: string) => KeyImageShown | undefined;

/** One reaction chip under a message: the emoji, how many reacted, and whether you did. */
export interface ReactionChip {
	/** The entry, as toggling sends it: an emoji sequence, or a key. */
	emoji: string;
	/** A key shown as its image. */
	image?: KeyImageShown;
	/** A key the client can't show (§4.7): a placeholder, the key its tooltip. */
	placeholder?: boolean;
	/** A key that is plain text rather than a custom emoji's `:name:`, such as `[Accept]`: shown as that text. */
	text?: string;
	count: number;
	mine: boolean;
	/** Who reacted, for the tooltip: "You, Ada and Bob reacted with 👍". */
	title: string;
	/** What a screen reader hears, including what a click does. */
	label: string;
	/** Everyone who reacted, you first, for the list a long press or right-click opens. */
	reactors: Identity[];
	/** Your change to it waits to be confirmed (queued, or going): dimmed. */
	pending?: boolean;
	/** Suggested by the message's sender (`ext:suggest_reactions`) and nobody's yet: a 0-count chip, faded. */
	suggested?: boolean;
	/** What reacting with it means, as the sender suggested it: shown in the tooltip and the list of who reacted. */
	hint?: string;
}

/** A text reaction (`ext:text_reactions`): `[`, its text (no `[`, `]` or control characters, and no whitespace at either end), `]`. */
const TEXT_KEY = /^\[([^[\]\s\p{Cc}]|[^[\]\s\p{Cc}][^[\]\p{Cc}]*[^[\]\s\p{Cc}])\]$/u;

/**
 * How a chip shows its entry: an emoji sequence as itself (nothing here); a key as its image where `keyImage` has
 * one; a `:name:` key without one as a placeholder (a custom emoji this server doesn't have); a text reaction
 * `[text]` as its text; any other key as written. Text is shown without bidi overrides and on one line.
 */
function shownKey(entry: string, keyImage?: KeyImage): { image: KeyImageShown } | { text: string } | { placeholder: true } | Record<string, never> {
	if (isEmojiSequence(entry)) return {};
	const image = keyImage?.(entry);
	if (image) return { image };
	if (EMOJI_KEY.test(entry)) return { placeholder: true };
	// A text reaction (`ext:text_reactions`) shows its text without the brackets.
	const label = TEXT_KEY.exec(entry)?.[1] ?? entry;
	const text = withoutBidiOverrides(label).replace(/\s+/g, ' ').replace(/\p{Cc}/gu, '').trim();
	// Text with nothing to see, such as only zero-width characters, is a placeholder, not a blank chip.
	return /[^\p{Cf}\p{Z}]/u.test(text) ? { text } : { placeholder: true };
}

/** Who reacted with this emoji: you first, then others in the summary's order. */
export function reactorsOf(summary: ReactionSummary, you: string | undefined): Identity[] {
	const own = you === undefined ? undefined : summary.users.find((user) => user.user_id === you);
	const others = summary.users.filter((user) => user.user_id !== you);
	if (own) return [own, ...others];
	return summary.mine && you !== undefined ? [{ user_id: you }, ...others] : others;
}

/**
 * A name among words of the app's own, isolated between U+2068 and U+2069
 * (§3.5.2): one written right to left can't reorder the words around it,
 * where a <bdi> can't go, such as a tooltip.
 */
export const isolated = (name: string) => `\u2068${name}\u2069`;

/** "You, Ada and 3 others": you first, then others in the summary's order, each name isolated (`isolated`). */
export function whoReacted(summary: ReactionSummary, you: string | undefined, nameOf: NameOf = recordedName): string {
	const names: string[] = [];
	if (summary.mine || (you !== undefined && summary.user_ids.includes(you))) names.push('You');
	for (const user of summary.users) {
		if (user.user_id === you) continue;
		names.push(isolated(nameOf(user)));
	}
	if (names.length === 0) return '';
	if (names.length === 1) return names[0];
	if (names.length > NAMES_MAX) {
		const shown = names.slice(0, NAMES_MAX - 1);
		return `${shown.join(', ')} and ${names.length - shown.length} others`;
	}
	return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/**
 * The chips to show under a message: none for tombstones or messages nobody
 * reacted to. An entry shows as `shownKey` says, with its image's `alt`, its
 * text, or the key in the tooltip (§4.7).
 */
export function reactionChips(
	summaries: readonly ReactionSummary[] | undefined, you: string | undefined, deleted = false, nameOf: NameOf = recordedName, keyImage?: KeyImage
): ReactionChip[] {
	if (deleted || !summaries) return [];
	return summaries
		.filter((summary) => summary.count > 0)
		.map((summary) => {
			const who = whoReacted(summary, you, nameOf);
			const count = `${summary.count} ${summary.count === 1 ? 'reaction' : 'reactions'}`;
			const look = shownKey(summary.emoji, keyImage);
			const shown = 'image' in look ? (look.image.alt ?? summary.emoji) : 'text' in look ? look.text : summary.emoji;
			return {
				emoji: summary.emoji,
				...look,
				count: summary.count,
				mine: summary.mine,
				title: who ? `${who} reacted with ${shown}` : shown,
				label: `${shown} ${count}${summary.mine ? ', including yours. Remove yours' : '. Add yours'}`,
				reactors: reactorsOf(summary, you)
			};
		});
}

/**
 * The chips with the message's suggestions (`ext:suggest_reactions`) first, in the sender's order: a chip someone
 * reacted with stays itself, with the suggestion's label; one nobody did is a 0-count `suggested` chip. The other
 * chips follow in their order. The same array when there is nothing to suggest.
 */
export function withSuggestions(chips: ReactionChip[], suggestions: readonly Suggestion[], keyImage?: KeyImage): ReactionChip[] {
	if (!suggestions.length) return chips;
	const byKey = new Map(chips.map((chip) => [reactionKey(chip.emoji), chip]));
	const used = new Set<ReactionChip>();
	const first = suggestions.map(({ emoji, label }): ReactionChip => {
		const chip = byKey.get(reactionKey(emoji));
		if (chip) {
			used.add(chip);
			return label ? { ...chip, hint: label, title: `${label} · ${chip.title}`, label: `${label}: ${chip.label}` } : chip;
		}
		const look = shownKey(emoji, keyImage);
		const shown = 'image' in look ? (look.image.alt ?? emoji) : 'text' in look ? look.text : emoji;
		return {
			emoji,
			...look,
			count: 0,
			mine: false,
			suggested: true,
			...(label ? { hint: label } : {}),
			title: label ? `${label} · React with ${shown}` : `React with ${shown}`,
			label: `${shown}${label ? `, ${label}` : ''}, suggested, no reactions yet. React`,
			reactors: []
		};
	});
	return [...first, ...chips.filter((chip) => !used.has(chip))];
}

/** How many quick reactions the message toolbar offers, ahead of React. */
export const QUICK_REACTIONS = 3;
/** What the quick reactions start as, before you have reacted with enough of your own. */
export const QUICK_REACTIONS_DEFAULT = ['👍', '❤️', '😂'];

/**
 * The emoji you reacted with last, latest first, with `emoji` added: as many as the quick reactions take, each
 * once (❤ and ❤️ are one). Only emoji sequences: a key (a custom emoji) would need its image to show.
 */
export function rememberReaction(recent: readonly string[], emoji: string): string[] {
	if (!isEmojiSequence(emoji)) return [...recent];
	const key = reactionKey(emoji);
	return [emoji, ...recent.filter((it) => reactionKey(it) !== key)].slice(0, QUICK_REACTIONS);
}

/** Whether you already reacted with `emoji` (❤ and ❤️ are one): toggling it takes yours away. */
export function reactedWith(chips: readonly ReactionChip[], emoji: string): boolean {
	const key = reactionKey(emoji);
	return chips.some((chip) => chip.mine && reactionKey(chip.emoji) === key);
}

/** The toolbar's quick reactions: your latest, then the defaults you haven't used, as many as it takes. */
export function quickReactions(recent: readonly string[]): string[] {
	const seen = new Set<string>();
	const quick: string[] = [];
	for (const emoji of [...recent.filter(isEmojiSequence), ...QUICK_REACTIONS_DEFAULT]) {
		const key = reactionKey(emoji);
		if (seen.has(key)) continue;
		seen.add(key);
		quick.push(emoji);
		if (quick.length === QUICK_REACTIONS) break;
	}
	return quick;
}

/** Your reaction set with `emoji` toggled: taken away where it is yours already (❤ and ❤️ are one), else added. */
export function toggledReaction(current: readonly string[], emoji: string): string[] {
	const key = reactionKey(emoji);
	return current.some((entry) => reactionKey(entry) === key) ? current.filter((entry) => reactionKey(entry) !== key) : [...current, emoji];
}
