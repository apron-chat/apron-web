import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { ChatClient, type ClientSnapshot } from './client';
import { FakeSocket, quiet, SERVER_URL, settle, startClient, afterBackoff } from '$lib/test/client';

/**
 * The session a client keeps (§3.2): its token per server, which it resumes
 * with and replaces when the server rotates it, and the display name it asks
 * for on connect.
 */
const storage = new Map<string, string>();
const TOKEN_KEY = 'apron.session:ws://fake.test/';
let snapshot: ClientSnapshot;

beforeEach(() => {
	vi.useFakeTimers();
	storage.clear();
});

afterEach(() => {
	vi.unstubAllGlobals();
	vi.useRealTimers();
});

function latest(): FakeSocket {
	return FakeSocket.latest();
}

const auths = () => latest().sent.filter((frame) => frame.method === 'auth');

describe('persisted session tokens', () => {
	function authParams(): Record<string, unknown> {
		const auth = latest().sent.find((frame) => frame.method === 'auth');
		if (!auth) throw new Error('client did not authenticate');
		return auth.params as Record<string, unknown>;
	}

	it('stores a token the server can resume with, and only such a token, keyed by server URL, and presents it on the next start', async () => {
		const { client: first } = startClient({ storage, onSnapshot: (next) => (snapshot = next) });
		await latest().greet([], { auth: ['webauthn', 'token', 'guest'], token: 'session-1' });
		expect(authParams()).toEqual(expect.objectContaining({ scheme: 'guest' }));
		expect(storage.get('apron.session:ws://fake.test/')).toBe('session-1');
		// Whose it is, beside it: the history kept for that account is the one restored.
		expect(storage.get('apron.session-user:ws://fake.test/')).toBe(snapshot.you?.user_id);
		expect(snapshot.you?.user_id).toBeTruthy();
		first.stop();

		const { client: second } = startClient({ storage, onSnapshot: (next) => (snapshot = next) });
		await latest().greet([], { auth: ['webauthn', 'token', 'guest'], token: 'session-1' });
		expect(authParams()).toEqual(expect.objectContaining({ scheme: 'token', token: 'session-1' }));
		expect(snapshot.passkeySession).toBe(true);
		second.stop();

		// Another server URL has its own entry.
		const { client: elsewhere } = startClient({ url: 'ws://other.test/', storage });
		latest().open();
		latest().receive({ method: 'server', params: { apron: 11, auth: ['webauthn', 'token', 'guest'], capabilities: [] } });
		expect(authParams()).toEqual(expect.objectContaining({ scheme: 'guest' }));
		elsewhere.stop();

		// A token the server can't resume with (no `token` in `auth`) isn't kept.
		storage.clear();
		startClient({ storage });
		await latest().greet([], { auth: ['webauthn', 'guest'], token: 'session-2' });
		expect(storage.has('apron.session:ws://fake.test/')).toBe(false);
	});

	it('finds a session kept under an address written before addresses were normalized (§1), and keeps it under the address', async () => {
		storage.set('apron.session:WS://Fake.Test:80', 'session-old');
		storage.set('apron.signin:WS://Fake.Test:80', 'email');
		storage.set('apron.session:wss://fake.test/', 'session-tls');
		startClient({ storage, onSnapshot: (next) => (snapshot = next) });
		latest().open();
		latest().receive({ method: 'server', params: { apron: 11, auth: ['token', 'guest'], capabilities: [] } });
		expect(authParams()).toEqual(expect.objectContaining({ scheme: 'token', token: 'session-old' }));
		expect(storage.get(TOKEN_KEY)).toBe('session-old');
		expect(storage.get('apron.signin:ws://fake.test/')).toBe('email');
		expect(storage.has('apron.session:WS://Fake.Test:80')).toBe(false);
		// `wss:` is another server.
		expect(storage.get('apron.session:wss://fake.test/')).toBe('session-tls');
	});

	it('finds a session kept under the address with a fragment, and keeps it under the address without one', async () => {
		storage.set('apron.session:ws://fake.test/#team', 'session-frag');
		storage.set('apron.signin-added:ws://fake.test/#team', 'webauthn');
		startClient({ storage, onSnapshot: (next) => (snapshot = next) });
		latest().open();
		latest().receive({ method: 'server', params: { apron: 11, auth: ['token', 'guest'], capabilities: [] } });
		expect(authParams()).toEqual(expect.objectContaining({ scheme: 'token', token: 'session-frag' }));
		expect(storage.get(TOKEN_KEY)).toBe('session-frag');
		expect(storage.get('apron.signin-added:ws://fake.test/')).toBe('webauthn');
		expect(storage.has('apron.session:ws://fake.test/#team')).toBe(false);
		expect(storage.has('apron.signin-added:ws://fake.test/#team')).toBe(false);
	});

	it('names the account a sign-up invite creates, with that token only', async () => {
		const { client } = startClient({ storage, onSnapshot: (next) => (snapshot = next) });
		await latest().greet([], { auth: ['token', 'guest'] });

		client.useToken('apron_join_secret', ' Ada ');
		vi.advanceTimersByTime(0);
		await latest().greet([], { auth: ['token', 'guest'], token: 'apron_invite_own', you: { user_id: 'ada_1234', name: 'Ada' } });
		expect(authParams()).toEqual(expect.objectContaining({ scheme: 'token', token: 'apron_join_secret', name: 'Ada' }));
		expect(snapshot.you).toEqual({ user_id: 'ada_1234', name: 'Ada' });

		// Resuming with the account's own token asks for no name.
		latest().drop();
		client.retryNow();
		await latest().greet([], { auth: ['token', 'guest'], you: { user_id: 'ada_1234', name: 'Ada' } });
		expect(authParams()).toEqual(expect.objectContaining({ scheme: 'token', token: 'apron_invite_own' }));
		expect(authParams()).not.toHaveProperty('name');
	});

	it('signs in with a pasted token, such as a bot token, and keeps it to resume with', async () => {
		const { client } = startClient({ storage, onSnapshot: (next) => (snapshot = next) });
		await latest().greet([], { auth: ['token', 'guest'] });
		expect(() => client.useToken('  ')).toThrow('Paste a token');

		client.useToken(' apron_bot_secret ');
		vi.advanceTimersByTime(0);
		expect(FakeSocket.instances).toHaveLength(2);
		await latest().greet([], { auth: ['token', 'guest'], you: { user_id: 'bot_foo_1234', name: 'Bot of Foo' } });
		expect(authParams()).toEqual(expect.objectContaining({ scheme: 'token', token: 'apron_bot_secret' }));
		expect(snapshot.you).toEqual({ user_id: 'bot_foo_1234', name: 'Bot of Foo' });
		expect(snapshot.readOnly).toBe(false);
		expect(storage.get('apron.session:ws://fake.test/')).toBe('apron_bot_secret');

		// A refused token is dropped, with the server's error to show.
		client.useToken('apron_bot_revoked');
		vi.advanceTimersByTime(0);
		const socket = latest();
		socket.open();
		socket.receive({ method: 'server', params: { apron: 11, auth: ['token', 'guest'], capabilities: [] } });
		expect(authParams()).toEqual(expect.objectContaining({ scheme: 'token', token: 'apron_bot_revoked' }));
		const auth = socket.sent.find((frame) => frame.method === 'auth')!;
		socket.receive({ id: auth.id, error: { code: -32001, message: 'Invalid bot token' } });
		await settle();
		expect(snapshot.error).toBe('Invalid bot token');
		expect(snapshot.authenticated).toBe(false);
		expect(storage.has('apron.session:ws://fake.test/')).toBe(false);
	});

	it('reads only where you may not write (ext:permissions), whoever you are', async () => {
		const readOnly = { permissions: { write: false } };
		const { client: guest } = startClient({ storage, onSnapshot: (next) => (snapshot = next) });
		await latest().greet(['ext:permissions'], { auth: ['webauthn', 'token', 'guest'], you: { user_id: 'guest_1', name: 'Guest', ext: readOnly } });
		expect(snapshot.readOnly).toBe(true);
		guest.stop();

		// You write where nothing is said, where the server says so, where `permissions` has the wrong type, or where
		// the server sends permissions without advertising `ext:permissions`. The old `guest_posting` means nothing.
		for (const [caps, ext] of [
			[['ext:permissions'], { permissions: { write: true } }], [['ext:permissions'], { permissions: {} }], [['ext:permissions'], undefined],
			[['ext:permissions'], { permissions: ['write'] }], [[], readOnly]
		] as const) {
			storage.clear();
			const { client: open } = startClient({ storage, onSnapshot: (next) => (snapshot = next) });
			await latest().greet([...caps], { you: { user_id: 'guest_1', name: 'Guest', ...(ext ? { ext } : {}) } });
			expect(snapshot.readOnly).toBe(false);
			open.stop();
		}
		storage.clear();
		const { client: settings } = startClient({ storage, onSnapshot: (next) => (snapshot = next) });
		await latest().greet(['ext:settings'], { ext: { settings: { guest_posting: false } } });
		expect(snapshot.readOnly).toBe(false);
		settings.stop();
	});

	it('drops a welcome sent before auth once a stored session signs in', async () => {
		storage.set('apron.session:ws://fake.test/', 'session-4');
		const { client } = startClient({ storage, onSnapshot: (next) => (snapshot = next) });
		latest().open();
		latest().receive({ method: 'server', params: { apron: 11, auth: ['webauthn', 'token', 'guest'], capabilities: ['rooms'] } });
		latest().receive({ method: 'message', params: { from: { user_id: '~private' }, body: { text: 'Guests can read along.' } } });
		const auth = latest().sent.find((frame) => frame.method === 'auth')!;
		latest().receive({ id: auth.id, result: { you: { user_id: 'u_1', name: 'Ada' }, token: 'session-4' } });
		await Promise.resolve();
		await Promise.resolve();
		const listing = latest().sent.find((frame) => frame.method === 'room_list')!;
		latest().receive({ id: listing.id, result: { joined: [{ room_id: 'general', title: 'General' }] } });
		await Promise.resolve();
		expect(snapshot.rooms.find((room) => room.id === 'general')?.notices).toEqual([]);
	});

	it('keeps a session per server across a switch, and resumes it on switching back', async () => {
		const { client } = startClient({ storage, onSnapshot: (next) => (snapshot = next) });
		await latest().greet([], { auth: ['token', 'guest'], token: 'here-1', you: { user_id: 'ada' } });
		const here = { 'apron.session:ws://fake.test/': 'here-1', 'apron.session-user:ws://fake.test/': 'ada', 'apron.signin:ws://fake.test/': 'token' };
		expect(Object.fromEntries(storage)).toEqual(here);

		// To another server: signed in there anew, and this one's session stays where it was, and isn't sent there.
		client.setUrl('ws://other.test/');
		await vi.advanceTimersByTimeAsync(0);
		expect(latest().url).toBe('ws://other.test/');
		expect(snapshot.keptSession).toBeUndefined();
		await latest().greet([], { auth: ['token', 'guest'], token: 'there-1', you: { user_id: 'bob' } });
		expect(authParams()).toEqual(expect.objectContaining({ scheme: 'guest' }));
		expect(authParams()).not.toHaveProperty('token');
		const there = { 'apron.session:ws://other.test/': 'there-1', 'apron.session-user:ws://other.test/': 'bob', 'apron.signin:ws://other.test/': 'token' };
		expect(Object.fromEntries(storage)).toEqual({ ...here, ...there });

		// Back again: its kept session is picked up before the server answers, and resumed with its own token.
		client.setUrl('ws://fake.test/');
		await vi.advanceTimersByTimeAsync(0);
		expect(latest().url).toBe('ws://fake.test/');
		expect(snapshot.keptSession).toBe(true);
		await latest().greet([], { auth: ['token', 'guest'], you: { user_id: 'ada' } });
		expect(authParams()).toEqual(expect.objectContaining({ scheme: 'token', token: 'here-1' }));
		expect(Object.fromEntries(storage)).toEqual({ ...here, ...there });
	});

	it('forgets a stored token the server rejects and on sign-out', async () => {
		storage.set('apron.session:ws://fake.test/', 'stale');
		const { client } = startClient({ storage, onSnapshot: (next) => (snapshot = next) });
		latest().open();
		latest().receive({ method: 'server', params: { apron: 11, auth: ['webauthn', 'token', 'guest'], capabilities: [] } });
		const auth = latest().sent.find((frame) => frame.method === 'auth')!;
		expect(auth.params).toEqual(expect.objectContaining({ scheme: 'token', token: 'stale' }));
		latest().receive({ id: auth.id, error: { code: -32001, message: 'Session expired; sign in with your passkey' } });
		await Promise.resolve();
		await Promise.resolve();
		expect(storage.has('apron.session:ws://fake.test/')).toBe(false);
		expect(snapshot.error).toBe('Session expired; sign in with your passkey');
		expect(snapshot.authenticated).toBe(false);

		storage.set('apron.session:ws://fake.test/', 'fresh');
		const { client: again } = startClient({ storage });
		await latest().greet([], { auth: ['webauthn', 'token', 'guest'], token: 'fresh' });
		expect(storage.has('apron.session-user:ws://fake.test/')).toBe(true);
		await again.signOut();
		expect(storage.has('apron.session:ws://fake.test/')).toBe(false);
		expect(storage.has('apron.session-user:ws://fake.test/')).toBe(false);
		again.stop();
	});

	it('saves a token rotated in reply to a token resume, and presents the latest next time', async () => {
		storage.set(TOKEN_KEY, 'old');
		startClient({ storage, onSnapshot: (next) => (snapshot = next) });
		await latest().greet([], { auth: ['token', 'guest'], token: 'rotated', you: { user_id: 'ada' } });
		expect(auths()[0].params).toMatchObject({ scheme: 'token', token: 'old' });
		expect(storage.get(TOKEN_KEY)).toBe('rotated');
		latest().drop();
		afterBackoff();
		await latest().greet([], { auth: ['token', 'guest'], you: { user_id: 'ada' } });
		expect(auths()[0].params).toMatchObject({ scheme: 'token', token: 'rotated' });
		// A result without a token keeps the saved one.
		expect(storage.get(TOKEN_KEY)).toBe('rotated');
	});

	it('reveals the token it resumes with (`/debug-reveal-token`), the latest once rotated, and none once signed out', async () => {
		storage.set(TOKEN_KEY, 'old');
		const { client } = startClient({ storage });
		expect(client.revealToken()).toBe('old');
		await latest().greet([], { auth: ['token', 'guest'], token: 'rotated', you: { user_id: 'ada' } });
		expect(client.revealToken()).toBe('rotated');
		await client.signOut();
		expect(client.revealToken()).toBeUndefined();
	});
});

describe('display name on connect', () => {
	/** A client that asks for `name` on connect, as the page starts one. `startClient` starts one without. */
	function startNamed(name: string): ChatClient {
		FakeSocket.instances = [];
		vi.stubGlobal('WebSocket', FakeSocket);
		const client = new ChatClient(SERVER_URL, name);
		client.start();
		onTestFinished(() => client.stop());
		return client;
	}

	const renames = (socket: FakeSocket) => socket.sent.filter((frame) => frame.method === 'me').length;

	it('does not resend a name the server denied after a reconnect', async () => {
		const client = startNamed('Dana');
		await latest().greet();
		const first = latest();
		expect(renames(first)).toBe(1);
		first.receive({ id: first.request('me').id, error: { code: -32001, message: 'Only registered users may change their name' } });
		await Promise.resolve();
		first.drop();
		afterBackoff();
		await latest().greet();
		expect(latest()).not.toBe(first);
		expect(renames(latest())).toBe(0);
		// Choosing a new name sends it again; a rejected value (§1.1) isn't resent either.
		client.setDisplayName('Dee');
		expect(renames(latest())).toBe(1);
		const second = latest();
		second.receive({ id: second.request('me').id, error: { code: -32602, message: 'Names are at most 32 characters' } });
		await Promise.resolve();
		second.drop();
		afterBackoff();
		await latest().greet();
		expect(latest()).not.toBe(second);
		expect(renames(latest())).toBe(0);
	});

	it('skips a name the server already has, and asks for the one it kept, so a normalized one is not sent again at each reconnect', async () => {
		startNamed('Guest');
		// greet() authenticates as { user_id: 'guest_1', name: 'Guest' }.
		await latest().greet();
		expect(renames(latest())).toBe(0);
		const client = startNamed('Dana ');
		await latest().greet();
		const first = latest();
		expect(first.request('me').params).toEqual({ name: 'Dana' });
		// The server normalizes the name it keeps (§1.1).
		await first.reply('me', { you: { user_id: 'guest_1', name: 'dana' } });
		first.drop();
		afterBackoff();
		await latest().greet(undefined, { you: { user_id: 'guest_1', name: 'dana' } });
		expect(latest()).not.toBe(first);
		expect(renames(latest())).toBe(0);
		// So does a rename through the profile.
		const profile = client.updateProfile({ name: 'Dee Dee' });
		await latest().reply('me', { you: { user_id: 'guest_1', name: 'Dee' } });
		await profile;
		const second = latest();
		second.drop();
		afterBackoff();
		await latest().greet(undefined, { you: { user_id: 'guest_1', name: 'Dee' } });
		expect(latest()).not.toBe(second);
		expect(renames(latest())).toBe(0);
	});

	it('renames with the me method and adopts the answered identity', async () => {
		const { client, socket } = startClient({ onSnapshot: (next) => (snapshot = next) });
		await socket.greet(['edit', 'rooms', 'reactions'], { room: { room_id: 'general', log_id: '10', title: 'General' } });
		quiet(client.setDisplayName('Ada'));
		expect(socket.request('me').params).toEqual({ name: 'Ada' });
		await socket.reply('me', { you: { user_id: 'guest_1', name: 'Ada!' } });
		expect(snapshot.you).toEqual({ user_id: 'guest_1', name: 'Ada!' });
	});
});
