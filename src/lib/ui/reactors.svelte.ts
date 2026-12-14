import type { Identity } from '$lib/protocol/types';
import { AnchoredPopover } from './popover.svelte';

/**
 * The list of who reacted: one at a time, for whichever reaction chip was
 * long-pressed or right-clicked last. `ReactorsPopover` (mounted once, outside
 * the timeline so nothing clips it) draws the open request.
 */

export interface ReactorsRequest {
	/** The chip: the list sits beside it, and Escape returns focus to it. */
	anchor: HTMLElement;
	emoji: string;
	/** How its chip shows it, where that isn't the entry itself: a text reaction's text. */
	shown_as?: () => string | undefined;
	/** Read as the list draws, so reactions that arrive while it is open show in it. */
	reactors: () => Identity[];
	/** What reacting with it means, where the message's sender suggested it (`ext:suggest_reactions`). */
	hint: () => string | undefined;
	/** Whether its chip is still there: a suggested one stays with nobody's reaction. */
	shown: () => boolean;
}

/** Opening it again for the same chip leaves it open (`open`). */
export const reactorsList = new AnchoredPopover<ReactorsRequest>();

/**
 * Lists who reacted with `emoji` beside its chip, read from the message's
 * current chips (`chips`) as the list draws, so the open list follows changes.
 */
export function showReactors(anchor: HTMLElement, emoji: string, chips: () => readonly { emoji: string; reactors: Identity[]; hint?: string; text?: string }[]): void {
	const chip = () => chips().find((it) => it.emoji === emoji);
	reactorsList.open({ anchor, emoji, shown_as: () => chip()?.text, reactors: () => chip()?.reactors ?? [], hint: () => chip()?.hint, shown: () => chip() !== undefined });
}
