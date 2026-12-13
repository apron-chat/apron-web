import type { TimelineState } from '$lib/protocol/reducer';
import type { Identity } from '$lib/protocol/types';
import type { QueuedAction } from './storage';
import { isOwn, textOf } from './messages';

/** A message of yours, as Ctrl/⌘+↑ brings it back: its `message_id`, or its request's id while it waits to go; its text as sent. */
export interface Sent {
	id: string;
	text: string;
}

/**
 * Your messages in a room or thread that have text, oldest first: the timeline's, then those still waiting in its queue
 * (sending, held for the connection, or refused), which come after them. Deleted ones are left out.
 */
export function yourSent(timeline: Pick<TimelineState, 'order' | 'events'>, me: Identity | undefined, queued: readonly QueuedAction[] = []): Sent[] {
	if (!me) return [];
	const sent: Sent[] = [];
	for (const id of timeline.order) {
		const event = timeline.events[id];
		if (!event || event.deleted || !isOwn(event, me)) continue;
		const text = textOf(event);
		if (text.trim()) sent.push({ id, text });
	}
	for (const action of queued) if (action.kind === 'message' && action.text.trim()) sent.push({ id: action.id, text: action.text });
	return sent;
}

/**
 * Ctrl/⌘+↑ in the empty composer (`Composer.svelte`'s `key`): from `from` (the id of one brought back before, else the
 * newest end), the next of `sent` older or newer than it that doesn't read as `from`'s did, so that each press brings
 * something new. Undefined with none that way.
 */
export function sentBefore(sent: readonly Sent[], from: string | undefined, older: boolean): Sent | undefined {
	const at = from === undefined ? -1 : sent.findIndex((each) => each.id === from);
	// `from` gone (deleted, moved out, or sent and now under its `message_id`): start over from the newest.
	const start = at < 0 ? (older ? sent.length - 1 : sent.length) : at + (older ? -1 : 1);
	const skip = at < 0 ? undefined : sent[at].text;
	for (let index = start; index >= 0 && index < sent.length; index += older ? -1 : 1) {
		if (sent[index].text !== skip) return sent[index];
	}
	return undefined;
}
