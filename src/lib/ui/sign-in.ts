import type { ServerParams } from '$lib/protocol/types';
import { MAX_LABEL_CHARS } from '$lib/protocol/client-views';
import { cleanPlainText } from '$lib/protocol/plain-text';

/**
 * The sign-in panel's state machine (`SignIn.svelte`), kept free of the
 * component so every path through it can be tested. A sign-in is one of a
 * few explicit actions, each started by a tap:
 *
 * - `connect`: open a connection to the server in the form (as a guest where
 *   the server has guests).
 * - `passkey-login` / `passkey-register`: sign in with a passkey the browser
 *   offers, or create an account with a new one. Never guessed: where a
 *   server lets passkeys do both, or isn't known yet, the panel asks which
 *   (`PasskeyMode`, Sign in by default) and runs only that one. A
 *   ceremony needs a connection to the server in the form: where there is
 *   none yet, the tap opens one and the ceremony follows once it settles,
 *   and where the browser won't show its sheet that long after the tap, the
 *   panel is `ready` for a second one.
 * - `email-send` / `email-code`: ask for an emailed code, then sign in with it.
 * - `external-start`: open the server's sign-in page (§4.12), in a window
 *   or in place of this one, which sends the viewer back here signed in.
 * - `token`: sign in with a pasted token.
 * - `done`, `sign-out`: leave the panel, or leave the registered session.
 *
 * Before any of these, the panel needs the server's greeting (§3.1), which
 * says which schemes it offers. For the connected server it has one; for any
 * other the panel first shows the address alone, and `continue` reads that
 * server's greeting (`chooseView`). `change` goes back to that step.
 */

export type Scheme = 'guest' | 'webauthn' | 'email' | 'external' | 'token';

/**
 * What the sign-in panel tells its header: the server once it has answered
 * (none while choosing one), its address as the field has it, and, once it
 * has answered, how to go back to choosing (Change).
 */
export interface ConnectStep {
	server?: ServerParams;
	address: string;
	onchange?: () => void;
	/** Signed in to this server on this device before: its welcome can start folded. */
	returning?: boolean;
}

/** On Passkey: sign in to an account with a saved passkey, or create one with a new passkey. */
export type PasskeyMode = 'login' | 'register';

export type SignInAction =
	| 'continue'
	| 'change'
	| 'connect'
	| 'done'
	| 'sign-out'
	| 'passkey-login'
	| 'passkey-register'
	| 'email-send'
	| 'email-code'
	| 'external-start'
	| 'token';

/**
 * - `idle`: nothing under way; the form is editable.
 * - `connecting`: the connection this panel opened isn't settled yet.
 * - `ready`: connected to the server in the form, signed in as no one or a
 *   guest: a passkey tap can start a ceremony right away.
 * - `busy`: a ceremony, a code, a sign-in page, or a token sign-in is under way.
 */
export type SignInPhase = 'idle' | 'connecting' | 'ready' | 'busy';

export interface SignInInput {
	scheme: Scheme;
	/** What the scheme does on this server (`schemeUse`). */
	use: { signIn: boolean; signUp: boolean };
	/** On Passkey, which of the two the viewer chose; what the server allows wins (`passkeyMode`). */
	passkey: PasskeyMode;
	/** The form names the server this client is connected (or connecting) to. */
	sameServer: boolean;
	status: string;
	/** That server's `server` frame has arrived. */
	serverKnown: boolean;
	authenticated: boolean;
	/** Signed in to a registered account there (`passkeySession`). */
	registered: boolean;
	/** The connection has an error (no guests, a hold for sign-in, a refused auth). */
	connectionError: boolean;
	/** This panel opened a connection and is waiting for it. */
	pending: boolean;
	/** A ceremony, a code, a sign-in page, or a token is under way. */
	busy: boolean;
	/** An emailed code was asked for, and the code field shows. */
	codeSent: boolean;
}

export interface SignInStep {
	action: SignInAction;
	label: string;
}

export interface SignInView {
	phase: SignInPhase;
	/** The form's submit button. */
	primary: SignInStep;
}

/** The passkey action that runs: the one chosen, unless the server lets passkeys do only the other. */
export function passkeyMode(use: SignInInput['use'], chosen: PasskeyMode): PasskeyMode {
	if (!use.signIn) return 'register';
	if (!use.signUp) return 'login';
	return chosen;
}

/** Whether the panel asks Sign in or Create account: only where passkeys do both here. */
export function passkeyChoice(use: SignInInput['use']): boolean {
	return use.signIn && use.signUp;
}

/**
 * Connected to the server in the form, and its own sign-in has settled:
 * signed in (a guest, an account), or refused or held for a sign-in, which
 * a passkey can still do on that connection.
 */
function connectionSettled(input: Pick<SignInInput, 'sameServer' | 'status' | 'serverKnown' | 'authenticated' | 'connectionError'>): boolean {
	return input.sameServer && input.status === 'connected' && input.serverKnown && (input.authenticated || input.connectionError);
}

export function signInView(input: SignInInput): SignInView {
	const settled = connectionSettled(input);
	const here = input.sameServer && input.status === 'connected' && input.authenticated;
	if (input.busy) return { phase: 'busy', primary: { action: primaryAction(input), label: 'Signing in…' } };
	// A connection that failed (unreachable, a refused token) leaves the form to edit and try again.
	if (input.pending && !settled && !input.connectionError) {
		const label = input.status === 'connected' ? 'Signing in…' : 'Connecting…';
		return { phase: 'connecting', primary: { action: 'connect', label } };
	}
	// The passkey actions show whether or not the server in the form is connected yet: a tap connects first.
	if (input.scheme === 'webauthn' && !(here && input.registered)) {
		const action: SignInAction = passkeyMode(input.use, input.passkey) === 'login' ? 'passkey-login' : 'passkey-register';
		return { phase: settled ? 'ready' : 'idle', primary: { action, label: LABELS[action] } };
	}
	const action = primaryAction(input);
	return { phase: 'idle', primary: { action, label: LABELS[action] } };
}

const LABELS: Record<SignInAction, string> = {
	continue: 'Continue',
	change: 'Change server',
	connect: 'Join',
	done: 'Done',
	'sign-out': 'Sign out',
	'passkey-login': 'Sign in with passkey',
	'passkey-register': 'Create account with passkey',
	'email-send': 'Email me a code',
	'email-code': 'Sign in',
	'external-start': 'Continue to sign-in page',
	token: 'Sign in'
};

/**
 * The first step, while the server in the form hasn't answered: only its
 * address shows, and Continue reads its greeting, waiting while it's being
 * read; Try again once reading it failed.
 */
export function chooseView(input: { contacting: boolean; failed: boolean }): SignInView {
	if (input.contacting) return { phase: 'connecting', primary: { action: 'continue', label: LABELS.continue } };
	return { phase: 'idle', primary: { action: 'continue', label: input.failed ? 'Try again' : LABELS.continue } };
}

/** The step for a server that offers no scheme this client can use here: the error says why, and the way out is another server. */
export const UNUSABLE_VIEW: SignInView = { phase: 'idle', primary: { action: 'change', label: LABELS.change } };

/** Every scheme this client can drive, in the order a server's own order doesn't decide. */
export const KNOWN_SCHEMES: readonly Scheme[] = ['guest', 'webauthn', 'email', 'external', 'token'];

/** This client's own name for each scheme, as one choice among others: `external` goes by the server's host (`schemeName`). */
const OWN_NAMES: Record<string, string> = { guest: 'Guest', webauthn: 'Passkey', email: 'Email', token: 'Token' };

/**
 * What a scheme is called where the user picks one: the server's label for
 * it (§3.2, `parseLabels`), else this client's own name. `external` without
 * a label goes by `host`, the server whose sign-in page it opens, since
 * "External" says nothing about where the user goes; without a host, it is
 * "External sign-in". An unknown scheme without a label goes by its name as sent.
 */
export function schemeName(scheme: string, labels: Readonly<Record<string, string>> | undefined, host?: string): string {
	if (labels && Object.hasOwn(labels, scheme)) return labels[scheme];
	if (scheme === 'external') return host || 'External sign-in';
	return Object.hasOwn(OWN_NAMES, scheme) ? OWN_NAMES[scheme] : scheme;
}

/** One way a server's external sign-in goes (`ext:auth_external`): `id` for the begin's `prefer`, `label` to show. */
export interface ExternalOption {
	id: string;
	label: string;
}

/** The prefix of an `ext:auth_external` option's entry among the schemes the form offers: `external:<id>`. */
export const EXTERNAL_OPTION_PREFIX = 'external:';

/** The most `ext:auth_external` ways shown: a server's list past it is cut, as a form of choices can't take hundreds. */
export const MAX_EXTERNAL_OPTIONS = 16;

/**
 * The ways a server's `external` goes (`ext:auth_external`), in its order,
 * where it advertises the extension and lists two or more, at most
 * `MAX_EXTERNAL_OPTIONS` of them (the rest left out): each with an id
 * (a string of at most 64 bytes, the first of a repeated one kept) and a
 * label, plain text on one line, cut as scheme labels are. Undefined where
 * fewer than two are left: the one `external` choice stands.
 */
export function externalOptions(server: Pick<ServerParams, 'capabilities' | 'ext'> | undefined): ExternalOption[] | undefined {
	if (!server?.capabilities?.includes('ext:auth_external')) return undefined;
	const listed = (server.ext?.auth_external as { options?: unknown } | undefined)?.options;
	if (!Array.isArray(listed)) return undefined;
	const options: ExternalOption[] = [];
	for (const option of listed) {
		if (options.length === MAX_EXTERNAL_OPTIONS) break;
		if (!option || typeof option !== 'object') continue;
		const { id, label } = option as { id?: unknown; label?: unknown };
		if (typeof id !== 'string' || !id || new TextEncoder().encode(id).length > 64 || options.some((kept) => kept.id === id)) continue;
		const clean = typeof label === 'string' ? cleanPlainText(label.replace(/\s+/g, ' '), MAX_LABEL_CHARS) : '';
		if (clean) options.push({ id, label: clean });
	}
	return options.length > 1 ? options : undefined;
}

/**
 * The choices the form shows for `schemes` (`usableSchemes`): `external`
 * as one entry per option (`external:<id>`) where the server lists them,
 * leaving out an option named as another choice already is, such as a
 * "Passkey" beside this client's own passkey sign-in, since two choices of
 * one name can't be told apart; `names` gets each option's label.
 */
export function expandExternal(schemes: readonly string[], names: Readonly<Record<string, string>>, options: readonly ExternalOption[] | undefined): { schemes: string[]; names: Record<string, string> } {
	if (!options || !schemes.includes('external')) return { schemes: [...schemes], names: { ...names } };
	const taken = new Set(schemes.filter((scheme) => scheme !== 'external').map((scheme) => (names[scheme] ?? scheme).toLowerCase()));
	const shown = options.filter((option) => !taken.has(option.label.toLowerCase()));
	if (!shown.length) return { schemes: [...schemes], names: { ...names } };
	const expanded = schemes.flatMap((scheme) => (scheme === 'external' ? shown.map((option) => `${EXTERNAL_OPTION_PREFIX}${option.id}`) : [scheme]));
	return { schemes: expanded, names: { ...names, ...Object.fromEntries(shown.map((option) => [`${EXTERNAL_OPTION_PREFIX}${option.id}`, option.label])) } };
}

/** `schemeName` for each of `schemes`, as SignInForm takes them. */
export function schemeNames(schemes: readonly string[], labels: Readonly<Record<string, string>> | undefined, host?: string): Record<string, string> {
	return Object.fromEntries(schemes.map((scheme) => [scheme, schemeName(scheme, labels, host)]));
}

/**
 * Of the schemes a server offers (`offeredSchemes`: `auth`, then the rest of
 * `signup`, in its order), the ones this client can drive here: passkeys
 * only where the browser has them (`passkeyUnavailable` says why not).
 */
export function usableSchemes(offered: readonly string[], passkeyUnavailable?: string): Scheme[] {
	return offered.filter((candidate): candidate is Scheme => (KNOWN_SCHEMES as readonly string[]).includes(candidate) && (candidate !== 'webauthn' || !passkeyUnavailable));
}

/**
 * The way a guest asked to sign in (the read-only bar's or the profile's
 * Sign in) is shown first: a passkey where it signs in and there are guests
 * to start its ceremony from, or email doesn't sign in; else email; then the
 * server's page (`external`). Only one this browser can use (`usableSchemes`);
 * none, and there is no way in here to offer (a token is one you're given).
 */
export function signInScheme(server: Pick<ServerParams, 'auth' | 'signup'> | undefined, passkeyUnavailable?: string): Scheme | undefined {
	const offered = server?.auth ?? [];
	const any = [...offered, ...(server?.signup ?? [])];
	const passkeyFirst = offered.includes('webauthn') ? offered.includes('guest') || !offered.includes('email') : !any.includes('email');
	const usable = usableSchemes(any, passkeyUnavailable);
	const order: Scheme[] = passkeyFirst ? ['webauthn', 'email', 'external'] : ['email', 'webauthn', 'external'];
	return order.find((scheme) => usable.includes(scheme));
}

/**
 * Why there is no way in to a server (`usableSchemes` came out empty),
 * naming it (`name`) and what it asks for, each by its label where the
 * server gives one (§3.2), rather than drawing a control that can't work.
 */
export function unusableMessage(name: string, offered: readonly string[], passkeyUnavailable?: string, labels?: Readonly<Record<string, string>>): string {
	if (passkeyUnavailable && offered.includes('webauthn') && usableSchemes(offered).every((candidate) => candidate === 'webauthn')) {
		return `${name} signs in only with a passkey, and this browser can’t use one here. ${passkeyUnavailable}`;
	}
	const unknown = offered.filter((candidate) => !(KNOWN_SCHEMES as readonly string[]).includes(candidate));
	return `${name} signs in with ${listed((unknown.length ? unknown : offered).map((scheme) => schemeName(scheme, labels)))}, which this app doesn’t support.`;
}

function listed(names: readonly string[]): string {
	if (names.length < 2) return names.join('');
	return `${names.slice(0, -1).join(', ')} or ${names[names.length - 1]}`;
}

/**
 * The scheme a session signed in with, to remember for the next sign-in to
 * its server: a registered session's `signedInWith` (not a link, which
 * doesn't say which), else `guest`. None before signing in.
 */
export function signedInScheme(snapshot: { authenticated: boolean; passkeySession?: boolean; signedInWith?: string }): Scheme | undefined {
	if (!snapshot.authenticated) return undefined;
	if (!snapshot.passkeySession) return 'guest';
	const method = snapshot.signedInWith;
	return method && method !== 'link' && (KNOWN_SCHEMES as readonly string[]).includes(method) ? method as Scheme : undefined;
}

/**
 * The scheme the panel shows first: the one asked for or picked (`asked`),
 * else the way this server was last signed in to here (`last`), else a
 * passkey for a passkey session, else the server's first. Each only where
 * the server offers it here (`schemes`).
 */
export function firstScheme(schemes: readonly Scheme[], asked: Scheme | undefined, last: string | undefined, passkeySession: boolean): Scheme {
	// Signed in to an account here, Guest is the way out of it (Sign out): never chosen for the viewer.
	const remembered = passkeySession && last === 'guest' ? undefined : last;
	for (const candidate of [asked, remembered, passkeySession ? 'webauthn' : undefined]) {
		if (candidate && (schemes as readonly string[]).includes(candidate)) return candidate as Scheme;
	}
	return schemes[0] ?? 'guest';
}

/**
 * A server that only reads, as its greeting says: a served archive
 * (`ext:archive`, ARCHIVE.md §4), which signs every guest in as the
 * archive's own `you`, allowed only to read. Nothing typed here would be
 * used, so Continue joins it as a guest without asking anything more.
 */
export function readsOnly(server: ServerParams | undefined): boolean {
	if (!server?.capabilities?.includes('ext:archive')) return false;
	// Only guests, as an archive's server offers (§4): one with another way in has accounts to choose between.
	const guestsOnly = (schemes: readonly string[]) => schemes.length > 0 && schemes.every((scheme) => scheme === 'guest');
	return guestsOnly(server.auth) && (!server.signup || guestsOnly(server.signup));
}

/**
 * What to say about a server speaking another version of the protocol
 * (`apron`, §3.1) than `oldest` to `ours`, the versions this client speaks:
 * some features may not work, and the client carries on.
 */
export function versionWarning(apron: number, ours: number, oldest = ours): { title: string; text: string } | undefined {
	if (apron >= oldest && apron <= ours) return undefined;
	return {
		title: apron > ours ? 'Newer protocol.' : 'Older protocol.',
		text: `This server speaks Apron v${apron} and this app speaks v${ours}, so some features may not work.`
	};
}

function primaryAction(input: SignInInput): Exclude<SignInAction, 'continue' | 'change'> {
	const here = input.sameServer && input.status === 'connected' && input.authenticated;
	switch (input.scheme) {
		case 'token':
			return 'token';
		case 'email':
			return input.codeSent ? 'email-code' : 'email-send';
		case 'external':
			return 'external-start';
		case 'webauthn':
			if (here && input.registered) return 'done';
			return passkeyMode(input.use, input.passkey) === 'login' ? 'passkey-login' : 'passkey-register';
		case 'guest':
			if (here && input.registered) return 'sign-out';
			return here ? 'done' : 'connect';
	}
}

/**
 * A passkey sign-in whose sheet was dismissed, where passkeys also create
 * accounts: on a device with no passkey for this server the sheet offers only
 * another device or a security key (on iOS, a QR code), which reads as a fault.
 */
export const CANCELLED_TRY_CREATE = 'Cancelled. No passkey for this server? Choose Create account.';

/**
 * A sign-in that used no passkey here, on a server that offered its sign-in
 * page at `host` (`PasskeyPageOffered`): said as a hint while the submit
 * becomes "Continue on <host> ↗", since the page may find one this page can't.
 * The browser doesn't say whether it found none or the viewer closed it, so
 * the hint claims neither.
 */
/** A server's refusal of the passkey a sign-in here gave, in its words, then the page at `host` (`PasskeyPageOffered`). */
export function refusedTryOn(message: string, host: string): string {
	const said = message.trim().replace(/[.!?]?$/, (end) => end || '.');
	return `${said} Try on \`${host}\`?`;
}

export function tryPasskeyOn(host: string, action: 'login' | 'register' = 'login'): string {
	return action === 'login' ? `Didn’t find your passkey? Try on \`${host}\`` : `Couldn’t save a passkey here? Try on \`${host}\``;
}

/**
 * What the panel says about the chosen scheme. `host` names the server in the form, shown as code (`…`), and
 * `guestName` the Guest choice as the panel shows it (`schemeName`), which may be the server's label.
 */
export function signInHint(input: Pick<SignInInput, 'scheme' | 'use' | 'registered' | 'passkey'> & { phase: SignInPhase; here: boolean; guest: boolean; guestReadOnly: boolean; host?: string; guestName?: string }): string {
	if (input.scheme === 'webauthn') {
		// A label is text: a backtick in it mustn't start code.
		if (input.here && input.registered) return `Signed in. Choose ${(input.guestName ?? 'Guest').replaceAll('`', '')} to sign out.`;
		const asGuest = input.phase === 'ready' && input.guest;
		if (passkeyMode(input.use, input.passkey) === 'register') {
			if (asGuest) return 'Connected as a guest. Creating an account keeps this identity and saves a new passkey for it on this device.';
			return 'Creates an account and saves a new passkey for it on this device. Your display name names both.';
		}
		const only = input.use.signUp ? '' : ' New here? Create an account another way first.';
		// A passkey is for the server it was made on: one saved for another server is no account here.
		if (asGuest) return `Each server has its own accounts: sign in with a passkey you saved for ${input.host ? `\`${input.host}\`` : 'this server'}.${only}`;
		return `Your device lists the passkeys saved for this server: pick one to sign in to its account.${only}`;
	}
	if (input.scheme === 'email') {
		if (input.use.signIn && !input.use.signUp) return 'Signs in with a code sent to an address already on your account.';
		if (input.use.signUp && !input.use.signIn) return 'Creates an account with a code sent to your email address.';
		return 'We email you a code to sign in with; the link in the email signs you in too.';
	}
	// The way chosen, and whether it signs in or makes an account, are the server's page's to say.
	if (input.scheme === 'external') return 'Continue on the server’s sign-in page, then you’ll be redirected back here.';
	if (input.scheme === 'token') return 'Signs in with a token the server gave you. If it’s an invite, add your name for the account it creates.';
	return input.guestReadOnly ? 'Guests can only read. Sign in or register to post.' : 'No token needed; the server picks a guest identity.';
}

/**
 * What the page does when this session is left: `onsignout` notes what it
 * needs now (the account push is on for, before signing out clears `you`)
 * and returns what to do once the session is gone.
 */
export type SignOutHandler = () => () => void;

/**
 * Leaves the registered session, and only once that worked does the page
 * drop it (turning push off for the account): a sign-out that throws, such
 * as with requests pending, leaves push and the page as they were.
 */
export async function signOutThen(client: { signOut(): Promise<void> }, onsignout: SignOutHandler): Promise<void> {
	const signedOut = onsignout();
	await client.signOut();
	signedOut();
}
