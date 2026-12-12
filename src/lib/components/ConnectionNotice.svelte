<script lang="ts">
	import LogIn from '@lucide/svelte/icons/log-in';
	import RotateCw from '@lucide/svelte/icons/rotate-cw';
	import { retryUntil, statusLabel } from '$lib/ui/connection';
	import type { SessionView } from '$lib/ui/session.svelte';
	import DismissButton from '$lib/design/components/DismissButton.svelte';
	import IconButton from '$lib/design/components/IconButton.svelte';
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
		/** Try Again, or Sign in when the session was held or found no way to sign in by itself. */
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
	/**
	 * What the pill says, as far as putting it away goes: put away, it stays away until this changes. The outage's
	 * start is part of it, so the next outage, once the connection was back in between, shows the pill again.
	 */
	const shownFor = $derived(`${snapshot.disconnectedAt}:${session.connection}:${session.reconnectNeedsAttention}:${snapshot.held}:${snapshot.signInDeclined}`);
	let dismissedFor = $state<string>();
	/** Signed out: held, or on a connection that found no way to sign in by itself. Sign in then, not Try Again. */
	const signIn = $derived(Boolean(snapshot.held || snapshot.signInDeclined));
	const retryLabel = $derived(signIn ? 'Sign in' : 'Try Again');
	/**
	 * Without the pill, only a live region says it, one span for every state, so a change in it is heard:
	 * - offline (no network): nothing to retry and nothing wrong here; what's kept stays to read, and what you send waits;
	 * - a short blip: quiet. The room, history and identity are kept, and the account bar says it. Its first moments, and
	 *   a hidden tab's wait, say nothing either, as the account bar doesn't: a quick way back isn't announced twice;
	 * - coming up with a view from before: the timeline's foot says it's checking, and a pill would only alarm;
	 * - put away with its ×: the account bar still says it.
	 */
	const pillShown = $derived(!session.offlineShown && !(session.connection === 'reconnecting' && !session.reconnectNeedsAttention) && !(session.starting && session.connection === 'connecting') && session.connection !== 'connected' && dismissedFor !== shownFor);
	const heard = $derived(
		session.offlineShown ? 'Offline – Showing local history' : session.connection === 'reconnecting' && !session.reconnectNeedsAttention && (session.reconnectQuiet || session.waitingToReconnect) ? '' : session.connection === 'connected' ? 'Connected' : spoken
	);
</script>

{#snippet counted()}{#if retryLeft > 0}<span aria-hidden="true">{label}</span><span class="ap-sr">{spoken}</span>{:else}{label}{/if}{/snippet}

{#if pillShown}
	<div class="ap-connection-pill">
		<StatusBanner tone={session.connection === 'connecting' ? 'warn' : 'danger'} textTestid="connection-status">
			{@render counted()}
			{#snippet action()}
				{#if session.reconnectNeedsAttention}
					<IconButton label={retryLabel} disabled={retryLeft > 0} onclick={onretry}>{#if signIn}<LogIn size={15} aria-hidden="true" />{:else}<RotateCw size={15} aria-hidden="true" />{/if}</IconButton>
				{/if}
				<DismissButton testid="connection-dismiss" onclick={() => { dismissedFor = shownFor; ondismiss?.(); }} />
			{/snippet}
		</StatusBanner>
	</div>
{:else}
	<span class="ap-sr" data-testid="connection-status" role="status" aria-live="polite">{heard}</span>
{/if}
