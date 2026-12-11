<script lang="ts">
	import X from '@lucide/svelte/icons/x';

	/**
	 * The × that puts a pill or card away: one look and tooltip ("Dismiss") everywhere. Other ×s (a dialog's, a notice's,
	 * the description's) are plain buttons drawing the same `.ap-x`: a component costs about 175 calls each time it's
	 * drawn, which a pill, shown now and then, can afford and a dialog opened often shouldn't pay.
	 */
	interface Props {
		onclick: () => void;
		/** Its name to screen readers, where "Dismiss" alone wouldn't say what goes. */
		label?: string;
		testid?: string;
	}
	let { onclick, label = 'Dismiss', testid }: Props = $props();
</script>

<button type="button" class="ap-iconbtn" aria-label={label} title="Dismiss" data-testid={testid} {onclick}><X class="ap-x" aria-hidden="true" /></button>
