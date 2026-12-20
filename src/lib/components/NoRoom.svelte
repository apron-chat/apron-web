<script lang="ts">
	import EmptyState from '$lib/design/components/EmptyState.svelte';
	import RoomLoading from '$lib/design/components/RoomLoading.svelte';
	import { statusLabel } from '$lib/ui/connection';
	import type { SessionView } from '$lib/ui/session.svelte';
	import StatusBanner from '$lib/design/components/StatusBanner.svelte';

	/** The main pane with no room open: placeholders while the app comes up, then a pointer to the rooms list. */
	interface Props {
		session: SessionView;
		/** Choose another server, keeping this connection until one is chosen: once connected. */
		onconnect: () => void;
		/** The server being connected to, as people read it (`serverLabel`). */
		server?: string;
		/** Stop connecting and choose another server: until connected. Without it, `onconnect`. */
		onchangeserver?: () => void;
	}
	let { session, onconnect, server, onchangeserver }: Props = $props();
	let snapshot = $derived(session.snapshot);
	const OFFLINE = 'Offline – Connects once you’re back online';
	/**
	 * What the banner says, as the room header would: not in a reconnect's first moments, nor while a hidden tab waits
	 * (a quick way back says nothing); a socket's check that has gone on a while says "Connecting…" (`connectionWords`),
	 * and one that outlasts the stall "Still trying to reconnect…".
	 */
	const said = $derived.by(() => {
		if (session.offline) return OFFLINE;
		if (session.connection === 'connected') return session.reconnectNeedsAttention ? 'Still trying to reconnect…' : session.connectionWords;
		if (session.connection === 'reconnecting' && !session.reconnectNeedsAttention && (session.reconnectQuiet || session.waitingToReconnect)) return undefined;
		return statusLabel(snapshot, session.stalled, undefined, server);
	});
</script>

{#if session.starting}
	<!-- Coming up (connecting, signing in, listing rooms): placeholders where the room will be, not "No room open". -->
	<!-- A server that is gone can keep this up for a while: it says which server, and offers another until it answers. -->
	{@const connected = session.connection === 'connected'}
	<!-- With no network, nothing kept to show yet: it says so, and connects once the network is back. -->
	{@const offline = session.offline ? OFFLINE : undefined}
	<RoomLoading label={offline ?? (connected ? 'Loading messages…' : server ? `Connecting to ${server}…` : 'Connecting…')} rows={6} action={!connected && onchangeserver ? changeServer : undefined}>
		<span class="ap-sr" data-testid="connection-status" role="status" aria-live="polite">{offline ?? statusLabel(snapshot, session.stalled, undefined, server)}</span>
	</RoomLoading>
	{#snippet changeServer()}<button class="ap-btn ap-btn-sm" type="button" data-testid="change-server" onclick={onchangeserver}>Change server</button>{/snippet}
{:else}
	{@const connected = session.connection === 'connected'}
	<EmptyState title={connected ? 'No room open' : undefined} detail={connected ? 'Pick a room from the list.' : undefined}>
		{#if said}
			<StatusBanner tone={session.offline ? 'none' : session.connection === 'offline' || session.reconnectNeedsAttention ? 'danger' : 'warn'} role="note">{said}</StatusBanner>
		{/if}
		<span class="ap-sr" data-testid="connection-status" role="status" aria-live="polite">{said ?? (connected ? 'Connected' : '')}</span>
		{#snippet actions()}<button class="ap-btn ap-btn-sm" type="button" data-testid="change-server" onclick={connected ? onconnect : onchangeserver ?? onconnect}>Change server</button>{/snippet}
	</EmptyState>
{/if}
