<script lang="ts">
	import type { ClassValue } from 'svelte/elements';
	import X from '@lucide/svelte/icons/x';
	import IconButton from './IconButton.svelte';

	/**
	 * The × that closes or puts something away, the one drawing of it everywhere: pills and cards, notices, the
	 * description, dialogs and the terminal. Its glyph follows its size: 14px in a `sm` (24px) or `md` (28px) button,
	 * 18px at 1.8 in a `lg` (36px) one, as the room header's other icons are.
	 */
	interface Props {
		onclick: (event: MouseEvent) => void;
		/** Its name to screen readers, where "Dismiss" alone wouldn't say what goes: "Close description". */
		label?: string;
		/** Its tooltip: "Dismiss" unless it says more, such as "Close (Esc)". */
		tip?: string;
		size?: 'sm' | 'md' | 'lg';
		disabled?: boolean;
		testid?: string;
		/** Keeps focus where it is, such as in the message box, when pressed. */
		onmousedown?: (event: MouseEvent) => void;
		/** The `<button>` itself, to hand focus back to it. */
		element?: HTMLButtonElement;
		/** Classes for the button, added to its own: where it sits. */
		class?: ClassValue;
	}
	let { onclick, label = 'Dismiss', tip = 'Dismiss', size = 'md', disabled, testid, onmousedown, element = $bindable(), class: className }: Props = $props();
</script>

<IconButton bind:element {label} {tip} {testid} {disabled} {onclick} {onmousedown} class={[size === 'lg' && 'ap-iconbtn-lg', size === 'sm' && 'ap-iconbtn-sm', className]}>
	{#if size === 'lg'}<X size={18} strokeWidth={1.8} aria-hidden="true" />{:else}<X size={14} aria-hidden="true" />{/if}
</IconButton>
