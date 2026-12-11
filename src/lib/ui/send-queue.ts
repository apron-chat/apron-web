/**
 * How an action joins a room's queue (`PaneDrafts.updateQueue`): each kind of action that replaces what it changes
 * merges with the one still waiting for the same message, so the queue holds what will be done, not every step to it.
 * A reaction set back to what it was leaves nothing; a second edit takes the place of the first, one refused too; a
 * delete drops what waited to change the message, or was refused. One that has gone once (`sent`, whose answer may be
 * lost) stands as it is, and so does a refused reaction set, which what follows isn't built on (`queuedReactions`):
 * what follows it goes after it. Messages only ever go on the end.
 */
import type { EmbedEdits } from '$lib/protocol/client-types';
import type { QueuedAction, QueuedEdit, QueuedReactions } from './storage';

/** Still only waiting: not gone once, nor refused, so it may be merged or dropped. */
function waiting(action: QueuedAction): boolean {
	return !goneOnce(action) && action.failed === undefined;
}

/** Gone once as its request, its answer lost: the server may have done it already. */
function goneOnce(action: QueuedAction): boolean {
	return 'sent' in action && action.sent !== undefined;
}

/**
 * Whether it may be changed in the queue (Edit, or merged with what follows): not one that has gone once and not been
 * refused, which the server may have done already, so it goes again as it was (the same request, not done twice).
 * Discard may take that one out between tries (`midAttempt`).
 */
export function canTakeBack(action: QueuedAction): boolean {
	// A message (or an edit) posted with its files still to write is there: only its files go on, so it can't come back to edit.
	if ((action.kind === 'message' || action.kind === 'edit') && action.posted) return false;
	return action.failed !== undefined || !goneOnce(action);
}

/** The same emoji, in any order. */
function sameSet(a: readonly string[], b: readonly string[]): boolean {
	return a.length === b.length && a.every((emoji) => b.includes(emoji));
}

/** The reaction set queued last for `target`, if any: what a change made now builds on. Not one refused: it won't be. */
export function queuedReactions(queue: readonly QueuedAction[], target: string): readonly string[] | undefined {
	for (let at = queue.length - 1; at >= 0; at--) {
		const action = queue[at];
		if (action.kind === 'reactions' && action.target === target && action.failed === undefined) return action.emojis;
	}
	return undefined;
}

/** What a queued reaction set adds and takes away against what was there before it (`was`). */
export function reactionDelta(action: QueuedReactions): { added: string[]; removed: string[] } {
	return { added: action.emojis.filter((emoji) => !action.was.includes(emoji)), removed: action.was.filter((emoji) => !action.emojis.includes(emoji)) };
}

/** A queued reaction set's change made again onto `current`: its Retry. */
export function reappliedReactions(action: QueuedReactions, current: readonly string[]): string[] {
	const { added, removed } = reactionDelta(action);
	return [...current.filter((emoji) => !removed.includes(emoji) && !added.includes(emoji)), ...added];
}

/** The edit queued last for `target`, if any: what editing it again starts from, since the timeline shows none yet. */
export function queuedEdit(queue: readonly QueuedAction[], target: string): QueuedEdit | undefined {
	return queue.findLast((each): each is QueuedEdit => each.kind === 'edit' && each.target === target);
}

/** `queue` with `action` in it, merged with what it replaces. */
export function joinQueue(queue: readonly QueuedAction[], action: QueuedAction): QueuedAction[] {
	switch (action.kind) {
		case 'reactions':
			return joinReactions(queue, action);
		case 'edit':
			return joinEdit(queue, action);
		case 'delete':
			// Nothing waits to change what's gone, nor needs you to: only what went already stands.
			return [...queue.filter((each) => !(canTakeBack(each) && (each.kind === 'reactions' || each.kind === 'edit') && each.target === action.target)), action];
		default:
			return [...queue, action];
	}
}

function joinReactions(queue: readonly QueuedAction[], action: QueuedReactions): QueuedAction[] {
	const earlier = queue.findLast((each): each is QueuedReactions => each.kind === 'reactions' && each.target === action.target && waiting(each));
	// The change counts from before the first that still waits: set back to that, there's nothing to do.
	const was = earlier?.was ?? action.was;
	const rest = earlier ? queue.filter((each) => each !== earlier) : [...queue];
	return sameSet(action.emojis, was) ? rest : [...rest, { ...action, was }];
}

function joinEdit(queue: readonly QueuedAction[], action: QueuedEdit): QueuedAction[] {
	// One refused is taken over too: editing again starts from its text (`queuedEdit`), so this one says all it did.
	const at = queue.findLastIndex((each) => each.kind === 'edit' && each.target === action.target && canTakeBack(each));
	if (at === -1) return [...queue, action];
	const earlier = queue[at] as QueuedEdit;
	const edits = mergeEdits(earlier.edits, action.edits);
	// The files either attached all go, the first's first.
	const files = [...(earlier.files ?? []), ...(action.files ?? [])];
	const merged: QueuedEdit = {
		...action, ...(edits ? { edits } : {}), ...(action.mentions === undefined && earlier.mentions !== undefined ? { mentions: earlier.mentions } : {}),
		...(files.length ? { files } : {})
	};
	// In the first one's place: what was queued after it went after it.
	return queue.map((each, index) => (index === at ? merged : each));
}

/** Both edits' changes to the embeds: those removed by either, and each one's latest title. */
function mergeEdits(a: EmbedEdits | undefined, b: EmbedEdits | undefined): EmbedEdits | undefined {
	if (!a) return b;
	if (!b) return a;
	const removed = [...(a.removed ?? []), ...(b.removed ?? [])];
	const renamed = [...(a.renamed ?? []).filter((each) => !(b.renamed ?? []).some((later) => JSON.stringify(later.embed) === JSON.stringify(each.embed))), ...(b.renamed ?? [])];
	return { ...(removed.length ? { removed } : {}), ...(renamed.length ? { renamed } : {}) };
}
