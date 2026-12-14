import { reactionKey } from './custom-emoji';
import { withoutBidiOverrides } from './plain-text';
import { isJsonObject, type MessageRecord } from './types';

/**
 * Extension `ext:suggest_reactions`: a message's sender suggests reactions to it, such as the answers to a
 * question, in `ext.suggest_reactions` `{emojis, scope?, labels?}`. Clients offer each one as a reaction nobody has
 * made yet; choosing it is an ordinary reaction (§4.7). It is for clients only: servers keep it as any `ext`.
 */

/** One suggested reaction: the entry (§4.7), and what reacting with it means, where the sender says. */
export interface Suggestion {
	emoji: string;
	label?: string;
}

/** The most suggestions shown on one message: the rest are left out. */
export const SUGGESTIONS_MAX = 12;
/** The longest label shown, in characters: the rest is cut, with an ellipsis. */
const LABEL_MAX = 120;

const NONE: Suggestion[] = [];

function labelOf(labels: unknown, emoji: string): string | undefined {
	if (!isJsonObject(labels)) return undefined;
	const key = reactionKey(emoji);
	for (const [entry, value] of Object.entries(labels)) {
		if (typeof value !== 'string' || reactionKey(entry) !== key) continue;
		const label = withoutBidiOverrides(value).replace(/\s+/g, ' ').trim();
		if (!label) return undefined;
		const chars = [...label];
		return chars.length > LABEL_MAX ? `${chars.slice(0, LABEL_MAX - 1).join('')}…` : label;
	}
	return undefined;
}

/**
 * The reactions the message suggests to `viewer`, in the sender's order: none on a tombstone, none where the scope
 * leaves the viewer out (`"mentioned"` and they aren't in `body.mentions`), and none for a scope this client doesn't
 * know. Entries that aren't strings are ignored; entries that differ only in U+FE0F are one. `isViewer` also counts
 * the viewer's other ids, as a mention of them does.
 */
export function suggestedReactions(message: MessageRecord, viewer: string | undefined, isViewer?: (id: string) => boolean): Suggestion[] {
	const suggest = message.ext?.suggest_reactions;
	if (message.deleted || !isJsonObject(suggest) || !Array.isArray(suggest.emojis)) return NONE;
	const scope = suggest.scope ?? 'all';
	if (scope === 'mentioned') {
		const mentions = message.body?.mentions;
		if (!viewer || !Array.isArray(mentions) || !mentions.some((id) => id === viewer || (typeof id === 'string' && isViewer?.(id)))) return NONE;
	} else if (scope !== 'all') return NONE;
	const seen = new Set<string>();
	const suggestions: Suggestion[] = [];
	for (const emoji of suggest.emojis) {
		if (typeof emoji !== 'string' || !emoji.trim()) continue;
		const key = reactionKey(emoji);
		if (seen.has(key)) continue;
		seen.add(key);
		const label = labelOf(suggest.labels, emoji);
		suggestions.push(label ? { emoji, label } : { emoji });
		if (suggestions.length === SUGGESTIONS_MAX) break;
	}
	return suggestions.length ? suggestions : NONE;
}
