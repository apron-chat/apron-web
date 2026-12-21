import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { THREAD_NOT_MOVED, type ChatClient, type ClientSnapshot } from './client';
import { FakeSocket, quiet, settle, startClient, type ClientHarness } from '$lib/test/client';
import { bounds } from '$lib/test/client-history';

/**
 * Thread moves (§4.2.4): `updateRoom` with `parentRoomId` sends `parent_room_id` only for a move, rejects when the
 * echoed record kept the old parent, and every record of the move, live, listed or in any room's history page, puts the
 * thread under its new room and takes it out of the old room's listing. `20-thread-moves.json` (wire-replay.test.ts)
 * covers the replay rule for the records themselves.
 */
let harness: ClientHarness;
let client: ChatClient;
let socket: FakeSocket;
let snapshot: ClientSnapshot;

beforeEach(() => {
	vi.useFakeTimers();
	harness = startClient({ onSnapshot: (next) => (snapshot = next) });
	({ client, socket } = harness);
});

afterEach(() => {
	vi.unstubAllGlobals();
	vi.useRealTimers();
});

const room = (id: string) => snapshot.rooms.find((candidate) => candidate.id === id);
const listed = (parent: string) => snapshot.threadDirectory[parent]?.map((listing) => listing.id);
const listings = () => socket.sent.filter((frame) => frame.method === 'room_list').length;

async function authenticate(caps: string[]): Promise<void> {
	socket.open();
	socket.receive({ method: 'server', params: { apron: 11, auth: ['guest'], capabilities: caps } });
	await socket.reply('auth', { you: { user_id: 'guest_1', name: 'Guest' } });
}

const general = { room_id: 'general', log_id: '100', title: 'General', members: [{ user_id: 'guest_1' }] };
const ops = { room_id: 'ops', log_id: '101', title: 'Ops', members: [{ user_id: 'guest_1' }] };
const deploy = { room_id: '104', log_id: '104', parent_room_id: 'general', title: 'Deploy' };
const moved = { room_id: '104', log_id: '106', prev_log_id: '104', parent_room_id: 'ops', title: 'Deploy' };

describe('moving a thread (updateRoom with parentRoomId)', () => {
	beforeEach(async () => {
		await authenticate(['rooms']);
		await socket.reply('room_list', { joined: [general, ops, { ...deploy, members: [{ user_id: 'guest_1' }] }] });
	});

	it('sends parent_room_id only when it changes, and resolves once the echoed record has the new parent', async () => {
		quiet(client.updateRoom('104', { title: 'Deploy', parentRoomId: 'general' }));
		expect(socket.request('room_set').params).toEqual({ room_id: '104', title: 'Deploy' });
		const move = client.updateRoom('104', { parentRoomId: 'ops' });
		expect(socket.request('room_set').params).toEqual({ room_id: '104', parent_room_id: 'ops' });
		// The move's record, before the result (§4.2.3): the thread is under ops now.
		socket.receive({ method: 'room_update', params: { updated: [moved] } });
		expect(room('104')?.parentRoomId).toBe('ops');
		await socket.reply('room_set', { room_id: '104' });
		await expect(move.promise).resolves.toEqual({ room_id: '104' });
		// The save settled on that record: a later edit builds on the new parent, and sends none.
		quiet(client.updateRoom('104', { title: 'Deploys', parentRoomId: 'ops' }));
		expect(socket.request('room_set').params).toEqual({ room_id: '104', title: 'Deploys' });
	});

	it('rejects with THREAD_NOT_MOVED when the server answered but the thread kept its parent, as an old server that ignored the field', async () => {
		const move = client.updateRoom('104', { parentRoomId: 'ops' });
		socket.receive({ method: 'room_update', params: { updated: [{ ...deploy, log_id: '106', prev_log_id: '104' }] } });
		await socket.reply('room_set', { room_id: '104' });
		await expect(move.promise).rejects.toThrow(THREAD_NOT_MOVED);
		expect(room('104')?.parentRoomId).toBe('general');
		// No record at all comes to the same.
		const again = client.updateRoom('104', { parentRoomId: 'ops' });
		await socket.reply('room_set', { room_id: '104' });
		await expect(again.promise).rejects.toThrow(THREAD_NOT_MOVED);
		// Asked once more, the move is sent again rather than taken as made.
		const third = client.updateRoom('104', { parentRoomId: 'ops' });
		expect(socket.sent.filter((frame) => frame.method === 'room_set').map((frame) => (frame.params as { parent_room_id?: string } | undefined)?.parent_room_id)).toEqual(['ops', 'ops', 'ops']);
		await socket.reply('room_set', { room_id: '104' });
		await expect(third.promise).rejects.toThrow(THREAD_NOT_MOVED);
	});

	it('passes the server’s refusal on as it is', async () => {
		const move = client.updateRoom('104', { parentRoomId: 'ops' });
		socket.receive({ id: socket.request('room_set').id, error: { code: -32001, message: 'Only moderators move threads' } });
		await settle();
		await expect(move.promise).rejects.toMatchObject({ message: 'Only moderators move threads', code: -32001 });
		expect(room('104')?.parentRoomId).toBe('general');
	});

	it('refuses to make a top-level room a thread without asking (§4.2.4: a save never adds parent_room_id)', async () => {
		const sent = socket.sent.length;
		const move = client.updateRoom('ops', { parentRoomId: 'general' });
		await expect(move.promise).rejects.toThrow('Only a thread can move to another room');
		expect(socket.sent.length).toBe(sent);
	});

	it('regroups a joined thread under its new room from the record alone', async () => {
		expect(room('104')?.parentRoomId).toBe('general');
		socket.receive({ method: 'room_update', params: { updated: [moved] } });
		// Its card goes where the move is logged in ops' feed (§4.3.1).
		expect(room('104')).toMatchObject({ parentRoomId: 'ops', joined: true, movedInLogId: '106' });
		// An older record of it, live or listed, can't pull it back.
		socket.receive({ method: 'room_update', params: { updated: [deploy] } });
		expect(room('104')?.parentRoomId).toBe('ops');
	});
});

describe('the listings of threads to join, as a thread moves', () => {
	beforeEach(async () => {
		await authenticate(['rooms']);
		await socket.reply('room_list', { joined: [general, ops] });
		const generalThreads = client.listRooms('general');
		await socket.reply('room_list', { not_joined: [{ ...deploy, latest_log_id: '105', members: [{ user_id: 'bob' }], member_count: 3 }, { room_id: '110', log_id: '110', parent_room_id: 'general', title: 'Other' }] });
		await generalThreads;
		const opsThreads = client.listRooms('ops');
		await socket.reply('room_list', { not_joined: [] });
		await opsThreads;
		expect(listed('general')).toEqual(['104', '110']);
		expect(listed('ops')).toEqual([]);
	});

	it('takes a moved thread from the old room’s listing to the new one’s, keeping what was known of it, and lists both again', async () => {
		socket.receive({ method: 'room_update', params: { updated: [{ ...moved, latest_log_id: '106' }] } });
		expect(listed('general')).toEqual(['110']);
		expect(snapshot.threadDirectory.ops).toEqual([expect.objectContaining({ id: '104', parentRoomId: 'ops', movedInLogId: '106', latestLogId: '106', members: [{ user_id: 'bob' }], memberCount: 3, joined: false })]);
		// Both listings are asked for again rather than reused.
		const before = listings();
		quiet(client.listRooms('general'));
		quiet(client.listRooms('ops'));
		expect(listings()).toBe(before + 2);
	});

	it('doesn’t let a listing that crossed the move bring the thread back under its old room', async () => {
		socket.receive({ method: 'room_update', params: { updated: [moved] } });
		const stale = client.listRooms('general');
		await socket.reply('room_list', { not_joined: [deploy, { room_id: '110', log_id: '110', parent_room_id: 'general', title: 'Other' }] });
		await expect(stale).resolves.toEqual([expect.objectContaining({ id: '110' })]);
		expect(listed('general')).toEqual(['110']);
		expect(listed('ops')).toEqual(['104']);
	});

	it('moves the thread out of every other room’s listing, also one it was never under here', async () => {
		const thirdThreads = client.listRooms('third');
		await socket.reply('room_list', { not_joined: [{ ...deploy, parent_room_id: 'third', log_id: '103' }] });
		await thirdThreads;
		// The store holds the newest record (general's), and the third room's listing held an older one.
		socket.receive({ method: 'room_update', params: { updated: [moved] } });
		expect(listed('general')).toEqual(['110']);
		expect(listed('third')).toEqual([]);
		expect(listed('ops')).toEqual(['104']);
	});
});

describe('a move in a room’s history (§4.3.1)', () => {
	it('installs a thread’s move record from its old room’s page, whose room it isn’t, and relists it', async () => {
		await authenticate(['rooms', 'history']);
		await socket.reply('room_list', { joined: [{ ...general, latest_log_id: '100', history_log_id: '100' }] });
		const threads = client.listRooms('general');
		await socket.reply('room_list', { not_joined: [{ ...deploy, latest_log_id: '105' }] });
		await threads;
		expect(listed('general')).toEqual(['104']);
		// A message past the head: general catches up, and its page holds the thread's move.
		socket.receive({ method: 'message', params: { message_id: '108', log_id: '108', room_id: 'general', from: { user_id: 'bob' }, body: { text: 'hi' } } });
		socket.receive({ method: 'room_update', params: { updated: [{ ...general, log_id: '100', latest_log_id: '108', history_log_id: '100' }] } });
		await settle();
		const request = socket.sent.filter((frame) => frame.method === 'history').at(-1);
		expect(request && bounds(request.params)).toMatchObject({ room_id: 'general' });
		socket.receive({ id: request!.id, result: {
			rooms: [{ ...general }, moved], messages: [{ message_id: '108', log_id: '108', room_id: 'general', from: { user_id: 'bob' }, body: { text: 'hi' } }],
			first_log_id: '101', last_log_id: '108', more: false, latest_log_id: '108', history_log_id: '100'
		} });
		await settle();
		expect(client.storedRooms().find((record) => record.room_id === '104')?.parent_room_id).toBe('ops');
		expect(listed('general')).toEqual([]);
	});

	it('puts the card of a thread first seen after its move where its new room’s page logs the move, joined or not', async () => {
		await authenticate(['rooms', 'history']);
		const other = { room_id: '105', log_id: '109', prev_log_id: '107', parent_room_id: 'ops', title: 'Renamed since' };
		await socket.reply('room_list', { joined: [{ ...ops, latest_log_id: '108', history_log_id: '100' }, { ...moved, members: [{ user_id: 'guest_1' }] }] });
		const threads = client.listRooms('ops');
		await socket.reply('room_list', { not_joined: [other] });
		await threads;
		// Both already in ops as listed: nothing says they moved.
		expect(room('104')?.movedInLogId).toBeUndefined();
		const request = socket.sent.filter((frame) => frame.method === 'history').find((frame) => bounds(frame.params).room_id === 'ops')!;
		socket.receive({ id: request.id, result: {
			rooms: [ops, moved, { ...other, log_id: '107', prev_log_id: '105', title: 'Other' }, { room_id: '103', log_id: '108', prev_log_id: '103', parent_room_id: 'general', title: 'Moved out' }], messages: [],
			first_log_id: '101', last_log_id: '108', more: false, latest_log_id: '108', history_log_id: '100'
		} });
		await settle();
		expect(room('104')?.movedInLogId).toBe('106');
		// Where it moved, not where it was last renamed.
		expect(snapshot.threadDirectory.ops).toEqual([expect.objectContaining({ id: '105', title: 'Renamed since', movedInLogId: '107' })]);
	});
});
