import { describe, expect, it, vi } from 'vitest';
import { chooseView, EXTERNAL_OPTION_PREFIX, MAX_EXTERNAL_OPTIONS, expandExternal, externalOptions, firstScheme, passkeyChoice, readsOnly, schemeName, schemeNames, signedInScheme, signInScheme, passkeyMode, signInHint, signInView, signOutThen, unusableMessage, usableSchemes, versionWarning, type SignInInput } from './sign-in';

/** Connected to the server in the form as a guest, with passkeys that both sign in and sign up. */
const guestHere: SignInInput = {
	scheme: 'webauthn',
	use: { signIn: true, signUp: true },
	passkey: 'login',
	sameServer: true,
	status: 'connected',
	serverKnown: true,
	authenticated: true,
	registered: false,
	connectionError: false,
	pending: false,
	busy: false,
	codeSent: false
};

describe('the passkey step', () => {
	it('runs the one action chosen, never a guess between them', () => {
		expect(signInView(guestHere)).toEqual({ phase: 'ready', primary: { action: 'passkey-login', label: 'Sign in with passkey' } });
		expect(signInView({ ...guestHere, passkey: 'register' })).toEqual({
			phase: 'ready', primary: { action: 'passkey-register', label: 'Create account with passkey' }
		});
	});

	it('asks Sign in or Create account only where passkeys do both, and does only what they do here, whatever was chosen', () => {
		expect(passkeyChoice({ signIn: true, signUp: true })).toBe(true);
		expect(passkeyChoice({ signIn: true, signUp: false })).toBe(false);
		expect(passkeyChoice({ signIn: false, signUp: true })).toBe(false);
		expect(passkeyMode({ signIn: true, signUp: false }, 'register')).toBe('login');
		expect(passkeyMode({ signIn: false, signUp: true }, 'login')).toBe('register');
		expect(signInView({ ...guestHere, use: { signIn: true, signUp: false }, passkey: 'register' })).toEqual({
			phase: 'ready', primary: { action: 'passkey-login', label: 'Sign in with passkey' }
		});
		expect(signInView({ ...guestHere, use: { signIn: false, signUp: true } })).toEqual({
			phase: 'ready', primary: { action: 'passkey-register', label: 'Create account with passkey' }
		});
	});

	it('offers the chosen action before connecting, signed in here or not: a tap connects, then runs it', () => {
		const elsewhere = { ...guestHere, sameServer: false, serverKnown: false };
		expect(signInView(elsewhere)).toEqual({ phase: 'idle', primary: { action: 'passkey-login', label: 'Sign in with passkey' } });
		expect(signInView({ ...elsewhere, passkey: 'register' }).primary.action).toBe('passkey-register');
		// Also while signed in to an account here.
		expect(signInView({ ...guestHere, sameServer: false, registered: true }).primary.action).toBe('passkey-login');
	});

	it('is ready on a connection held for a sign-in, or on a server without guests', () => {
		const held = { ...guestHere, authenticated: false, connectionError: true };
		expect(signInView(held).phase).toBe('ready');
		expect(signInView(held).primary.action).toBe('passkey-login');
	});

	it('waits while the connection it opened settles, and lets the form be edited again when it fails', () => {
		const opening = { ...guestHere, pending: true, authenticated: false, status: 'connecting', serverKnown: false };
		expect(signInView(opening)).toEqual({ phase: 'connecting', primary: { action: 'connect', label: 'Connecting…' } });
		expect(signInView({ ...opening, status: 'connected', serverKnown: true }).primary.label).toBe('Signing in…');
		// It fails: the form can be edited again.
		const failed = { ...guestHere, pending: true, authenticated: false, status: 'reconnecting', connectionError: true };
		expect(signInView(failed).phase).toBe('idle');
		expect(signInView(failed).primary.action).toBe('passkey-login');
		expect(signInView({ ...failed, scheme: 'guest' })).toEqual({ phase: 'idle', primary: { action: 'connect', label: 'Join' } });
	});

	it('is busy from the tap until the ceremony ends', () => {
		expect(signInView({ ...guestHere, busy: true })).toEqual({ phase: 'busy', primary: { action: 'passkey-login', label: 'Signing in…' } });
		expect(signInView({ ...guestHere, busy: true, passkey: 'register' }).primary.action).toBe('passkey-register');
	});

	it('is done where already signed in to an account', () => {
		expect(signInView({ ...guestHere, registered: true })).toEqual({ phase: 'idle', primary: { action: 'done', label: 'Done' } });
	});
});

describe('the other schemes', () => {
	it('signs out of an account by choosing Guest', () => {
		expect(signInView({ ...guestHere, scheme: 'guest', registered: true }).primary.action).toBe('sign-out');
		expect(signInView({ ...guestHere, scheme: 'guest' }).primary.action).toBe('done');
		expect(signInView({ ...guestHere, scheme: 'guest', sameServer: false }).primary.action).toBe('connect');
	});

	it('steps through an emailed code', () => {
		expect(signInView({ ...guestHere, scheme: 'email' }).primary).toEqual({ action: 'email-send', label: 'Email me a code' });
		expect(signInView({ ...guestHere, scheme: 'email', codeSent: true }).primary).toEqual({ action: 'email-code', label: 'Sign in' });
	});

	it('opens the server’s sign-in page, and takes a code where the page shows one', () => {
		expect(signInView({ ...guestHere, scheme: 'external', sameServer: false }).primary).toEqual({ action: 'external-start', label: 'Continue to sign-in page' });
		const hint = (use: SignInInput['use']) => signInHint({ scheme: 'external', use, passkey: 'login', registered: false, phase: 'idle', here: false, guest: false, guestReadOnly: false });
		expect(hint({ signIn: true, signUp: true })).toBe('Continue on the server’s sign-in page, then you’ll be redirected back here.');
		expect(hint({ signIn: false, signUp: true })).toBe('Continue on the server’s sign-in page, then you’ll be redirected back here.');
	});

	it('signs in with a pasted token', () => {
		expect(signInView({ ...guestHere, scheme: 'token', sameServer: false }).primary).toEqual({ action: 'token', label: 'Sign in' });
	});
});

describe('hints', () => {
	const hint = (overrides: Partial<Parameters<typeof signInHint>[0]>) => signInHint({
		scheme: 'webauthn', use: { signIn: true, signUp: true }, passkey: 'login', registered: false, phase: 'ready', here: true, guest: true, guestReadOnly: false, ...overrides
	});

	it('says what the chosen passkey action does, and where passkeys only sign in or only sign up', () => {
		const away = { phase: 'idle' as const, here: false, guest: false };
		expect(hint(away)).toBe('Your device lists the passkeys saved for this server: pick one to sign in to its account.');
		expect(hint({ ...away, passkey: 'register' })).toBe('Creates an account and saves a new passkey for it on this device. Your display name names both.');
		// Each server has its own accounts: a passkey saved for another is no account here.
		expect(hint({})).toBe('Each server has its own accounts: sign in with a passkey you saved for this server.');
		expect(hint({ host: 'server.apron.chat' })).toBe('Each server has its own accounts: sign in with a passkey you saved for `server.apron.chat`.');
		expect(hint({ passkey: 'register' })).toMatch(/^Connected as a guest. Creating an account keeps this identity/);
		expect(hint({ registered: true })).toBe('Signed in. Choose Guest to sign out.');
		// The Guest choice by the name the panel shows it by, a server's label (§3.2), as text.
		expect(hint({ registered: true, guestName: 'Look `around`' })).toBe('Signed in. Choose Look around to sign out.');
		// Where passkeys only sign in, or only sign up, it says so.
		expect(hint({ phase: 'idle', here: false, guest: false, use: { signIn: true, signUp: false }, passkey: 'register' })).toMatch(/pick one to sign in to its account. New here\? Create an account another way first.$/);
		expect(hint({ phase: 'idle', here: false, guest: false, use: { signIn: false, signUp: true } })).toMatch(/^Creates an account and saves a new passkey/);
	});

	it('says a token is the server\'s, and that a name goes with an invite', () => {
		expect(hint({ scheme: 'token' })).toBe('Signs in with a token the server gave you. If it’s an invite, add your name for the account it creates.');
	});

	it('warns that guests only read where they do', () => {
		expect(hint({ scheme: 'guest', guestReadOnly: true })).toBe('Guests can only read. Sign in or register to post.');
	});
});

describe('signOutThen', () => {
	it('drops the session, push with it, only after signing out worked, and leaves push on when it throws', async () => {
		const steps: string[] = [];
		const signedOut = { signOut: async () => { steps.push('signOut'); } };
		await signOutThen(signedOut, () => { steps.push('noted'); return () => steps.push('push off'); });
		expect(steps).toEqual(['noted', 'signOut', 'push off']);
		const off = vi.fn();
		const client = { signOut: async () => { throw new Error('Wait for pending requests to finish, then try again'); } };
		await expect(signOutThen(client, () => off)).rejects.toThrow(/pending requests/);
		expect(off).not.toHaveBeenCalled();
	});
});

describe('before the server has answered', () => {
	it('offers only Continue, waits while the greeting is read, and offers Try again once it failed', () => {
		expect(chooseView({ contacting: false, failed: false })).toEqual({ phase: 'idle', primary: { action: 'continue', label: 'Continue' } });
		expect(chooseView({ contacting: true, failed: false })).toEqual({ phase: 'connecting', primary: { action: 'continue', label: 'Continue' } });
		expect(chooseView({ contacting: false, failed: true })).toEqual({ phase: 'idle', primary: { action: 'continue', label: 'Try again' } });
	});
});

describe('what a server offers', () => {
	it('is the schemes it lists that this client can drive, in its order, passkeys only where the browser has them', () => {
		expect(usableSchemes(['guest'])).toEqual(['guest']);
		expect(usableSchemes(['webauthn', 'oauth2', 'email', 'guest'])).toEqual(['webauthn', 'email', 'guest']);
		expect(usableSchemes(['webauthn', 'token'], 'Passkeys require HTTPS or a localhost connection.')).toEqual(['token']);
	});

	it('says why there is no way in, naming the server and what it asks for', () => {
		const reason = 'Passkeys require HTTPS or a localhost connection.';
		expect(unusableMessage('Acme', ['webauthn'], reason)).toBe(`Acme signs in only with a passkey, and this browser can’t use one here. ${reason}`);
		expect(unusableMessage('Acme', ['webauthn', 'oauth2'], reason)).toBe(`Acme signs in only with a passkey, and this browser can’t use one here. ${reason}`);
		expect(unusableMessage('Acme', ['oauth2'])).toBe('Acme signs in with oauth2, which this app doesn’t support.');
		expect(unusableMessage('Acme', ['oauth2', 'saml', 'magic'])).toBe('Acme signs in with oauth2, saml or magic, which this app doesn’t support.');
		// The server's label for a scheme this app doesn't know (§3.2) is the only name people would know it by.
		expect(unusableMessage('Acme', ['oauth2', 'saml'], undefined, { saml: 'Campus login' })).toBe('Acme signs in with oauth2 or Campus login, which this app doesn’t support.');
	});

	it('calls a scheme by the server’s label, else by its own name, and external by the server’s host', () => {
		const labels = { external: 'Acme SSO', token: 'Invite code' };
		expect(schemeName('external', labels, 'chat.example')).toBe('Acme SSO');
		expect(schemeName('token', labels)).toBe('Invite code');
		expect(schemeName('webauthn', labels)).toBe('Passkey');
		expect(schemeName('guest', undefined)).toBe('Guest');
		expect(schemeName('external', undefined, 'chat.example')).toBe('chat.example');
		expect(schemeName('external', {}, '')).toBe('External sign-in');
		expect(schemeName('ext:smartcard', undefined)).toBe('ext:smartcard');
		// Only the labels' own keys, and only this client's own names: nothing inherited.
		expect(schemeName('constructor', {})).toBe('constructor');
		expect(schemeNames(['guest', 'external', 'token'], labels, 'chat.example')).toEqual({ guest: 'Guest', external: 'Acme SSO', token: 'Invite code' });
	});

	it('warns of another protocol version without refusing it', () => {
		expect(versionWarning(11, 11)).toBeUndefined();
		expect(versionWarning(12, 11)).toEqual({ title: 'Newer protocol.', text: 'This server speaks Apron v12 and this app speaks v11, so some features may not work.' });
		expect(versionWarning(10, 11)?.title).toBe('Older protocol.');
		expect(versionWarning(10, 11, 10)).toBeUndefined();
		expect(versionWarning(9, 11, 10)?.title).toBe('Older protocol.');
	});
});

describe('the scheme shown first', () => {
	it('is the one asked for, else the one last used here, else a passkey for a passkey session, else the server’s first: each only where offered', () => {
		const offered = ['guest', 'webauthn', 'email'] as const;
		expect(firstScheme([...offered], 'email', 'webauthn', true)).toBe('email');
		expect(firstScheme([...offered], undefined, 'email', true)).toBe('email');
		expect(firstScheme([...offered], undefined, 'token', true)).toBe('webauthn');
		expect(firstScheme([...offered], undefined, undefined, false)).toBe('guest');
		expect(firstScheme(['email'], 'token', 'guest', true)).toBe('email');
		expect(firstScheme([], undefined, undefined, false)).toBe('guest');
		// Signed in to an account, Guest is Sign out: never chosen for the viewer, however it was last used.
		expect(firstScheme([...offered], undefined, 'guest', true)).toBe('webauthn');
		expect(firstScheme([...offered], undefined, 'guest', false)).toBe('guest');
	});

	it('remembers how a session signed in: guest, or its account’s method, never a link that doesn’t say', () => {
		expect(signedInScheme({ authenticated: false })).toBeUndefined();
		expect(signedInScheme({ authenticated: true })).toBe('guest');
		expect(signedInScheme({ authenticated: true, passkeySession: true, signedInWith: 'email' })).toBe('email');
		expect(signedInScheme({ authenticated: true, passkeySession: true, signedInWith: 'link' })).toBeUndefined();
		expect(signedInScheme({ authenticated: true, passkeySession: true })).toBeUndefined();
	});
});

describe('a server that only reads', () => {
	it('is a served archive offering guests (ARCHIVE.md §4), as its greeting says; nothing else is known to be before signing in', () => {
		expect(readsOnly({ apron: 11, auth: ['guest'], capabilities: ['rooms', 'ext:permissions', 'ext:archive'] })).toBe(true);
		expect(readsOnly({ apron: 11, auth: ['guest'], capabilities: ['rooms', 'ext:permissions'] })).toBe(false);
		expect(readsOnly({ apron: 11, auth: ['token'], capabilities: ['ext:archive'] })).toBe(false);
		// Another way in means accounts to choose between: the panel asks.
		expect(readsOnly({ apron: 11, auth: ['guest', 'webauthn'], capabilities: ['ext:archive'] })).toBe(false);
		expect(readsOnly({ apron: 11, auth: ['guest'], signup: ['email'], capabilities: ['ext:archive'] })).toBe(false);
		expect(readsOnly(undefined)).toBe(false);
	});
});

describe('the ways external goes (ext:auth_external)', () => {
	const capabilities = ['ext:auth_external'];
	const options = [{ id: 'passkey', label: 'Passkey' }, { id: 'ethereum', label: 'Ethereum' }, { id: 'bluesky', label: 'Bluesky' }];

	it('reads the options only where the server advertises the extension and lists two or more', () => {
		expect(externalOptions({ capabilities, ext: { auth_external: { options } } })).toEqual(options);
		expect(externalOptions({ capabilities: [], ext: { auth_external: { options } } })).toBeUndefined();
		expect(externalOptions({ capabilities, ext: { auth_external: { options: options.slice(0, 1) } } })).toBeUndefined();
		// At most MAX_EXTERNAL_OPTIONS, the first the server lists.
		const many = Array.from({ length: 40 }, (_, i) => ({ id: `w${i}`, label: `Way ${i}` }));
		expect(externalOptions({ capabilities, ext: { auth_external: { options: many } } })).toEqual(many.slice(0, MAX_EXTERNAL_OPTIONS));
		expect(externalOptions({ capabilities, ext: { auth_external: { options: 'nope' } } })).toBeUndefined();
		expect(externalOptions(undefined)).toBeUndefined();
	});

	it('keeps well-formed options, the first of a repeated id, with labels as plain text on one line', () => {
		const listed = [
			{ id: 'a', label: '  Ethereum\n wallet ' }, { id: 'a', label: 'Again' }, { id: '', label: 'Empty' }, { id: 'x'.repeat(65), label: 'Long' },
			{ id: 'b' }, { id: 7, label: 'Number' }, null, { id: 'c', label: 'Bluesky' }
		];
		expect(externalOptions({ capabilities, ext: { auth_external: { options: listed } } })).toEqual([{ id: 'a', label: 'Ethereum wallet' }, { id: 'c', label: 'Bluesky' }]);
	});

	it('shows each way in place of external, leaving out one named as another choice is', () => {
		const names = { webauthn: 'Passkey', external: 'chat.example', guest: 'Guest' };
		expect(expandExternal(['webauthn', 'external', 'guest'], names, options)).toEqual({
			schemes: ['webauthn', `${EXTERNAL_OPTION_PREFIX}ethereum`, `${EXTERNAL_OPTION_PREFIX}bluesky`, 'guest'],
			names: { ...names, 'external:ethereum': 'Ethereum', 'external:bluesky': 'Bluesky' }
		});
		// Where this browser can't use passkeys, the server's page still can.
		expect(expandExternal(['external', 'guest'], { external: 'chat.example', guest: 'Guest' }, options).schemes).toEqual(['external:passkey', 'external:ethereum', 'external:bluesky', 'guest']);
		expect(expandExternal(['webauthn', 'guest'], names, options).schemes).toEqual(['webauthn', 'guest']);
		expect(expandExternal(['webauthn', 'external'], names, undefined).schemes).toEqual(['webauthn', 'external']);
	});
});

describe('signInScheme', () => {
	const server = (auth: string[], signup: string[] = []) => ({ auth, signup });
	it('asks for a passkey first where guests start its ceremony, else email, then the server\'s page', () => {
		expect(signInScheme(server(['webauthn', 'token', 'guest']))).toBe('webauthn');
		expect(signInScheme(server(['webauthn', 'email']))).toBe('email');
		expect(signInScheme(server(['guest', 'email']))).toBe('email');
		expect(signInScheme(server(['token', 'external', 'guest']))).toBe('external');
		expect(signInScheme(server(['token', 'guest'], ['email']))).toBe('email');
	});
	it('skips a passkey this browser can\'t use, and offers no way in where none is left (a token is one you\'re given)', () => {
		expect(signInScheme(server(['webauthn', 'token', 'external', 'guest']), 'No passkeys here.')).toBe('external');
		expect(signInScheme(server(['webauthn', 'email', 'guest']), 'No passkeys here.')).toBe('email');
		expect(signInScheme(server(['webauthn', 'token', 'guest']), 'No passkeys here.')).toBeUndefined();
		expect(signInScheme(server(['guest']))).toBeUndefined();
		expect(signInScheme(undefined)).toBeUndefined();
	});
});
