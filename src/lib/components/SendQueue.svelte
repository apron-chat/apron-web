<script lang="ts">
	import CircleAlert from '@lucide/svelte/icons/circle-alert';
	import Clock from '@lucide/svelte/icons/clock';
	import Pencil from '@lucide/svelte/icons/pencil';
	import RotateCw from '@lucide/svelte/icons/rotate-cw';
	import X from '@lucide/svelte/icons/x';
	import EmojiKey from '$lib/design/components/EmojiKey.svelte';
	import type { KeyImage } from '$lib/ui/reactions';
	import { canTakeBack } from '$lib/ui/send-queue';
	import type { QueuedAction } from '$lib/ui/storage';

	/**
	 * What the open room has queued (`PaneDrafts.queue`), above the composer, oldest first: messages, reactions, edits,
	 * deletes and people to add, done while not connected (or while what was queued before still goes), each to go in
	 * turn once connected (`Outbox`). The timeline shows none of it until it has gone. Edit puts a message back in the
	 * message box to change; Discard drops any of them, but one that has gone once (`sent`), whose answer the connection
	 * took, which goes again as it was so as not to be done twice; one the server refused says why, with Retry.
	 *
	 * Long, it shows only the latest two, and any refused, with the rest behind "Show N more"; shown, the list scrolls.
	 */
	interface Props {
		actions: readonly QueuedAction[];
		/** The one going now: it can't be taken back meanwhile (nor one that has gone once, its answer lost). */
		sending?: string;
		/** Connected: they're going now, not waiting. */
		connected: boolean;
		/** A custom emoji's picture, for a queued reaction (`Directory.emojiImage`). */
		emojiImage?: KeyImage;
		onedit: (id: string) => void;
		ondiscard: (id: string) => void;
		onretry: (id: string) => void;
	}
	let { actions, sending, connected, emojiImage, onedit, ondiscard, onretry }: Props = $props();

	/** How many show before the rest are put behind "Show N more". */
	const LATEST = 2;
	let expanded = $state(false);

	const failed = $derived(actions.filter((action) => action.failed !== undefined).length);
	const going = $derived(actions.length - failed);
	const head = $derived(
		[going ? (connected ? `Sending ${going}…` : `${going} waiting to send`) : '', failed ? `${failed} couldn’t send` : ''].filter(Boolean).join(' · ')
	);
	/** The latest few, and any refused (they need an answer): the rest wait behind the toggle. */
	const shown = $derived(expanded || actions.length <= LATEST ? actions : actions.filter((action, index) => index >= actions.length - LATEST || action.failed !== undefined));
	const hidden = $derived(actions.length - shown.length);
	$effect(() => {
		// Down to a few again, it starts put away the next time it grows.
		if (actions.length <= LATEST) expanded = false;
	});

	/** One line of it: the list shows each in a row, its whole text in the row's tooltip. */
	const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim();
	const quote = (about: { text: string; who?: string }) => (about.who ? `${about.who}: ${oneLine(about.text)}` : oneLine(about.text));

	/** The emoji a queued reaction set adds, and takes away, against what it was. */
	function reactionChange(action: Extract<QueuedAction, { kind: 'reactions' }>): { added: string[]; removed: string[] } {
		return { added: action.emojis.filter((emoji) => !action.was.includes(emoji)), removed: action.was.filter((emoji) => !action.emojis.includes(emoji)) };
	}
</script>

<section class="ap-queue" aria-label="Waiting to send" data-testid="send-queue">
	<div class="ap-queue-head">
		{#if going}<Clock size={14} aria-hidden="true" />{:else}<CircleAlert size={14} class="ap-queue-alert" aria-hidden="true" />{/if}
		<p role="status">{head}</p>
		{#if actions.length > LATEST && (hidden || expanded)}
			<button class="ap-queue-toggle" type="button" aria-expanded={expanded} data-testid="send-queue-toggle" onclick={() => (expanded = !expanded)}>{expanded ? 'Show less' : `Show ${hidden} more`}</button>
		{/if}
	</div>
	<ul class={['ap-queue-list', expanded && 'ap-queue-list-open']}>
		{#each shown as action (action.id)}
			{@const busy = action.id === sending}
			<!-- Gone once already, its answer lost: the server may have it, so it goes again as it was, to be sure. -->
			{@const locked = busy || !canTakeBack(action)}
			<li class={['ap-queue-row', action.failed !== undefined && 'ap-queue-row-failed']} data-testid="queued-action" data-kind={action.kind} aria-busy={busy || undefined}>
				{#if busy}<span class="ap-queue-spin" aria-hidden="true"></span>{:else if action.failed !== undefined}<CircleAlert size={14} class="ap-queue-icon ap-queue-alert" aria-hidden="true" />{:else}<Clock size={14} class="ap-queue-icon" aria-hidden="true" />{/if}
				<!-- What each row's buttons are for, as screen readers hear them: Edit, Discard, Retry, and then this. -->
				<span class="ap-queue-body" id="queued-{action.id}">
					{#if action.kind === 'message'}
						<span class="ap-queue-text" title={action.text}>{oneLine(action.text)}</span>
					{:else if action.kind === 'reactions'}
						{@const change = reactionChange(action)}
						<span class="ap-queue-text" title={`To ${quote(action.about)}`}>
							<span class="ap-queue-kind">{change.added.length ? 'React' : 'Unreact'}</span>
							{#each change.added as each (each)}<EmojiKey emoji={each} image={emojiImage?.(each)} />{/each}{#each change.removed as each (each)}<EmojiKey emoji={each} image={emojiImage?.(each)} removed />{/each}
							<span class="ap-queue-quote">{quote(action.about)}</span>
						</span>
					{:else if action.kind === 'edit'}
						<span class="ap-queue-text" title={`${action.text}\n\nWas: ${action.about.text}`}><span class="ap-queue-kind">Edit</span>{oneLine(action.text)}</span>
					{:else if action.kind === 'delete'}
						<span class="ap-queue-text" title={action.about.text}><span class="ap-queue-kind">Delete</span><span class="ap-queue-quote">{quote(action.about)}</span></span>
					{:else}
						<span class="ap-queue-text"><span class="ap-queue-kind">Add</span>{action.names.join(', ')}</span>
					{/if}
					{#if action.failed !== undefined}<span class="ap-queue-failed" title={action.failed}>Couldn’t send: {action.failed}</span>{/if}
				</span>
				{#if action.failed !== undefined}
					<button class="ap-iconbtn" type="button" aria-label="Retry" aria-describedby="queued-{action.id}" title="Retry: send it again" onclick={() => onretry(action.id)}><RotateCw size={14} aria-hidden="true" /></button>
				{:else if action.kind === 'message'}
					<button class="ap-iconbtn" type="button" aria-label="Edit" aria-describedby="queued-{action.id}" title={locked && !busy ? 'Sent once already: it goes again as it was' : 'Edit: back into the message box'} aria-disabled={locked || undefined} onclick={() => !locked && onedit(action.id)}><Pencil size={14} aria-hidden="true" /></button>
				{/if}
				<button class="ap-iconbtn" type="button" aria-label="Discard" aria-describedby="queued-{action.id}" title={locked && !busy ? 'Sent once already: it goes again as it was' : 'Discard: don’t send it'} aria-disabled={locked || undefined} onclick={() => !locked && ondiscard(action.id)}><X size={14} aria-hidden="true" /></button>
			</li>
		{/each}
	</ul>
</section>
