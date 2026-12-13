import type { TimelineState } from '$lib/protocol/reducer';
import type { Identity, MessageRecord } from '$lib/protocol/types';
import { isOwn, textOf } from './messages';

/**
 * Ctrl/⌘+↑ in the empty composer (`Composer.svelte`'s `key`): the text of a message you sent in this room or thread,
 * to send again as it is or changed. From `from` (a `message_id` brought back before, else the newest end), the next
 * of yours `older` or newer than it, that has text, isn't deleted, and doesn't read as `from`'s did, so that each
 * press brings something new. Undefined with none that way.
 */
export function sentBefore(timeline: Pick<TimelineState, 'order' | 'events'>, me: Identity | undefined, from: string | undefined, older: boolean): MessageRecord | undefined {
	if (!me) return undefined;
	const { order, events } = timeline;
	const at = from === undefined ? -1 : order.indexOf(from);
	// `from` gone from the timeline (deleted and dropped, or moved out): start over from the newest.
	const start = at < 0 ? (older ? order.length - 1 : order.length) : at + (older ? -1 : 1);
	const step = older ? -1 : 1;
	const skip = at < 0 ? undefined : textOf(events[order[at]]);
	for (let index = start; index >= 0 && index < order.length; index += step) {
		const event = events[order[index]];
		if (!event || event.deleted || !isOwn(event, me)) continue;
		const text = textOf(event);
		if (text.trim() && text !== skip) return event;
	}
	return undefined;
}
