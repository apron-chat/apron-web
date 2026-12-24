import { describe, expect, it } from 'vitest';
import { capabilitiesOf, type ClientSnapshot } from '$lib/protocol/client';
import { addError, connectionStateOf, offeredSchemes, retryUntil, schemeUse, serverLabel, statusLabel, wayBackNudge } from './connection';
import { retryAfterLabel } from '$lib/words';

const snapshot = (fields: Partial<ClientSnapshot>): ClientSnapshot => ({
	status: 'idle', authenticated: false, capabilities: capabilitiesOf(undefined), rooms: [], pending: [], typing: [], users: {}, recordedUsers: {}, userAliases: {}, uploads: {}, threadDirectory: {}, showReconnectDivider: false, ...fields
});

describe('server labels', () => {
	it('name a server by its host and path, as many servers may share a host', () => {
		expect(serverLabel('wss://scene.apron.chat/piper')).toBe('scene.apron.chat/piper');
		expect(serverLabel('wss://scene.apron.chat/piper/')).toBe('scene.apron.chat/piper');
		expect(serverLabel('wss://server.apron.chat/')).toBe('server.apron.chat');
		expect(serverLabel('ws://localhost:8080/ws')).toBe('localhost:8080/ws');
		expect(serverLabel('not a url')).toBe('');
	});
});

describe('connection state', () => {
	it('is connected only once auth has landed an identity', () => {
		expect(connectionStateOf(snapshot({ status: 'connected' }))).toBe('connecting');
		expect(connectionStateOf(snapshot({ status: 'connected', authenticated: true, you: { user_id: 'a' } }))).toBe('connected');
		expect(connectionStateOf(snapshot({ status: 'connected', disconnectedAt: 1 }))).toBe('reconnecting');
		expect(connectionStateOf(snapshot({ status: 'offline' }))).toBe('offline');
	});

	it('says what happened, then what the client is doing', () => {
		expect(statusLabel(snapshot({ status: 'reconnecting', disconnectedAt: 1 }), false)).toBe('Reconnecting…');
		expect(statusLabel(snapshot({ status: 'reconnecting', disconnectedAt: 1 }), true)).toBe('Still trying to reconnect…');
		expect(statusLabel(snapshot({ status: 'reconnecting', disconnectedAt: 1, error: 'WebSocket connection error' }), false)).toBe('Reconnecting…');
		expect(statusLabel(snapshot({ status: 'reconnecting', disconnectedAt: 1, error: 'Refused' }), true)).toBe('Still disconnected: Refused');
		// Signed out: without the reason where Sign in takes them back, with it where it can't.
		expect(statusLabel(snapshot({ status: 'reconnecting', disconnectedAt: 1, held: true, signInNeeded: 'email', error: 'Your session ended' }), false)).toBe('Signed out');
		expect(statusLabel(snapshot({ status: 'reconnecting', disconnectedAt: 1, held: true, error: 'Sign in another way from the connect screen.' }), false)).toBe('Signed out: Sign in another way from the connect screen.');
		// Signed out however the connection is: a kept view's session waiting for its passkey, or left to the user to sign in.
		expect(statusLabel(snapshot({ status: 'connected', held: true, signInNeeded: 'webauthn', error: 'Sign in with your passkey to continue.' }), false)).toBe('Signed out');
		expect(statusLabel(snapshot({ status: 'connected', signInDeclined: true, error: 'Sign in with a passkey from the connect screen.' }), false)).toBe('Signed out');
		expect(statusLabel(snapshot({ status: 'reconnecting', disconnectedAt: 1, signInDeclined: true }), true)).toBe('Signed out');
		expect(statusLabel(snapshot({ status: 'reconnecting', disconnectedAt: 1, retryAfterMs: 90_000 }), false)).toBe('Connection limited. Retrying in 2m…');
		// Counting down from when the wait ends, which the snapshot's time left gives as it arrives.
		const limited = snapshot({ status: 'reconnecting', disconnectedAt: 1, retryAfterMs: 90_000 });
		expect(retryUntil(limited, 1_000)).toBe(91_000);
		expect(retryUntil(snapshot({ status: 'reconnecting' }), 1_000)).toBeUndefined();
		expect(statusLabel(limited, false, 30_000)).toBe('Connection limited. Retrying in 30s…');
		expect(statusLabel(limited, false, 0)).toBe('Reconnecting…');
		expect(statusLabel(snapshot({ status: 'connecting' }), false)).toBe('Connecting…');
		expect(statusLabel(snapshot({ status: 'idle' }), false)).toBe('Waiting to connect');
	});

	it('names the server while connecting and reconnecting, when given one', () => {
		const host = 'chat.example';
		expect(statusLabel(snapshot({ status: 'connecting' }), false, undefined, host)).toBe('Connecting to chat.example…');
		expect(statusLabel(snapshot({ status: 'reconnecting', disconnectedAt: 1 }), false, undefined, host)).toBe('Reconnecting to chat.example…');
		expect(statusLabel(snapshot({ status: 'reconnecting', disconnectedAt: 1 }), true, undefined, host)).toBe('Still trying to reach chat.example…');
		expect(statusLabel(snapshot({ status: 'reconnecting', disconnectedAt: 1, error: 'Refused' }), true, undefined, host)).toBe("Can't reach chat.example: Refused");
		// What isn't about reaching the server says the same.
		expect(statusLabel(snapshot({ status: 'reconnecting', disconnectedAt: 1, retryAfterMs: 90_000 }), false, undefined, host)).toBe('Connection limited. Retrying in 2m…');
		expect(statusLabel(snapshot({ status: 'offline' }), false, undefined, host)).toBe('Offline');
	});

	it('rounds retry delays up to a readable unit', () => {
		expect(retryAfterLabel(500)).toBe('1s');
		expect(retryAfterLabel(59_000)).toBe('59s');
		expect(retryAfterLabel(61_000)).toBe('2m');
		expect(retryAfterLabel(3_600_000)).toBe('1h');
	});
});

describe('sign-in and sign-up schemes (server.signup)', () => {
	it('lets auth do both without signup, and splits signing in from creating an account with it', () => {
		const both = { auth: ['webauthn', 'email'] };
		expect(schemeUse(both, 'email')).toEqual({ signIn: true, signUp: true });
		expect(schemeUse(both, 'guest')).toEqual({ signIn: false, signUp: false });
		expect(offeredSchemes(both)).toEqual(['webauthn', 'email']);
		const server = { auth: ['webauthn'], signup: ['email'] };
		expect(schemeUse(server, 'webauthn')).toEqual({ signIn: true, signUp: false });
		expect(schemeUse(server, 'email')).toEqual({ signIn: false, signUp: true });
		expect(offeredSchemes(server)).toEqual(['webauthn', 'email']);
		expect(offeredSchemes(undefined)).toEqual([]);
	});
});

describe('ways back into an account', () => {
	it('nudges a token-only account, and one made with a scheme that only signs up', () => {
		expect(wayBackNudge({ auth: ['webauthn', 'email', 'token'] }, ['token'])).toEqual(['webauthn', 'email']);
		expect(wayBackNudge({ auth: ['webauthn'] }, ['email'])).toEqual(['webauthn']);
		expect(wayBackNudge({ auth: ['webauthn', 'token'] }, ['token', 'webauthn'])).toBeUndefined();
		expect(wayBackNudge({ auth: ['email'] }, ['email'])).toBeUndefined();
		expect(wayBackNudge({ auth: ['external', 'token'] }, ['token'])).toEqual(['external']);
		expect(wayBackNudge({ auth: ['email', 'external'] }, ['external'])).toBeUndefined();
		// `link`: an email link, kept from before links could only be email ones.
		expect(wayBackNudge({ auth: ['webauthn', 'email'] }, ['link'])).toBeUndefined();
		expect(wayBackNudge({ auth: ['webauthn', 'external'] }, ['link'])).toEqual(['webauthn', 'external']);
		expect(wayBackNudge({ auth: ['webauthn'] }, ['link'])).toEqual(['webauthn']);
		// Nothing to suggest, or nothing known.
		expect(wayBackNudge({ auth: ['token'] }, ['token'])).toBeUndefined();
		expect(wayBackNudge({ auth: ['webauthn'] }, undefined)).toBeUndefined();
	});

	it('words a refused addition', () => {
		expect(addError(Object.assign(new Error('denied'), { code: -32001 }))).toMatch(/address may belong to another account/);
		expect(addError(Object.assign(new Error('denied'), { code: -32001 }), 'external')).toMatch(/belong to another account/);
		expect(addError(new Error('Rate limited'))).toBe('Rate limited');
		expect(addError(Object.assign(new Error('denied'), { code: -32001 }), 'link')).toMatch(/for signing in rather than adding/);
		// A code refused off the connection that asked for it says so after the usual words.
		const hint = 'On some servers a code works only in the window that asked for it: use the link in the email, or send a new code.';
		expect(addError(Object.assign(new Error('denied'), { code: -32001, hint }))).toBe(`That code was refused: it may be wrong or expired, or the address may belong to another account. Ask for a new code, or sign in with that address instead. ${hint}`);
	});
});
