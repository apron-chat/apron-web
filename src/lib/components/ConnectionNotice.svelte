<script lang="ts">
	import LogIn from '@lucide/svelte/icons/log-in';
	import RotateCw from '@lucide/svelte/icons/rotate-cw';
	import X from '@lucide/svelte/icons/x';
	import { retryUntil, statusLabel } from '$lib/ui/connection';
	import type { SessionView } from '$lib/ui/session.svelte';
	import StatusBanner from '$lib/design/components/StatusBanner.svelte';
	import { secondNow } from '$lib/design/components/clock.svelte';

	/**
	 * The connection's state on an open room's header: a pill on its bottom edge (a row above it, on a phone) while
	 * it's down for long enough to matter, with Try Again (or Sign in) once it needs you, as round icon buttons beside its
	 * ×, which puts it away until the connection's state changes, as offline's (`OfflineBanner`);
	 * offline (no network) only a live region, as `OfflineBanner` says it; and otherwise only a live region for screen
	 * readers. Until a reconnect needs you, the account bar says "Reconnecting…".
	 */
	interface Props {
		session: SessionView;
		/** Try Again, or Sign in when the session was held. */
		onretry: () => void;
		/** After its × put it away, such as to give the keyboard back to the composer. */
		ondismiss?: () => void;
	}
	let { session, onretry, ondismiss }: Props = $props();
	let snapshot = $derived(session.snapshot);
	/** When the server's wait before reconnecting ends, from the snapshot that brought it: nothing emits while it runs. */
	const until = $derived(retryUntil(snapshot));
	/** The wait's time left, counting down a second at a time while it lasts, and not ticking once it's over. */
	const retryLeft = $derived(until !== undefined && until > Date.now() ? Math.max(0, until - secondNow()) : 0);
	const label = $derived(statusLabel(snapshot, session.stalled, retryLeft));
	/** For screen readers, the wait as it came, not each tick: said again only as it ends or the snapshot changes. */
	const spoken = $derived(statusLabel(snapshot, session.stalled, retryLeft > 0 ? snapshot.retryAfterMs : 0));
	/** What the pill says, as far as putting it away goes: put away, it stays away until this changes. */
	const shownFor = $derived(`${session.connection}:${session.reconnectNeedsAttention}:${snapshot.held}`);
	let dismissedFor = $state<string>();
	const retryLabel = $derived(snapshot.held ? 'Sign in' : 'Try Again');
</script>

{#snippet counted()}{#if retryLeft > 0}<span aria-hidden="true">{label}</span><span class="ap-sr">{spoken}</span>{:else}{label}{/if}{/snippet}

{#if session.offlineShown}
	<!-- No network: nothing to retry, and nothing wrong here. What's kept stays to read, and what you send waits. -->
	<span class="ap-sr" data-testid="connection-status" role="status" aria-live="polite">Offline – Showing local history</span>
{:else if session.connection === 'reconnecting' && !session.reconnectNeedsAttention}
	<!--
		A short blip stays quiet: the room, history, and identity are kept in place, and the account bar says it. Its
		first moments, and a hidden tab's wait, say nothing here either, as the account bar doesn't: a quick way back
		isn't announced twice.
	-->
	<span class="ap-sr" data-testid="connection-status" role="status" aria-live="polite">{session.reconnectQuiet || session.waitingToReconnect ? '' : spoken}</span>
{:else if session.starting && session.connection === 'connecting'}
	<!-- Coming up with a view from before: the timeline's foot says it's checking; a banner would only alarm. -->
	<span class="ap-sr" data-testid="connection-status" role="status" aria-live="polite">{spoken}</span>
{:else if session.connection !== 'connected' && dismissedFor === shownFor}
	<!-- Put away: the account bar still says it, and screen readers still hear it. -->
	<span class="ap-sr" data-testid="connection-status" role="status" aria-live="polite">{spoken}</span>
{:else if session.connection !== 'connected'}
	<div class="ap-shell-banner ap-connection-pill">
		<StatusBanner tone={session.connection === 'connecting' ? 'warn' : 'danger'} textTestid="connection-status" live>
			{@render counted()}
			{#snippet action()}
				{#if session.reconnectNeedsAttention}
					<button class="ap-iconbtn" type="button" aria-label={retryLabel} title={retryLabel} disabled={retryLeft > 0} onclick={onretry}>{#if snapshot.held}<LogIn size={15} aria-hidden="true" />{:else}<RotateCw size={15} aria-hidden="true" />{/if}</button>
				{/if}
				<button class="ap-iconbtn" type="button" aria-label="Dismiss" title="Dismiss" data-testid="connection-dismiss" onclick={() => { dismissedFor = shownFor; ondismiss?.(); }}><X size={14} aria-hidden="true" /></button>
			{/snippet}
		</StatusBanner>
	</div>
{:else}
	<span class="ap-sr" data-testid="connection-status" role="status" aria-live="polite">Connected</span>
{/if}
