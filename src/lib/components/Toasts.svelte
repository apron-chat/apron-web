<script lang="ts">
	import { onMount } from 'svelte';
	import X from '@lucide/svelte/icons/x';
	import type { FeedbackState } from '$lib/ui/feedback.svelte';
	import { onLoadFailed } from '$lib/ui/lazy.svelte';
	import StatusBanner from '$lib/design/components/StatusBanner.svelte';
	import type { Snippet } from 'svelte';

	/**
	 * The page's toasts: older history loading from the server (`job`, the page's JobBar) and what a request is
	 * doing or how it failed (`feedback`), stacked in the middle, and the connection's own error at the right.
	 */
	interface Props {
		feedback: FeedbackState;
		/** The client's error, while it shows: not once dismissed, nor while reconnecting, when the banner at the top already says it. */
		error: string | undefined;
		ondismisserror: () => void;
		/** Older history loading, or why the last load stopped (JobBar), drawn while `showJob`. */
		job?: Snippet;
		showJob?: boolean;
	}
	let { feedback, error, ondismisserror, job, showJob = false }: Props = $props();

	// Code asked for that didn't load (a dialog, a popover) shows nothing by itself: say so, once for each try.
	onMount(() => onLoadFailed(() => feedback.error('Unable to load that part of Apron. Check your connection, then try again.')));
</script>

<!-- An error stays until closed or the next request; a pending line goes by itself. -->
{#snippet close(label: string, onclose: () => void)}
	<button class="ap-iconbtn ap-toast-close" type="button" aria-label={label} title="Dismiss" onclick={onclose}><X size={14} aria-hidden="true" /></button>
{/snippet}
{#if feedback.current || (job && showJob)}
	<div class="ap-toast ap-toast-stack">
		{#if showJob}{@render job?.()}{/if}
		{#if feedback.current}
			{@const failed = feedback.current.kind === 'error'}
			<StatusBanner tone={failed ? 'danger' : 'warn'} role={failed ? 'alert' : 'status'} action={failed ? dismissFeedback : undefined}>{feedback.current.text}</StatusBanner>
		{/if}
	</div>
{/if}
{#snippet dismissFeedback()}{@render close('Dismiss', () => feedback.clear())}{/snippet}
{#if error}
	<div class="ap-toast ap-toast-end">
		<StatusBanner tone="danger" role="alert" action={dismissClientError}>{error}</StatusBanner>
	</div>
{/if}
{#snippet dismissClientError()}{@render close('Dismiss connection error', ondismisserror)}{/snippet}
