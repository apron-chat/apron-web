<script lang="ts">
	import CloudOff from '@lucide/svelte/icons/cloud-off';
	import DismissButton from '$lib/design/components/DismissButton.svelte';
	import StatusBanner from '$lib/design/components/StatusBanner.svelte';

	/**
	 * No network: a calm pill on the open room's header (a row above it, on a phone) saying what still works, which can
	 * be put away until the next time the network goes. `ConnectionNotice` says it to screen readers, put away or not.
	 */
	interface Props {
		ondismiss: () => void;
	}
	let { ondismiss }: Props = $props();
</script>

<div class="ap-connection-pill">
	<StatusBanner tone="none" role="note" class="ap-status-offline">
		{#snippet icon()}<CloudOff size={15} class="ap-status-icon" aria-hidden="true" />{/snippet}
		Offline – Showing local history
		{#snippet action()}<DismissButton testid="offline-dismiss" onclick={ondismiss} />{/snippet}
	</StatusBanner>
</div>
