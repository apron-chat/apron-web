import { flushSync } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RoomSnapshot } from '$lib/protocol/client';
import type { MessageRecord } from '$lib/protocol/types';
import { messageRecord, roomSnapshot } from '$lib/test/builders';
import { MessageSearch, SEARCH_DELAY_MS, type MessageSearchHost } from './message-search.svelte';
import { parseQuery } from './search';
import type { BackfillAsk, BackfillEnd, BackfillJob } from './backfill.svelte';

/** A search over `records` (what the page holds) and `kept` (what the device keeps), and what it asks the client to load. */
function setup(rooms: RoomSnapshot[], records: MessageRecord[], kept: MessageRecord[] = [], loader?: MessageSearchHost['backfill']) {
	const state = $state({ query: '', active: true, rooms });
	const loadOlder = vi.fn(async (_roomId: string) => {});
	// The loader as it pages rooms not kept here: a page each, through the client.
	const backfill = loader ?? {
		job: undefined,
		cancel: () => undefined,
		run: async (ask: BackfillAsk): Promise<BackfillEnd> => {
			try {
				for (const room of ask.rooms) await loadOlder(room);
			} catch (cause) {
				return { end: 'failed', error: (cause as Error).message };
			}
			return { end: 'loaded', exhausted: [], retention: [] };
		}
	};
	const loadRoom = vi.fn(async (_roomId: string) => {});
	const client = {
		url: 'wss://chat.example', loadOlder, loadRoom,
		snapshot: () => ({ users: {}, you: { user_id: 'me' } }),
		roomRecord: () => undefined,
		storedRecords: () => ({ messages: records })
	} as unknown as MessageSearchHost['client'];
	const searchKept = vi.fn(async (_server: string, _user: string, test: (message: MessageRecord) => boolean) => kept.filter(test));
	let search!: MessageSearch;
	const stop = $effect.root(() => {
		search = new MessageSearch({ client, keeper: { searchKept }, backfill, get rooms() { return state.rooms; }, get query() { return parseQuery(state.query); }, get active() { return state.active; } });
	});
	return { state, search, loadOlder, loadRoom, searchKept, stop };
}

/** Lets the pause before a search pass, and the search settle. */
async function searched(): Promise<void> {
	flushSync();
	await vi.advanceTimersByTimeAsync(SEARCH_DELAY_MS);
	flushSync();
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('MessageSearch', () => {
	it('searches what the device keeps and what the page holds, after a pause, the newest first, each once', async () => {
		const { state, search, searchKept, stop } = setup([roomSnapshot('general')], [messageRecord(3, 'general', { body: { text: 'deploy at 4' } }), messageRecord(1, 'general', { body: { text: 'nothing' } })], [messageRecord(2, 'general', { body: { text: 'Deploy freeze' } }), messageRecord(3, 'general', { body: { text: 'deploy at 4' } })]);
		state.query = 'deploy';
		flushSync();
		expect(search.searching).toBe(true);
		expect(searchKept).not.toHaveBeenCalled();
		await searched();
		expect(search.found.map((message) => message.message_id)).toEqual(['3', '2']);
		expect(search.searching).toBe(false);
		// Another mode: nothing found, nothing searched.
		state.active = false;
		await searched();
		expect(search.found).toEqual([]);
		stop();
	});

	it('Load More from Server pages back in the rooms searched that have more, the most recent first, then searches again', async () => {
		const rooms = [
			roomSnapshot('general', [], { latestLogId: '50', olderAvailable: true }),
			roomSnapshot('t1', [], { parentRoomId: 'general', loaded: false, latestLogId: '60' }),
			roomSnapshot('done', [], { latestLogId: '70' }),
			roomSnapshot('elsewhere', [], { latestLogId: '80', olderAvailable: true })
		];
		const { state, search, loadOlder, loadRoom, searchKept, stop } = setup(rooms, []);
		state.query = 'room:#general deploy';
		await searched();
		expect(search.searched.map((room) => room.id)).toEqual(['general', 't1']);
		expect(search.foot).toMatchObject({ note: 'Older messages in general are on the server.', label: 'Load More from Server' });
		const calls = searchKept.mock.calls.length;
		await search.loadMore();
		expect(loadRoom).toHaveBeenCalledWith('t1');
		expect(loadOlder).toHaveBeenCalledWith('general');
		expect(loadOlder).not.toHaveBeenCalledWith('elsewhere');
		await searched();
		expect(searchKept.mock.calls.length).toBe(calls + 1);
		// Without room:, every room you've joined.
		state.query = 'deploy';
		flushSync();
		expect(search.searched.map((room) => room.id)).toEqual(['general', 't1', 'done', 'elsewhere']);
		// Nothing older anywhere: it says so, with no button.
		state.rooms = rooms.map((room) => ({ ...room, loaded: true, olderAvailable: false }));
		flushSync();
		expect(search.foot).toEqual({ note: 'Everything the server has in your rooms is loaded, and searched.' });
		stop();
	});

	it('says the server sent nothing when every page it asked for failed', async () => {
		const { state, search, loadOlder, stop } = setup([roomSnapshot('general', [], { olderAvailable: true })], []);
		loadOlder.mockRejectedValue(new Error('rate limited'));
		state.query = 'deploy';
		await searched();
		await search.loadMore();
		flushSync();
		expect(search.foot?.note).toBe('The server didn’t send them: rate limited');
		stop();
	});

	it('loads more of the rooms loaded with the history loader, saying how far it has got with a Cancel, and leaves out those it found nothing older in, or reached the retention in', async () => {
		const rooms = [
			roomSnapshot('general', [], { latestLogId: '50', olderAvailable: true }),
			roomSnapshot('t1', [], { parentRoomId: 'general', loaded: false, latestLogId: '60' }),
			roomSnapshot('quiet', [], { latestLogId: '40', olderAvailable: true })
		];
		const job = $state<{ current?: BackfillJob }>({});
		let finish!: (ended: BackfillEnd) => void;
		const run = vi.fn((_ask: BackfillAsk) => new Promise<BackfillEnd>((resolve) => (finish = resolve)));
		const cancel = vi.fn();
		const backfill = { run, cancel, get job() { return job.current; } } as unknown as MessageSearchHost['backfill'];
		const { state, search, loadOlder, loadRoom, stop } = setup(rooms, [], [], backfill);
		state.query = 'deploy';
		await searched();
		const loading = search.loadMore();
		// The thread's page first, then the loader's job.
		for (let turn = 0; turn < 5; turn++) await Promise.resolve();
		job.current = { state: 'loading', loaded: 200, estimate: 1000 };
		flushSync();
		expect(search.foot).toMatchObject({ note: `Loading history from server: 200 of ~${(1000).toLocaleString()} messages`, label: 'Cancel' });
		search.foot!.onclick!();
		expect(cancel).toHaveBeenCalled();
		expect(loadRoom).toHaveBeenCalledWith('t1');
		expect(run).toHaveBeenCalledWith({ rooms: ['general', 'quiet'], entries: 1000 });
		expect(loadOlder).not.toHaveBeenCalled();
		finish({ end: 'loaded', exhausted: ['quiet'], retention: [] });
		await loading;
		flushSync();
		expect(search.older.map((room) => room.id)).toEqual(['general', 't1']);
		// Kept back to the retention: the server has older, but Load More stops there, and says so.
		state.query = 'room:#general deploy';
		await searched();
		const again = search.loadMore();
		for (let turn = 0; turn < 5; turn++) await Promise.resolve();
		finish({ end: 'loaded', exhausted: [], retention: ['general'] });
		await again;
		flushSync();
		expect(search.older.map((room) => room.id)).toEqual(['t1']);
		stop();
	});
});
