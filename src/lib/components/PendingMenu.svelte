<script lang="ts">
	import { anchored } from '$lib/ui/anchored.svelte';
	import { placePicker } from '$lib/ui/emoji';
	import { pendingMenu } from '$lib/ui/pending-menu.svelte';
	import type { PendingCommand } from '$lib/ui/pending';
	import PendingMenu from '$lib/design/components/PendingMenu.svelte';

	/**
	 * The open pending mark's menu (`pendingMenu`): the design system's PendingMenu, fixed to the viewport so the
	 * timeline never clips it: beside the mark on wide screens, its action alone; a bottom sheet on narrow ones, every
	 * pending action of its row. It closes once what it showed is done.
	 */
	const WIDTH = 280;

	let box = $state<HTMLDivElement | undefined>();
	let measured = $state(0);

	let request = $derived(pendingMenu.current);
	const popover = anchored(pendingMenu, () => box, (anchor) =>
		placePicker(anchor.getBoundingClientRect(), { width: innerWidth, height: innerHeight }, { width: WIDTH, height: measured || 120, rtl: getComputedStyle(anchor).direction === 'rtl' })
	);
	let placement = $derived(popover.placement);
	let sections = $derived(request && placement ? request.sections(placement.mode === 'sheet') : []);

	$effect(() => {
		if (request && placement && sections.length === 0) pendingMenu.close();
	});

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
		onkeydown={popover.keydown}
		onfocusout={popover.focusout}
		onclose={() => pendingMenu.close()}
	/>
{/if}
