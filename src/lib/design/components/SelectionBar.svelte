<script lang="ts">
	import type { ClassValue } from 'svelte/elements';
	import Button from './Button.svelte';
	import TypingDots from './TypingDots.svelte';
	import { roomName, roomNameTip } from './util';

	interface Props {
		count: number;
		/** Threads to move to, each by `room_id` and `title` ("Untitled" without one, with its `room_id` on hover). */
		threads?: Array<{ thread: string; name?: string }>;
		/** In a thread: its parent room's ID, offered first in the menu as Move to room. */
		room?: string;
		/** Called with the chosen thread's ID, or with `room`. */
		onmove?: (thread: string) => void;
		/** Shows Other room… last in the menu, to pick any other room or thread to move to. */
		onother?: () => void;
		/** Shows New thread; leave out when you can't create threads (capability `rooms`). */
		onnewthread?: () => void;
		oncancel?: () => void;
		/** Shows Copy to clipboard; resolves whether the log was copied, which the button then says for a moment. */
		oncopy?: () => boolean | Promise<boolean>;
		/** Shows Select between, which fills the gap between the outermost picks; leave out when there's no gap to fill. */
		onselectrange?: () => void;
		status?: 'idle' | 'saving';
		/** After a move the server partly refused: how many of the picked messages it refused, of how many. */
		denied?: { failed: number; total: number };
		/** Whether the Move to thread menu is open. Bindable, so you can close it yourself (on Escape, or once a move starts). */
		open?: boolean;
		/** `data-testid` on New thread. */
		newThreadTestid?: string;
		/** Classes for the bar, added to its own. */
		class?: ClassValue;
		/** A `data-testid` for the bar. */
		testid?: string;
	}
	let { count, threads = [], room, onmove, onother, onnewthread, oncancel, oncopy, onselectrange, status = 'idle', denied, open = $bindable(false), newThreadTestid, class: className, testid }: Props = $props();
	const saving = $derived(status === 'saving');
	const hasMenu = $derived(threads.length > 0 || room !== undefined || onother !== undefined);

	/** Whether Copy to clipboard just worked, so it reads Copied until the timer clears it. */
	let copied = $state(false);
	let copiedTimer: ReturnType<typeof setTimeout> | undefined;
	$effect(() => () => clearTimeout(copiedTimer));

	async function copy() {
		if (!(await oncopy?.())) return;
		copied = true;
		clearTimeout(copiedTimer);
		copiedTimer = setTimeout(() => (copied = false), 1500);
	}

	function move(target: string) {
		open = false;
		onmove?.(target);
	}

	function other() {
		open = false;
		onother?.();
	}
</script>

<div role="toolbar" aria-label="Selected messages" data-testid={testid} class={['ap-selbar', className]}>
	<span class="ap-selbar-info">
		<span class="ap-selbar-count">{count === 1 ? '1 message selected' : `${count} messages selected`}</span>
		{#if onselectrange}<button type="button" class="ap-link" onclick={onselectrange} disabled={saving}>Select between</button>{/if}
		{#if denied}<span class="ap-selbar-denied" role="alert">{denied.failed} of {denied.total} couldn’t be moved</span>{/if}
	</span>
	<span class="ap-selbar-actions">
		{#if saving}
			<span class="ap-selbar-status" role="status"><TypingDots />{` Moving ${count}…`}</span>
		{:else}
			<Button size="sm" variant="ghost" onclick={oncancel} label="Cancel" />
			{#if oncopy}<Button size="sm" onclick={copy} disabled={!count} label={copied ? 'Copied' : 'Copy to clipboard'} />{/if}
			{#if hasMenu}
				<span class="ap-selbar-pick">
					<Button size="sm" onclick={() => (open = !open)} aria-haspopup="listbox" aria-expanded={open} disabled={!count} label="Move to thread ▾" />
					{#if open}
						<ul class="ap-menu" role="listbox" aria-label="Move to thread">
							{#if room !== undefined}
								<li><button type="button" class="ap-menu-item" role="option" aria-selected="false" onclick={() => move(room)}>Move to room</button></li>
							{/if}
							{#each threads as t (t.thread)}
								<li><button type="button" class="ap-menu-item" role="option" aria-selected="false" data-thread={t.thread} onclick={() => move(t.thread)}><bdi title={roomNameTip(t.name, t.thread, { thread: true })}>{roomName(t.name, t.thread, { thread: true })}</bdi></button></li>
							{/each}
							{#if onother}
								<li><button type="button" class="ap-menu-item" role="option" aria-selected="false" onclick={other}>Other room…</button></li>
							{/if}
						</ul>
					{/if}
				</span>
			{/if}
			{#if onnewthread}<Button size="sm" variant="primary" onclick={onnewthread} disabled={!count} data-testid={newThreadTestid} label="New thread" />{/if}
		{/if}
	</span>
</div>
