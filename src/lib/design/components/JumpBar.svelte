<script lang="ts">
	import type { ClassValue } from 'svelte/elements';
	import ArrowDown from '@lucide/svelte/icons/arrow-down';
	import { count99 } from './util';

	interface Props {
		/** New messages: the round button's badge (the mention bar counts only mentions). */
		count?: number;
		onjump?: () => void;
		/** unread mentions below the fold */
		mentions?: number;
		onjumpmention?: () => void;
		/** In a pane, right above the composer: the bar centred at the timeline's width, the button floating over the timeline's bottom-right corner without taking space. */
		docked?: boolean;
		/** A `data-testid` for the jump button. */
		buttonTestid?: string;
		/** Classes for its outermost element (the dock when `docked`, else the bar or the button), added to its own. */
		class?: ClassValue;
	}
	let { count, onjump, mentions = 0, onjumpmention, docked, buttonTestid, class: className }: Props = $props();
	/** The round button, or the rust bar when there are `mentions`. */
	const fab = $derived(!mentions);
	/** Only the mentions: the new messages around them are what the jump passes on the way. */
	const label = $derived(mentions === 1 ? 'You were mentioned' : `You were mentioned ${mentions} times`);
</script>

{#snippet jump(jumpClass?: ClassValue)}
	{#if fab}
		<button type="button" data-testid={buttonTestid} aria-label={count ? `${count === 1 ? '1 new message' : `${count} new messages`}, jump to latest` : 'Jump to latest'} title="Jump to latest" class={['ap-jumpfab', jumpClass]} onclick={onjump}>
			<span aria-hidden="true">↓</span>{#if count}<span class="ap-count ap-pill ap-jumpfab-count">{count99(count)}</span>{/if}
		</button>
	{:else}
		<div role="status" class={['ap-jumpbar', 'ap-jumpbar-at', jumpClass]}>
			<span class="ap-jumpbar-mark" aria-hidden="true"><span class="ap-at">@</span></span>
			<span class="ap-jumpbar-text">{label}</span>
			<!-- The arrow is the button, pointing down: the mentions it counts came while you were scrolled up, so below you; its hit area covers the pill (apron.css), so a click anywhere on the bar jumps, and its tooltip carries the label, which the ellipsis may cut short. -->
			<button type="button" class="ap-iconbtn ap-iconbtn-soft ap-jumpbar-go" aria-label="Jump to mention" title={`${label}: jump to mention`} data-testid={buttonTestid} onclick={onjumpmention ?? onjump}><ArrowDown size={16} aria-hidden="true" /></button>
		</div>
	{/if}
{/snippet}

{#if docked}
	<!-- The button's anchor has no height: it floats over the timeline rather than taking a line. -->
	<div class={[fab ? 'ap-jump-dock-fab' : 'ap-jump-dock', className]}>{@render jump()}</div>
{:else}
	{@render jump(className)}
{/if}
