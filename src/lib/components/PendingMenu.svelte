<script lang="ts">
	import { NARROW_MAX } from '$lib/ui/breakpoints';
	import { placePicker } from '$lib/ui/emoji';
	import { pendingMenu } from '$lib/ui/pending-menu.svelte';
	import type { PendingCommand } from '$lib/ui/pending';
	import PendingMenu from '$lib/design/components/PendingMenu.svelte';

	/**
	 * The open pending mark's menu (`pendingMenu`): the design system's PendingMenu, fixed to the viewport so the
	 * timeline never clips it: beside the mark on wide screens, its action alone; a bottom sheet on narrow ones, every
	 * pending action of its row. While open it counts down a wait each second; it closes once what it showed is done.
	 */
	const WIDTH = 280;

	let box = $state<HTMLDivElement | undefined>();
	let measured = $state(0);
	let reflowed = $state(0);
	let now = $state(Date.now());

	let request = $derived(pendingMenu.current);
	let placement = $derived.by(() => {
		void reflowed;
		if (!request) return undefined;
		return placePicker(request.anchor.getBoundingClientRect(), { width: innerWidth, height: innerHeight }, { width: WIDTH, height: measured || 120, rtl: getComputedStyle(request.anchor).direction === 'rtl' });
	});
	let sections = $derived(request && placement ? request.sections(now, placement.mode === 'sheet') : []);

	$effect(() => {
		if (request && placement && sections.length === 0) pendingMenu.close();
	});

	$effect(() => {
		if (!request) return;
		now = Date.now();
		const timer = setInterval(() => (now = Date.now()), 1000);
		return () => clearInterval(timer);
	});

	// Focus moves in when it opens, so Escape and Tab work from the keyboard.
	$effect(() => {
		if (request && box) box.focus({ preventScroll: true });
	});

	$effect(() => {
		const current = request;
		if (!current) return;
		const outside = (event: PointerEvent) => {
			const path = event.composedPath();
			if ((box && path.includes(box)) || path.includes(current.anchor)) return;
			pendingMenu.close();
		};
		const reflow = () => {
			if (!current.anchor.isConnected || (innerWidth < NARROW_MAX) !== (placement?.mode === 'sheet')) {
				pendingMenu.close();
				return;
			}
			reflowed++;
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

	function keydown(event: KeyboardEvent): void {
		if (event.key !== 'Escape') return;
		event.preventDefault();
		event.stopPropagation();
		pendingMenu.close(true);
	}

	function focusout(event: FocusEvent): void {
		const next = event.relatedTarget;
		if (!(next instanceof Node) || !box || box.contains(next) || request?.anchor.contains(next)) return;
		pendingMenu.close();
	}

	function choose(id: string, command: string): void {
		const current = request;
		if (!current) return;
		pendingMenu.close(true);
		current.choose(id, command as PendingCommand);
	}
</script>

{#if request && placement && sections.length}
	<PendingMenu
		mode={placement.mode}
		top={placement.mode === 'popover' ? placement.top : undefined}
		left={placement.mode === 'popover' ? placement.left : undefined}
		width={placement.mode === 'popover' ? WIDTH : undefined}
		{sections}
		onchoose={choose}
		testid="pending-menu"
		bind:element={box}
		bind:offsetHeight={measured}
		onkeydown={keydown}
		onfocusout={focusout}
		onclose={() => pendingMenu.close()}
	/>
{/if}
