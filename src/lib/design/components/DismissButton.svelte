<script lang="ts">
	import X from '@lucide/svelte/icons/x';
	import IconButton from './IconButton.svelte';

	/** The × that puts a pill or card away: one look, size and tooltip everywhere ("Dismiss"). */
	interface Props {
		onclick: () => void;
		/** Its name to screen readers, where "Dismiss" alone wouldn't say what goes. */
		label?: string;
		testid?: string;
	}
	let { onclick, label = 'Dismiss', testid }: Props = $props();
</script>

<IconButton {label} tip="Dismiss" {testid} {onclick}><X size={14} aria-hidden="true" /></IconButton>
