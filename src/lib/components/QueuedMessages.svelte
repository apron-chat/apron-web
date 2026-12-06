<script lang="ts">
	import Clock from '@lucide/svelte/icons/clock';
	import Pencil from '@lucide/svelte/icons/pencil';
	import X from '@lucide/svelte/icons/x';
	import type { QueuedMessage } from '$lib/ui/storage';

	/**
	 * The open room's messages sent while not connected (`PaneDrafts.queue`), above the composer, oldest first: each
	 * goes, in order, once connected (`Outbox`). Edit puts one back in the message box to change; Discard drops it.
	 */
	interface Props {
		messages: readonly QueuedMessage[];
		/** The one going now: it can't be taken back meanwhile. */
		sending?: string;
		/** Connected: they're going now, not waiting. */
		connected: boolean;
		onedit: (id: string) => void;
		ondiscard: (id: string) => void;
	}
	let { messages, sending, connected, onedit, ondiscard }: Props = $props();
	const count = $derived(messages.length === 1 ? '1 message' : `${messages.length} messages`);
	const head = $derived(connected ? `Sending ${count}…` : `${count} waiting to send · ${messages.length === 1 ? 'it goes' : 'they go in order'} once you’re connected again`);
	/** One line of it: the list shows each in a row, its whole text in the row's tooltip. */
	const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim();
</script>

<section class="ap-queue" aria-label="Messages waiting to send" data-testid="queued-messages">
	<p class="ap-queue-head" role="status"><Clock size={14} aria-hidden="true" />{head}</p>
	<ul class="ap-queue-list">
		{#each messages as message (message.id)}
			{@const going = message.id === sending}
			<li class="ap-queue-row" data-testid="queued-message" aria-busy={going || undefined}>
				{#if going}<span class="ap-queue-spin" aria-hidden="true"></span>{:else}<Clock size={14} class="ap-queue-icon" aria-hidden="true" />{/if}
				<span class="ap-queue-text" title={message.text}>{oneLine(message.text)}</span>
				<button class="ap-iconbtn" type="button" aria-label="Edit" title="Edit: back into the message box" disabled={going} onclick={() => onedit(message.id)}><Pencil size={14} aria-hidden="true" /></button>
				<button class="ap-iconbtn" type="button" aria-label="Discard" title="Discard: don’t send it" disabled={going} onclick={() => ondiscard(message.id)}><X size={14} aria-hidden="true" /></button>
			</li>
		{/each}
	</ul>
</section>
