<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { ClassValue } from 'svelte/elements';

	interface Props {
		/** The offer, as a question: "Get notified about mentions and replies?". */
		title: string;
		/** Why now, and what it does: "Ada mentioned you in General. …". */
		detail?: string;
		/** A quiet last line, such as where the setting lives. */
		note?: string;
		/** Drawn in an accent circle before the title, such as a bell. */
		icon?: Snippet;
		/** More under the title and detail, in line with them, such as steps to follow. */
		children?: Snippet;
		/** The buttons: a quiet Not now, then the one thing to do. */
		actions?: Snippet;
		/**
		 * Points at what it's about (the control that changes it later) from
		 * its bottom edge, `--ap-nudge-tip` from its start (its left, or its
		 * right under `dir="rtl"`); none when that isn't on screen.
		 */
		pointer?: boolean;
		/** Escape while focus is in it: put it away, as its quiet choice (Not now, Cancel) does. */
		onescape?: () => void;
		/** Classes for the nudge, added to its own. */
		class?: ClassValue;
		/** A `data-testid` for the nudge. */
		testid?: string;
	}
	let { title, detail, note, icon, children, actions, pointer = false, onescape, class: className, testid }: Props = $props();

	function keydown(event: KeyboardEvent): void {
		if (event.key !== 'Escape' || !onescape) return;
		event.preventDefault();
		onescape();
	}
	const id = $props.id();
</script>

<!--
	A small offer made once, at the moment it's useful: not modal, and it doesn't take focus from what you're doing.
	On the surface, unlike ActionBanner's accent: it asks, rather than reports something that happened.
-->
<!-- Named and described by its title and detail. -->
<!-- svelte-ignore a11y_interactive_supports_focus (Escape comes from its buttons, which take focus; it doesn't) -->
<div role="dialog" onkeydown={keydown} data-testid={testid} class={['ap-nudge', pointer && 'ap-nudge-pointer', className]} aria-labelledby="{id}-title" aria-describedby={detail ? `${id}-detail` : undefined}>
	<div class="ap-nudge-top">
		{#if icon}<span class="ap-nudge-icon" aria-hidden="true">{@render icon()}</span>{/if}
		<div class="ap-nudge-text">
			<span class="ap-nudge-title" id="{id}-title">{title}</span>
			{#if detail}<span class="ap-nudge-detail" id="{id}-detail">{detail}</span>{/if}
			{@render children?.()}
		</div>
	</div>
	{#if actions}<div class="ap-nudge-actions">{@render actions()}</div>{/if}
	{#if note}<p class="ap-nudge-note">{note}</p>{/if}
</div>
