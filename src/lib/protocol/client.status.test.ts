import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IDLE_RETRY_MS, type ChatClient, type ClientSnapshot } from './client';
import { REQUEST_TIMEOUT_MS } from './client-internals';
import { requestPasskey } from './webauthn';
import { FakeSocket, afterBackoff, settle, startClient, type ClientHarness } from '$lib/test/client';

vi.mock('./webauthn', () => ({ requestPasskey: vi.fn(), signalPasskeyLabel: vi.fn() }));

/**
 * Status (§4.5): idle reports, mutes, your own status, and the statuses and
 * mutes kept across sign-ins. The shared fixtures `status.json` and
 * `sign-in.json` (wire-session.test.ts) cover the wire exchanges; these cover
 * timing, retries and what the snapshot shows meanwhile.
 */
let harness: ClientHarness;
let client: ChatClient;
let socket: FakeSocket;
let snapshot: ClientSnapshot;

beforeEach(() => {
	vi.useFakeTimers();
	harness = startClient({ storage: new Map(), onSnapshot: (next) => (snapshot = next) });
	({ client, socket } = harness);
});

afterEach(() => {
	vi.unstubAllGlobals();
	vi.useRealTimers();
});

const statuses = () => socket.sent.filter((frame) => frame.method === 'status').map((frame) => frame.params as Record<string, unknown>);

async function greet(caps: string[] = ['rooms', 'status'], you: Record<string, unknown> = { user_id: 'guest_1', name: 'Guest' }, auth = ['guest']): Promise<void> {
	socket.open();
	socket.receive({ method: 'server', params: { apron: 11, auth, capabilities: caps } });
	await socket.reply('auth', { you });
	if (caps.includes('rooms')) await socket.reply('room_list', { joined: [{ room_id: 'general', title: 'General' }] });
}

/** The connection drops, and the next one opens a moment later. */
function reconnect(): void {
	socket = harness.reconnect();
}

/** Answers the latest `status` request: `{}` (§4.5), or an error. */
async function answer(error?: Record<string, unknown>): Promise<void> {
	const { id } = socket.request('status');
	socket.receive(error ? { id, error } : { id, result: {} });
	await settle();
}
const tooMany = (seconds: number) => ({ code: -32002, message: 'Too Many Requests', data: { retry_after: seconds } });

describe('idle reports', () => {
	it('sends status as a request with an id, and nothing before the auth result', async () => {
		client.setIdle(true);
		socket.open();
		socket.receive({ method: 'server', params: { apron: 11, auth: ['guest'], capabilities: ['status'] } });
		// Not signed in yet (§3.2): no status, even for a page already idle.
		expect(socket.sent.map((frame) => frame.method)).toEqual(['auth']);
		await socket.reply('auth', { you: { user_id: 'guest_1' } });
		// After the result, an idle page reports it at once.
		const request = socket.request('status');
		expect(request).toEqual({ method: 'status', id: expect.any(String), params: { idle: 0 } });
		expect(socket.sent.map((frame) => frame.method)).toEqual(['auth', 'status']);
	});

	it('reports idle and attended as the page says, at once, and only changes: nothing for a connection that starts attended', async () => {
		await greet();
		client.setIdle(false);
		vi.advanceTimersByTime(60_000);
		expect(statuses()).toEqual([]);
		// A replacing server frame says nothing either.
		socket.receive({ method: 'server', params: { apron: 11, auth: ['guest'], capabilities: ['rooms', 'status'] } });
		expect(statuses()).toEqual([]);
		client.setIdle(true);
		expect(statuses()).toEqual([{ idle: 0 }]);
		await answer();
		client.setIdle(true);
		expect(statuses()).toEqual([{ idle: 0 }]);
		client.setIdle(false);
		expect(statuses()).toEqual([{ idle: 0 }, { idle: false }]);
		await answer();
		client.setIdle(false);
		expect(statuses()).toEqual([{ idle: 0 }, { idle: false }]);
	});

	it('reports how long the page has gone unused as whole seconds', async () => {
		await greet();
		client.setIdle(true, Date.now() - 300_500);
		expect(statuses()).toEqual([{ idle: 300 }]);
		await answer();
		client.setIdle(false);
		await answer();
		// Worked out when it goes: a refused request's retry says the time since then.
		client.setIdle(true, Date.now() - 1_000);
		await answer(tooMany(2));
		vi.advanceTimersByTime(2_000);
		expect(statuses()).toEqual([{ idle: 300 }, { idle: false }, { idle: 1 }, { idle: 3 }]);
	});

	it('stays idle after a message: only idle: false ends it', async () => {
		await greet();
		client.setIdle(true);
		await answer();
		client.sendTyping('general', true);
		client.markRead('general', '1724803200001');
		client.send('general', 'hi').promise.catch(() => undefined);
		expect(statuses()).toEqual([{ idle: 0 }]);
		client.setIdle(false);
		expect(statuses()).toEqual([{ idle: 0 }, { idle: false }]);
		// `activity` never carries attendance.
		expect(socket.sent.filter((frame) => frame.method === 'activity' && 'idle' in (frame.params as object))).toEqual([]);
	});

	it('reports idle at once on a reconnect while idle, and nothing while attended', async () => {
		await greet();
		client.setIdle(true);
		await answer();
		vi.advanceTimersByTime(5_000);
		reconnect();
		await greet();
		// Idle since the page said so, before the reconnect.
		expect(statuses()).toEqual([{ idle: 5 }]);
		await answer();
		// Back, then a reconnect: the new connection starts attended, so it says nothing.
		client.setIdle(false);
		expect(statuses()).toEqual([{ idle: 5 }, { idle: false }]);
		reconnect();
		await greet();
		expect(statuses()).toEqual([]);
	});

	it('sends one idle at a time, and the latest state after the reply', async () => {
		await greet();
		client.setIdle(true);
		// Back and idle again while the first is unanswered: nothing more goes yet.
		client.setIdle(false);
		expect(statuses()).toEqual([{ idle: 0 }]);
		await answer();
		expect(statuses()).toEqual([{ idle: 0 }, { idle: false }]);
		client.setIdle(true);
		client.setIdle(false);
		await answer();
		// What the server has is what the page says: nothing more goes.
		expect(statuses()).toEqual([{ idle: 0 }, { idle: false }]);
	});

	it('resends the current idle state, not the refused one, after retry_after', async () => {
		await greet();
		client.setIdle(true);
		// Back meanwhile: the refused idle is not what goes again.
		client.setIdle(false);
		await answer(tooMany(5));
		expect(statuses()).toEqual([{ idle: 0 }]);
		vi.advanceTimersByTime(4_999);
		expect(statuses()).toEqual([{ idle: 0 }]);
		// Nothing changed on the server (§4.5), and the page is attended, as the connection started: nothing to send.
		vi.advanceTimersByTime(1);
		expect(statuses()).toEqual([{ idle: 0 }]);
		// Refused again while still idle: after the delay, the same state goes with a new id, idle for longer.
		client.setIdle(true);
		const first = socket.request('status').id;
		await answer(tooMany(2));
		vi.advanceTimersByTime(2_000);
		expect(statuses()).toEqual([{ idle: 0 }, { idle: 0 }, { idle: 2 }]);
		expect(socket.request('status').id).not.toBe(first);
		await answer();
		// Attended after a refused idle: false goes again once the delay is over.
		client.setIdle(false);
		await answer(tooMany(1));
		expect(statuses()).toEqual([{ idle: 0 }, { idle: 0 }, { idle: 2 }, { idle: false }]);
		vi.advanceTimersByTime(1_000);
		expect(statuses()).toEqual([{ idle: 0 }, { idle: 0 }, { idle: 2 }, { idle: false }, { idle: false }]);
		await answer();
	});

	it('tries again after another error, backing off, so a page in use is not left idle', async () => {
		await greet();
		client.setIdle(true);
		await answer();
		client.setIdle(false);
		await answer({ code: -32603, message: 'Internal error' });
		expect(statuses()).toEqual([{ idle: 0 }, { idle: false }]);
		vi.advanceTimersByTime(IDLE_RETRY_MS - 1);
		expect(statuses()).toEqual([{ idle: 0 }, { idle: false }]);
		vi.advanceTimersByTime(1);
		expect(statuses()).toEqual([{ idle: 0 }, { idle: false }, { idle: false }]);
		// Failing again doubles the wait.
		await answer({ code: -32603, message: 'Internal error' });
		vi.advanceTimersByTime(IDLE_RETRY_MS * 2 - 1);
		expect(statuses()).toHaveLength(3);
		vi.advanceTimersByTime(1);
		expect(statuses()).toEqual([{ idle: 0 }, { idle: false }, { idle: false }, { idle: false }]);
		await answer();
		// Applied: nothing more goes, and the next failure starts from the first wait.
		vi.advanceTimersByTime(60_000);
		expect(statuses()).toHaveLength(4);
		client.setIdle(true);
		await answer({ code: -32603, message: 'Internal error' });
		vi.advanceTimersByTime(IDLE_RETRY_MS);
		expect(statuses()).toEqual([{ idle: 0 }, { idle: false }, { idle: false }, { idle: false }, { idle: 0 }, { idle: IDLE_RETRY_MS / 1000 }]);
		// Back meanwhile: the current state is what goes.
		client.setIdle(false);
		await answer({ code: -32603, message: 'Internal error' });
		vi.advanceTimersByTime(IDLE_RETRY_MS * 2);
		expect(statuses()).toEqual([{ idle: 0 }, { idle: false }, { idle: false }, { idle: false }, { idle: 0 }, { idle: IDLE_RETRY_MS / 1000 }]);
	});

	it('sends the current idle state after a request that timed out, which the server may have applied', async () => {
		await greet();
		client.setIdle(true);
		expect(statuses()).toEqual([{ idle: 0 }]);
		// No answer: the server may take the connection as idle, or not. Back meanwhile.
		client.setIdle(false);
		await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS);
		expect(statuses()).toEqual([{ idle: 0 }]);
		// After the backoff, attended goes, though the connection started attended.
		vi.advanceTimersByTime(IDLE_RETRY_MS);
		expect(statuses()).toEqual([{ idle: 0 }, { idle: false }]);
		await answer();
		// Answered: the server has it, and nothing more goes.
		client.setIdle(false);
		expect(statuses()).toEqual([{ idle: 0 }, { idle: false }]);
	});

	it('sends no status to a server without the capability, push or not', async () => {
		socket.open();
		socket.receive({ method: 'server', params: { apron: 11, auth: ['guest'], capabilities: ['activity'], push: { webpush: { vapid_key: 'BNcR' } } } });
		await socket.reply('auth', { you: { user_id: 'guest_1' } });
		client.setIdle(true);
		client.setMute(true);
		expect(statuses()).toEqual([]);
		// A replacing server frame with the capability hears the current state.
		socket.receive({ method: 'server', params: { apron: 11, auth: ['guest'], capabilities: ['status'] } });
		expect(statuses()).toEqual([{ idle: 0 }]);
	});
});

describe('mutes', () => {
	/** Signed in to an account that can pause, then the connection goes; the next one isn't open yet. */
	async function signedInThenDropped(): Promise<void> {
		await greet(['rooms', 'status'], { user_id: 'guest_1' }, ['token', 'guest']);
		client.useToken('apron_token');
		vi.advanceTimersByTime(0);
		socket = FakeSocket.latest();
		await greet(['rooms', 'status'], { user_id: 'ada', name: 'Ada' }, ['token', 'guest']);
		socket.drop();
	}
	const mutes = () => statuses().filter((params) => 'mute' in params);

	it('pauses at once while the connection is away, and asks the server at the next sign-in', async () => {
		await signedInThenDropped();
		await client.setMute(3600);
		await client.setMute(true, 'ops');
		// Shown at once, with nothing sent: there is no connection.
		expect(snapshot.mutedUntil).toBe(Date.now() + 3_600_000);
		expect(snapshot.roomMutes).toEqual({ ops: true });
		socket = afterBackoff(socket);
		await greet(['rooms', 'status'], { user_id: 'ada', name: 'Ada' }, ['token', 'guest']);
		expect(mutes()).toEqual([{ mute: 3600 }, { room_id: 'ops', mute: true }]);
		// What the server had in effect, sent after the sign-in, doesn't undo what waits to go.
		socket.receive({ method: 'status', params: { mute: false } });
		socket.receive({ method: 'status', params: { room_id: 'ops', mute: false } });
		expect(snapshot.mutedUntil).toBe(Date.now() + 3_600_000);
		expect(snapshot.roomMutes).toEqual({ ops: true });
		for (const frame of socket.sent.filter((sent) => sent.method === 'status')) socket.receive({ id: frame.id, result: {} });
		await settle();
		// Taken: from here the server's word holds again.
		socket.receive({ method: 'status', params: { room_id: 'ops', mute: false } });
		expect(snapshot.roomMutes).toBeUndefined();
		expect(snapshot.mutedUntil).toBe(Date.now() + 3_600_000);
	});

	it('undoes a pause asked for while away that the server refuses, back to what it said', async () => {
		await signedInThenDropped();
		await client.setMute(true, 'ops');
		expect(snapshot.roomMutes).toEqual({ ops: true });
		socket = afterBackoff(socket);
		await greet(['rooms', 'status'], { user_id: 'ada', name: 'Ada' }, ['token', 'guest']);
		socket.receive({ method: 'status', params: { room_id: 'ops', mute: 60 } });
		expect(snapshot.roomMutes).toEqual({ ops: true });
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
		await answer(tooMany(5));
		expect(warn).toHaveBeenCalled();
		expect(snapshot.roomMutes).toEqual({ ops: Date.now() + 60_000 });
	});

	it('keeps a pause asked for while away through another drop, and drops it for another account', async () => {
		await signedInThenDropped();
		await client.setMute(true);
		socket = afterBackoff(socket);
		socket.open();
		socket.receive({ method: 'server', params: { apron: 11, auth: ['token', 'guest'], capabilities: ['rooms', 'status'] } });
		// Gone again before signing in: still shown, still waiting.
		socket.drop();
		expect(snapshot.mutedUntil).toBe(true);
		socket = afterBackoff(socket);
		await greet(['rooms', 'status'], { user_id: 'bo', name: 'Bo' }, ['token', 'guest']);
		// Signed in as someone else: theirs isn't Ada's, and nothing goes.
		expect(mutes()).toEqual([]);
		expect(snapshot.mutedUntil).toBeUndefined();
	});

	it('says a guest can’t pause, connected or not', async () => {
		await greet();
		await expect(client.setMute(true)).rejects.toThrow('Sign in to pause notifications');
		socket.drop();
		await expect(client.setMute(true)).rejects.toThrow('Sign in to pause notifications');
	});

	it('keeps a room\'s mute from the server\'s status for it (§4.5), joined or not', async () => {
		socket.open();
		socket.receive({ method: 'server', params: { apron: 11, auth: ['guest'], capabilities: ['rooms', 'status'] } });
		await socket.reply('auth', { you: { user_id: 'guest_1' } });
		await socket.reply('room_list', { joined: [{ room_id: 'general', title: 'General' }, { room_id: 'random', title: 'Random' }, { room_id: 'ops', title: 'Ops' }] });
		const muted = () => Object.fromEntries(snapshot.rooms.map((room) => [room.id, room.mutedUntil]));
		socket.receive({ method: 'status', params: { room_id: 'general', mute: true } });
		socket.receive({ method: 'status', params: { room_id: 'random', mute: 60 } });
		// A room not listed here yet keeps its mute for when it is.
		socket.receive({ method: 'status', params: { room_id: 'elsewhere', mute: true } });
		expect(muted()).toEqual({ general: true, random: Date.now() + 60_000, ops: undefined });
		expect(snapshot.roomMutes).toEqual({ general: true, random: Date.now() + 60_000, elsewhere: true });
		// Room records don't carry it: a record without `mute`, or with one, changes nothing.
		socket.receive({ method: 'room_update', params: { updated: [{ room_id: 'general', log_id: '20', title: 'General!' }, { room_id: 'ops', log_id: '21', title: 'Ops', mute: true }] } });
		socket.receive({ method: 'room_update', params: { joined: [{ room_id: 'general', log_id: '24', title: 'General!' }] } });
		expect(muted()).toEqual({ general: true, random: Date.now() + 60_000, ops: undefined });
		// `false` ends it, and so does `0`.
		socket.receive({ method: 'status', params: { room_id: 'random', mute: false } });
		socket.receive({ method: 'status', params: { room_id: 'general', mute: 0 } });
		expect(muted()).toEqual({ general: undefined, random: undefined, ops: undefined });
		expect(snapshot.roomMutes).toEqual({ elsewhere: true });
		// A room's mute leaves the unscoped one alone.
		expect(snapshot.mutedUntil).toBeUndefined();
		// An invalid one is ignored.
		socket.receive({ method: 'status', params: { room_id: 'ops', mute: -1 } });
		socket.receive({ method: 'status', params: { room_id: 'ops', mute: 'soon' } });
		socket.receive({ method: 'status', params: { room_id: 7, mute: true } });
		expect(muted().ops).toBeUndefined();
		expect(snapshot.mutedUntil).toBeUndefined();
		// A room's mute runs out here without a word from the server.
		socket.receive({ method: 'status', params: { room_id: 'ops', mute: 10 } });
		expect(muted().ops).toBe(Date.now() + 10_000);
		const emitted = snapshot;
		vi.advanceTimersByTime(10_000);
		expect(snapshot).not.toBe(emitted);
		expect(muted().ops).toBeUndefined();
	});

	it('pauses notifications with mute, and takes the server\'s status as the word on it (§4.5)', async () => {
		await greet(['rooms', 'status'], { user_id: 'guest_1' }, ['token', 'guest']);
		// A guest can't pause: this sign-in is a guest's.
		client.setMute(true);
		expect(statuses().filter((params) => 'mute' in params)).toEqual([]);
		client.useToken('apron_token');
		vi.advanceTimersByTime(0);
		socket = FakeSocket.latest();
		await greet(['rooms', 'status'], { user_id: 'ada', name: 'Ada' }, ['token', 'guest']);
		// Asking changes nothing until the server sends the change back as a `status`.
		client.setMute(3600);
		expect(statuses().filter((params) => 'mute' in params)).toEqual([{ mute: 3600 }]);
		expect(snapshot.mutedUntil).toBeUndefined();
		socket.receive({ method: 'status', params: { mute: 3600 } });
		expect(snapshot.mutedUntil).toBe(Date.now() + 3_600_000);
		// Resuming sends `false`.
		client.setMute(false);
		expect(statuses().filter((params) => 'mute' in params)).toEqual([{ mute: 3600 }, { mute: false }]);
		expect(snapshot.mutedUntil).toBe(Date.now() + 3_600_000);
		socket.receive({ method: 'status', params: { mute: false } });
		expect(snapshot.mutedUntil).toBeUndefined();
		// One room's mute names it.
		client.setMute(true, 'ops');
		expect(statuses().filter((params) => 'mute' in params).at(-1)).toEqual({ room_id: 'ops', mute: true });
		// Another of your connections paused: the server sends it here too, and this one takes it as its own.
		socket.receive({ method: 'status', params: { mute: true } });
		expect(snapshot.mutedUntil).toBe(true);
		// `you` says nothing about mutes (§4.5): a `mute` in it is ignored.
		socket.receive({ method: 'user', params: { you: { user_id: 'ada', mute: 0 } } });
		socket.receive({ method: 'user', params: { you: { user_id: 'ada', status: 'online' } } });
		expect(snapshot.mutedUntil).toBe(true);
		// `0` ends it, as `false` does; an invalid `mute` leaves it.
		socket.receive({ method: 'status', params: { mute: 'soon' } });
		socket.receive({ method: 'status', params: { mute: -5 } });
		expect(snapshot.mutedUntil).toBe(true);
		socket.receive({ method: 'status', params: { mute: 0 } });
		expect(snapshot.mutedUntil).toBeUndefined();
		// A pause runs out here without a word from the server.
		socket.receive({ method: 'status', params: { mute: 60 } });
		expect(snapshot.mutedUntil).toBe(Date.now() + 60_000);
		vi.advanceTimersByTime(60_000);
		expect(snapshot.mutedUntil).toBeUndefined();
	});

	it('sends mute as a request: the echo sets it before the {} result, and an error changes nothing (§4.5)', async () => {
		await greet(['rooms', 'status'], { user_id: 'guest_1' }, ['token', 'guest']);
		// A guest can't pause: nothing is sent, and the ask is refused.
		await expect(client.setMute(true)).rejects.toThrow();
		client.useToken('apron_token');
		vi.advanceTimersByTime(0);
		socket = FakeSocket.latest();
		await greet(['rooms', 'status'], { user_id: 'ada', name: 'Ada' }, ['token', 'guest']);
		let settled: string | undefined;
		const paused = client.setMute(3600).then(() => (settled = 'ok'), (cause: Error) => (settled = cause.message));
		const request = socket.request('status');
		expect(request).toEqual({ method: 'status', id: expect.any(String), params: { mute: 3600 } });
		// The sender's own connection gets the echo too, before the result (§1, §4.5): that sets it.
		socket.receive({ method: 'status', params: { mute: 3600 } });
		const until = Date.now() + 3_600_000;
		expect(snapshot.mutedUntil).toBe(until);
		expect(settled).toBeUndefined();
		socket.receive({ id: request.id, result: {} });
		await paused;
		expect(settled).toBe('ok');
		expect(snapshot.mutedUntil).toBe(until);
		// Refused: the pause stands as it was, and the ask rejects with the server's word.
		const resumed = client.setMute(false);
		const refused = socket.request('status');
		expect(refused.params).toEqual({ mute: false });
		expect(refused.id).not.toBe(request.id);
		socket.receive({ id: refused.id, error: { code: -32002, message: 'Too Many Requests', data: { retry_after: 5 } } });
		await expect(resumed).rejects.toThrow(/5s/);
		expect(snapshot.mutedUntil).toBe(until);
		// A mute refused with retry_after isn't sent again on its own.
		vi.advanceTimersByTime(5_000);
		expect(statuses().filter((params) => 'mute' in params)).toEqual([{ mute: 3600 }, { mute: false }]);
		const invalid = client.setMute(60);
		socket.receive({ id: socket.request('status').id, error: { code: -32602, message: 'Mute must be at most a day' } });
		await expect(invalid).rejects.toThrow('Mute must be at most a day');
		expect(snapshot.mutedUntil).toBe(until);
	});

	it('takes a mute the server shortened or ignored from its status, never the one asked for', async () => {
		await greet(['rooms', 'status'], { user_id: 'guest_1' }, ['token', 'guest']);
		client.useToken('apron_token');
		vi.advanceTimersByTime(0);
		socket = FakeSocket.latest();
		await greet(['rooms', 'status'], { user_id: 'ada', name: 'Ada' }, ['token', 'guest']);
		// Shortened: the server sends the 600 seconds it kept of the 3600 asked for.
		client.setMute(3600);
		expect(snapshot.mutedUntil).toBeUndefined();
		socket.receive({ method: 'status', params: { mute: 600 } });
		expect(snapshot.mutedUntil).toBe(Date.now() + 600_000);
		vi.advanceTimersByTime(600_000);
		expect(snapshot.mutedUntil).toBeUndefined();
		// A server without timed mutes takes seconds as `true` (§4.5), and says so.
		client.setMute(60);
		socket.receive({ method: 'status', params: { mute: true } });
		expect(snapshot.mutedUntil).toBe(true);
		socket.receive({ method: 'status', params: { mute: false } });
		// No answer at all (the frame was lost, or the server applied nothing): still no pause.
		client.setMute(60);
		vi.advanceTimersByTime(1_000);
		expect(snapshot.mutedUntil).toBeUndefined();
	});
});

describe('your own status', () => {
	it('sets your status with me, and shows what the server kept (§4.5)', async () => {
		await greet(['rooms', 'status'], { user_id: 'ada', name: 'Ada', status: 'online' });
		const asked = client.setStatus('dnd');
		const request = socket.request('me');
		expect(request.params).toEqual({ status: 'dnd' });
		await socket.reply('me', { you: { user_id: 'ada', status: 'dnd' } });
		expect((await asked).status).toBe('dnd');
		expect(snapshot.you?.status).toBe('dnd');
		expect(snapshot.users.ada.status).toBe('dnd');
		// A server without invisible sets "" (none) instead: `you` shows the result.
		const invisible = client.setStatus('invisible');
		await socket.reply('me', { you: { user_id: 'ada', status: '' } });
		expect((await invisible).status).toBe('');
		expect(snapshot.you?.status).toBe('');
		// Setting none sends "".
		client.setStatus('').catch(() => undefined);
		expect(socket.sent.filter((frame) => frame.method === 'me').map((frame) => frame.params)).toEqual([{ status: 'dnd' }, { status: 'invisible' }, { status: '' }]);
	});

	it('keeps your chosen status when others\' view of you says otherwise', async () => {
		await greet(['rooms', 'status'], { user_id: 'ada', name: 'Ada', status: 'invisible' });
		// Others see you offline while you are invisible (§4.5); that view never replaces your choice.
		socket.receive({ method: 'user', params: { new: { user_id: 'ada', name: 'Ada', status: 'offline' } } });
		socket.receive({ method: 'room_update', params: { joined: [{ room_id: 'ops', title: 'Ops', members: [{ user_id: 'ada', status: 'offline' }, { user_id: 'bo', status: 'idle' }] }] } });
		expect(snapshot.you?.status).toBe('invisible');
		expect(snapshot.users.ada.status).toBe('invisible');
		expect(snapshot.users.bo.status).toBe('idle');
		// A `you` changes it.
		socket.receive({ method: 'user', params: { you: { user_id: 'ada', status: 'online' } } });
		expect(snapshot.users.ada.status).toBe('online');
	});

	it('sets no status without the capability', async () => {
		await greet(['rooms'], { user_id: 'ada', name: 'Ada' });
		await expect(client.setStatus('dnd')).rejects.toThrow();
		expect(socket.sent.filter((frame) => frame.method === 'me')).toEqual([]);
	});
});

/** `server.status` (§3.1, §4.5): the optional statuses the server accepts. */
describe('server.status', () => {
	it('takes the server as it is: status, its sign-ins and member changes all apply, and the strings server.status lists', async () => {
		socket.open();
		socket.receive({ method: 'server', params: { apron: 11, auth: ['guest'], capabilities: ['rooms', 'status'], status: ['dnd'] } });
		expect(snapshot.server?.apron).toBe(11);
		expect(snapshot.server?.status).toEqual(['dnd']);
		await socket.reply('auth', { you: { user_id: 'ada', status: 'online' } });
		expect(snapshot.authenticated).toBe(true);
		expect(snapshot.memberChangesUnsupported).toBeUndefined();
		client.setStatus('dnd').catch(() => undefined);
		expect(socket.request('me').params).toEqual({ status: 'dnd' });
		// It takes the strings listed, and a replacing frame without it leaves none.
		socket.receive({ method: 'server', params: { apron: 11, auth: ['guest'], capabilities: ['status'], status: ['dnd', 'invisible', 7] } });
		expect(snapshot.server?.status).toEqual(['dnd', 'invisible']);
		socket.receive({ method: 'server', params: { apron: 11, auth: ['guest'], capabilities: ['status'] } });
		expect(snapshot.server && Object.hasOwn(snapshot.server, 'status')).toBe(false);
		socket.receive({ method: 'server', params: { apron: 11, auth: ['guest'], capabilities: ['status'], status: 'dnd' } });
		expect(snapshot.server && Object.hasOwn(snapshot.server, 'status')).toBe(false);
	});
});

/**
 * Kept statuses across sign-ins (§4.5): dropped at each one, however short
 * the reconnect, and taken again from what the server sends, `room_list` and
 * `room_update` included. Resuming as the same user, the dropped ones still
 * show until the joined listing arrives, so nothing greys out meanwhile.
 */
describe('kept statuses and sign-ins', () => {
	function hello(): void {
		socket.open();
		socket.receive({ method: 'server', params: { apron: 11, auth: ['guest'], capabilities: ['rooms', 'status'] } });
	}

	async function listed(you: Record<string, unknown>, members: Record<string, unknown>[]): Promise<void> {
		hello();
		await socket.reply('auth', { you });
		await socket.reply('room_list', { joined: [{ room_id: 'general', title: 'General', members }] });
	}

	const statusOf = (userId: string) => snapshot.users[userId]?.status;
	const seen = [{ user_id: 'ada', status: 'online' }, { user_id: 'bo', status: 'idle' }, { user_id: 'cy', status: 'dnd' }];

	it('keeps them through a lost connection, and drops them at the next sign-in; resuming, they still show until the joined listing, then those not sent again have no status', async () => {
		await listed({ user_id: 'ada', status: 'online' }, seen);
		reconnect();
		expect([statusOf('ada'), statusOf('bo'), statusOf('cy')]).toEqual(['online', 'idle', 'dnd']);
		hello();
		await socket.reply('auth', { you: { user_id: 'ada', status: 'dnd' } });
		// Your own comes from the auth's `you`; the others' from before still show, said to be only held.
		expect(statusOf('ada')).toBe('dnd');
		expect([statusOf('bo'), statusOf('cy')]).toEqual(['idle', 'dnd']);
		expect(snapshot.heldStatuses).toEqual(['bo', 'cy']);
		// Every one from before stays on hand until the listing, for a list that changes over once.
		expect(snapshot.statusesBeforeResume).toEqual({ bo: 'idle', cy: 'dnd' });
		// After the result the server sends connected users' statuses again (§4.5), which show at once.
		socket.receive({ method: 'user', params: { new: { user_id: 'bo', status: 'online' } } });
		expect([statusOf('bo'), statusOf('cy')]).toEqual(['online', 'dnd']);
		expect(snapshot.heldStatuses).toEqual(['cy']);
		expect(snapshot.statusesBeforeResume).toEqual({ bo: 'idle', cy: 'dnd' });
		// Once the listing is in, a status the server didn't send again is no longer known: not offline.
		await socket.reply('room_list', { joined: [{ room_id: 'general', title: 'General', members: [{ user_id: 'ada' }, { user_id: 'bo' }, { user_id: 'cy' }] }] });
		expect(statusOf('bo')).toBe('online');
		expect(snapshot.users.cy).toEqual({ user_id: 'cy' });
		expect(snapshot.heldStatuses).toBeUndefined();
		expect(snapshot.statusesBeforeResume).toBeUndefined();
	});

	it('settles them at the resume\u2019s sign-in where no joined listing will come (no capability rooms)', async () => {
		await listed({ user_id: 'ada', status: 'online' }, seen);
		reconnect();
		socket.open();
		socket.receive({ method: 'server', params: { apron: 11, auth: ['guest'], capabilities: ['status'] } });
		await socket.reply('auth', { you: { user_id: 'ada' } });
		expect(snapshot.statusesBeforeResume).toBeUndefined();
		expect(snapshot.heldStatuses).toBeUndefined();
		// What arrives now stands, for the member list too.
		socket.receive({ method: 'user', params: { new: { user_id: 'bo', status: 'offline' } } });
		expect(statusOf('bo')).toBe('offline');
	});

	it('drops them at once at a sign-in as someone else after a lost connection', async () => {
		await listed({ user_id: 'ada', status: 'online' }, seen);
		reconnect();
		hello();
		await socket.reply('auth', { you: { user_id: 'eve' } });
		expect([statusOf('bo'), statusOf('cy')]).toEqual([undefined, undefined]);
	});

	it('keeps offline and no status through a resume that sends nothing of them, which is what that silence means', async () => {
		await listed({ user_id: 'ada', status: 'online' }, [{ user_id: 'bo', status: 'offline' }, { user_id: 'cy', status: '' }, { user_id: 'di', status: 'online' }]);
		reconnect();
		hello();
		await socket.reply('auth', { you: { user_id: 'ada' } });
		// A resume's listing may hold only rooms that changed (§4.2.1): here, none.
		await socket.reply('room_list', { joined: [] });
		expect([statusOf('bo'), statusOf('cy'), statusOf('di')]).toEqual(['offline', '', undefined]);
	});

	it('holds them again when the connection drops before the resume\'s listing', async () => {
		await listed({ user_id: 'ada', status: 'online' }, seen);
		reconnect();
		hello();
		await socket.reply('auth', { you: { user_id: 'ada' } });
		reconnect();
		expect([statusOf('bo'), statusOf('cy')]).toEqual(['idle', 'dnd']);
		hello();
		await socket.reply('auth', { you: { user_id: 'ada' } });
		expect([statusOf('bo'), statusOf('cy')]).toEqual(['idle', 'dnd']);
	});

	it('applies the statuses room_list and room_update carry, offline and none included', async () => {
		await listed({ user_id: 'ada', status: 'online' }, [
			{ user_id: 'ada', status: 'online' }, { user_id: 'bo', status: 'offline' }, { user_id: 'cy', status: '' }, { user_id: 'di', status: 'idle' }
		]);
		expect([statusOf('bo'), statusOf('cy'), statusOf('di')]).toEqual(['offline', '', 'idle']);
		socket.receive({ method: 'room_update', params: { joined: [{ room_id: 'ops', title: 'Ops', members: [{ user_id: 'bo', status: 'online' }, { user_id: 'di', status: 'offline' }] }], users: [{ user_id: 'cy', status: 'dnd' }] } });
		expect([statusOf('bo'), statusOf('cy'), statusOf('di')]).toEqual(['online', 'dnd', 'offline']);
		// A reconnect's listing brings them back after the sign-in drops them; until it does, the ones from before show.
		reconnect();
		hello();
		await socket.reply('auth', { you: { user_id: 'ada' } });
		expect([statusOf('bo'), statusOf('cy'), statusOf('di')]).toEqual(['online', 'dnd', 'offline']);
		await socket.reply('room_list', { joined: [{ room_id: 'general', title: 'General', members: [{ user_id: 'bo', status: 'offline' }, { user_id: 'cy', status: '' }] }] });
		expect([statusOf('bo'), statusOf('cy'), statusOf('di')]).toEqual(['offline', '', 'offline']);
	});
});

/**
 * `seen` (§4.5.2): when someone's shown status last became `offline`. It
 * merges like any field, so a kept one stays through their coming back
 * online (it shows only while they show `offline`: `shownSeen`); a sign-in
 * drops it with the status; and it is never kept for you.
 */
describe('seen', () => {
	function hello(): void {
		socket.open();
		socket.receive({ method: 'server', params: { apron: 11, auth: ['guest'], capabilities: ['rooms', 'status'], status: ['dnd', 'invisible'] } });
	}

	async function listed(you: Record<string, unknown>, users: Record<string, unknown>[]): Promise<void> {
		hello();
		await socket.reply('auth', { you });
		await socket.reply('room_list', { joined: [{ room_id: 'general', title: 'General', members: users.map(({ user_id }) => ({ user_id })) }], users });
	}

	const user = (userId: string) => snapshot.users[userId];

	it('keeps it from a complete listing object, a new one with each change to offline, and the kept one through a change back online', async () => {
		await listed({ user_id: 'ada', status: 'online' }, [{ user_id: 'bo', name: 'Bo', status: 'offline', seen: '1724803600000' }, { user_id: 'cy', status: 'online' }]);
		expect(user('bo')).toEqual({ user_id: 'bo', name: 'Bo', status: 'offline', seen: '1724803600000' });
		socket.receive({ method: 'user', params: { new: { user_id: 'cy', status: 'offline', seen: '1724803700000' } } });
		expect(user('cy')).toEqual({ user_id: 'cy', status: 'offline', seen: '1724803700000' });
		// Back online: the notification has no `seen`, so the kept one stays (one-level merge), though it no longer shows.
		socket.receive({ method: 'user', params: { new: { user_id: 'cy', status: 'online' } } });
		expect(user('cy')).toEqual({ user_id: 'cy', status: 'online', seen: '1724803700000' });
		// A rename while offline leaves both.
		socket.receive({ method: 'user', params: { new: { user_id: 'bo', name: 'Bob' } } });
		expect(user('bo')).toEqual({ user_id: 'bo', name: 'Bob', status: 'offline', seen: '1724803600000' });
		// The next change to offline brings a new one.
		socket.receive({ method: 'user', params: { new: { user_id: 'cy', status: 'offline', seen: '1724803900000' } } });
		expect(user('cy').seen).toBe('1724803900000');
		// A complete object without it (a listing of someone now online) replaces the kept object, `seen` and all.
		socket.receive({ method: 'room_update', params: { joined: [{ room_id: 'ops', title: 'Ops' }], users: [{ user_id: 'cy', status: 'idle' }] } });
		expect(user('cy')).toEqual({ user_id: 'cy', status: 'idle' });
	});

	it('never keeps it for you: not from a listing, a notification or a room\'s members that show you offline, nor from you', async () => {
		await listed({ user_id: 'ada', name: 'Ada', status: 'invisible' }, [{ user_id: 'ada', name: 'Ada', status: 'offline', seen: '1724803600000' }, { user_id: 'bo', status: 'online' }]);
		expect(user('ada')).toEqual({ user_id: 'ada', name: 'Ada', status: 'invisible' });
		socket.receive({ method: 'user', params: { new: { user_id: 'ada', status: 'offline', seen: '1724803700000' } } });
		socket.receive({ method: 'room_update', params: { joined: [{ room_id: 'ops', title: 'Ops', members: [{ user_id: 'ada', status: 'offline', seen: '1724803800000' }] }] } });
		// `you` never carries it (§4.5.2); one that did is not taken either.
		socket.receive({ method: 'user', params: { you: { user_id: 'ada', seen: '1724803900000' } } });
		expect(user('ada')).toEqual({ user_id: 'ada', name: 'Ada', status: 'invisible' });
		expect(snapshot.you).toEqual({ user_id: 'ada', name: 'Ada', status: 'invisible' });
	});

	it('drops it with the status at a sign-in; resuming, it still shows with the held offline until the listing, which says what it is now', async () => {
		await listed({ user_id: 'ada', status: 'online' }, [
			{ user_id: 'bo', status: 'offline', seen: '1724803600000' }, { user_id: 'cy', status: 'offline', seen: '1724803700000' }, { user_id: 'di', status: 'online' }
		]);
		socket.receive({ method: 'user', params: { new: { user_id: 'di', status: 'offline', seen: '1724803800000' } } });
		socket.receive({ method: 'user', params: { new: { user_id: 'di', status: 'online' } } });
		reconnect();
		hello();
		await socket.reply('auth', { you: { user_id: 'ada' } });
		// Held until the joined listing: each offline with its seen. Di's kept seen, with an online, went with the sign-in.
		expect([user('bo'), user('cy'), user('di')]).toEqual([
			{ user_id: 'bo', status: 'offline', seen: '1724803600000' }, { user_id: 'cy', status: 'offline', seen: '1724803700000' }, { user_id: 'di', status: 'online' }
		]);
		expect(snapshot.heldStatuses).toEqual(['bo', 'cy', 'di']);
		// Cy comes back online meanwhile: no seen, since a sign-in dropped the kept one.
		socket.receive({ method: 'user', params: { new: { user_id: 'cy', status: 'online' } } });
		expect(user('cy')).toEqual({ user_id: 'cy', status: 'online' });
		// The listing names Bo with a new seen; Di isn't listed, nor sent again, so Di's status is unknown.
		await socket.reply('room_list', { joined: [{ room_id: 'general', title: 'General', members: [{ user_id: 'bo' }] }], users: [{ user_id: 'bo', status: 'offline', seen: '1724803650000' }] });
		expect([user('bo'), user('cy'), user('di')]).toEqual([
			{ user_id: 'bo', status: 'offline', seen: '1724803650000' }, { user_id: 'cy', status: 'online' }, { user_id: 'di' }
		]);
		expect(snapshot.heldStatuses).toBeUndefined();
	});

	it('keeps a held offline through a resume whose listing says nothing of them, but not its seen, which nothing confirmed', async () => {
		await listed({ user_id: 'ada', status: 'online' }, [{ user_id: 'bo', status: 'offline', seen: '1724803600000' }]);
		reconnect();
		hello();
		await socket.reply('auth', { you: { user_id: 'ada' } });
		await socket.reply('room_list', { joined: [] });
		expect(user('bo')).toEqual({ user_id: 'bo', status: 'offline' });
		expect(snapshot.heldStatuses).toBeUndefined();
	});

	it('shows no stale seen for someone who came back and went again while this page was away, until an object sets it again', async () => {
		socket.open();
		const server = { method: 'server', params: { apron: 11, auth: ['guest', 'token'], capabilities: ['history', 'rooms', 'status'] } };
		socket.receive(server);
		await socket.reply('auth', { you: { user_id: 'ada', status: 'online' }, token: 'secret' });
		const general = { room_id: 'general', log_id: '10', title: 'General', latest_log_id: '12', history_log_id: '10', members: [{ user_id: 'ada' }, { user_id: 'bo' }] };
		await socket.reply('room_list', { joined: [general], users: [{ user_id: 'bo', status: 'offline', seen: '1724803600000' }] });
		const said = (id: string) => ({ message_id: id, log_id: id, room_id: 'general', from: { user_id: 'ada' }, body: { text: id } });
		await socket.reply('history', { messages: [said('11'), said('12')], more: false, latest_log_id: '12', history_log_id: '10' });
		reconnect();
		socket.open();
		socket.receive(server);
		await socket.reply('auth', { you: { user_id: 'ada' } });
		// A listing of only what changed since general's checkpoint (§4.2.1).
		expect(socket.request('room_list').params).toMatchObject({ filter: 'joined', latest_log_id: '12' });
		// Held meanwhile, as it was.
		expect(user('bo')).toEqual({ user_id: 'bo', status: 'offline', seen: '1724803600000' });
		// Bo came back and went again meanwhile, with a new seen: the sign-in sends no offline (§4.5.4), and a change
		// of status isn't logged, so general's log hasn't moved and the listing leaves it (and Bo) out.
		await socket.reply('room_list', { joined: [], left: [], users: [] });
		expect(user('bo')).toEqual({ user_id: 'bo', status: 'offline' });
		// The next object that carries it sets it again.
		socket.receive({ method: 'room_update', params: { joined: [{ room_id: 'ops', title: 'Ops', members: [{ user_id: 'ada' }, { user_id: 'bo' }] }], users: [{ user_id: 'bo', status: 'offline', seen: '1724900000000' }] } });
		expect(user('bo')).toEqual({ user_id: 'bo', status: 'offline', seen: '1724900000000' });
	});

	it('drops it at once at a sign-in as someone else', async () => {
		await listed({ user_id: 'ada', status: 'online' }, [{ user_id: 'bo', status: 'offline', seen: '1724803600000' }]);
		reconnect();
		hello();
		await socket.reply('auth', { you: { user_id: 'eve' } });
		expect(user('bo')).toEqual({ user_id: 'bo' });
	});

	/**
	 * The local floor: when this client received someone's change of shown
	 * status to `offline`, from one it kept for them that showed, which
	 * `shownSeen` puts under a coarse `seen`.
	 */
	describe('when this page saw them go offline', () => {
		const NOW = 1724803600000;
		beforeEach(() => vi.setSystemTime(NOW));

		it('records the receipt time of each change to offline, from a user notification, a listing or a room\'s members, over an older seen', async () => {
			await listed({ user_id: 'ada', status: 'online' }, [{ user_id: 'bo', status: 'online' }, { user_id: 'cy', status: 'idle' }, { user_id: 'di', status: 'dnd' }, { user_id: 'ed', status: 'offline', seen: '1724800000000' }]);
			// Learnt offline from a listing, not seen happening: nothing.
			expect(snapshot.sawOffline).toBeUndefined();
			vi.setSystemTime(NOW + 1000);
			// A server that records seen coarsely sends an older one than now.
			socket.receive({ method: 'user', params: { new: { user_id: 'bo', status: 'offline', seen: '1724803000000' } } });
			expect(snapshot.sawOffline).toEqual({ bo: NOW + 1000 });
			expect(user('bo')).toEqual({ user_id: 'bo', status: 'offline', seen: '1724803000000' });
			vi.setSystemTime(NOW + 2000);
			socket.receive({ method: 'room_update', params: { joined: [{ room_id: 'ops', title: 'Ops', members: [{ user_id: 'cy', status: 'offline' }] }], users: [{ user_id: 'di', status: 'offline', seen: '1724803500000' }] } });
			expect(snapshot.sawOffline).toEqual({ bo: NOW + 1000, cy: NOW + 2000, di: NOW + 2000 });
			// Offline again, or still: no new one.
			vi.setSystemTime(NOW + 3000);
			socket.receive({ method: 'user', params: { new: { user_id: 'bo', status: 'offline', seen: '1724803100000' } } });
			socket.receive({ method: 'user', params: { new: { user_id: 'ed', status: 'offline' } } });
			expect(snapshot.sawOffline).toEqual({ bo: NOW + 1000, cy: NOW + 2000, di: NOW + 2000 });
			// Back online it stays (shownSeen shows nothing then), and the next change to offline replaces it.
			socket.receive({ method: 'user', params: { new: { user_id: 'bo', status: 'online' } } });
			expect(snapshot.sawOffline?.bo).toBe(NOW + 1000);
			vi.setSystemTime(NOW + 4000);
			socket.receive({ method: 'user', params: { new: { user_id: 'bo', status: 'offline', seen: '1724803100000' } } });
			expect(snapshot.sawOffline?.bo).toBe(NOW + 4000);
		});

		it('records nothing from no status, or none known, to offline', async () => {
			await listed({ user_id: 'ada', status: 'online' }, [{ user_id: 'bo', status: '' }, { user_id: 'cy' }]);
			socket.receive({ method: 'user', params: { new: { user_id: 'bo', status: 'offline' } } });
			socket.receive({ method: 'user', params: { new: { user_id: 'cy', status: 'offline' } } });
			socket.receive({ method: 'user', params: { new: { user_id: 'di', status: 'offline' } } });
			expect(snapshot.sawOffline).toBeUndefined();
		});

		it('never records it for you: not from others\' view of you, nor from your own status', async () => {
			await listed({ user_id: 'ada', name: 'Ada', status: 'online' }, [{ user_id: 'ada', status: 'online' }]);
			const asked = client.setStatus('invisible');
			await socket.reply('me', { you: { user_id: 'ada', status: 'invisible' } });
			await asked;
			socket.receive({ method: 'user', params: { new: { user_id: 'ada', status: 'offline', seen: '1724803000000' } } });
			socket.receive({ method: 'room_update', params: { joined: [{ room_id: 'ops', title: 'Ops', members: [{ user_id: 'ada', status: 'offline' }] }], users: [{ user_id: 'ada', status: 'offline' }] } });
			expect(snapshot.sawOffline).toBeUndefined();
		});

		it('keeps them through a resume as the same user, records nothing from a held status, and drops one whose listing says nothing of them', async () => {
			await listed({ user_id: 'ada', status: 'online' }, [{ user_id: 'bo', status: 'online' }, { user_id: 'cy', status: 'online' }, { user_id: 'di', status: 'online' }]);
			socket.receive({ method: 'user', params: { new: { user_id: 'bo', status: 'offline' } } });
			socket.receive({ method: 'user', params: { new: { user_id: 'cy', status: 'offline' } } });
			expect(snapshot.sawOffline).toEqual({ bo: NOW, cy: NOW });
			reconnect();
			vi.setSystemTime(NOW + 60_000);
			hello();
			await socket.reply('auth', { you: { user_id: 'ada' } });
			expect(snapshot.sawOffline).toEqual({ bo: NOW, cy: NOW });
			// Di, held online, said offline now: they may have gone any time while this page was away. Not seen happening.
			socket.receive({ method: 'user', params: { new: { user_id: 'di', status: 'offline', seen: '1724803000000' } } });
			// The listing says what Bo is now; Cy isn't in it, so as with a held seen, Cy's is no longer known.
			await socket.reply('room_list', { joined: [{ room_id: 'general', title: 'General', members: [{ user_id: 'bo' }] }], users: [{ user_id: 'bo', status: 'offline', seen: '1724803000000' }] });
			expect(snapshot.sawOffline).toEqual({ bo: NOW });
			expect([user('bo'), user('cy')]).toEqual([{ user_id: 'bo', status: 'offline', seen: '1724803000000' }, { user_id: 'cy', status: 'offline' }]);
		});

		it('drops them all at a sign-in as someone else', async () => {
			await listed({ user_id: 'ada', status: 'online' }, [{ user_id: 'bo', status: 'online' }]);
			socket.receive({ method: 'user', params: { new: { user_id: 'bo', status: 'offline' } } });
			expect(snapshot.sawOffline).toEqual({ bo: NOW });
			reconnect();
			hello();
			await socket.reply('auth', { you: { user_id: 'eve' } });
			expect(snapshot.sawOffline).toBeUndefined();
		});

		it('follows a user_id change to the identity that replaced it', async () => {
			await listed({ user_id: 'ada', status: 'online' }, [{ user_id: 'guest_7', status: 'online' }]);
			socket.receive({ method: 'user', params: { new: { user_id: 'guest_7', status: 'offline' } } });
			socket.receive({ method: 'user', params: { old: { user_id: 'guest_7' }, new: { user_id: 'bo', status: 'offline' } } });
			expect(snapshot.sawOffline).toEqual({ bo: NOW });
		});
	});
});

/**
 * Mutes across `auth` (§3.2, §4.5): a sign-in drops the kept mutes and
 * statuses and applies the ones the server sends after its result; an
 * `auth` that adds a passkey or an address to the signed-in connection is no
 * sign-in, and the mutes stand.
 */
describe('mutes, statuses and sign-ins', () => {
	const roomMute = (id: string) => snapshot.rooms.find((room) => room.id === id)?.mutedUntil;

	beforeEach(() => {
		vi.mocked(requestPasskey).mockReset();
		vi.mocked(requestPasskey).mockResolvedValue({ id: 'credential' });
	});

	/** Signed in as `you` (a registered session with `token`), with a global mute and one on `general`. */
	async function signedInMuted(auth: string[], you: Record<string, unknown>, token?: string): Promise<FakeSocket> {
		const socket = FakeSocket.latest();
		await socket.greet(['status'], { auth, you, room: { room_id: 'general', title: 'General' }, ...(token ? { token } : {}) });
		socket.receive({ method: 'status', params: { mute: true } });
		socket.receive({ method: 'status', params: { room_id: 'general', mute: true } });
		expect([snapshot.mutedUntil, roomMute('general')]).toEqual([true, true]);
		return socket;
	}

	async function passkey(socket: FakeSocket, action: 'register' | 'login', you: string): Promise<void> {
		const done = client.usePasskey(action);
		await vi.advanceTimersByTimeAsync(0);
		await socket.reply('auth', { challenge_id: 'c1', public_key: { challenge: 'x' } });
		await vi.advanceTimersByTimeAsync(0);
		await socket.reply('auth', { you: { user_id: you } });
		await done;
	}

	it('keeps them when a signed-in account adds a passkey', async () => {
		const socket = await signedInMuted(['webauthn', 'token', 'guest'], { user_id: 'ada' }, 'st_ada');
		await passkey(socket, 'register', 'ada');
		expect([snapshot.mutedUntil, roomMute('general')]).toEqual([true, true]);
	});

	it('keeps them when a guest adds a passkey to its signed-in connection', async () => {
		const socket = await signedInMuted(['webauthn', 'guest'], { user_id: 'guest_1' });
		await passkey(socket, 'register', 'guest_1');
		expect(snapshot.passkeySession).toBe(true);
		expect([snapshot.mutedUntil, roomMute('general')]).toEqual([true, true]);
	});

	it('keeps them when a signed-in account adds an address', async () => {
		const socket = await signedInMuted(['email', 'token', 'guest'], { user_id: 'ada' }, 'st_ada');
		const asked = client.requestEmailCodeToAdd('ada@example.com');
		await socket.reply('auth', {});
		await asked;
		const added = client.addWithCode('1');
		await vi.advanceTimersByTimeAsync(0);
		socket.receive({ id: socket.request('auth').id, result: {} });
		await added;
		expect([snapshot.mutedUntil, roomMute('general')]).toEqual([true, true]);
	});

	it('drops the kept mutes at a passkey sign-in on a signed-in connection, and applies the status frames after its result', async () => {
		const socket = await signedInMuted(['webauthn', 'guest'], { user_id: 'guest_1' });
		await passkey(socket, 'login', 'ada');
		// At the result: no mutes kept.
		expect([snapshot.mutedUntil, roomMute('general')]).toEqual([undefined, undefined]);
		// Each status after it applies as it arrives.
		socket.receive({ method: 'status', params: { room_id: 'general', mute: 600 } });
		expect([snapshot.mutedUntil, roomMute('general')]).toEqual([undefined, Date.now() + 600_000]);
		socket.receive({ method: 'status', params: { mute: 60 } });
		expect(snapshot.mutedUntil).toBe(Date.now() + 60_000);
	});

	it('drops other users\' kept statuses at a sign-in as another user on the connection', async () => {
		const socket = await signedInMuted(['webauthn', 'guest'], { user_id: 'guest_1' });
		socket.receive({ method: 'user', params: { new: { user_id: 'bo', status: 'idle' } } });
		await passkey(socket, 'login', 'ada');
		expect(snapshot.users.bo.status).toBeUndefined();
	});

	it('keeps the mutes and statuses on a repeat auth as the user the connection is signed in as: no sign-in', async () => {
		const socket = await signedInMuted(['webauthn', 'token', 'guest'], { user_id: 'ada' }, 'st_ada');
		socket.receive({ method: 'user', params: { new: { user_id: 'bo', status: 'idle' } } });
		await passkey(socket, 'login', 'ada');
		// The server sends no mutes after it (§4.5): nothing is reset.
		expect([snapshot.mutedUntil, roomMute('general')]).toEqual([true, true]);
		expect(snapshot.users.bo.status).toBe('idle');
	});
});
