<script lang="ts">
	import CircleAlert from '@lucide/svelte/icons/circle-alert';
	import Clock from '@lucide/svelte/icons/clock';
	import TimerReset from '@lucide/svelte/icons/timer-reset';
	import type { PendingMark } from './types';

	/**
	 * Your actions on a row the server hasn't confirmed yet, one mark each, oldest first, side by side at the end of the
	 * row's text line: a grey clock while it waits to go by itself, a spinner while it's going, an orange clock while it
	 * waits to go again, a red ⓘ once it needs you. Each is a button opening its own menu (`onopen`). They fade in after a
	 * moment (sooner while all are going, as Send's spinner does), so what's confirmed at once never shows one.
	 *
	 * The host's contract: put this inside a positioned block whose last line is the row's text line, and reserve its
	 * room at that block's end with `--ap-marks: <count>` (`.ap-has-marks`), so the text wraps short of it. The marks keep
	 * a 24px target each, flip with the text's direction, and keep their colours in forced colours as outlines.
	 */
	interface Props {
		marks: readonly PendingMark[];
		onopen?: (id: string, anchor: HTMLElement) => void;
		testid?: string;
	}
	let { marks, onopen, testid = 'pending-mark' }: Props = $props();
</script>

<span class={['ap-marks', marks.every((mark) => mark.state === 'sending') && 'ap-marks-going']} role="group" aria-label="Not confirmed yet">
	{#each marks as mark (mark.id)}
		<button type="button" class={['ap-mark', `ap-mark-${mark.state}`]} aria-label={mark.label} title={mark.label} aria-haspopup="dialog" data-state={mark.state} data-pending-id={mark.id} data-testid={testid} onclick={(event) => {
			event.stopPropagation();
			onopen?.(mark.id, event.currentTarget);
		}}>
			{#if mark.state === 'failed'}<CircleAlert class="ap-icon" />{:else if mark.state === 'sending'}<span class="ap-spinner"></span>{:else if mark.state === 'retrying'}<TimerReset class="ap-icon" />{:else}<Clock class="ap-icon" />{/if}
		</button>
	{/each}
</span>
