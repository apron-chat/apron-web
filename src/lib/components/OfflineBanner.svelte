<script lang="ts">
	import CloudOff from '@lucide/svelte/icons/cloud-off';
	import X from '@lucide/svelte/icons/x';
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

<div class="ap-shell-banner ap-connection-pill">
	<StatusBanner tone="none" role="note" class="ap-status-offline">
		{#snippet icon()}<CloudOff size={15} class="ap-status-icon" aria-hidden="true" />{/snippet}
		Offline – Showing local history
		{#snippet action()}<button class="ap-iconbtn ap-status-dismiss" type="button" aria-label="Dismiss" title="Dismiss" data-testid="offline-dismiss" onclick={ondismiss}><X size={14} aria-hidden="true" /></button>{/snippet}
	</StatusBanner>
</div>
