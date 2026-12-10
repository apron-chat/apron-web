<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { ClassValue } from 'svelte/elements';
	import DismissButton from './DismissButton.svelte';

	interface Props {
		/** What happened, in a few words: "Apron has been updated". */
		title: string;
		/** One more line, such as what the action costs. */
		detail?: string;
		/** Drawn in an accent circle before the title, such as a reload arrow. */
		icon?: Snippet;
		/** The one thing to do, such as Reload. */
		action?: Snippet;
		/** Puts it away for now: a × in its top corner, after `action`. */
		ondismiss?: () => void;
		/** Floats over the page, at the top centre (across the top on phones), as a new version's notice does. */
		float?: boolean;
		/** Classes for the banner (inside its float, when it floats), added to its own. */
		class?: ClassValue;
	}
	let { title, detail, icon, action, ondismiss, float, class: className }: Props = $props();
</script>

{#snippet banner()}
	<!-- On the accent, since it offers something to do; StatusBanner's dots are for the connection's state. -->
	<div role="status" class={['ap-banner', className]}>
		{#if icon}<span class="ap-banner-icon" aria-hidden="true">{@render icon()}</span>{/if}
		<span class="ap-banner-text">
			<span class="ap-banner-title">{title}</span>
			{#if detail}<span class="ap-banner-detail">{detail}</span>{/if}
		</span>
		{#if action || ondismiss}<span class="ap-banner-actions">{@render action?.()}{#if ondismiss}<DismissButton onclick={ondismiss} />{/if}</span>{/if}
	</div>
{/snippet}

{#if float}<div class="ap-banner-float">{@render banner()}</div>{:else}{@render banner()}{/if}
