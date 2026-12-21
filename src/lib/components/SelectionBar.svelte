<script lang="ts">
	import DesignSelectionBar from '$lib/design/components/SelectionBar.svelte';
	import type { MessageSelection } from '$lib/ui/selection.svelte';

	interface Props {
		selection: MessageSelection;
		/** Offers Move to…, which picks the room or thread the picked messages move to (the room picker). */
		onmove?: () => void;
		/** Creating threads needs capability `rooms`. */
		canCreateThread: boolean;
		onnewthread: () => void;
		onfill: () => void;
		/** Copies the picked messages as a log; resolves whether it worked. */
		oncopy: () => Promise<boolean>;
		oncancel: () => void;
	}
	let { selection, onmove, canCreateThread, onnewthread, onfill, oncopy, oncancel }: Props = $props();
	let current = $derived(selection.current);
	let count = $derived(current?.ids.length ?? 0);
</script>

{#if current}
	<DesignSelectionBar
		{count} status={current.saving ? 'saving' : 'idle'} denied={current.denied} testid="selection-bar" newThreadTestid="new-thread"
		{onmove} {oncopy} onnewthread={canCreateThread ? onnewthread : undefined} onselectrange={count > 1 && !current.saving ? onfill : undefined} {oncancel}
	/>
{/if}
