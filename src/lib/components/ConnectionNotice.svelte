<script lang="ts">
	import LogIn from '@lucide/svelte/icons/log-in';
	import RotateCw from '@lucide/svelte/icons/rotate-cw';
	import { pillKey, retryUntil, statusLabel } from '$lib/ui/connection';
	import type { SessionView } from '$lib/ui/session.svelte';
	import DismissButton from '$lib/design/components/DismissButton.svelte';
	import IconButton from '$lib/design/components/IconButton.svelte';
	import StatusBanner from '$lib/design/components/StatusBanner.svelte';
	import { secondNow } from '$lib/design/components/clock.svelte';

	const STILL_TRYING = 'Still trying to reconnect…';

	/**
	 * The connection's state on an open room's header: a pill on its bottom edge (a row above it, on a phone) while
	 * it's down for long enough to matter, with Try Again (or Sign in) once it needs you, as round icon buttons beside its
	 * ×, which puts it away until the connection's state changes, as offline's (`OfflineBanner`);
	 * offline (no network) only a live region, as `OfflineBanner` says it; and otherwise only a live region for screen
	 * readers. Until a reconnect needs you, the account bar says "Reconnecting…".
	 * The live region is always there, the pill beside it a `note`: a region that comes with its words isn't heard.
	 */
	interface Props {
		session: SessionView;
		/** Try Again, or Sign in when the session was held or found no way to sign in by itself. */
		onretry: () => void;
		/** After its × put it away, such as to give the keyboard back to the composer. */
		ondismiss?: () => void;
		/**
		 * The pill was put away with its × for this (`pillKey`): it stays away until that changes. Bound, so the page
		 * can say it another way meanwhile.
		 */
		dismissedFor?: string;
	}
	let { session, onretry, ondismiss, dismissedFor = $bindable() }: Props = $props();
	let snapshot = $derived(session.snapshot);
	/** When the server's wait before reconnecting ends, from the snapshot that brought it: nothing emits while it runs. */
	const until = $derived(retryUntil(snapshot));
	/** The wait's time left, counting down a second at a time while it lasts, and not ticking once it's over. */
	const retryLeft = $derived(until !== undefined && until > Date.now() ? Math.max(0, until - secondNow()) : 0);
	/**
	 * A check of the socket that has outlasted the stall (`reconnectNeedsAttention` while still connected, as far as
	 * the browser knows): as good as down, and said as a reconnect that stalled, with Try Again to stop waiting on it.
	 */
	const checkStalled = $derived(session.connection === 'connected' && session.reconnectNeedsAttention);
	const label = $derived(checkStalled ? STILL_TRYING : statusLabel(snapshot, session.stalled, retryLeft));
	/** For screen readers, the wait as it came, not each tick: said again only as it ends or the snapshot changes. */
	const spoken = $derived(checkStalled ? STILL_TRYING : statusLabel(snapshot, session.stalled, retryLeft > 0 ? snapshot.retryAfterMs : 0));
	const shownFor = $derived(pillKey(session));
	/** Signed out: held, or on a connection that found no way to sign in by itself. Sign in then, not Try Again. */
	const signIn = $derived(Boolean(snapshot.held || snapshot.signInDeclined));
	const retryLabel = $derived(signIn ? 'Sign in' : 'Try Again');
	/**
	 * Without the pill, only a live region says it, one span for every state, so a change in it is heard:
	 * - offline (no network): nothing to retry and nothing wrong here; what's kept stays to read, and what you send waits;
	 * - a short blip: quiet. The room, history and identity are kept, and the account bar says it. Its first moments, and
	 *   a hidden tab's wait, say nothing either, as the account bar doesn't: a quick way back isn't announced twice;
	 * - coming up with a view from before: the timeline's foot says it's checking, and a pill would only alarm;
	 * - put away with its ×: the account bar still says it, and on a phone the room header.
	 */
	const pillShown = $derived(!session.offlineShown && !(session.connection === 'reconnecting' && !session.reconnectNeedsAttention) && !(session.starting && session.connection === 'connecting') && (session.connection !== 'connected' || checkStalled) && dismissedFor !== shownFor);
	/**
	 * Something was said of this way down since the connection was last there ("Offline", "Reconnecting…"), so its
	 * way back is said too. A way down that said nothing (a quick one, or a hidden tab's) doesn't say "Connected"
	 * either, as nothing was missed. Said of the first connection, as coming up says "Connecting…".
	 */
	let saidDown = true;
	let wasConnected = false;
	/**
	 * The live region's words, the pill's as it shows, put away or not. A socket's check that has gone on a while says
	 * "Connecting…" (`connectionWords`), as the page shows it.
	 */
	const heard = $derived.by(() => {
		// Connected first: as nearly always, nothing else is read, so it isn't checked again with each message.
		const words = session.connection === 'connected' && !checkStalled ? (session.connectionWords ?? 'Connected')
			: pillShown || checkStalled ? spoken
			: session.offlineShown ? 'Offline – Showing local history'
			: session.connection === 'reconnecting' && !session.reconnectNeedsAttention && (session.reconnectQuiet || session.waitingToReconnect) ? ''
			: spoken;
		if (words === 'Connected') {
			wasConnected = true;
			return saidDown ? words : '';
		}
		// A new way down starts with nothing said of it.
		if (wasConnected) saidDown = wasConnected = false;
		if (words) saidDown = true;
		return words;
	});
</script>

<!-- One block around it all: while nothing in it changes, the page's updates (each keystroke in the composer) skip it whole. -->
{#if session}
	{#if pillShown}
		<div class="ap-connection-pill">
			<StatusBanner tone={session.connection === 'connecting' ? 'warn' : 'danger'} role="note" textTestid="connection-pill">
				{label}
				{#snippet action()}
					{#if session.reconnectNeedsAttention}
						<IconButton label={retryLabel} disabled={retryLeft > 0} onclick={onretry}>{#if signIn}<LogIn size={15} aria-hidden="true" />{:else}<RotateCw size={15} aria-hidden="true" />{/if}</IconButton>
					{/if}
					<DismissButton testid="connection-dismiss" onclick={() => { dismissedFor = shownFor; ondismiss?.(); }} />
				{/snippet}
			</StatusBanner>
		</div>
	{/if}
	<span class="ap-sr" data-testid="connection-status" role="status" aria-live="polite">{heard}</span>
{/if}
