<script lang="ts">
	import CircleAlert from '@lucide/svelte/icons/circle-alert';
	import Clock from '@lucide/svelte/icons/clock';

	/**
	 * A sidebar row's actions not yet confirmed: two count buttons beside its own, what goes by itself (`waiting`, a grey
	 * clock, the retrying ones with it) and what needs you (`failed`, a red ⓘ). Each takes you to the oldest of its kind
	 * (`onwaiting`, `onfailed`). Neither shows at zero; with both at zero, nothing does.
	 */
	interface Props {
		waiting?: number;
		failed?: number;
		/** The row's name, for each button's accessible name. */
		label: string;
		onwaiting?: () => void;
		onfailed?: () => void;
	}
	let { waiting = 0, failed = 0, label, onwaiting, onfailed }: Props = $props();
	const shown = (count: number) => (count > 99 ? '99+' : String(count));
</script>

{#if waiting || failed}
	<span class="ap-pendcounts">
		{#if waiting}<button type="button" class="ap-pendcount" data-testid="pending-waiting" aria-label="{waiting} waiting to send in {label}: show the oldest" title="{waiting} waiting to send" onclick={onwaiting}><Clock size={12} aria-hidden="true" />{shown(waiting)}</button>{/if}
		{#if failed}<button type="button" class="ap-pendcount ap-pendcount-failed" data-testid="pending-failed" aria-label="{failed} couldn’t send in {label}: show the oldest" title="{failed} couldn’t send" onclick={onfailed}><CircleAlert size={12} aria-hidden="true" />{shown(failed)}</button>{/if}
	</span>
{/if}
