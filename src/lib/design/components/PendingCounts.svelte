<script lang="ts">
	import CircleAlert from '@lucide/svelte/icons/circle-alert';

	/**
	 * A sidebar row's actions that couldn't send and need you: a red ⓘ count beside its own buttons, which takes you to
	 * the oldest (`onopen`). Nothing shows at zero.
	 */
	interface Props {
		failed?: number;
		/** The row's name, for the button's accessible name. */
		label: string;
		onopen?: () => void;
	}
	let { failed = 0, label, onopen }: Props = $props();
</script>

{#if failed}
	<span class="ap-pendcounts">
		<button type="button" class="ap-pendcount" data-testid="pending-failed" aria-label="{failed} couldn’t send in {label}: show the oldest" title="{failed} couldn’t send" onclick={onopen}><CircleAlert size={12} aria-hidden="true" />{failed > 99 ? '99+' : failed}</button>
	</span>
{/if}
