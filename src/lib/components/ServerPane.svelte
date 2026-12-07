<script lang="ts">
	import { serverLook, type ChatClient } from '$lib/protocol/client';
	import { withoutBidiOverrides } from '$lib/protocol/plain-text';
	import { serverLabel, connectionStateOf, statusLabel } from '$lib/ui/connection';
	import { preferencesOpener } from '$lib/ui/preferences.svelte';
	import { directory } from '$lib/ui/directory.svelte';
	import { placePicker } from '$lib/ui/emoji';
	import { serverPane } from '$lib/ui/server-pane.svelte';
	import { anchored } from '$lib/ui/anchored.svelte';
	import type { SessionView } from '$lib/ui/session.svelte';
	import ServerCard from '$lib/design/components/ServerCard.svelte';

	/**
	 * The server you're connected to, from the rooms list's head: the design system's ServerCard, with how it shows
	 * itself (§3.1), how the connection stands, who you are there (and the way to your profile), its address to
	 * copy, and Connect to another server… and Disconnect. Fixed to the viewport so the sidebar never clips it: under
	 * the head on wide screens, a bottom sheet on narrow ones.
	 */
	interface Props {
		client: ChatClient;
		session: SessionView;
		/** Connect to another server…: the connect screen; none where the page can't leave this one (an export read, the preview). */
		onnewserver?: () => void;
		/** Disconnect: the connection to this one closes; none where New server… is none. */
		ondisconnect?: () => void;
	}
	let { client, session, onnewserver, ondisconnect }: Props = $props();

	const WIDTH = 344;
	/** Between the pane and the head, and the pane and the viewport's edge. */
	const GAP = 4;

	let box = $state<HTMLDivElement | undefined>();
	let measured = $state(0);

	let anchor = $derived(serverPane.anchor);
	const popover = anchored(serverPane, () => box, (anchor) => {
		const rect = anchor.getBoundingClientRect();
		const placed = placePicker(rect, { width: innerWidth, height: innerHeight }, { width: WIDTH, height: measured || 240, rtl: getComputedStyle(anchor).direction === 'rtl' });
		if (placed.mode !== 'popover') return placed;
		// Under the head, its edge where the head's button starts, clear of the head's rule.
		const head = anchor.closest('.ap-shell-sidehead')?.getBoundingClientRect() ?? rect;
		const left = Math.max(GAP, Math.min(rect.left, innerWidth - WIDTH - GAP));
		return { ...placed, top: head.bottom + GAP, left };
	});
	let placement = $derived(popover.placement);
	let look = $derived(serverLook(session.server, client.url));
	let name = $derived(look.title ?? (serverLabel(client.url) || client.url));
	/** Its `description` (§3.1): CommonMark, sanitized as a message is. */
	let description = $derived(directory.markdown(look.description));
	let you = $derived(session.you);
	/** How the connection stands, and the dot's tone: green connected, amber on its way, red offline. */
	let connection = $derived.by(() => {
		const state = connectionStateOf(session.snapshot);
		const tone: 'ok' | 'warn' | 'danger' = state === 'connected' ? 'ok' : state === 'offline' ? 'danger' : 'warn';
		return { label: statusLabel(session.snapshot, session.stalled), tone };
	});
	let shownYou = $derived(you ? { name: you.name ? withoutBidiOverrides(you.name) : `@${you.user_id}`, guest: !session.passkeySession } : undefined);
	let protocol = $derived(typeof session.server?.apron === 'number' ? `Apron ${session.server.apron}` : undefined);
	/** Copies the address; whether it did, which its button then says for a moment. */
	async function copyAddress(): Promise<boolean> {
		try {
			await navigator.clipboard.writeText(client.url);
			return true;
		} catch {
			return false;
		}
	}

	/** Edit profile: Preferences, at your profile. */
	function editProfile(): void {
		serverPane.close();
		preferencesOpener.open('profile');
	}
</script>

{#if anchor && placement}
	<ServerCard
		mode={placement.mode}
		top={placement.mode === 'popover' ? placement.top : undefined}
		left={placement.mode === 'popover' ? placement.left : undefined}
		width={placement.mode === 'popover' ? WIDTH : undefined}
		{name}
		address={client.url}
		avatar={directory.avatarGate.src(look.avatar)}
		description={description ? descriptionBody : undefined}
		{connection}
		you={shownYou}
		onprofile={shownYou ? editProfile : undefined}
		{protocol}
		oncopyaddress={copyAddress}
		onnewserver={onnewserver && (() => { serverPane.close(); onnewserver(); })}
		ondisconnect={ondisconnect && (() => { serverPane.close(); ondisconnect(); })}
		onclose={() => serverPane.close()}
		testid="server-pane"
		bind:element={box}
		bind:offsetHeight={measured}
		onkeydown={popover.keydown}
		onfocusout={popover.focusout}
	/>
{/if}

{#snippet descriptionBody()}{@html description}{/snippet}
