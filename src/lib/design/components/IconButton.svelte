<script lang="ts">
	import type { HTMLButtonAttributes } from 'svelte/elements';

	/**
	 * A square button showing only an icon (`children`): `label` names it to screen readers and is its tooltip. In a pill
	 * or a card it follows the container's corner and lifts to the page's colour on hover (apron.css, nested surfaces).
	 */
	interface Props extends HTMLButtonAttributes {
		label: string;
		/** The tooltip, where it differs from the name, such as "Dismiss" for "Dismiss connection error". */
		tip?: string;
		testid?: string;
		/** The `<button>` itself, to focus it or hand focus back to it. */
		element?: HTMLButtonElement;
	}
	let { label, tip, testid, element = $bindable(), class: className, type = 'button', children, ...rest }: Props = $props();
</script>

<!-- spread: a generic <button>; any button attribute is the caller's -->
<button bind:this={element} {type} {...rest} class={['ap-iconbtn', className]} aria-label={label} title={tip ?? label} data-testid={testid}>{@render children?.()}</button>
