<script lang="ts">
	/**
	 * The one sign-in panel: picks a scheme the server offers, connects to the
	 * server in `serverInput` when it isn't the connected one, and runs one
	 * explicit action per tap (see `$lib/ui/sign-in`). A server other than the
	 * connected one shows as its address alone until Continue reads its
	 * greeting (`$lib/ui/greetings`): only then are its schemes known, so
	 * nothing is offered that it doesn't offer, and nothing contacts it
	 * first. Every way into signing in (the connect screen, the profile, the
	 * read-only bar, a session held for a sign-in) lands here, so there is
	 * one flow to keep right.
	 */
	import { onDestroy, tick, untrack, type Snippet } from 'svelte';
	import { normalizeWebSocketUrl, type ChatClient } from '$lib/protocol/client';
	import { isLoopback } from '$lib/protocol/external';
	import { offeredSchemes, serverLabel, passkeyMessage, schemeUse } from '$lib/ui/connection';
	import { greetings } from '$lib/ui/greetings.svelte';
	import { codeStillFor, type SentCode } from '$lib/ui/sign-in-link';
	import { isWebAuthnError, PasskeyPageNeeded, PasskeyPageOffered } from '$lib/protocol/passkey-route';
	import { forgetPasskeyPage, passkeyPageSince, rememberPasskeyPage } from '$lib/ui/passkey-route-memory';
	import { openSignInWindow, signInPageError } from '$lib/ui/sign-in-window';
	import type { SessionView } from '$lib/ui/session.svelte';
	import {
		CANCELLED_TRY_CREATE, refusedTryOn, tryPasskeyOn, UNUSABLE_VIEW, chooseView, firstScheme, passkeyChoice, readsOnly, passkeyMode, schemeName, schemeNames, signInHint, EXTERNAL_OPTION_PREFIX, expandExternal, externalOptions, signInView, signOutThen, unusableMessage, usableSchemes,
		type ConnectStep, type PasskeyMode, type SignOutHandler, type Scheme
	} from '$lib/ui/sign-in';
	import { loadLastSignIn, saveDisplayName, saveServerUrl } from '$lib/ui/storage';
	import SignInForm from '$lib/design/components/SignInForm.svelte';

	interface Props {
		client: ChatClient;
		session: SessionView;
		/** The server to sign in to, as typed: the host may let the user edit it (`header`). */
		serverInput: string;
		displayName: string;
		/** Something is under way: the host disables what would change the server meanwhile. */
		busy?: boolean;
		/** Why passkeys can't be used in this browser, when they can't. */
		passkeyUnavailable?: string;
		canCancel: boolean;
		/** Preselects a scheme, e.g. when the profile asks to sign in with a passkey. */
		initialScheme?: Scheme;
		/** Prefills the email field. */
		initialEmail?: string;
		/** Shows an error to start with, e.g. why a sign-in link failed. */
		initialError?: string;
		/** Shown at the top of the form, such as the host's title and server field, told where the panel stands (`ConnectStep`). */
		header?: Snippet<[ConnectStep]>;
		/** Opens at choosing the server (Connect to another server…, a link's server), even one whose greeting is known. */
		initialChoosing?: boolean;
		/** The form was submitted for another backend: the page drops whatever belonged to the previous one. */
		onconnect: () => void;
		/** The socket is up and signed in. */
		/** Done: signed in, or signed out (`remember: false`, so the guest left behind isn't kept as the way in). */
		onconnected: (options?: { remember?: boolean }) => void;
		oncancel: () => void;
		/** Signing out starts a different session: the page drops what it held from this one. */
		onsignout: SignOutHandler;
		/**
		 * Connect to another server…, while connected: choosing a server other than this one, the submit is Connect,
		 * which opens it in a new tab (the server's address) and leaves this one connected. This server still goes on here.
		 */
		onnewtab?: (url: string) => void;
		/** `bind:`: the address of the server the card shows, while it shows one (signing in), for the page to leave out of Recent. */
		inCard?: string;
	}
	let {
		client, session, serverInput = $bindable(), displayName = $bindable(), busy = $bindable(false), passkeyUnavailable, canCancel,
		initialScheme, initialEmail, initialError, header, initialChoosing = false, onconnect, onconnected, oncancel, onsignout, onnewtab, inCard = $bindable()
	}: Props = $props();

	// The initial choice follows the request or the current session; the segmented control owns it from then on.
	// The scheme asked for, then the one picked, for the server it was picked on (`schemeFor`, the first one's
	// address until a pick); unasked, `firstScheme` decides for each server in the field.
	let scheme = $state<Scheme | undefined>(untrack(() => initialScheme));
	let schemeFor = $state<string | undefined>();
	/** The way the server's `external` goes that was picked (`ext:auth_external`), by its id. */
	let wayPicked = $state<string | undefined>();
	/** Signing out ended this panel's work: what is left is a guest, not a way in to remember. */
	let signedOut = false;
	/** On Passkey, Sign in or Create account: the viewer picks, the panel never guesses. */
	let passkeyChosen = $state<PasskeyMode>('login');
	/** Waiting for the connection this panel opened to the server in the form. */
	let pending = $state(false);
	/** That connection signed in as a guest, which the passkey step can leave as it is. */
	let joinedAsGuest = $state(false);
	/** The passkey action a tap asked for before there was a connection for it: it runs once there is. */
	let intent = $state<'login' | 'register' | undefined>();
	let error = $state(untrack(() => initialError ?? ''));
	/** What to do next, in place of the hint: the browser refused a sheet that followed a connection. */
	let notice = $state('');
	/** Email sign-in (§4.11.4): the address, and the code once the server was asked to send one. */
	let email = $state(untrack(() => initialEmail ?? ''));
	let code = $state('');
	/**
	 * The code emailed to an address, and the server that will take it: the
	 * code field shows while it is set, and the code only ever goes back to
	 * that server, on the connection that proposed it or, once that closed,
	 * on a fresh one with the proposal's `state` (§4.11.2). Changing the
	 * Server field drops it, and so does the proposal ending.
	 */
	let codeSent = $state<SentCode | undefined>();
	/** A proposal or a code is under way, or a sign-in page is open (a window, or this tab on its way there). */
	let codeBusy = $state(false);
	/** Gives up the sign-in page open in a window (`authorize`): Cancel closes it. */
	let pageAbort = $state.raw<AbortController | undefined>();
	/** Starts a sign-in on a server's page again, in a new window, where its window reads as closed (`inSignInWindow`): the panel's Try again. */
	let pageAgain = $state.raw<(() => void) | undefined>();
	const offerAgain = (again: (() => void) | undefined) => (pageAgain = again);
	const WINDOW_OPEN = 'Finish signing in in the window that opened.';
	/** A sign-in window that reads as closed may only be cut off from this page, and still open behind it: its answer is still taken. */
	const WINDOW_LOST = 'Still waiting for the sign-in window. Closed it before you finished? Try again.';
	/** A `ws:` server off this device: allowed, as for a server reached over a tunnel such as Tailscale, with a warning. */
	const UNENCRYPTED_HINT = 'Not encrypted: anyone on the network between you can read this connection, sign-in included. Fine over a private tunnel such as Tailscale; otherwise use `wss://`.';
	// The server's sign-in page, offered after a sign-in here used no passkey: the submit continues there.
	let pageOffer = $state.raw<{ needed: PasskeyPageNeeded; url: string } | undefined>();
	/** The pasted token for the Token scheme; cleared once handed to the client. */
	let token = $state('');
	/**
	 * The name typed under the Token scheme, empty unless the user fills it:
	 * sent with the token for an invite to name the account it creates
	 * (Appendix B.3), and never otherwise, since a name renames any account.
	 */
	let tokenName = $state('');
	let snapshot = $derived(session.snapshot);
	let normalizedInput = $derived.by(() => {
		try {
			return normalizeWebSocketUrl(serverInput, window.location);
		} catch {
			return serverInput.trim();
		}
	});
	/** `client.url` isn't reactive: read it again whenever the client reports a change, as switching servers does. */
	let sameServer = $derived.by(() => {
		void snapshot;
		return normalizedInput === client.url;
	});
	/** Signed in to the server in the form, so sign-in can happen in place. */
	let here = $derived(sameServer && snapshot.status === 'connected' && snapshot.authenticated);
	let registered = $derived(!!snapshot.passkeySession);
	/** Back at choosing the server (Change), until Continue. */
	let choosing = $state(untrack(() => initialChoosing));
	/** The greeting looked up for the server in the field, if any. */
	let greeting = $derived(greetings.get(normalizedInput));
	/**
	 * The server in the field, once it has answered: the connected one's own
	 * `server` frame, else the greeting Continue read (kept for the page).
	 */
	let known = $derived((sameServer ? session.server : undefined) ?? (greeting?.status === 'known' ? greeting.server : undefined));
	/** Choosing the server: its address alone, and Continue. Then signing in, with what it offers. */
	let step = $derived<'choose' | 'sign-in'>(choosing || !known ? 'choose' : 'sign-in');
	$effect(() => {
		inCard = step === 'sign-in' ? normalizedInput : undefined;
	});
	/** Choosing a server other than this one, from Connect to another server…: Connect opens it in a new tab (`onnewtab`). */
	let opensTab = $derived(onnewtab !== undefined && step === 'choose' && !sameServer);
	/** What the server offers for signing in or creating an account, in its order. */
	let offered = $derived(known ? offeredSchemes(known) : []);
	/** Those this client can drive here (passkeys only where the browser has them); none, and there is no way in. */
	let schemes = $derived(usableSchemes(offered, passkeyUnavailable));
	let unusable = $derived(step === 'sign-in' && schemes.length === 0);
	/** A server that only reads (a served archive): no name to ask, since it signs everyone in as its own. */
	let reader = $derived(readsOnly(known));
	/** How the server in the field was last signed in to here, if it offers that still: shown first, and marked. */
	let lastUsed = $derived.by(() => {
		const last = loadLastSignIn(normalizedInput);
		// Signed in to an account here, Guest would be the way out of it (Sign out): not offered as the way in.
		if (last === 'guest' && here && registered) return undefined;
		return last && (schemes as string[]).includes(last) ? last : undefined;
	});
	/** Signed in to the server in the field on this device before, any way, offered still or not: its welcome can start folded. */
	let signedInBefore = $derived(loadLastSignIn(normalizedInput) !== undefined);
	/** The address the panel opened on: a scheme asked for with it belongs to it. */
	const openedOn = untrack(() => normalizedInput);
	let asked = $derived((schemeFor ?? openedOn) === normalizedInput ? scheme : undefined);
	let chosen = $derived(firstScheme(schemes, asked, lastUsed, Boolean(sameServer && snapshot.passkeySession)));
	/** The code asked for with the chosen scheme, while its field shows. */
	let codeSentTo = $derived(codeSent && codeSent.scheme === chosen ? codeSent : undefined);
	/** Whether the chosen scheme signs in, creates an account, or both (`server.signup`, §3.1); unknown servers get both. */
	let use = $derived(known ? schemeUse(known, chosen) : { signIn: true, signUp: true });
	/** Signed in here as a guest who only reads (`ext:permissions` with `write: false`). */
	let guestReadOnly = $derived(here && !registered && Boolean(snapshot.readOnly));
	/** The passkey action a tap runs: the one chosen, where the server lets passkeys do it. */
	let mode = $derived(passkeyMode(use, passkeyChosen));
	let view = $derived(step === 'choose' ? chooseView({ contacting: greeting?.status === 'contacting', failed: greeting?.status === 'failed' }) : unusable ? UNUSABLE_VIEW : signInView({
		scheme: chosen,
		use,
		passkey: passkeyChosen,
		sameServer,
		status: snapshot.status,
		serverKnown: Boolean(known),
		authenticated: snapshot.authenticated,
		registered,
		connectionError: Boolean(snapshot.error),
		pending,
		busy: Boolean(snapshot.authBusy) || codeBusy,
		codeSent: Boolean(codeSentTo)
	}));
	// After a sign-in here used no passkey, the submit continues on the server's page (pageOffer).
	// Only for the server it was offered for: Change, or another address in the field, lets it go.
	let continuesOnPage = $derived(pageOffer !== undefined && pageOffer.url === normalizedInput && sameServer && !choosing && view.primary.action === `passkey-${pageOffer.needed.action}`);
	let pageHost = $derived(pageOffer ? new URL(pageOffer.needed.external.url).host : '');
	/** What the hint says while the panel is ready: a notice, if there is one, in place of the usual hint. */
	let shownNotice = $derived(pageAgain ? WINDOW_LOST : (view.phase === 'ready' || codeBusy) && notice ? notice : '');
	/**
	 * Signing in with a passkey restores an account, name and all: the form
	 * asks no display name for it, and none is applied to that account.
	 */
	let passkeyLogin = $derived(chosen === 'webauthn' && mode === 'login' && !(here && registered));
	/**
	 * External sign-in names the account on the server's page (§4.12), which
	 * may suggest a name of its own, such as an ENS name or a Bluesky handle:
	 * the form asks for none, and none is applied to the account. Signed in
	 * here already, too: what it would ask goes nowhere.
	 */
	let externalChosen = $derived(chosen === 'external');
	/** The server in the form by its host, as the hint names it. */
	let host = $derived.by(() => {
		try {
			return new URL(normalizedInput).host || undefined;
		} catch {
			return undefined;
		}
	});
	/** What each scheme is called: the server's label (§3.2), else this client's name, `external` by the host. */
	let names = $derived(schemeNames(schemes, known?.labels, host));
	/** The choices the form shows: `external` as each way the server lists (`ext:auth_external`), by its label. */
	let shown = $derived(expandExternal(schemes, names, externalOptions(known)));
	/** The external way chosen, among those shown: the one picked, else the first; none where the server lists none. */
	let way = $derived.by(() => {
		const ways = shown.schemes.filter((candidate) => candidate.startsWith(EXTERNAL_OPTION_PREFIX)).map((candidate) => candidate.slice(EXTERNAL_OPTION_PREFIX.length));
		return wayPicked !== undefined && ways.includes(wayPicked) ? wayPicked : ways[0];
	});
	/** The choice the form marks: the external way, for `external`. */
	let shownScheme = $derived(chosen === 'external' && way !== undefined ? `${EXTERNAL_OPTION_PREFIX}${way}` : chosen);
	/** The server in the form is unencrypted `ws:` on another device: the connection can be read on the way, sign-in included. */
	let unencrypted = $derived.by(() => {
		try {
			const url = new URL(normalizedInput);
			return url.protocol === 'ws:' && !isLoopback(url.hostname);
		} catch {
			return false;
		}
	});
	let hint = $derived.by(() => {
		if (step === 'choose') {
			if (greeting?.status === 'contacting') return `Connecting to ${host ?? 'the server'}…`;
			return warnsUnencrypted ? UNENCRYPTED_HINT : '';
		}
		if (unusable) return '';
		if (reader && chosen === 'guest') return 'Read-only: everyone reads here as the same guest, and nothing can be posted.';
		return signInHint({ scheme: chosen, use, passkey: passkeyChosen, registered, phase: view.phase, here, guest: here && !registered, guestReadOnly, host, guestName: schemeName('guest', known?.labels) });
	});
	$effect(() => {
		busy = view.phase === 'busy' || view.phase === 'connecting';
	});
	let errorText = $derived.by(() => {
		if (error) return error;
		if (step === 'choose' && greeting?.status === 'failed') return greeting.error;
		if (unusable && known) return unusableMessage(serverName(known), offered, passkeyUnavailable, known.labels);
		if (!pending || !snapshot.error) return '';
		return snapshot.error === 'WebSocket connection error' ? 'Can’t reach the server. Check the address and try again.' : snapshot.error;
	});
	/** Choosing the server, the hint warns of `unencrypted`, unless an error already says more. */
	let warnsUnencrypted = $derived(step === 'choose' && unencrypted && greeting?.status !== 'contacting' && !errorText);
	/**
	 * Signing in with a passkey, as last time here, where Create account is beside it: the hint about which passkeys
	 * work here goes unsaid until something goes wrong. Where passkeys can't create an account, it says to make one another way.
	 */
	let quietPasskeyHint = $derived(lastUsed === 'webauthn' && passkeyLogin && passkeyChoice(use) && !errorText);

	// An error is about the server it happened on: naming another one clears it.
	let errorServer = untrack(() => normalizedInput);
	$effect(() => {
		if (normalizedInput === errorServer) return;
		errorServer = normalizedInput;
		untrack(() => (error = ''));
	});

	// A code belongs to the server that sent it: editing the Server field away from it drops the code.
	$effect(() => {
		if (codeSent && codeSent.url !== normalizedInput) untrack(() => {
			codeSent = undefined;
			code = '';
			client.cancelSignInCode();
		});
	});

	// Closing the panel, however it closes, gives up a code still waiting, a sign-in window, and a greeting being read: nothing here could use them any more.
	onDestroy(() => {
		client.cancelSignInCode();
		pageAbort?.abort();
		greetings.cancel();
	});

	// A short code works on the connection that asked for it, or with the proposal's state on a fresh one (§4.11.2),
	// so a dropped connection keeps it; once the proposal ends (expired, or an approval went unanswered) there is
	// nowhere to type it. The server may keep the proposal longer, so an emailed link may still work.
	$effect(() => {
		if (!codeSent || codeBusy || snapshot.signInCode) return;
		untrack(() => {
			codeSent = undefined;
			code = '';
			error = 'The request for that code has ended (it expired, or the server stopped answering), so the code can’t be typed here now. The link in the email may still work, or send a new code.';
		});
	});

	// The connection this panel opened has settled. The passkey action that opened it runs now; without
	// one, a passkey waits for a tap. Everything else is done once signed in.
	$effect(() => {
		if (!pending || chosen === 'email' || chosen === 'external') return;
		if (chosen === 'webauthn' ? view.phase !== 'ready' && !here : !session.ready || snapshot.authBusy) return;
		untrack(() => {
			pending = false;
			const asked = intent;
			intent = undefined;
			if (chosen === 'webauthn' && !registered) {
				joinedAsGuest = here;
				// Only what this server lets passkeys do: otherwise the panel shows what it does.
				if (asked && asked === mode) void passkey(asked, true);
				return;
			}
			finish();
		});
	});

	function submit(event: SubmitEvent): void {
		event.preventDefault();
		if (pageAgain) {
			pageAgain();
			// The submit waits again: the keyboard goes on to Cancel, beside it.
			const form = event.currentTarget as HTMLFormElement;
			void tick().then(() => form.querySelector<HTMLButtonElement>('.ap-connect-actions button:not([type="submit"])')?.focus());
			return;
		}
		error = '';
		if (continuesOnPage) {
			void passkeyOnServerPage();
			return;
		}
		if (opensTab) {
			const normalized = checkedUrl();
			if (normalized) onnewtab?.(normalized);
			return;
		}
		const action = view.primary.action;
		if (action === 'continue') {
			void continueTo();
			return;
		}
		if (action === 'change') {
			change();
			return;
		}
		if (action === 'passkey-login' || action === 'passkey-register') {
			startPasskey(action === 'passkey-login' ? 'login' : 'register');
			return;
		}
		const normalized = serverUrl();
		if (!normalized) return;
		if (action !== 'token' && action !== 'external-start') {
			displayName = displayName.trim();
			saveDisplayName(displayName);
		}
		switch (action) {
			case 'token':
				signInWithToken(normalized);
				return;
			case 'email-send':
				if (!email.trim()) error = 'Enter your email address.';
				else void sendCode(normalized);
				return;
			case 'email-code':
				void signInWithCode();
				return;
			case 'external-start':
				void startExternal(normalized, way);
				return;
			case 'sign-out':
				void signOut();
				return;
			case 'done':
				if (displayName && displayName !== snapshot.you?.name) client.setDisplayName(displayName);
				finish();
				return;
			case 'connect':
				connect(normalized, undefined, reader ? '' : displayName);
				return;
		}
	}

	/** The Server field as a `ws:`/`wss:` URL, normalized; or the error says why it isn't one. */
	function checkedUrl(): string | undefined {
		try {
			const normalized = normalizeWebSocketUrl(serverInput, window.location);
			const parsed = new URL(normalized);
			if (parsed.protocol !== 'ws:' && parsed.protocol !== 'wss:') throw new Error('Use a ws:// or wss:// URL');
			serverInput = normalized;
			return normalized;
		} catch (cause) {
			error = cause instanceof Error ? cause.message : 'Invalid server URL';
			return undefined;
		}
	}

	/** The Server field as `checkedUrl` has it, remembered as the server to start with: only once signing in there starts. */
	function serverUrl(): string | undefined {
		const normalized = checkedUrl();
		if (normalized) saveServerUrl(normalized);
		return normalized;
	}

	/**
	 * Continue: reads the greeting of the server in the field (or of `url`,
	 * a recent server picked, put in the field first), unless it is the
	 * connected server's or was read before, then offers what it offers.
	 * This is the first the server hears of the viewer.
	 */
	export async function continueTo(url?: string): Promise<void> {
		if (url !== undefined) serverInput = url;
		error = '';
		dropAttempt();
		const normalized = checkedUrl();
		if (!normalized) return;
		let server = normalized === client.url ? session.server : undefined;
		if (!server) {
			const looked = await greetings.look(client, normalized);
			// The field moved on meanwhile: what it names now is for another tap.
			if (looked.status !== 'known' || normalizedInput !== normalized) return;
			server = looked.server;
		}
		choosing = false;
		// A server that only reads asks nothing more: Continue was the tap that joins it, as a guest, with no name.
		if (readsOnly(server)) {
			if (here) finish();
			else if (serverUrl()) connect(normalized, undefined, '');
		}
	}

	/** Change: back to choosing the server, from its address; a code asked for there is given up. */
	function change(): void {
		error = '';
		notice = '';
		pageOffer = undefined;
		dropAttempt();
		if (codeSent) {
			codeSent = undefined;
			code = '';
			client.cancelSignInCode();
		}
		choosing = true;
	}

	/**
	 * Lets go of a connection this panel was waiting on (a Join that hasn't
	 * settled, such as to a server that can't be reached): going back to
	 * choosing a server, it mustn't finish the panel later, signed in there.
	 */
	function dropAttempt(): void {
		pending = false;
		intent = undefined;
	}

	/** A server by its title, else its host and path, as the connect screen shows it. */
	function serverName(server: { title?: string }): string {
		return server.title?.trim() || serverLabel(normalizedInput) || 'This server';
	}

	/**
	 * A passkey action's tap: the ceremony at once on a connection to the server
	 * in the form (which needs no URL check: the form names it), else a
	 * connection first, and the ceremony once it has settled.
	 */
	function startPasskey(action: 'login' | 'register'): void {
		error = '';
		if (view.phase === 'ready') {
			void passkey(action);
			return;
		}
		const normalized = serverUrl();
		if (!normalized) return;
		displayName = displayName.trim();
		saveDisplayName(displayName);
		connect(normalized, action);
	}

	/**
	 * Opens the socket to the server in the form, named `name` (the display
	 * name by default); the effect above carries on once it has settled, with
	 * `then` if given.
	 */
	function connect(normalized: string, then?: 'login' | 'register', name = displayName): void {
		client.setDisplayName(name);
		joinedAsGuest = false;
		intent = then;
		// A session held for a sign-in reconnects in place, keeping what the page holds for it.
		if (snapshot.held && normalized === client.url) {
			pending = true;
			client.retryNow();
			return;
		}
		onconnect();
		pending = true;
		if (normalized !== client.url) client.setUrl(normalized);
		else client.restart();
	}

	/**
	 * Reconnects to the server in the field and signs in with the pasted token.
	 * The server names a token's identity (a bot is named after its owner), so
	 * no display name follows as `me`; a name typed for an invite goes with the
	 * token, to name the account it creates.
	 */
	function signInWithToken(normalized: string): void {
		if (!token.trim()) {
			error = 'Paste a token to sign in with';
			return;
		}
		// Another identity on this backend, or another backend: drop what the page held.
		if (normalized === client.url) onsignout()();
		else onconnect();
		joinedAsGuest = false;
		const name = tokenName.trim();
		tokenName = '';
		if (name) {
			displayName = name;
			saveDisplayName(name);
		}
		client.setDisplayName('');
		if (normalized !== client.url) client.setUrl(normalized);
		client.useToken(token, name || undefined);
		token = '';
		pending = true;
	}

	/**
	 * Asks the server in the field for a code (§4.11). The client proposes
	 * the sign-in on a connection of its own that isn't signed in and keeps it
	 * open for the code, so neither a session here nor a new server's
	 * throwaway guest is involved. The server answers the same whether or not
	 * the address has an account, so this never says which.
	 */
	async function sendCode(url: string): Promise<void> {
		error = '';
		codeBusy = true;
		try {
			const address = email.trim();
			await client.requestEmailCode(address, url);
			codeSent = { scheme: 'email', email: address, url };
			code = '';
		} catch (cause) {
			error = cause instanceof Error ? cause.message : 'Unable to send a code';
		} finally {
			codeBusy = false;
		}
	}

	/**
	 * External sign-in on the server in the field (§4.12): its sign-in page
	 * opens in a window, now, while the tap allows one (or in this tab, where
	 * the browser blocks it), at the address its begin names; the code it
	 * sends back signs in on a connection of its own, which the client then
	 * carries on with, as an emailed code does. In this tab the page leaves
	 * the app, and the page's link controller finishes on its return.
	 */
	async function startExternal(url: string, prefer?: string): Promise<void> {
		error = '';
		notice = '';
		const popup = openSignInWindow();
		const abort = new AbortController();
		pageAbort = abort;
		codeBusy = true;
		if (popup) notice = WINDOW_OPEN;
		const switching = url !== client.url;
		// The account is named on the server's page: a guest's name, which the connection carries, isn't applied to it.
		// An account signed in here keeps its own, untouched: clearing and restoring it would rename it.
		const guestName = here && registered ? undefined : displayName;
		if (guestName !== undefined) client.setDisplayName('');
		try {
			const { externalOnPage, inSignInWindow } = await import('$lib/ui/sign-in-page');
			await inSignInWindow(popup, abort.signal, (popup, signal, hooks) => externalOnPage(client, url, { scheme: 'external', kind: 'sign-in' }, {
				popup, signal, ...hooks, ...(prefer === undefined ? {} : { prefer }), beforeSwitch: () => (switching ? onconnect() : onsignout()())
			}), offerAgain);
			// What the account is called from here on, for the form and the next visit.
			const kept = client.snapshot().you?.name;
			if (kept) {
				displayName = kept;
				saveDisplayName(kept);
			}
			finish();
		} catch (cause) {
			// A window opened before what runs the page could load.
			popup?.close();
			// Still the guest it was: it keeps its name.
			if (guestName?.trim()) client.setDisplayName(guestName);
			error = abort.signal.aborted ? 'Cancelled.' : signInPageError(cause, 'Unable to start signing in');
		} finally {
			notice = '';
			if (pageAbort === abort) pageAbort = undefined;
			codeBusy = false;
		}
	}

	/**
	 * Signs in with the emailed code, approved on the connection that asked
	 * for it, which the client then carries on
	 * with; the bearer token in the result is kept to resume with (§3.2.1).
	 * The page lets go of the view it held only once the code has worked.
	 */
	async function signInWithCode(): Promise<void> {
		if (!codeSent) return;
		const sent = codeStillFor(codeSent, normalizedInput);
		if (!sent) {
			// Never another server's code: ask this one for its own.
			codeSent = undefined;
			code = '';
			error = 'The server changed since the code was sent. Ask for a new code.';
			return;
		}
		if (!code.trim()) {
			error = 'Enter the code from the email.';
			return;
		}
		error = '';
		codeBusy = true;
		try {
			const switching = sent.url !== client.url;
			await client.signInWithCode(code, displayName.trim() || undefined, () => (switching ? onconnect() : onsignout()()));
			codeSent = undefined;
			code = '';
			finish();
		} catch (cause) {
			error = cause instanceof Error ? cause.message : 'Unable to sign in';
		} finally {
			codeBusy = false;
		}
	}

	/**
	 * Runs straight from the tap, so the browser sees the user asked for it;
	 * or, `followUp`, right after the connection that tap opened. A browser may
	 * refuse a sheet that long after the tap, as it does one that is dismissed
	 * (`NotAllowedError`): the panel is ready, connected, for another tap.
	 */
	async function passkey(action: 'login' | 'register', followUp = false): Promise<void> {
		error = '';
		notice = '';
		pageOffer = undefined;
		const name = action === 'register' ? displayName.trim() || undefined : undefined;
		// The guest's name, which the connection carries, isn't the account's: it stays as the account has it.
		if (action === 'login') client.setDisplayName('');
		const server = client.url;
		let onPage = false;
		// Where a sign-in worked on the server's page before: straight there, from this tap, with the window it
		// needs opened now, while the browser still counts the tap. Used up as it's taken: only a page sign-in
		// that comes back here keeps it, not one that leaves this tab or fails.
		const since = action === 'login' ? passkeyPageSince(server) : undefined;
		if (since !== undefined) forgetPasskeyPage(server);
		let early = since !== undefined ? openSignInWindow() : undefined;
		try {
			try {
				await client.usePasskey(action, name, { offerPage: true, preferPage: since !== undefined });
			} catch (cause) {
				// This page can't use the server's passkeys, or they worked on its passkey page before: that page.
				if (!(cause instanceof PasskeyPageNeeded)) throw cause;
				onPage = true;
				const popup = early;
				early = undefined;
				await passkeyPage(cause, name, popup);
			}
			// Where a sign-in worked, for the next one on this device.
			if (action === 'login') {
				if (onPage) rememberPasskeyPage(server, since ?? Date.now());
				else forgetPasskeyPage(server);
			}
			// What the account is called from here on, for the form and the next visit.
			const kept = name ?? client.snapshot().you?.name;
			if (kept) {
				displayName = kept;
				saveDisplayName(kept);
			}
			early?.close();
			finish();
		} catch (cause) {
			// A window opened for a page this sign-in didn't go to.
			early?.close();
			// Still the guest it was: it keeps its name.
			if (action === 'login' && displayName.trim()) client.setDisplayName(displayName);
			const offered = cause instanceof PasskeyPageOffered ? cause : undefined;
			const browser = offered ? offered.cause : cause;
			const refused = isWebAuthnError(browser, 'NotAllowedError');
			if (followUp && refused) notice = 'Connected. Tap again to continue with your passkey.';
			// The ceremony here failed, whoever ran it: the server's page may do what this page can't (find an older passkey, say).
			else if (offered) {
				pageOffer = { needed: offered.needed, url: client.url };
				const host = new URL(offered.needed.external.url).host;
				// The server refused the passkey (\`denied\`; a browser's DOMException has a small legacy \`code\` too): its own words, then the page.
				notice = (offered.cause as { code?: unknown } | undefined)?.code === -32001 ? refusedTryOn(passkeyMessage(offered.cause), host) : tryPasskeyOn(host, action);
			}
			// Most likely no passkey for this server on this device: point to Create account, where there is one.
			else if (refused && action === 'login' && passkeyChoice(use)) error = CANCELLED_TRY_CREATE;
			else error = passkeyMessage(cause);
		}
	}

	/** Continues on the server's sign-in page, offered after a ceremony here failed. */
	async function passkeyOnServerPage(): Promise<void> {
		const needed = pageOffer?.needed;
		if (!needed || !continuesOnPage) return;
		const server = pageOffer!.url;
		error = '';
		notice = '';
		pageOffer = undefined;
		const name = needed.action === 'register' ? displayName.trim() || undefined : undefined;
		if (needed.action === 'login') client.setDisplayName('');
		try {
			await passkeyPage(needed, name);
			if (needed.action === 'login') rememberPasskeyPage(server, Date.now());
			const kept = name ?? client.snapshot().you?.name;
			if (kept) {
				displayName = kept;
				saveDisplayName(kept);
			}
			finish();
		} catch (cause) {
			if (needed.action === 'login' && displayName.trim()) client.setDisplayName(displayName);
			error = passkeyMessage(cause);
		}
	}

	/**
	 * The passkey ceremony on the server's passkey page, in a window (or this
	 * tab, where the browser blocks one), finished on this connection with the
	 * code it sends back.
	 */
	async function passkeyPage(needed: PasskeyPageNeeded, name: string | undefined, opened?: Window | null): Promise<void> {
		const abort = new AbortController();
		pageAbort = abort;
		codeBusy = true;
		notice = '';
		try {
			// Opened before what runs the page loads, while a browser may still allow it (or already, from the tap).
			const popup = opened === undefined ? openSignInWindow() : opened;
			try {
				const { inSignInWindow, passkeyOnPage } = await import('$lib/ui/sign-in-page');
				await inSignInWindow(popup, abort.signal, (popup, signal, hooks) => passkeyOnPage(client, needed, { popup, ...(name ? { name } : {}), signal, ...hooks }), offerAgain);
			} catch (cause) {
				popup?.close();
				throw cause;
			}
		} catch (cause) {
			throw new Error(abort.signal.aborted ? 'Cancelled.' : signInPageError(cause, 'Unable to use passkey'));
		} finally {
			if (pageAbort === abort) pageAbort = undefined;
			codeBusy = false;
		}
	}

	/** A choice in the form: a scheme, or one of the ways the server's `external` goes (`external:<id>`). */
	function pick(candidate: string): void {
		if (candidate.startsWith(EXTERNAL_OPTION_PREFIX)) {
			wayPicked = candidate.slice(EXTERNAL_OPTION_PREFIX.length);
			scheme = 'external';
		} else {
			scheme = candidate as Scheme;
		}
		schemeFor = normalizedInput;
	}

	async function signOut(): Promise<void> {
		try {
			await signOutThen(client, onsignout);
			signedOut = true;
			pending = true;
		} catch (cause) {
			error = cause instanceof Error ? cause.message : 'Unable to sign out';
		}
	}

	function finish(): void {
		pending = false;
		joinedAsGuest = false;
		onconnected(signedOut ? { remember: false } : undefined);
	}
</script>

<!-- The header, told the server it shows once it has answered, and how to go back to choosing one. -->
{#snippet top()}{@render header?.({ server: step === 'sign-in' ? known : undefined, address: normalizedInput, onchange: step === 'sign-in' ? change : undefined, returning: signedInBefore })}{/snippet}

<!-- The design system's SignInForm draws the panel; this runs it. -->
<SignInForm
	label="Sign in" phase={view.phase} onsubmit={submit}
	header={top} schemes={shown.schemes} names={shown.names} fields={step === 'sign-in' && !unusable} scheme={shownScheme} onscheme={pick}
	passkeyChoice={chosen === 'webauthn' && passkeyChoice(use) && !(here && registered)} passkeyMode={passkeyChosen} onpasskeymode={(value) => { passkeyChosen = value; error = ''; notice = ''; pageOffer = undefined; }} passkeyNudge={error === CANCELLED_TRY_CREATE || (continuesOnPage && pageOffer?.needed.action === 'login') ? 'register' : undefined}
	bind:token bind:email bind:code bind:name={() => (chosen === 'token' ? tokenName : displayName), (value) => (chosen === 'token' ? (tokenName = value) : (displayName = value))} askName={!passkeyLogin && !externalChosen && !reader}
	sent={codeSentTo} onrestart={() => { codeSent = undefined; code = ''; error = ''; client.cancelSignInCode(); }}
	hint={shownNotice || (quietPasskeyHint ? '' : hint)} hintTone={(continuesOnPage && shownNotice) || (!shownNotice && warnsUnencrypted) ? 'warn' : undefined} error={errorText} {busy} submitWhileBusy={Boolean(pageAgain)}
	submit={pageAgain ? 'Try again' : continuesOnPage ? `Continue on ${pageHost} ↗` : opensTab ? 'Connect' : view.primary.label} submitNewTab={!pageAgain && opensTab} submitElsewhere={pageAgain ? undefined : continuesOnPage ? `Continue on ${pageHost}, on the server’s sign-in page` : undefined} submitTestid={pageAgain ? 'sign-in-again' : opensTab ? 'connect-new-tab' : view.primary.action}
	tokenTestid="connect-token-input" emailTestid="connect-email-input" codeTestid="connect-code-input" nameTestid="connect-name-input" passkeyChoiceTestid="passkey-choice"
	secondary={continuesOnPage ? { label: 'Cancel', onclick: () => { pageOffer = undefined; notice = ''; } } : joinedAsGuest && view.phase === 'ready' ? { label: 'Stay a guest', onclick: finish } : canCancel ? { label: 'Cancel', onclick: () => { client.cancelPasskeyPrompt(); pageAbort?.abort(); greetings.cancel(); oncancel(); } } : codeBusy && pageAbort ? { label: 'Cancel', onclick: () => pageAbort?.abort() } : undefined}
/>
