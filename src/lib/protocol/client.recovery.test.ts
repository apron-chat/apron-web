import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UNSUPPORTED, type ChatClient, type ClientSnapshot } from './client';
import { FakeSocket, settle, startClient, afterBackoff } from '$lib/test/client';
import { bounds } from '$lib/test/client-history';
import type { JsonObject } from './types';

/**
 * History and recovery (§4.3): per room, a checkpoint and a fixed head, live
 * records buffered meanwhile; resumes behind `auth` after a reconnect; threads
 * loaded on demand, newest page first. The shared fixtures
 * `history-boundaries.json`, `history-live-boundary.json`,
 * `history-recovery-failure.json`, `reconnect-history.json`,
 * `room-list-delta.json` and `thread-recovery.json` (wire-session.test.ts)
 * cover the paging arithmetic; these cover what the snapshot shows meanwhile.
 */
let client: ChatClient;
let socket: FakeSocket;
let snapshot: ClientSnapshot;

beforeEach(() => {
	vi.useFakeTimers();
	({ client, socket } = startClient({ onSnapshot: (next) => (snapshot = next) }));
});

afterEach(() => {
	vi.unstubAllGlobals();
	vi.useRealTimers();
});

function latest(): FakeSocket {
	return FakeSocket.latest();
}

const alice = { user_id: 'alice', name: 'Alice' };

function message(id: string, fields: Record<string, unknown> = {}, log = id): Record<string, unknown> {
	return { message_id: id, log_id: log, room_id: 'general', from: alice, body: { text: `m${id}` }, ...fields };
}

const room = (id: string) => snapshot.rooms.find((entry) => entry.id === id)!;

describe('history added by a replacing server frame', () => {
	it('recovers each room shown, as if it had been there at sign-in', async () => {
		await socket.greet(['rooms'], { room: { room_id: 'general', log_id: '10', title: 'General', latest_log_id: '12', history_log_id: '10' } });
		socket.receive({ method: 'message', params: message('13') });
		expect(socket.sent.some((frame) => frame.method === 'history')).toBe(false);
		socket.receive({ method: 'server', params: { apron: 11, auth: ['guest'], capabilities: ['rooms', 'history'] } });
		expect(socket.request('history').params).toEqual({ room_id: 'general', before: '13', limit: 50 });
		await socket.reply('history', { messages: [message('11'), message('12'), message('13')], more: false, latest_log_id: '13', history_log_id: '10' });
		expect(room('general')).toMatchObject({ recovering: false, loaded: true });
		expect(room('general').timeline.order).toEqual(['11', '12', '13']);
	});
});

describe('history per room', () => {
	beforeEach(async () => {
		await socket.greet(['history', 'rooms'], { room: { room_id: 'general', log_id: '10', title: 'General', latest_log_id: '12', history_log_id: '10' } });
	});

	it('holds the published timeline until the recovery completes', async () => {
		// No checkpoint yet: only the newest page, up to the head (§4.3.5).
		expect(socket.request('history').params).toEqual({ room_id: 'general', before: '12', limit: 50 });
		socket.receive({ method: 'message', params: message('13') });
		expect(room('general')).toMatchObject({ recovering: true, loaded: false });
		expect(room('general').timeline.order).toEqual([]);
		// Operations already see the live record.
		expect(client.message('13')?.log_id).toBe('13');
		await socket.reply('history', { rooms: [{ room_id: 'general', log_id: '10', title: 'General' }], messages: [message('11'), message('12')], more: false, latest_log_id: '13', history_log_id: '10' });
		expect(room('general')).toMatchObject({ recovering: false, loaded: true });
		expect(room('general').timeline.order).toEqual(['11', '12', '13']);
	});

	it('loads a thread room only when asked, as its own room', async () => {
		await socket.reply('history', { messages: [], more: false, latest_log_id: '12', history_log_id: '10' });
		socket.receive({ method: 'room_update', params: { joined: [{ room_id: '20', log_id: '20', parent_room_id: 'general', title: 'Side', latest_log_id: '22', history_log_id: '20' }] } });
		expect(socket.sent.filter((frame) => frame.method === 'history')).toHaveLength(1);
		expect(room('20')).toMatchObject({ parentRoomId: 'general', loaded: false, loading: false });
		const loaded = client.loadRoom('20');
		// The newest page first; older pages load on demand.
		expect(bounds(socket.request('history').params)).toEqual({ room_id: '20', before: '22' });
		expect(room('20').loading).toBe(true);
		await socket.reply('history', { messages: [message('21', { room_id: '20' }), message('22', { room_id: '20' })], more: false, latest_log_id: '22', history_log_id: '20' });
		await loaded;
		expect(room('20')).toMatchObject({ loaded: true, loading: false });
		expect(room('20').timeline.order).toEqual(['21', '22']);
		expect(room('general').timeline.order).toEqual([]);
	});

	it('opens a thread on its newest page and loads older pages backward to the floor', async () => {
		await socket.reply('history', { messages: [], more: false, latest_log_id: '12', history_log_id: '10' });
		socket.receive({ method: 'room_update', params: { joined: [{ room_id: '20', log_id: '20', parent_room_id: 'general', title: 'Side', latest_log_id: '40', history_log_id: '20' }] } });
		const loaded = client.loadRoom('20');
		await socket.reply('history', { messages: [message('38', { room_id: '20' }), message('40', { room_id: '20' })], first_log_id: '38', last_log_id: '40', more: true, latest_log_id: '40', history_log_id: '20' });
		await loaded;
		expect(room('20')).toMatchObject({ loaded: true, olderAvailable: true });
		expect(room('20').timeline.order).toEqual(['38', '40']);

		const older = client.loadOlder('20');
		expect(room('20').loadingOlder).toBe(true);
		// A second call while one is in flight sends nothing more.
		void client.loadOlder('20');
		expect(socket.sent.filter((frame) => frame.method === 'history' && (frame.params as { room_id: string }).room_id === '20')).toHaveLength(2);
		expect(bounds(socket.request('history').params)).toEqual({ room_id: '20', before: '37' });
		expect(socket.request('history').params).toMatchObject({ limit: 50 });
		await socket.reply('history', { messages: [message('25', { room_id: '20' }), message('30', { room_id: '20' })], first_log_id: '25', last_log_id: '30', more: true, latest_log_id: '40', history_log_id: '20' });
		await older;
		expect(room('20').timeline.order).toEqual(['25', '30', '38', '40']);
		// Where the oldest page starts: older records are before it.
		expect(room('20')).toMatchObject({ olderAvailable: true, olderBefore: '25' });
		expect(room('20').loadingOlder).toBeUndefined();

		// As large a page as asked for: one looking for a message far back.
		const oldest = client.loadOlder('20', 200);
		expect(bounds(socket.request('history').params)).toEqual({ room_id: '20', before: '24' });
		expect(socket.request('history').params).toMatchObject({ limit: 200 });
		await socket.reply('history', { rooms: [{ room_id: '20', log_id: '20', parent_room_id: 'general', title: 'Side' }], messages: [message('21', { room_id: '20' })], first_log_id: '20', last_log_id: '21', more: false, latest_log_id: '40', history_log_id: '20' });
		await oldest;
		expect(room('20').timeline.order).toEqual(['21', '25', '30', '38', '40']);
		expect(room('20').olderAvailable).toBeUndefined();
		expect(room('20').olderBefore).toBeUndefined();
	});

	it('pages on from the device below the floor, once the server’s is loaded, as it is', async () => {
		await socket.reply('history', { messages: [], more: false, latest_log_id: '12', history_log_id: '10' });
		socket.receive({ method: 'room_update', params: { joined: [{ room_id: '20', log_id: '20', parent_room_id: 'general', title: 'Side', latest_log_id: '40', history_log_id: '30' }] } });
		const loaded = client.loadRoom('20');
		await socket.reply('history', { messages: [message('35', { room_id: '20' }), message('40', { room_id: '20' })], first_log_id: '30', last_log_id: '40', more: false, latest_log_id: '40', history_log_id: '30' });
		await loaded;
		expect(room('20').olderAvailable).toBeUndefined();
		// This device keeps it from 21, below the server's floor of 30.
		const asked: string[] = [];
		client.olderPagesFrom(async (_room, before) => {
			asked.push(before);
			const id = before === '29' ? '25' : '21';
			return { messages: [message(id, { room_id: '20' }) as JsonObject], first_log_id: id, last_log_id: id, more: id === '25', latest_log_id: '40', history_log_id: '21' };
		});
		client.keptBelow('20', '21');
		expect(room('20')).toMatchObject({ olderAvailable: true, olderBefore: '30' });
		expect(room('20').localLoaded).toBeUndefined();
		const sent = socket.sent.length;
		await client.loadOlder('20');
		// Installed below the floor, from the device alone.
		expect(room('20').timeline.order).toEqual(['25', '35', '40']);
		expect(room('20')).toMatchObject({ olderAvailable: true, olderBefore: '25', localLoaded: true });
		await client.loadOlder('20');
		expect(room('20').timeline.order).toEqual(['21', '25', '35', '40']);
		expect(room('20').olderAvailable).toBeUndefined();
		expect(asked).toEqual(['29', '24']);
		expect(socket.sent.length).toBe(sent);
		// The floor rises: what was loaded below it goes, and pages from the device again.
		socket.receive({ method: 'room_update', params: { joined: [{ room_id: '20', log_id: '20', parent_room_id: 'general', title: 'Side', latest_log_id: '40', history_log_id: '38' }] } });
		expect(room('20').timeline.order).toEqual(['40']);
		expect(room('20')).toMatchObject({ olderAvailable: true, olderBefore: '38' });
		expect(room('20').localLoaded).toBeUndefined();
		// Told it keeps from further down than it has (a start rounded down, or pruned since): once the device has nothing
		// more, what is loaded is where its history ends, and stays what only it has.
		client.olderPagesFrom(async (_room, before) => (before === '37' ? { messages: [message('36', { room_id: '20' }) as JsonObject], first_log_id: '36', last_log_id: '36', more: true, latest_log_id: '40', history_log_id: '21' } : undefined));
		await client.loadOlder('20');
		expect(room('20')).toMatchObject({ olderAvailable: true, localLoaded: true });
		await client.loadOlder('20');
		expect(room('20').olderAvailable).toBeUndefined();
		expect(room('20').localLoaded).toBe(true);
		expect(room('20').timeline.order).toEqual(['36', '40']);
	});

	it('has nothing older once retention passes the oldest loaded page, or when the newest page reaches the start', async () => {
		await socket.reply('history', { messages: [], more: false, latest_log_id: '12', history_log_id: '10' });
		socket.receive({ method: 'room_update', params: { joined: [{ room_id: '20', log_id: '20', parent_room_id: 'general', title: 'Side', latest_log_id: '40', history_log_id: '20' }] } });
		const loaded = client.loadRoom('20');
		await socket.reply('history', { messages: [message('38', { room_id: '20' })], first_log_id: '38', last_log_id: '38', more: true, latest_log_id: '40', history_log_id: '20' });
		await loaded;
		expect(room('20').olderAvailable).toBe(true);
		socket.receive({ method: 'room_update', params: { joined: [{ room_id: '20', log_id: '20', parent_room_id: 'general', title: 'Side', latest_log_id: '40', history_log_id: '39' }] } });
		expect(room('20').olderAvailable).toBeUndefined();
		// Nor where the newest page reaches the start.
		socket.receive({ method: 'room_update', params: { joined: [{ room_id: '50', log_id: '50', parent_room_id: 'general', title: 'Short', latest_log_id: '52', history_log_id: '50' }] } });
		const short = client.loadRoom('50');
		await socket.reply('history', { messages: [message('51', { room_id: '50' })], first_log_id: '50', last_log_id: '52', more: false, latest_log_id: '52', history_log_id: '50' });
		await short;
		expect(room('50').olderAvailable).toBeUndefined();
		await client.loadOlder('50');
		expect(socket.sent.filter((frame) => frame.method === 'history' && (frame.params as { room_id: string }).room_id === '50')).toHaveLength(1);
	});

	it('installs an embedded reply_to snapshot below its room bound', async () => {
		socket.receive({ method: 'message', params: message('20', { reply_to: { message_id: '5', log_id: '5', room_id: 'general', from: alice, body: { text: 'old' } } }) });
		expect(client.message('5')?.body).toEqual({ text: 'old' });
		await socket.reply('history', { messages: [message('11', { reply_to: { message_id: '6', log_id: '6', room_id: 'general', from: alice, body: { text: 'older' } } })], more: false, latest_log_id: '20', history_log_id: '10' });
		expect(client.message('5')?.body).toEqual({ text: 'old' });
		expect(client.message('6')?.body).toEqual({ text: 'older' });
	});

	it('opens a room on its newest page, loads older pages backward on demand, and resumes forward from there', async () => {
		await socket.reply('history', { messages: [message('11')], more: false, latest_log_id: '12', history_log_id: '10' });
		socket.receive({ method: 'room_update', params: { joined: [{ room_id: 'ops', log_id: '30', title: 'Ops', latest_log_id: '90', history_log_id: '30' }] } });
		const ops = (id: string) => message(id, { room_id: 'ops' });
		expect(bounds(socket.request('history').params)).toEqual({ room_id: 'ops', before: '90' });
		// Live records meanwhile are kept, as in any recovery.
		socket.receive({ method: 'message', params: ops('91') });
		await socket.reply('history', { messages: [ops('80'), ops('90')], first_log_id: '80', last_log_id: '90', more: true, latest_log_id: '91', history_log_id: '30' });
		expect(room('ops')).toMatchObject({ recovering: false, loaded: true, olderAvailable: true });
		expect(room('ops').timeline.order).toEqual(['80', '90', '91']);
		// One request opened it, however long its log.
		expect(socket.sent.filter((frame) => frame.method === 'history' && (frame.params as { room_id: string }).room_id === 'ops')).toHaveLength(1);
		const older = client.loadOlder('ops');
		expect(bounds(socket.request('history').params)).toEqual({ room_id: 'ops', before: '79' });
		await socket.reply('history', { rooms: [{ room_id: 'ops', log_id: '30', title: 'Ops' }], messages: [ops('40')], first_log_id: '30', last_log_id: '40', more: false, latest_log_id: '91', history_log_id: '30' });
		await older;
		expect(room('ops').timeline.order).toEqual(['40', '80', '90', '91']);
		expect(room('ops').olderAvailable).toBeUndefined();
		// Its checkpoint is the newest it has, the live 91 included: a newer head resumes forward from there.
		socket.receive({ method: 'room_update', params: { updated: [{ room_id: 'ops', log_id: '30', title: 'Ops', latest_log_id: '93', history_log_id: '30' }] } });
		expect(bounds(socket.request('history').params)).toEqual({ room_id: 'ops', after: '92', before: '93' });
	});

	it('opens a room with no lower bound known on its newest page too, and skips one whose history is all gone', async () => {
		await socket.reply('history', { messages: [], more: false, latest_log_id: '12', history_log_id: '10' });
		socket.receive({ method: 'room_update', params: { joined: [{ room_id: 'nobound', log_id: '30', latest_log_id: '40' }] } });
		expect(bounds(socket.request('history').params)).toEqual({ room_id: 'nobound', before: '40' });
		const sent = socket.sent.length;
		socket.receive({ method: 'room_update', params: { joined: [{ room_id: 'gone', log_id: '30', latest_log_id: '40', history_log_id: null }] } });
		expect(room('gone')).toMatchObject({ recovering: false, loaded: true });
		expect(socket.sent.slice(sent).filter((frame) => frame.method === 'history')).toEqual([]);
	});

	it('keeps the newest page it asked for when retention moves meanwhile, without what fell below the bound', async () => {
		socket.receive({ method: 'room_update', params: { updated: [{ room_id: 'general', log_id: '10', title: 'General', latest_log_id: '12', history_log_id: '11' }] } });
		expect(socket.sent.filter((frame) => frame.method === 'history')).toHaveLength(1);
		await socket.reply('history', { messages: [message('10'), message('11'), message('12')], first_log_id: '10', last_log_id: '12', more: false, latest_log_id: '12', history_log_id: '11' });
		expect(room('general')).toMatchObject({ recovering: false, loaded: true });
		expect(room('general').timeline.order).toEqual(['11', '12']);
	});

	it('retries a failed top-level recovery through loadRoom', async () => {
		socket.receive({ id: socket.request('history').id, error: { code: -32603, message: 'Busy' } });
		await settle();
		expect(room('general').recoveryError).toBe('Busy');
		const retried = client.loadRoom('general');
		expect(bounds(socket.request('history').params)).toEqual({ room_id: 'general', before: '12' });
		await socket.reply('history', { messages: [message('11')], more: false, latest_log_id: '12', history_log_id: '10' });
		await retried;
		expect(room('general').recoveryError).toBeUndefined();
		expect(room('general').timeline.order).toEqual(['11']);
	});

	it('waits out a refused page\'s retry_after, sending no history meanwhile, then recovers on its own', async () => {
		socket.receive({ id: socket.request('history').id, error: { code: -32002, message: 'Too Many Requests', data: { retry_after: 20 } } });
		await settle();
		const now = Date.now();
		expect(room('general')).toMatchObject({ recovering: false, limited: true, recoveryError: 'Too Many Requests. Try again in 20s.' });
		expect(snapshot.limits).toEqual({ history: { until: now + 20_000 } });
		// A request's limit is not the connection's: reconnecting is not held back.
		expect(snapshot.retryAfterMs).toBeUndefined();
		// Nor is it any other method's: sending goes.
		client.send('general', 'hi').promise.catch(() => undefined);
		expect(socket.sent.filter((frame) => frame.method === 'message')).toHaveLength(1);
		// The wait is shared: loading again, or another room's recovery, sends nothing until it is over.
		const retried = client.loadRoom('general');
		socket.receive({ method: 'room_update', params: { joined: [{ room_id: 'ops', log_id: '30', title: 'Ops', latest_log_id: '31', history_log_id: '30' }] } });
		expect(room('ops')).toMatchObject({ recovering: true, limited: true });
		await vi.advanceTimersByTimeAsync(19_000);
		expect(socket.sent.filter((frame) => frame.method === 'history')).toHaveLength(1);
		expect(room('general')).toMatchObject({ recovering: true, limited: true });
		await vi.advanceTimersByTimeAsync(1_000);
		// Then they go one at a time, the open room's first.
		const sent = () => socket.sent.filter((frame) => frame.method === 'history').map((frame) => bounds(frame.params));
		expect(sent()).toEqual([{ room_id: 'general', before: '12' }, { room_id: 'general', before: '12' }]);
		expect(snapshot.limits).toBeUndefined();
		expect(room('general').limited).toBeUndefined();
		await socket.reply('history', { messages: [message('11')], more: false, latest_log_id: '12', history_log_id: '10' });
		await retried;
		expect(sent().at(-1)).toEqual({ room_id: 'ops', before: '31' });
		expect(room('general')).toMatchObject({ recovering: false, loaded: true });
		expect(room('general').recoveryError).toBeUndefined();
		expect(room('general').timeline.order).toEqual(['11']);
	});

	it('loads a thread refused for the history wait once the wait is over, without failing', async () => {
		await socket.reply('history', { messages: [], more: false, latest_log_id: '12', history_log_id: '10' });
		socket.receive({ method: 'room_update', params: { joined: [{ room_id: '20', log_id: '20', parent_room_id: 'general', title: 'Side', latest_log_id: '22', history_log_id: '20' }] } });
		let settled = false;
		const loaded = client.loadRoom('20').then(() => (settled = true));
		socket.receive({ id: socket.request('history').id, error: { code: -32002, message: 'Too Many Requests', data: { retry_after: 5 } } });
		await settle();
		expect(room('20')).toMatchObject({ loading: true, limited: true, loaded: false });
		expect(room('20').recoveryError).toBeUndefined();
		await vi.advanceTimersByTimeAsync(5_000);
		expect(bounds(socket.request('history').params)).toEqual({ room_id: '20', before: '22' });
		expect(settled).toBe(false);
		await socket.reply('history', { messages: [message('21', { room_id: '20' })], more: false, latest_log_id: '22', history_log_id: '20' });
		await loaded;
		expect(room('20')).toMatchObject({ loading: false, loaded: true });
		expect(room('20').limited).toBeUndefined();
	});

	it('sends the next history request only once the server answers one taken back', async () => {
		const general = socket.request('history');
		socket.receive({ method: 'room_update', params: { joined: [{ room_id: 'ops', log_id: '30', title: 'Ops', latest_log_id: '31', history_log_id: '30' }] } });
		// Left while its page is out: the page is for nothing, but the server is still working on it.
		socket.receive({ method: 'room_update', params: { left: [{ room_id: 'general' }] } });
		await settle();
		const history = () => socket.sent.filter((frame) => frame.method === 'history').map((frame) => bounds(frame.params));
		expect(history()).toEqual([{ room_id: 'general', before: '12' }]);
		socket.receive({ id: general.id, result: { messages: [message('11')], more: false, latest_log_id: '12', history_log_id: '10' } });
		await settle();
		expect(history()).toEqual([{ room_id: 'general', before: '12' }, { room_id: 'ops', before: '31' }]);
		expect(snapshot.limits).toBeUndefined();
	});

	it('sends the next history request after one that timed out once its late answer comes', async () => {
		const general = socket.request('history');
		socket.receive({ method: 'room_update', params: { joined: [{ room_id: 'ops', log_id: '30', title: 'Ops', latest_log_id: '31', history_log_id: '30' }] } });
		await vi.advanceTimersByTimeAsync(20_000);
		expect(room('general').recoveryError).toBe('history request timed out');
		const history = () => socket.sent.filter((frame) => frame.method === 'history').map((frame) => bounds(frame.params));
		expect(history()).toEqual([{ room_id: 'general', before: '12' }]);
		socket.receive({ id: general.id, result: { more: false, latest_log_id: '12', history_log_id: '10' } });
		await settle();
		expect(history()).toEqual([{ room_id: 'general', before: '12' }, { room_id: 'ops', before: '31' }]);
	});

	it('drops an older page held for a wait when its room is rebuilt, so it goes first once the wait is over', async () => {
		await socket.reply('history', { messages: [message('11'), message('12')], first_log_id: '11', last_log_id: '12', more: true, latest_log_id: '12', history_log_id: '10' });
		expect(room('general').olderAvailable).toBe(true);
		socket.receive({ method: 'room_update', params: { joined: [{ room_id: 'ops', log_id: '30', title: 'Ops', latest_log_id: '31', history_log_id: '30' }] } });
		socket.receive({ id: socket.request('history').id, error: { code: -32002, message: 'Too Many Requests', data: { retry_after: 20 } } });
		await settle();
		const older = client.loadOlder('general').catch((cause: Error) => cause.message);
		// Retention passes the checkpoint: rebuilt, so the page before what it had is for nothing.
		socket.receive({ method: 'room_update', params: { updated: [{ room_id: 'general', log_id: '10', title: 'General', latest_log_id: '20', history_log_id: '15' }] } });
		expect(await older).toBe('History recovery superseded');
		await vi.advanceTimersByTimeAsync(20_000);
		const history = () => socket.sent.filter((frame) => frame.method === 'history').map((frame) => bounds(frame.params));
		expect(history().slice(2)).toEqual([{ room_id: 'general', before: '20' }]);
	});

	it('sends a thread\'s page again after a refusal whose wait is already over', async () => {
		await socket.reply('history', { messages: [], more: false, latest_log_id: '12', history_log_id: '10' });
		socket.receive({ method: 'room_update', params: { joined: [{ room_id: '20', log_id: '20', parent_room_id: 'general', title: 'Side', latest_log_id: '22', history_log_id: '20' }] } });
		const loaded = client.loadRoom('20');
		socket.receive({ id: socket.request('history').id, error: { code: -32002, message: 'Too Many Requests', data: { retry_after: 0 } } });
		await vi.advanceTimersByTimeAsync(0);
		expect(room('20').recoveryError).toBeUndefined();
		expect(socket.sent.filter((frame) => frame.method === 'history' && (frame.params as { room_id: string }).room_id === '20')).toHaveLength(2);
		await socket.reply('history', { messages: [message('21', { room_id: '20' })], more: false, latest_log_id: '22', history_log_id: '20' });
		await loaded;
		expect(room('20')).toMatchObject({ loading: false, loaded: true });
	});

	it('goes on from where a recovery refused for the history wait stopped, keeping what it had, once the wait is over', async () => {
		await socket.reply('history', { messages: [message('11'), message('12')], first_log_id: '11', last_log_id: '12', more: true, latest_log_id: '12', history_log_id: '10' });
		socket.receive({ method: 'room_update', params: { updated: [{ room_id: 'general', log_id: '10', title: 'General', latest_log_id: '20', history_log_id: '10' }] } });
		expect(bounds(socket.request('history').params)).toEqual({ room_id: 'general', after: '13', before: '20' });
		await socket.reply('history', { messages: [message('13'), message('15')], first_log_id: '13', last_log_id: '15', more: true, latest_log_id: '20', history_log_id: '10' });
		expect(bounds(socket.request('history').params)).toEqual({ room_id: 'general', after: '16', before: '20' });
		socket.receive({ id: socket.request('history').id, error: { code: -32002, message: 'Too Many Requests', data: { retry_after: 20 } } });
		await settle();
		// Live meanwhile: what arrives while the rest waits stays.
		socket.receive({ method: 'message', params: message('21') });
		await vi.advanceTimersByTimeAsync(20_000);
		expect(bounds(socket.request('history').params)).toEqual({ room_id: 'general', after: '16', before: '21' });
		await socket.reply('history', { messages: [message('18')], first_log_id: '16', last_log_id: '21', more: false, latest_log_id: '21', history_log_id: '10' });
		expect(room('general')).toMatchObject({ recovering: false, loaded: true, olderAvailable: true });
		expect(room('general').timeline.order).toEqual(['11', '12', '13', '15', '18', '21']);
	});

	it('keeps what a room recovered while a history wait holds its next page, and resumes from there', async () => {
		await socket.reply('history', { messages: [message('11'), message('12')], more: false, latest_log_id: '12', history_log_id: '10' });
		socket.receive({ method: 'room_update', params: { updated: [{ room_id: 'general', log_id: '10', title: 'General', latest_log_id: '14', history_log_id: '10' }] } });
		socket.receive({ id: socket.request('history').id, error: { code: -32002, message: 'Too Many Requests', data: { retry_after: 3_600 } } });
		await settle();
		// A wait isn't a failure (history-recovery-failure.json, rate-limited): the next room frame resumes, not rebuilds.
		socket.receive({ method: 'room_update', params: { updated: [{ room_id: 'general', log_id: '10', title: 'General', latest_log_id: '15', history_log_id: '10' }] } });
		socket.receive({ method: 'message', params: message('16') });
		expect(room('general')).toMatchObject({ recovering: true, limited: true });
		expect(room('general').timeline.order).toEqual(['11', '12']);
		await vi.advanceTimersByTimeAsync(3_600_000);
		expect(bounds(socket.request('history').params)).toEqual({ room_id: 'general', after: '13', before: '15' });
		await socket.reply('history', { messages: [message('14'), message('15')], first_log_id: '14', last_log_id: '15', more: false, latest_log_id: '16', history_log_id: '10' });
		// What it had stays, with what the resume found and what arrived live meanwhile.
		expect(room('general').timeline.order).toEqual(['11', '12', '14', '15', '16']);
		expect(room('general').recovering).toBe(false);
	});

	it('leaves a recovery that failed for another reason to loadRoom', async () => {
		socket.receive({ id: socket.request('history').id, error: { code: -32603, message: 'Internal error' } });
		await settle();
		expect(room('general').recoveryError).toBe('Internal error');
		await vi.advanceTimersByTimeAsync(120_000);
		expect(socket.sent.filter((frame) => frame.method === 'history')).toHaveLength(1);
	});
});

describe('a room shown for its messages (no cap rooms)', () => {
	it('recovers a room shown for its messages up to the first one on each connection', async () => {
		await socket.greet(['history'], { rooms: false });
		socket.receive({ method: 'message', params: { message_id: '20', log_id: '20', room_id: 'lobby', from: { user_id: 'bob' }, body: { text: 'live' } } });
		expect(bounds(socket.request('history').params)).toEqual({ room_id: 'lobby', before: '20' });
		await socket.reply('history', { messages: [{ message_id: '15', log_id: '15', room_id: 'lobby', from: { user_id: 'bob' }, body: { text: 'old' } }], more: false, latest_log_id: '20', history_log_id: '1' });
		expect(snapshot.rooms[0].timeline.order).toEqual(['15', '20']);
		socket.receive({ method: 'message', params: { message_id: '21', log_id: '21', room_id: 'lobby', from: { user_id: 'bob' }, body: { text: 'next' } } });
		expect(socket.sent.filter((frame) => frame.method === 'history')).toHaveLength(1);
	});
});

describe('after a reconnect', () => {
	const general = { room_id: 'general', log_id: '10', title: 'General', latest_log_id: '12', history_log_id: '10' };
	const entry = (id: string) => ({ message_id: id, log_id: id, room_id: 'general', from: { user_id: 'guest_1' }, body: { text: id } });

	it('never marks a first load, or a reconnect that history fully recovers', async () => {
		await latest().greet(['history', 'rooms'], { room: general });
		expect(snapshot.showReconnectDivider).toBe(false);
		await latest().reply('history', { messages: [entry('11'), entry('12')], more: false, latest_log_id: '12', history_log_id: '10' });
		expect(snapshot.rooms[0].recovering).toBe(false);
		expect(snapshot.showReconnectDivider).toBe(false);
		// A thread's first load is not a reconnect either.
		latest().receive({ method: 'room_update', params: { joined: [{ room_id: '20', log_id: '20', parent_room_id: 'general', title: 'Side', latest_log_id: '21', history_log_id: '20' }] } });
		const load = client.loadRoom('20');
		await latest().reply('history', { messages: [{ ...entry('21'), room_id: '20' }], more: false, latest_log_id: '21', history_log_id: '20' });
		await load;
		expect(snapshot.showReconnectDivider).toBe(false);

		latest().drop();
		// Nor while it's away: recovery will fill the gap, so there's none to mark meanwhile.
		expect(snapshot.showReconnectDivider).toBe(false);
		afterBackoff();
		await latest().greet(['history', 'rooms'], { room: general });
		// The kept room resumed right behind auth, from its checkpoint; one empty page settles it.
		expect(latest().sent.filter((frame) => frame.method === 'history').map((frame) => bounds(frame.params))).toEqual([{ room_id: 'general', after: '13' }]);
		await latest().reply('history', { more: false, latest_log_id: '12', history_log_id: '10' });
		expect(snapshot.rooms.find((candidate) => candidate.id === 'general')?.timeline.order).toEqual(['11', '12']);
		expect(snapshot.rooms.find((candidate) => candidate.id === 'general')?.recovering).toBe(false);
		expect(snapshot.authenticated).toBe(true);
		expect(snapshot.showReconnectDivider).toBe(false);
	});

	describe('the room the page waits to show again', () => {
		const record = (id: string, base: number, latest = base + 1) => ({ room_id: id, log_id: String(base), title: id, latest_log_id: String(latest), history_log_id: String(base) });
		const page = (id: string, log: string) => ({ messages: [{ message_id: `${id}-${log}`, log_id: log, room_id: id, from: { user_id: 'guest_1' }, body: { text: log } }], more: false, latest_log_id: log, history_log_id: String(Number(log) - 1) });
		const history = () => latest().sent.filter((frame) => frame.method === 'history').map((frame) => bounds(frame.params).room_id);

		/** Four rooms recovered, eng open; then the connection drops, and the page waits to show eng again. */
		async function reconnected(): Promise<FakeSocket> {
			await latest().greet(['history', 'rooms'], { room: record('general', 10) });
			await latest().reply('history', page('general', '11'));
			latest().receive({ method: 'room_update', params: { joined: [record('ops', 20), record('quiet', 30), record('eng', 40)] } });
			for (const [id, log] of [['ops', '21'], ['quiet', '31'], ['eng', '41']]) await latest().reply('history', page(id, log));
			client.selectRoom('eng');
			latest().drop();
			client.awaitRoom('eng');
			afterBackoff();
			const again = latest();
			again.open();
			again.receive({ method: 'server', params: { apron: 9, auth: ['guest'], capabilities: ['history', 'rooms'] } });
			await again.reply('auth', { you: { user_id: 'guest_1', name: 'Guest' } });
			return again;
		}

		it('catches it up before the rooms kept ahead of it, while the server hasn\u2019t listed it again', async () => {
			const again = await reconnected();
			// Each kept room resumes behind auth; one is out, and eng's goes next rather than in the order kept.
			expect(history()).toEqual(['general']);
			await again.reply('history', { more: false, latest_log_id: '11', history_log_id: '10' });
			expect(history()).toEqual(['general', 'eng']);
		});

		it('catches it up page after page, without the other rooms\u2019 pages in between', async () => {
			const again = await reconnected();
			await again.reply('room_list', { joined: [record('general', 10, 19), record('ops', 20, 29), record('quiet', 30, 39), record('eng', 40, 49)], users: [] });
			// Listed again, it opens again, as the page does.
			client.selectRoom('eng');
			// general's resume was out first; then eng's, three pages of what came while away.
			await again.reply('history', { more: false, latest_log_id: '19', history_log_id: '10' });
			for (const last of ['42', '44']) {
				await again.reply('history', { messages: [], first_log_id: last, last_log_id: last, more: true, latest_log_id: '49', history_log_id: '40' });
				await settle();
			}
			expect(history()).toEqual(['general', 'eng', 'eng', 'eng']);
			await again.reply('history', { more: false, latest_log_id: '49', history_log_id: '40' });
			await settle();
			// Then the slot is anyone's.
			expect(history()).toEqual(['general', 'eng', 'eng', 'eng', 'ops']);
		});

		it('lets go of it once the listing leaves it out, so the room open instead goes first', async () => {
			const again = await reconnected();
			// Removed from eng while away; general, open in its place, has two pages to catch up.
			await again.reply('room_list', { joined: [record('general', 10, 19), record('ops', 20, 29), record('quiet', 30, 39)], users: [] });
			expect(snapshot.activeRoom).toBe('general');
			await again.reply('history', { messages: [], first_log_id: '12', last_log_id: '12', more: true, latest_log_id: '19', history_log_id: '10' });
			await settle();
			expect(history()).toEqual(['general', 'general']);
		});
	});

	it('keeps a loaded thread\u2019s records through a reconnect, marked resumed until its next load catches up', async () => {
		const side = { room_id: '20', log_id: '20', parent_room_id: 'general', title: 'Side', latest_log_id: '22', history_log_id: '20' };
		await latest().greet(['history', 'rooms'], { room: general });
		await latest().reply('history', { messages: [entry('11'), entry('12')], more: false, latest_log_id: '12', history_log_id: '10' });
		latest().receive({ method: 'room_update', params: { joined: [side] } });
		const load = client.loadRoom('20');
		await latest().reply('history', { messages: [{ ...entry('21'), room_id: '20' }, { ...entry('22'), room_id: '20' }], more: false, latest_log_id: '22', history_log_id: '20' });
		await load;
		expect(room('20')).toMatchObject({ loaded: true });
		expect(room('20').resumed).toBeUndefined();

		latest().drop();
		afterBackoff();
		const next = latest();
		next.open();
		next.receive({ method: 'server', params: { apron: 11, auth: ['guest'], capabilities: ['history', 'rooms'] } });
		await next.reply('auth', { you: { user_id: 'guest_1' } });
		await next.reply('room_list', { joined: [general, { ...side, latest_log_id: '23' }] });
		// The room resumes first (history goes one request at a time): nothing new there.
		await next.reply('history', { more: false, latest_log_id: '12', history_log_id: '10' });
		// What it had stands while it isn't loaded on this connection.
		expect(room('20')).toMatchObject({ loaded: false, resumed: true });
		expect(room('20').timeline.order).toEqual(['21', '22']);
		const again = client.loadRoom('20');
		await next.reply('history', { messages: [{ ...entry('23'), room_id: '20' }], more: false, latest_log_id: '23', history_log_id: '20' });
		await again;
		expect(room('20')).toMatchObject({ loaded: true });
		expect(room('20').resumed).toBeUndefined();
		expect(room('20').timeline.order).toEqual(['21', '22', '23']);
	});

	it('catches a loaded thread up by itself after a reconnect, once what the reader waits for has gone', async () => {
		const side = { room_id: '20', log_id: '20', parent_room_id: 'general', title: 'Side', latest_log_id: '22', history_log_id: '20' };
		const quiet = { room_id: '30', log_id: '30', parent_room_id: 'general', title: 'Quiet', latest_log_id: '30', history_log_id: '30' };
		await latest().greet(['history', 'rooms'], { room: general });
		await latest().reply('history', { messages: [entry('11'), entry('12')], more: false, latest_log_id: '12', history_log_id: '10' });
		latest().receive({ method: 'room_update', params: { joined: [side, quiet] } });
		for (const id of ['20', '30']) {
			const load = client.loadRoom(id);
			await latest().reply('history', { messages: id === '20' ? [{ ...entry('21'), room_id: '20' }, { ...entry('22'), room_id: '20' }] : [], more: false, latest_log_id: id === '20' ? '22' : '30', history_log_id: id });
			await load;
		}

		// Away while someone replies in Side; Quiet stays quiet.
		latest().drop();
		afterBackoff();
		const next = latest();
		next.open();
		next.receive({ method: 'server', params: { apron: 11, auth: ['guest'], capabilities: ['history', 'rooms'] } });
		await next.reply('auth', { you: { user_id: 'guest_1' } });
		await next.reply('room_list', { joined: [general, { ...side, latest_log_id: '23' }, quiet] });
		const history = () => next.sent.filter((frame) => frame.method === 'history').map((frame) => (frame.params as { room_id: string }).room_id);
		// The open room resumes first; the thread waits its turn, without being opened.
		expect(history()).toEqual(['general']);
		await next.reply('history', { more: false, latest_log_id: '12', history_log_id: '10' });
		await settle();
		expect(history()).toEqual(['general', '20']);
		expect(bounds(next.request('history').params)).toEqual({ room_id: '20', after: '23', before: '23' });
		await next.reply('history', { messages: [{ ...entry('23'), room_id: '20' }], more: false, latest_log_id: '23', history_log_id: '20' });
		await settle();
		// Its latest reply is in, for its row to show, and it's current from here on.
		expect(room('20').timeline.order).toEqual(['21', '22', '23']);
		expect(room('20')).toMatchObject({ loaded: true });
		expect(room('20').resumed).toBeUndefined();
		// Nothing new in Quiet: it asks for nothing.
		expect(history()).toEqual(['general', '20']);
	});

	it('hands a thread catching up by itself to the reader who opens it, rather than loading it twice', async () => {
		const side = { room_id: '20', log_id: '20', parent_room_id: 'general', title: 'Side', latest_log_id: '22', history_log_id: '20' };
		await latest().greet(['history', 'rooms'], { room: general });
		await latest().reply('history', { messages: [], more: false, latest_log_id: '12', history_log_id: '10' });
		latest().receive({ method: 'room_update', params: { joined: [side] } });
		const load = client.loadRoom('20');
		await latest().reply('history', { messages: [{ ...entry('22'), room_id: '20' }], more: false, latest_log_id: '22', history_log_id: '20' });
		await load;

		latest().drop();
		afterBackoff();
		const next = latest();
		next.open();
		next.receive({ method: 'server', params: { apron: 11, auth: ['guest'], capabilities: ['history', 'rooms'] } });
		await next.reply('auth', { you: { user_id: 'guest_1' } });
		await next.reply('room_list', { joined: [general, { ...side, latest_log_id: '24' }] });
		// Opened while its catch-up waits behind the room's resume: the same load, no second request.
		const opened = client.loadRoom('20');
		await next.reply('history', { more: false, latest_log_id: '12', history_log_id: '10' });
		await settle();
		await next.reply('history', { messages: [{ ...entry('24'), room_id: '20' }], more: false, latest_log_id: '24', history_log_id: '20' });
		await opened;
		expect(next.sent.filter((frame) => frame.method === 'history' && (frame.params as { room_id: string }).room_id === '20')).toHaveLength(1);
		expect(room('20').timeline.order).toEqual(['22', '24']);
		expect(room('20')).toMatchObject({ loaded: true });
	});

	it('leaves a thread whose catch-up by itself failed until it is opened, not retrying at every listing of it', async () => {
		const side = { room_id: '20', log_id: '20', parent_room_id: 'general', title: 'Side', latest_log_id: '22', history_log_id: '20' };
		await latest().greet(['history', 'rooms'], { room: general });
		await latest().reply('history', { messages: [], more: false, latest_log_id: '12', history_log_id: '10' });
		latest().receive({ method: 'room_update', params: { joined: [side] } });
		const load = client.loadRoom('20');
		await latest().reply('history', { messages: [{ ...entry('22'), room_id: '20' }], more: false, latest_log_id: '22', history_log_id: '20' });
		await load;

		latest().drop();
		afterBackoff();
		const next = latest();
		next.open();
		next.receive({ method: 'server', params: { apron: 11, auth: ['guest'], capabilities: ['history', 'rooms'] } });
		await next.reply('auth', { you: { user_id: 'guest_1' } });
		await next.reply('room_list', { joined: [general, { ...side, latest_log_id: '24' }] });
		await next.reply('history', { more: false, latest_log_id: '12', history_log_id: '10' });
		await settle();
		const threadRequests = () => next.sent.filter((frame) => frame.method === 'history' && (frame.params as { room_id?: string }).room_id === '20').length;
		expect(threadRequests()).toBe(1);
		next.receive({ id: next.request('history').id, error: { code: -32603, message: 'internal' } });
		await settle();
		// Saved, renamed, listed again: no new request each time.
		for (let n = 0; n < 3; n++) {
			next.receive({ method: 'room_update', params: { updated: [{ ...side, title: `Side ${n}`, latest_log_id: '24' }] } });
			await settle();
		}
		expect(threadRequests()).toBe(1);
		// Opened, it loads.
		const opened = client.loadRoom('20');
		await settle();
		expect(threadRequests()).toBe(2);
		await next.reply('history', { messages: [{ ...entry('24'), room_id: '20' }], more: false, latest_log_id: '24', history_log_id: '20' });
		await opened;
		expect(room('20').timeline.order).toEqual(['22', '24']);
	});

	it('moves a loaded thread\u2019s last load with what comes live, and catches up when a head says something was missed', async () => {
		const side = { room_id: '20', log_id: '20', parent_room_id: 'general', title: 'Side', latest_log_id: '22', history_log_id: '20' };
		await latest().greet(['history', 'rooms'], { room: general });
		await latest().reply('history', { messages: [], more: false, latest_log_id: '12', history_log_id: '10' });
		latest().receive({ method: 'room_update', params: { joined: [side] } });
		const load = client.loadRoom('20');
		await latest().reply('history', { messages: [{ ...entry('22'), room_id: '20' }], more: false, latest_log_id: '22', history_log_id: '20' });
		await load;
		latest().receive({ method: 'message', params: { ...entry('23'), room_id: '20' } });
		const threadRequests = () => latest().sent.filter((frame) => frame.method === 'history' && (frame.params as { room_id?: string }).room_id === '20');
		// A room frame at what came live needs nothing.
		latest().receive({ method: 'room_update', params: { updated: [{ ...side, latest_log_id: '23' }] } });
		await settle();
		expect(threadRequests()).toHaveLength(1);
		// A head past it (a frame whose own record is older): live delivery missed records, which the thread catches up on.
		latest().receive({ method: 'room_update', params: { updated: [{ ...side, latest_log_id: '25' }] } });
		await settle();
		expect(bounds(threadRequests().at(-1)!.params as Record<string, unknown>)).toEqual({ room_id: '20', after: '24', before: '25' });
		await latest().reply('history', { messages: [{ ...entry('25'), room_id: '20' }], more: false, latest_log_id: '25', history_log_id: '20' });
		await settle();
		expect(room('20').timeline.order).toEqual(['22', '23', '25']);
		expect(room('20')).toMatchObject({ loaded: true });
	});

	it('keeps the listings of rooms and threads to join through a drop, and drops them at a sign-in as someone else', async () => {
		await latest().greet(['history', 'rooms'], { room: general });
		const rooms = client.listRooms();
		await latest().reply('room_list', { joined: [], not_joined: [{ room_id: 'ops', log_id: '30', title: 'Ops' }] });
		await rooms;
		const threads = client.listRooms('general');
		await latest().reply('room_list', { joined: [], not_joined: [{ room_id: '40', log_id: '40', parent_room_id: 'general', title: 'Offsite' }] });
		await threads;
		expect(snapshot.directory?.map((listing) => listing.id)).toEqual(['ops']);

		// Away: they stay, as they were, for the page to keep showing.
		latest().drop();
		expect(snapshot.directory?.map((listing) => [listing.id, listing.joined])).toEqual([['ops', false]]);
		expect(snapshot.threadDirectory.general?.map((listing) => listing.id)).toEqual(['40']);
		// Kept, and said to be: a link to a room missing from them waits for a fresh listing.
		expect(snapshot.keptListings?.sort()).toEqual(['', 'general']);
		// Back as the same user: still there until fresh ones replace them.
		afterBackoff();
		await latest().greet(['history', 'rooms'], { room: general });
		expect(snapshot.directory?.map((listing) => listing.id)).toEqual(['ops']);
		const fresh = client.listRooms();
		await latest().reply('room_list', { joined: [], not_joined: [{ room_id: 'ops', log_id: '30', title: 'Ops' }, { room_id: 'new', log_id: '31', title: 'New' }] });
		await fresh;
		expect(snapshot.keptListings).toEqual(['general']);
		expect(snapshot.directory?.map((listing) => listing.id)).toEqual(['ops', 'new']);

		// Back as someone else: what they could join is their own.
		latest().drop();
		afterBackoff();
		await latest().greet(['history', 'rooms'], { room: general, you: { user_id: 'guest_2', name: 'Guest' } });
		expect(snapshot.directory).toBeUndefined();
		expect(snapshot.threadDirectory).toEqual({});
	});

	it('counts a room kept through a drop as joined while the next connection waits for its listing', async () => {
		await latest().greet(['history', 'rooms'], { room: general });
		await latest().reply('history', { messages: [], more: false, latest_log_id: '12', history_log_id: '10' });
		const threads = client.listRooms('general');
		await latest().reply('room_list', { joined: [], not_joined: [{ room_id: '40', log_id: '40', parent_room_id: 'general', title: 'Offsite' }] });
		await threads;
		// Joined just before the drop: the listing from before still names it.
		latest().receive({ method: 'room_update', params: { joined: [{ room_id: '40', log_id: '41', parent_room_id: 'general', title: 'Offsite' }] } });
		latest().drop();
		expect(snapshot.threadDirectory.general?.map((listing) => [listing.id, listing.joined])).toEqual([['40', true]]);
		afterBackoff();
		const next = latest();
		next.open();
		next.receive({ method: 'server', params: { apron: 11, auth: ['guest'], capabilities: ['history', 'rooms'] } });
		await next.reply('auth', { you: { user_id: 'guest_1' } });
		// Behind auth, before the joined listing: still joined, not offered to join again.
		expect(snapshot.threadDirectory.general?.map((listing) => [listing.id, listing.joined])).toEqual([['40', true]]);
	});

	it('resumes a room from its checkpoint after a reconnect instead of paging all history', async () => {
		await latest().greet(['history', 'rooms'], { room: general });
		await latest().reply('history', { messages: [entry('11'), entry('12')], more: false, latest_log_id: '12', history_log_id: '10' });
		latest().drop();
		afterBackoff();
		await latest().greet(['history', 'rooms'], { room: { ...general, latest_log_id: '14' } });
		// Sent before the listing named a head: it pages to the end of the log, whose head the page reports.
		expect(bounds(latest().request('history').params)).toEqual({ room_id: 'general', after: '13' });
		await latest().reply('history', { messages: [entry('13')], first_log_id: '13', last_log_id: '13', more: true, latest_log_id: '14', history_log_id: '10' });
		expect(bounds(latest().request('history').params)).toEqual({ room_id: 'general', after: '14', before: '14' });
		await latest().reply('history', { messages: [entry('14')], first_log_id: '14', last_log_id: '14', more: false, latest_log_id: '14', history_log_id: '10' });
		expect(snapshot.rooms.find((candidate) => candidate.id === 'general')?.timeline.order).toEqual(['11', '12', '13', '14']);
		expect(snapshot.showReconnectDivider).toBe(false);
	});

	it('sends history one request at a time, and none for a kept room the listing shows has nothing new', async () => {
		await latest().greet(['history', 'rooms'], { room: general });
		await latest().reply('history', { messages: [entry('11'), entry('12')], more: false, latest_log_id: '12', history_log_id: '10' });
		const ops = { room_id: 'ops', log_id: '20', title: 'Ops', latest_log_id: '21', history_log_id: '20' };
		const quiet = { room_id: 'quiet', log_id: '30', title: 'Quiet', latest_log_id: '31', history_log_id: '30' };
		latest().receive({ method: 'room_update', params: { joined: [ops, quiet] } });
		const history = () => latest().sent.filter((frame) => frame.method === 'history').map((frame) => bounds(frame.params));
		// Each recovers in turn: the next goes once the last is answered.
		expect(history().slice(1)).toEqual([{ room_id: 'ops', before: '21' }]);
		await latest().reply('history', { more: false, latest_log_id: '21', history_log_id: '20' });
		expect(history().slice(1)).toEqual([{ room_id: 'ops', before: '21' }, { room_id: 'quiet', before: '31' }]);
		await latest().reply('history', { more: false, latest_log_id: '31', history_log_id: '30' });
		latest().drop();
		afterBackoff();
		const again = latest();
		again.open();
		again.receive({ method: 'server', params: { apron: 11, auth: ['guest'], capabilities: ['history', 'rooms'] } });
		// The first kept room resumes right behind auth; the others wait their turn.
		expect(history()).toEqual([{ room_id: 'general', after: '13' }]);
		await again.reply('auth', { you: { user_id: 'guest_1', name: 'Guest' } });
		// The listing says ops has nothing new and quiet has: ops's resume never goes, quiet's pages only to its head.
		await again.reply('room_list', { joined: [general, ops, { ...quiet, latest_log_id: '35' }] });
		expect(snapshot.rooms.find((candidate) => candidate.id === 'ops')).toMatchObject({ recovering: false, loaded: true });
		await again.reply('history', { more: false, latest_log_id: '12', history_log_id: '10' });
		expect(history()).toEqual([{ room_id: 'general', after: '13' }, { room_id: 'quiet', after: '32', before: '35' }]);
	});

	it('rebuilds a kept room when retention has passed its checkpoint', async () => {
		await latest().greet(['history', 'rooms'], { room: general });
		await latest().reply('history', { messages: [entry('11'), entry('12')], more: false, latest_log_id: '12', history_log_id: '10' });
		latest().drop();
		afterBackoff();
		await latest().greet(['history', 'rooms'], { room: { ...general, latest_log_id: '30', history_log_id: '20' } });
		// The resume sent behind auth is for nothing now, but out: the rebuild goes once it is answered.
		expect(bounds(latest().request('history').params)).toEqual({ room_id: 'general', after: '13' });
		await latest().reply('history', { more: false, latest_log_id: '30', history_log_id: '20' });
		// Rebuilt as a first visit is: the newest page.
		expect(bounds(latest().request('history').params)).toEqual({ room_id: 'general', before: '30' });
		await latest().reply('history', { messages: [entry('25')], more: false, latest_log_id: '30', history_log_id: '20' });
		expect(snapshot.rooms.find((candidate) => candidate.id === 'general')?.timeline.order).toEqual(['25']);
	});

	it('catches a kept thread up from its checkpoint when it is loaded again', async () => {
		await latest().greet(['history', 'rooms'], { room: general });
		await latest().reply('history', { messages: [entry('11'), entry('12')], more: false, latest_log_id: '12', history_log_id: '10' });
		const thread = { room_id: '20', log_id: '20', parent_room_id: 'general', title: 'Side', latest_log_id: '21', history_log_id: '20' };
		latest().receive({ method: 'room_update', params: { joined: [thread] } });
		const load = client.loadRoom('20');
		await latest().reply('history', { messages: [{ ...entry('21'), room_id: '20' }], more: false, latest_log_id: '21', history_log_id: '20' });
		await load;
		latest().drop();
		afterBackoff();
		await latest().greet(['history', 'rooms'], { room: general });
		latest().receive({ method: 'room_update', params: { joined: [{ ...thread, latest_log_id: '23' }] } });
		// Kept, but the gap since its checkpoint is not loaded yet.
		expect(snapshot.rooms.find((candidate) => candidate.id === '20')?.loaded).toBe(false);
		const again = client.loadRoom('20');
		// One at a time: after the room's resume, which went right behind auth.
		expect(bounds(latest().request('history').params)).toEqual({ room_id: 'general', after: '13' });
		await latest().reply('history', { more: false, latest_log_id: '12', history_log_id: '10' });
		expect(latest().request('history').params).toMatchObject({ room_id: '20', after: '22', before: '23' });
		await latest().reply('history', { messages: [{ ...entry('23'), room_id: '20' }], more: false, latest_log_id: '23', history_log_id: '20' });
		await again;
		const side = snapshot.rooms.find((candidate) => candidate.id === '20');
		expect(side?.loaded).toBe(true);
		expect(side?.timeline.order).toEqual(['21', '23']);
	});

	it('lists again in full when a token resume signs in someone else', async () => {
		latest().open();
		latest().receive({ method: 'server', params: { apron: 11, auth: ['guest', 'token'], capabilities: ['history', 'rooms'] } });
		await latest().reply('auth', { you: { user_id: 'ada', name: 'Ada' }, token: 'secret' });
		await latest().reply('room_list', { joined: [general], users: [] });
		await latest().reply('history', { messages: [entry('11'), entry('12')], more: false, latest_log_id: '12', history_log_id: '10' });
		latest().drop();
		afterBackoff();
		socket = latest();
		socket.open();
		socket.receive({ method: 'server', params: { apron: 11, auth: ['guest', 'token'], capabilities: ['history', 'rooms'] } });
		expect(socket.request('room_list').params).toMatchObject({ latest_log_id: '12' });
		// The token now signs in someone else: the changes since belong to another identity, so list again in full.
		await socket.reply('auth', { you: { user_id: 'bob', name: 'Bob' } });
		const delta = socket.request('room_list');
		await socket.reply('room_list', { joined: [], left: [], users: [] });
		const full = socket.request('room_list');
		expect(full.id).not.toBe(delta.id);
		expect(full.params).toEqual({ filter: 'joined', members: true });
		// A result without left is a full listing: general is not Bob's.
		await socket.reply('room_list', { joined: [{ room_id: 'ops', log_id: '30', title: 'Ops', latest_log_id: '30', history_log_id: '30' }], users: [] });
		expect(snapshot.rooms.map((candidate) => candidate.id)).toEqual(['ops']);
	});

	it('marks a reconnect to a server without history, whose earlier messages are gone', async () => {
		await latest().greet();
		latest().receive({ method: 'message', params: { ...entry('11'), room_id: 'lobby' } });
		expect(snapshot.showReconnectDivider).toBe(false);
		latest().drop();
		afterBackoff();
		await latest().greet();
		expect(snapshot.authenticated).toBe(true);
		expect(snapshot.showReconnectDivider).toBe(true);
	});

	it('shows a logged ~server notice and resumes the room right behind auth', async () => {
		await socket.greet(['history', 'rooms', 'activity', 'embed:upload'], { room: { room_id: 'general', log_id: '10', title: 'General', latest_log_id: '10', history_log_id: '10' } });
		await socket.reply('history', { more: false, latest_log_id: '10', history_log_id: '10' });
		// A notice takes a log_id past the room's logged head.
		socket.receive({ method: 'message', params: { message_id: '15', log_id: '15', room_id: 'general', from: { user_id: '~server', name: 'Server' }, body: { text: 'Typing updates are limited', format: 'plain' } } });
		const general = () => snapshot.rooms.find((room) => room.id === 'general')!;
		expect(general().timeline.order).toContain('15');
		socket.drop();
		client.retryNow();
		socket = FakeSocket.latest();
		socket.open();
		socket.receive({ method: 'server', params: { apron: 11, auth: ['guest'], capabilities: ['history', 'rooms', 'activity'] } });
		// auth, the listing, and the kept room's recovery go out together, before any reply (§3.2).
		expect(socket.sent.map((frame) => frame.method)).toEqual(['auth', 'room_list', 'history']);
		expect(socket.request('room_list').params).toEqual({ filter: 'joined', members: true });
		// Without a head yet, it pages from the checkpoint, which the live notice moved, to the end of the log.
		expect(bounds(socket.request('history').params)).toEqual({ room_id: 'general', after: '16' });
		await socket.reply('auth', { you: { user_id: 'guest_2', name: 'Guest' } });
		await socket.reply('room_list', { joined: [{ room_id: 'general', log_id: '10', title: 'General', latest_log_id: '17', history_log_id: '10', members: [{ user_id: 'guest_2' }] }], users: [] });
		await socket.reply('history', { messages: [{ message_id: '17', log_id: '17', room_id: 'general', from: { user_id: 'bob', name: 'Bob' }, body: { text: 'hi' } }], first_log_id: '17', last_log_id: '17', more: false, latest_log_id: '17', history_log_id: '10' });
		// One page settles it.
		expect(socket.sent.filter((frame) => frame.method === 'history')).toHaveLength(1);
		expect(general().timeline.order).toEqual(['15', '17']);
		expect(general().members?.map((member) => member.user_id)).toEqual(['guest_2']);
		expect(general().recovering).toBe(false);
	});
});

describe('disconnecting at the viewer’s asking', () => {
	it('closes the connection and stays closed, until connecting again here or to another server starts it', async () => {
		await socket.greet(['history', 'rooms']);
		const opened = FakeSocket.instances.length;
		client.disconnect();
		await settle();
		expect(snapshot.status).toBe('offline');
		await vi.advanceTimersByTimeAsync(60_000);
		expect(FakeSocket.instances.length).toBe(opened);
		// Connecting again, to the same server: a restart starts it.
		client.restart();
		await settle();
		expect(FakeSocket.instances.length).toBe(opened + 1);
		expect(latest().url).toBe(socket.url);
		// Disconnected again, then another server: setUrl starts it there.
		client.disconnect();
		await settle();
		client.setUrl('wss://other.example/');
		await settle();
		expect(FakeSocket.instances.length).toBe(opened + 2);
		expect(latest().url).toBe('wss://other.example/');
		// Stopped as the page goes away, nothing starts it again.
		client.stop();
		client.restart();
		client.setUrl('wss://third.example/');
		await settle();
		expect(FakeSocket.instances.length).toBe(opened + 2);
	});
});

describe('catching up every joined room together (`history` without `room_id`)', () => {
	// Log IDs that are times, as the reference servers' are, so a recent position counts as recent.
	const NOW = Date.UTC(2026, 10, 2, 12);
	const at = (offset: number) => String(NOW + offset);
	const general = { room_id: 'general', log_id: at(10), title: 'General', latest_log_id: at(12), history_log_id: at(10) };
	const side = { room_id: at(20), log_id: at(20), parent_room_id: 'general', title: 'Side', latest_log_id: at(22), history_log_id: at(20) };
	const entry = (offset: number, roomId = 'general') => ({ message_id: at(offset), log_id: at(offset), room_id: roomId, from: { user_id: 'bob' }, body: { text: `m${offset}` } });
	const histories = (socket: FakeSocket) => socket.sent.filter((frame) => frame.method === 'history').map((frame) => bounds(frame.params));

	/** Signed in with a token, the room and its thread loaded, then away and back: returns the new socket, its `server` frame received. */
	async function reconnected(): Promise<FakeSocket> {
		vi.setSystemTime(NOW + 60_000);
		const first = latest();
		first.open();
		first.receive({ method: 'server', params: { apron: 11, auth: ['guest', 'token'], capabilities: ['history', 'rooms'] } });
		await first.reply('auth', { you: { user_id: 'ada', name: 'Ada' }, token: 'secret' });
		await first.reply('room_list', { joined: [general, side], users: [] });
		await first.reply('history', { messages: [entry(11), entry(12)], more: false, latest_log_id: at(12), history_log_id: at(10) });
		const load = client.loadRoom(side.room_id);
		await first.reply('history', { messages: [entry(21, side.room_id), entry(22, side.room_id)], more: false, latest_log_id: at(22), history_log_id: at(20) });
		await load;
		first.drop();
		afterBackoff();
		const next = latest();
		next.open();
		next.receive({ method: 'server', params: { apron: 11, auth: ['guest', 'token'], capabilities: ['history', 'rooms'] } });
		return next;
	}

	it('asks once for what came in every joined room since they were all complete, threads included', async () => {
		const next = await reconnected();
		// No resume right behind auth: the listing of changes since says which rooms need one.
		expect(histories(next)).toEqual([]);
		expect(next.request('room_list').params).toMatchObject({ latest_log_id: at(12) });
		await next.reply('auth', { you: { user_id: 'ada', name: 'Ada' } });
		await next.reply('room_list', { joined: [{ ...general, latest_log_id: at(14) }, { ...side, latest_log_id: at(23) }], left: [], users: [] });
		// In place of each room's resume: the joined rooms' log from where the changed ones were all complete.
		expect(histories(next)).toEqual([{ after: at(13) }]);
		expect(room('general').recovering).toBe(true);
		await next.reply('history', { messages: [entry(14), entry(23, side.room_id)], more: false, latest_log_id: at(23), history_log_id: at(10) });
		await settle();
		// The reply in the thread is in without opening it, and nothing more is asked of either room.
		expect(room(side.room_id).timeline.order).toEqual([at(21), at(22), at(23)]);
		expect(room(side.room_id)).toMatchObject({ loaded: true });
		expect(room(side.room_id).resumed).toBeUndefined();
		expect(room('general').timeline.order).toEqual([at(11), at(12), at(14)]);
		expect(room('general')).toMatchObject({ loaded: true, recovering: false });
		expect(histories(next)).toEqual([{ after: at(13) }]);
		// Opened now, the thread has nothing to load.
		await client.loadRoom(side.room_id);
		expect(histories(next)).toEqual([{ after: at(13) }]);
	});

	it('pages the joined rooms’ log up to the head its first page fixed', async () => {
		const next = await reconnected();
		await next.reply('auth', { you: { user_id: 'ada', name: 'Ada' } });
		await next.reply('room_list', { joined: [{ ...general, latest_log_id: at(15) }, side], left: [], users: [] });
		await next.reply('history', { messages: [entry(13)], first_log_id: at(13), last_log_id: at(13), more: true, latest_log_id: at(15), history_log_id: at(10) });
		await settle();
		expect(histories(next)).toEqual([{ after: at(13) }, { after: at(14), before: at(15) }]);
		await next.reply('history', { messages: [entry(15)], more: false, latest_log_id: at(16), history_log_id: at(10) });
		await settle();
		expect(room('general').timeline.order).toEqual([at(11), at(12), at(13), at(15)]);
		expect(histories(next)).toHaveLength(2);
	});

	it('falls back to each room catching up by itself where the server can’t, and doesn’t ask it again', async () => {
		const next = await reconnected();
		await next.reply('auth', { you: { user_id: 'ada', name: 'Ada' } });
		await next.reply('room_list', { joined: [{ ...general, latest_log_id: at(14) }, { ...side, latest_log_id: at(23) }], left: [], users: [] });
		next.receive({ id: next.request('history').id, error: { code: UNSUPPORTED, message: 'unsupported' } });
		await settle();
		// Each room from its own checkpoint: the room, then the thread, one at a time.
		expect(histories(next)).toEqual([{ after: at(13) }, { room_id: 'general', after: at(13), before: at(14) }]);
		await next.reply('history', { messages: [entry(14)], more: false, latest_log_id: at(14), history_log_id: at(10) });
		await settle();
		expect(histories(next).at(-1)).toEqual({ room_id: side.room_id, after: at(23), before: at(23) });
		await next.reply('history', { messages: [entry(23, side.room_id)], more: false, latest_log_id: at(23), history_log_id: at(20) });
		await settle();
		expect(room(side.room_id).timeline.order).toEqual([at(21), at(22), at(23)]);
		expect(room('general').timeline.order).toEqual([at(11), at(12), at(14)]);

		// Away again: this server resumes each room by itself straight away.
		next.drop();
		afterBackoff();
		const again = latest();
		again.open();
		again.receive({ method: 'server', params: { apron: 11, auth: ['guest', 'token'], capabilities: ['history', 'rooms'] } });
		expect(histories(again)).toEqual([{ room_id: 'general', after: at(15) }]);
	});

	it('goes on room by room from where it got to when a later page fails', async () => {
		const next = await reconnected();
		await next.reply('auth', { you: { user_id: 'ada', name: 'Ada' } });
		await next.reply('room_list', { joined: [{ ...general, latest_log_id: at(16) }, side], left: [], users: [] });
		await next.reply('history', { messages: [entry(13), entry(14)], first_log_id: at(13), last_log_id: at(14), more: true, latest_log_id: at(16), history_log_id: at(10) });
		await settle();
		next.receive({ id: next.request('history').id, error: { code: -32603, message: 'internal' } });
		await settle();
		// The room's checkpoint moved with the page that came: only the rest is asked for.
		expect(histories(next).at(-1)).toEqual({ room_id: 'general', after: at(15), before: at(16) });
	});

	it('resumes each room by itself when where they were all complete is over a day old', async () => {
		const next = await reconnected();
		await next.reply('auth', { you: { user_id: 'ada', name: 'Ada' } });
		await next.reply('room_list', { joined: [general, side], left: [], users: [] });
		await next.reply('history', { more: false, latest_log_id: at(22), history_log_id: at(10) });
		await settle();
		// Away for a day and more: where they were all complete (the head that catch-up reached) is too old.
		next.drop();
		vi.setSystemTime(NOW + 25 * 60 * 60 * 1000);
		afterBackoff(next);
		const later = latest();
		later.open();
		later.receive({ method: 'server', params: { apron: 11, auth: ['guest', 'token'], capabilities: ['history', 'rooms'] } });
		expect(later.request('room_list').params).toMatchObject({ latest_log_id: at(22) });
		expect(histories(later)).toEqual([{ room_id: 'general', after: at(23) }]);
	});

	it('asks nothing when the listing says nothing changed', async () => {
		const next = await reconnected();
		await next.reply('auth', { you: { user_id: 'ada', name: 'Ada' } });
		await next.reply('room_list', { joined: [], left: [], users: [] });
		await settle();
		expect(histories(next)).toEqual([]);
		expect(room('general')).toMatchObject({ loaded: true, recovering: false });
		expect(room(side.room_id).timeline.order).toEqual([at(21), at(22)]);
	});

	it('starts from where the changed rooms were complete, however far back a quiet one was', async () => {
		const next = await reconnected();
		await next.reply('auth', { you: { user_id: 'ada', name: 'Ada' } });
		// Only the thread changed: general, complete only up to 12, has nothing new and doesn't hold the start back.
		await next.reply('room_list', { joined: [{ ...side, latest_log_id: at(23) }], left: [], users: [] });
		expect(histories(next)).toEqual([{ after: at(23) }]);
		await next.reply('history', { messages: [entry(23, side.room_id)], more: false, latest_log_id: at(23), history_log_id: at(10) });
		await settle();
		expect(room(side.room_id).timeline.order).toEqual([at(21), at(22), at(23)]);
		expect(histories(next)).toHaveLength(1);
	});

	it('keeps the rooms the listing leaves out current from what comes live, as those it lists', async () => {
		const next = await reconnected();
		await next.reply('auth', { you: { user_id: 'ada', name: 'Ada' } });
		// Only general changed: the thread is left out, complete up to its head as it was.
		await next.reply('room_list', { joined: [{ ...general, latest_log_id: at(14) }], left: [], users: [] });
		await next.reply('history', { messages: [entry(13), entry(14)], more: false, latest_log_id: at(14), history_log_id: at(10) });
		await settle();
		expect(room(side.room_id).resumed).toBeUndefined();
		next.receive({ method: 'message', params: entry(23, side.room_id) });
		next.drop();
		afterBackoff();
		const again = latest();
		again.open();
		again.receive({ method: 'server', params: { apron: 11, auth: ['guest', 'token'], capabilities: ['history', 'rooms'] } });
		await again.reply('auth', { you: { user_id: 'ada', name: 'Ada' } });
		await again.reply('room_list', { joined: [{ ...side, latest_log_id: at(24) }], left: [], users: [] });
		expect(histories(again)).toEqual([{ after: at(24) }]);
		await again.reply('history', { messages: [entry(24, side.room_id)], more: false, latest_log_id: at(24), history_log_id: at(10) });
		await settle();
		// Its last load moved with the reply that came live: the catch-up vouches for it, and it needs no load of its own.
		expect(histories(again)).toHaveLength(1);
		expect(room(side.room_id).timeline.order).toEqual([at(21), at(22), at(23), at(24)]);

		// The same for a top-level room left out: its checkpoint moves with what comes live.
		again.receive({ method: 'message', params: entry(25) });
		again.drop();
		afterBackoff();
		const third = latest();
		third.open();
		third.receive({ method: 'server', params: { apron: 11, auth: ['guest', 'token'], capabilities: ['history', 'rooms'] } });
		expect(third.request('room_list').params).toMatchObject({ latest_log_id: at(24) });
		await third.reply('auth', { you: { user_id: 'ada', name: 'Ada' } });
		await third.reply('room_list', { joined: [{ ...general, latest_log_id: at(26) }, { ...side, latest_log_id: at(27) }], left: [], users: [] });
		expect(histories(third)).toEqual([{ after: at(25) }]);
	});

	it('starts after what came live, which moved every room\u2019s checkpoint', async () => {
		const next = await reconnected();
		await next.reply('auth', { you: { user_id: 'ada', name: 'Ada' } });
		await next.reply('room_list', { joined: [{ ...general, latest_log_id: at(14) }, side], left: [], users: [] });
		await next.reply('history', { messages: [entry(13), entry(14)], more: false, latest_log_id: at(14), history_log_id: at(10) });
		await settle();
		// Live: a message and a reaction in the room, a reply in the thread; then a room frame at that head, which needs nothing.
		next.receive({ method: 'message', params: entry(15) });
		next.receive({ method: 'reactions', params: { log_id: at(16), message_id: at(15), room_id: 'general', reactions: [{ from: { user_id: 'bob' }, emojis: ['👍'] }] } });
		next.receive({ method: 'message', params: entry(23, side.room_id) });
		next.receive({ method: 'room_update', params: { updated: [{ ...general, latest_log_id: at(16) }] } });
		await settle();
		expect(histories(next)).toHaveLength(1);

		next.drop();
		afterBackoff();
		const again = latest();
		again.open();
		again.receive({ method: 'server', params: { apron: 11, auth: ['guest', 'token'], capabilities: ['history', 'rooms'] } });
		expect(again.request('room_list').params).toMatchObject({ latest_log_id: at(16) });
		await again.reply('auth', { you: { user_id: 'ada', name: 'Ada' } });
		await again.reply('room_list', { joined: [{ ...general, latest_log_id: at(30) }, { ...side, latest_log_id: at(31) }], left: [], users: [] });
		expect(histories(again)).toEqual([{ after: at(17) }]);
	});

	it('leaves a room\u2019s checkpoint where the catch-up got to when it fails, whatever came live meanwhile', async () => {
		const next = await reconnected();
		await next.reply('auth', { you: { user_id: 'ada', name: 'Ada' } });
		await next.reply('room_list', { joined: [{ ...general, latest_log_id: at(16) }, side], left: [], users: [] });
		// Live during the catch-up: not yet a sign the room is complete up to there.
		next.receive({ method: 'message', params: entry(17) });
		next.receive({ id: next.request('history').id, error: { code: -32603, message: 'internal' } });
		await settle();
		expect(histories(next).at(-1)).toEqual({ room_id: 'general', after: at(13), before: at(17) });
	});

	it('lets a changed room that was quiet long before catch up by itself, and the rest together from where they were', async () => {
		// General was last caught up two hours before the thread's latest reply.
		const HOUR = 60 * 60 * 1000;
		const busy = { ...side, latest_log_id: at(2 * HOUR + 22) };
		vi.setSystemTime(NOW + 2 * HOUR + 60_000);
		const first = latest();
		first.open();
		first.receive({ method: 'server', params: { apron: 11, auth: ['guest', 'token'], capabilities: ['history', 'rooms'] } });
		await first.reply('auth', { you: { user_id: 'ada', name: 'Ada' }, token: 'secret' });
		await first.reply('room_list', { joined: [general, busy], users: [] });
		await first.reply('history', { messages: [entry(11), entry(12)], more: false, latest_log_id: at(12), history_log_id: at(10) });
		first.drop();
		afterBackoff();
		const next = latest();
		next.open();
		next.receive({ method: 'server', params: { apron: 11, auth: ['guest', 'token'], capabilities: ['history', 'rooms'] } });
		await next.reply('auth', { you: { user_id: 'ada', name: 'Ada' } });
		await next.reply('room_list', { joined: [{ ...general, latest_log_id: at(2 * HOUR + 30) }, { ...busy, latest_log_id: at(2 * HOUR + 31) }], left: [], users: [] });
		// The thread's records from where it was; general from its own checkpoint, each request in turn.
		expect(histories(next)).toEqual([{ after: at(2 * HOUR + 23) }]);
		await next.reply('history', { messages: [entry(2 * HOUR + 30), entry(2 * HOUR + 31, side.room_id)], more: false, latest_log_id: at(2 * HOUR + 31), history_log_id: at(10) });
		await settle();
		expect(histories(next)).toEqual([{ after: at(2 * HOUR + 23) }, { room_id: 'general', after: at(13), before: at(2 * HOUR + 30) }]);
	});

	it('loads a thread opened during the catch-up once after it, however often it is asked meanwhile', async () => {
		// Joined but never loaded here: opening it, after the catch-up, loads its newest page.
		const other = { room_id: at(30), log_id: at(30), parent_room_id: 'general', title: 'Other', latest_log_id: at(31), history_log_id: at(30) };
		vi.setSystemTime(NOW + 60_000);
		const first = latest();
		first.open();
		first.receive({ method: 'server', params: { apron: 11, auth: ['guest', 'token'], capabilities: ['history', 'rooms'] } });
		await first.reply('auth', { you: { user_id: 'ada', name: 'Ada' }, token: 'secret' });
		await first.reply('room_list', { joined: [general, other], users: [] });
		await first.reply('history', { messages: [entry(11), entry(12)], more: false, latest_log_id: at(12), history_log_id: at(10) });
		first.drop();
		afterBackoff();
		const next = latest();
		next.open();
		next.receive({ method: 'server', params: { apron: 11, auth: ['guest', 'token'], capabilities: ['history', 'rooms'] } });
		await next.reply('auth', { you: { user_id: 'ada', name: 'Ada' } });
		await next.reply('room_list', { joined: [{ ...general, latest_log_id: at(14) }, { ...other, latest_log_id: at(33) }], left: [], users: [] });
		// The page asks on every snapshot while it isn't loaded.
		const loads = [0, 1, 2, 3].map(() => client.loadRoom(other.room_id));
		await next.reply('history', { messages: [entry(14), entry(33, other.room_id)], more: false, latest_log_id: at(33), history_log_id: at(10) });
		await settle();
		const threadRequests = () => histories(next).filter((params) => params.room_id === other.room_id);
		expect(threadRequests()).toEqual([{ room_id: other.room_id, before: at(33) }]);
		await next.reply('history', { messages: [entry(31, other.room_id), entry(33, other.room_id)], more: false, latest_log_id: at(33), history_log_id: at(30) });
		await Promise.all(loads);
		await settle();
		expect(threadRequests()).toHaveLength(1);
		expect(room(other.room_id)).toMatchObject({ loaded: true });
	});
});
