import { NARROW_MAX } from './breakpoints';
import type { Placement } from './emoji';
import type { AnchoredPopover, PopoverRequest } from './popover.svelte';

/**
 * What an `AnchoredPopover`'s host (a person's card, who reacted, the server pane, the emoji picker) does while it's
 * open, as each did on its own before: focus moves into `box` when it opens, so Escape and Tab work from the keyboard;
 * it follows its anchor on scroll and resize, and closes when the anchor leaves the page or the layout switches
 * between popover and sheet; a press outside it, Escape and tabbing out close it. Call it from the host's script.
 *
 * `place` gives where it goes beside its anchor (`placePicker`), read again on each scroll and resize. A press on a
 * row that presses its anchor (`data-presses-anchor`, a member's) counts as one on the anchor: its click toggles it
 * closed, so the press mustn't close it first. One on a sheet's dimmed page (`ap-popover-scrim`) is the scrim's to
 * close, on its click, so the press reaches nothing under it.
 */
export function anchored<R extends PopoverRequest, P extends Placement>(popover: AnchoredPopover<R>, box: () => HTMLElement | undefined, place: (anchor: HTMLElement) => P) {
	/** Bumped on scroll and resize, so it follows its anchor. */
	let reflowed = $state(0);
	const placement = $derived.by(() => {
		void reflowed;
		const anchor = popover.current?.anchor;
		return anchor ? place(anchor) : undefined;
	});

	$effect(() => {
		const element = box();
		if (popover.current && element) element.focus({ preventScroll: true });
	});

	$effect(() => {
		const current = popover.current;
		if (!current) return;
		const trigger = current.anchor.closest<HTMLElement>('[data-presses-anchor]') ?? current.anchor;
		const outside = (event: PointerEvent) => {
			const path = event.composedPath();
			const element = box();
			if ((element && path.includes(element)) || path.includes(trigger)) return;
			if (path.some((target) => target instanceof Element && target.classList.contains('ap-popover-scrim'))) return;
			popover.close();
		};
		const reflow = () => {
			if (!current.anchor.isConnected || innerWidth < NARROW_MAX !== (placement?.mode === 'sheet')) popover.close();
			else reflowed++;
		};
		document.addEventListener('pointerdown', outside, true);
		addEventListener('resize', reflow);
		addEventListener('scroll', reflow, true);
		return () => {
			document.removeEventListener('pointerdown', outside, true);
			removeEventListener('resize', reflow);
			removeEventListener('scroll', reflow, true);
		};
	});

	return {
		get placement() {
			return placement;
		},
		/** Escape closes it, back on its anchor. */
		keydown(event: KeyboardEvent): void {
			if (event.key !== 'Escape') return;
			event.preventDefault();
			event.stopPropagation();
			popover.close(true);
		},
		/** Tabbing out closes it, as a press outside does. */
		focusout(event: FocusEvent): void {
			const next = event.relatedTarget;
			const element = box();
			if (!(next instanceof Node) || !element || element.contains(next) || popover.current?.anchor.contains(next)) return;
			popover.close();
		}
	};
}
