<script lang="ts">
	/** The connect screen: which backend, its welcome, and the sign-in panel for it. */
	import { serverLook, type ChatClient } from '$lib/protocol/client';
	import { OLDEST_PROTOCOL_VERSION, PROTOCOL_VERSION } from '$lib/protocol/client-internals';
	import type { ServerParams } from '$lib/protocol/types';
	import { serverLabel } from '$lib/ui/connection';
	import { directory } from '$lib/ui/directory.svelte';
	import type { SessionView } from '$lib/ui/session.svelte';
	import { versionWarning, type ConnectStep, type Scheme, type SignOutHandler } from '$lib/ui/sign-in';
	import { forgetServer, starServer, type RecentServer } from '$lib/ui/storage';
	import ConnectHeader from '$lib/design/components/ConnectHeader.svelte';
	import ConnectPage from '$lib/design/components/ConnectPage.svelte';
	import SignIn from './SignIn.svelte';

	interface Props {
		client: ChatClient;
		session: SessionView;
		serverInput: string;
		displayName: string;
		/** Why passkeys can't be used in this browser, when they can't. */
		passkeyUnavailable?: string;
		/** The servers offered under the card (`bind:`): starring one or forgetting it here changes the list. */
		recentServers: RecentServer[];
		/** There is a session to go back to: an × in the header closes the panel (`SignIn.close`). */
		canCancel: boolean;
		/** Preselects a scheme, e.g. when the profile asks to sign in with a passkey. */
		initialScheme?: Scheme;
		/** Prefills the email field. */
		initialEmail?: string;
		/** Shows an error to start with, e.g. why a sign-in link failed. */
		initialError?: string;
		/** Opens at choosing the server, as Connect to another server… and a link's server do. */
		initialChoosing?: boolean;
		/** A link's destination on a server it offers (issue #32): said while that server is in the field, before it is contacted. */
		linked?: { server: string; room: string };
		/** The form was submitted for another backend: the page drops whatever belonged to the previous one. */
		onconnect: () => void;
		/** The socket is up and signed in, or signed out (`remember: false`). */
		onconnected: (options?: { remember?: boolean }) => void;
		oncancel: () => void;
		/** Connect to another server…, while connected: another server opens in a new tab, leaving this one as it is (`SignIn`). */
		onnewtab?: (url: string) => void;
		/** Signing out starts a different session: the page drops what it held from this one. */
		onsignout: SignOutHandler;
	}
	let {
		client, session, serverInput = $bindable(), displayName = $bindable(), passkeyUnavailable, recentServers = $bindable(), canCancel,
		initialScheme, initialEmail, initialError, initialChoosing, linked, onconnect, onconnected, oncancel, onnewtab, onsignout
	}: Props = $props();

	let busy = $state(false);
	let signIn = $state<ReturnType<typeof SignIn>>();
	/** Each recent server by its title, else its host and path, with its address. */
	/** The server the card shows, while signing in to it: Recent doesn't list it twice. */
	let inCard = $state<string | undefined>();
	let recent = $derived(recentServers.filter((entry) => entry.url !== inCard).map((entry) => ({ url: entry.url, label: entry.title ?? (serverLabel(entry.url) || entry.url), avatar: directory.avatarGateFor(entry.url).src(entry.avatar), starred: entry.starred, newTab: onnewtab !== undefined && entry.url !== client.url })));

	/** How the server that answered shows itself (§3.1): its title, else its host and path (`serverLabel`), always with its address beside it (§5.3). */
	function shown(server: ServerParams, address: string) {
		const look = serverLook(server, address);
		const gate = address === client.url ? directory.avatarGate : directory.avatarGateFor(address);
		return { name: look.title ?? (serverLabel(address) || address), address, avatar: gate.src(look.avatar) };
	}
</script>

<!-- The design system's ConnectPage draws the page; the app's SignIn runs the form, with a ConnectHeader at its top. -->
{#snippet header(step: ConnectStep)}
	{@const welcome = directory.markdown(step.server?.welcome)}
	{@const description = step.server ? directory.markdown(serverLook(step.server, step.address).description) : ''}
	{#snippet welcomeHtml()}{@html welcome}{/snippet}
	{#snippet descriptionHtml()}{@html description}{/snippet}
	<ConnectHeader
		bind:url={serverInput} {busy} welcome={welcome ? welcomeHtml : undefined} urlTestid="server-url-input"
		server={step.server ? shown(step.server, step.address) : undefined} description={description ? descriptionHtml : undefined} serverTestid="connect-server"
		onchange={step.onchange} linked={linked && linked.server === step.address ? `#${linked.room}` : undefined}
		warning={step.server ? versionWarning(step.server.apron, PROTOCOL_VERSION, OLDEST_PROTOCOL_VERSION) : undefined}
	/>
{/snippet}
<ConnectPage page {busy} {recent} onclose={canCancel ? () => signIn?.close() : undefined} onpickrecent={(picked) => (picked.newTab ? onnewtab?.(picked.url) : void signIn?.continueTo(picked.url))}
	onstarrecent={(picked, starred) => (recentServers = starServer(recentServers, picked.url, starred))}
	onforgetrecent={(picked) => (recentServers = forgetServer(recentServers, picked.url))}>
	<SignIn
		bind:this={signIn}
		{client} {session} bind:serverInput bind:displayName bind:busy {passkeyUnavailable}
		{initialScheme} {initialEmail} {initialError} {initialChoosing} {header} {onconnect} {onconnected} {oncancel} {onnewtab} {onsignout} bind:inCard
	/>
</ConnectPage>
