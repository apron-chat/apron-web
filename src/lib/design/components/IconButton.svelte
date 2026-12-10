<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { ClassValue } from 'svelte/elements';

	/**
	 * A square button showing only an icon (`children`): `label` names it to screen readers and is its tooltip. In a pill
	 * or a card it follows the container's corner, takes a soft fill so its shape shows (an icon alone reads as a mark,
	 * not a button), and lifts to the page's colour on hover (apron.css, nested surfaces). The × to dismiss is
	 * DismissButton: bare, as putting something away shouldn't compete with what it offers.
	 * Its attributes are named rather than spread, which costs more each time it's drawn.
	 */
	interface Props {
		label: string;
		/** The tooltip, where it differs from the name. */
		tip?: string;
		onclick?: (event: MouseEvent) => void;
		disabled?: boolean;
		testid?: string;
		class?: ClassValue;
		children: Snippet;
	}
	let { label, tip, onclick, disabled, testid, class: className, children }: Props = $props();
</script>

<button type="button" class={['ap-iconbtn', 'ap-iconbtn-soft', className]} aria-label={label} title={tip ?? label} data-testid={testid} {disabled} {onclick}>{@render children()}</button>
