<script lang="ts">
	import X from '@lucide/svelte/icons/x';
	import StatusBanner from '$lib/design/components/StatusBanner.svelte';
	import Button from '$lib/design/components/Button.svelte';
	import type { BackfillJob } from '$lib/ui/backfill.svelte';

	/**
	 * Older history loading from the server (`$lib/ui/backfill`), in the toasts above the composer: how far it has got,
	 * of about how many, and Cancel; or why the last load stopped (the retention, with a way to change it; a failure).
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
	{#if job.state === 'loading'}Loading history from server: {count(job.loaded)}{job.estimate !== undefined ? ` of ~${count(job.estimate)}` : ''} messages{:else if job.state === 'retention'}That’s older than your history retention{job.days !== undefined ? ` (${count(job.days)} ${job.days === 1 ? 'day' : 'days'})` : ''}, so it isn’t loaded.{:else}Couldn’t load older history: {job.error}{/if}
</StatusBanner>
{#snippet jobAction()}
	{#if job.state === 'loading'}
		<Button variant="ghost" size="sm" label="Cancel" onclick={oncancel} />
	{:else}
		{#if job.state === 'retention' && onretention}<Button variant="ghost" size="sm" label="Change retention" onclick={onretention} />{/if}
		<button class="ap-iconbtn ap-toast-close" type="button" aria-label="Dismiss" title="Dismiss" onclick={ondismiss}><X size={14} aria-hidden="true" /></button>
	{/if}
{/snippet}
