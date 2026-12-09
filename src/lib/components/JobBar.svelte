<script lang="ts">
	import Square from '@lucide/svelte/icons/square';
	import X from '@lucide/svelte/icons/x';
	import StatusBanner from '$lib/design/components/StatusBanner.svelte';
	import { loadingNote, type BackfillJob } from '$lib/ui/backfill.svelte';

	/**
	 * Older history loading from the server (`$lib/ui/backfill`), in the toasts above the composer: how far it has got,
	 * of about how many, and a stop square to cancel it; or why the last load stopped (the retention, whose days open where to change it; a failure).
	 * Loaded on demand, the first time a job shows.
	 */
	interface Props {
		job: BackfillJob;
		oncancel: () => void;
		ondismiss: () => void;
		/** Opens the history preferences, to keep history from further back. */
		onretention?: () => void;
	}
	let { job, oncancel, ondismiss, onretention }: Props = $props();
	const count = (n: number) => n.toLocaleString();
</script>

<StatusBanner tone={job.state === 'loading' ? 'warn' : job.state === 'failed' ? 'danger' : 'none'} role={job.state === 'failed' ? 'alert' : 'status'} live={job.state !== 'loading'} action={jobAction} textTestid="history-job">
	{#if job.state === 'loading'}{loadingNote(job)}{:else if job.state === 'retention'}{@const days = job.days === undefined ? undefined : `${count(job.days)} ${job.days === 1 ? 'day' : 'days'}`}That’s older than your{' '}{#if onretention && !days}<button type="button" class="ap-link" onclick={onretention}>history retention</button>{:else}history retention{/if}{#if days}{' ('}{#if onretention}<button type="button" class="ap-link" aria-label="Change retention ({days})" title="Change retention" onclick={onretention}>{days}</button>{:else}{days}{/if}){/if}, so it isn’t loaded.{:else}Couldn’t load older history: {job.error}{/if}
</StatusBanner>
{#snippet jobAction()}
	{#if job.state === 'loading'}
		<button class="ap-iconbtn" type="button" aria-label="Stop loading" title="Stop loading" onclick={oncancel}><Square size={12} fill="currentColor" aria-hidden="true" /></button>
	{:else}
		<button class="ap-iconbtn ap-toast-close" type="button" aria-label="Dismiss" title="Dismiss" onclick={ondismiss}><X size={14} aria-hidden="true" /></button>
	{/if}
{/snippet}
