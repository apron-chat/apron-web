import { describe, expect, it, vi } from 'vitest';
import type { FetchedPage, RoomSnapshot } from '$lib/protocol/client';
import type { MessageRecord } from '$lib/protocol/types';
import type { Coverage } from '$lib/history/history-keeper';
import { Backfill, BACKFILL_PAGE, loadingNote, type BackfillHost } from './backfill.svelte';

const DAY = 86_400_000;
const START = Date.UTC(2026, 10, 1);
const at = (n: number) => String(START + n * 60_000);
const message = (n: number, room = 'general'): MessageRecord => ({ message_id: at(n), log_id: at(n), room_id: room, from: { user_id: 'ada' }, body: { text: `m${n}` } });

/**
 * A room of `total` messages, one a minute, the newest `loaded` of them in the client and the next `kept` older ones
 * on the device; the server has them all. `keeping` false: no device.
 */
function setup({ total = 2000, loaded = 50, kept = 0, keeping = true, retentionDays, cutoff }: { total?: number; loaded?: number; kept?: number; keeping?: boolean; retentionDays?: number; cutoff?: number } = {}) {
	const all = Array.from({ length: total }, (_, n) => message(n));
	let clientFrom = total - loaded;
	let floor: Coverage = { from: at(total - loaded - kept), older: total - loaded - kept > 0 };
	const added: string[] = [];
	const room = (): RoomSnapshot => {
		const order = all.slice(clientFrom).map((each) => each.message_id);
		return {
			id: 'general', title: 'general', joined: true, loaded: true, loading: false, recovering: false,
			latestLogId: at(total - 1),
			timeline: { order, events: Object.fromEntries(all.slice(clientFrom).map((each) => [each.message_id, each])), reactions: {} },
			...(clientFrom > 0 ? { olderAvailable: true, olderBefore: at(clientFrom) } : {})
		} as unknown as RoomSnapshot;
	};
	const fetchOlder = vi.fn(async (_room: string, before: string, limit: number): Promise<FetchedPage> => {
		const below = all.filter((each) => Number(each.log_id) <= Number(before));
		const page = below.slice(-limit);
		return { messages: page, reactions: [], memberships: [], ...(page.length ? { first: page[0].log_id } : {}), more: below.length > page.length };
	});
	const loadOlder = vi.fn(async (_room: string, limit = 50) => {
		clientFrom = Math.max(0, clientFrom - limit);
	});
	const host: BackfillHost = {
		client: { url: 'wss://chat.example/', fetchOlder, loadOlder },
		keeper: keeping ? {
			keptFloor: () => floor,
			addOlder: async (_room: string, page: FetchedPage) => {
				added.push(...page.messages.map((each) => each.message_id));
				floor = { ...(page.first !== undefined ? { from: page.first } : floor.from !== undefined ? { from: floor.from } : {}), older: page.more };
				return floor;
			},
			retentionCutoff: () => cutoff ?? (retentionDays === undefined ? undefined : Date.now() - retentionDays * DAY)
		} : undefined,
		room: (id) => (id === 'general' ? room() : undefined),
		kept: async (id) => all.find((each, n) => each.message_id === id && ((n >= total - loaded - kept && n < total - loaded) || added.includes(id)))
	};
	return { all, host, fetchOlder, loadOlder, added, clientFrom: () => clientFrom };
}

/** Every job `backfill` shows, in order, as it sets each. */
function recordJobs(backfill: Backfill): Array<Backfill['job']> {
	const jobs: Array<Backfill['job']> = [];
	const accessor = Object.getOwnPropertyDescriptor(Backfill.prototype, 'job')!;
	Object.defineProperty(backfill, 'job', { get: () => accessor.get!.call(backfill), set: (job) => (jobs.push(job), accessor.set!.call(backfill, job)) });
	return jobs;
}

describe('loadingNote', () => {
	it('says how far and of about how many once it knows either, and no count before: not "0 messages"', () => {
		expect(loadingNote({ loaded: 0 })).toBe('Loading history from server…');
		expect(loadingNote({ loaded: 0, estimate: 950 })).toBe('Loading history from server: 0 of ~950 messages');
		expect(loadingNote({ loaded: 200 })).toBe('Loading history from server: 200 messages');
		expect(loadingNote({ loaded: 1200, estimate: 4000 })).toBe(`Loading history from server: ${(1200).toLocaleString()} of ~${(4000).toLocaleString()} messages`);
	});
});

describe('Backfill', () => {
	it('fills what this device keeps from the server back to a message, a page of 200 at a time, without loading it into the room', async () => {
		const { host, fetchOlder, loadOlder, added, all } = setup();
		const backfill = new Backfill(host);
		const ended = await backfill.run({ rooms: ['general'], message: at(1000) });
		expect(ended).toEqual({ end: 'found', room: 'general', record: all[1000] });
		// 1950 kept down from 1950 to 1000: five pages of 200, each the newest before the last, so none is skipped.
		expect(fetchOlder).toHaveBeenCalledTimes(5);
		expect(fetchOlder.mock.calls.map(([, before]) => Number(before) + 1)).toEqual([1950, 1750, 1550, 1350, 1150].map((n) => Number(at(n))));
		expect(fetchOlder.mock.calls.every(([, , limit]) => limit === BACKFILL_PAGE)).toBe(true);
		expect(added).toContain(at(1000));
		expect(loadOlder).not.toHaveBeenCalled();
		expect(backfill.job).toBeUndefined();
	});

	it('then shows it in the room, paging the client back from the device, when asked to', async () => {
		const { host, loadOlder, clientFrom } = setup();
		const ended = await new Backfill(host).run({ rooms: ['general'], message: at(1000), show: true });
		expect(ended).toMatchObject({ end: 'found', room: 'general' });
		expect(loadOlder).toHaveBeenCalled();
		expect(loadOlder.mock.calls.every(([, limit]) => limit === BACKFILL_PAGE)).toBe(true);
		expect(clientFrom()).toBeLessThanOrEqual(1000);
	});

	it('finds one kept already without asking the server', async () => {
		const { host, fetchOlder } = setup({ kept: 1000 });
		const ended = await new Backfill(host).run({ rooms: ['general'], message: at(1500) });
		expect(ended).toMatchObject({ end: 'found', room: 'general' });
		expect(fetchOlder).not.toHaveBeenCalled();
	});

	it('pages the room from the server where nothing is kept, as reading back does', async () => {
		const { host, fetchOlder, loadOlder } = setup({ keeping: false });
		const ended = await new Backfill(host).run({ rooms: ['general'], message: at(1500) });
		expect(ended).toMatchObject({ end: 'found', room: 'general' });
		expect(fetchOlder).not.toHaveBeenCalled();
		expect(loadOlder).toHaveBeenCalledTimes(3);
	});

	it('says how far it has got, and about how far it has to go', async () => {
		const { host, fetchOlder } = setup();
		const backfill = new Backfill(host);
		const jobs: Array<typeof backfill.job> = [];
		fetchOlder.mockImplementationOnce(async (...args) => {
			jobs.push(backfill.job);
			return setup().fetchOlder(...args);
		});
		await backfill.run({ rooms: ['general'], message: at(1000) });
		// One a minute: 950 messages between where the room is loaded and the message, by the pace of the 50 loaded.
		expect(jobs[0]).toMatchObject({ state: 'loading', loaded: 0 });
		expect(jobs[0]!.estimate).toBeGreaterThan(900);
		expect(jobs[0]!.estimate).toBeLessThan(1000);
	});

	it('says about how far it has to go before the first page comes where nothing is kept, as where it is', async () => {
		const { host, loadOlder } = setup({ keeping: false });
		const backfill = new Backfill(host);
		const jobs: Array<typeof backfill.job> = [];
		const page = loadOlder.getMockImplementation()!;
		loadOlder.mockImplementationOnce(async (...args) => {
			jobs.push(backfill.job);
			return page(...args);
		});
		expect(await backfill.run({ rooms: ['general'], message: at(1000) })).toMatchObject({ end: 'found' });
		// 950 between the 50 loaded and the message, as the job asks for its first page.
		expect(jobs[0]).toMatchObject({ state: 'loading', loaded: 0 });
		expect(jobs[0]!.estimate).toBeGreaterThan(900);
		expect(jobs[0]!.estimate).toBeLessThan(1000);
	});

	it('guesses nothing for a room it won’t page: not "0 of ~0"', async () => {
		const { host, loadOlder } = setup({ keeping: false });
		const backfill = new Backfill(host);
		const jobs = recordJobs(backfill);
		// Between two of the messages loaded: none was made then, and there is nothing to page back to.
		expect(await backfill.run({ rooms: ['general'], message: String(Number(at(1960)) + 1) })).toEqual({ end: 'absent' });
		expect(loadOlder).not.toHaveBeenCalled();
		expect(jobs.length).toBeGreaterThan(0);
		expect(jobs.filter((job) => job?.estimate !== undefined)).toEqual([]);
	});

	it('stops when cancelled, or once the reader is elsewhere, keeping what it loaded', async () => {
		const { host, added } = setup();
		const backfill = new Backfill(host);
		const running = backfill.run({ rooms: ['general'], message: at(10) });
		await Promise.resolve();
		backfill.cancel();
		expect(await running).toEqual({ end: 'cancelled' });
		expect(backfill.job).toBeUndefined();
		expect(added.length).toBeLessThan(1940);
		let here = true;
		const moved = new Backfill(setup().host).run({ rooms: ['general'], message: at(10), still: () => here });
		here = false;
		expect(await moved).toEqual({ end: 'cancelled' });
	});

	it('joins a job for the same message, and a quiet one doesn’t stop one someone asked for', async () => {
		const { host, fetchOlder } = setup();
		const backfill = new Backfill(host);
		const first = backfill.run({ rooms: ['general'], message: at(1000) });
		const again = backfill.run({ rooms: ['general'], message: at(1000) });
		expect(await backfill.run({ rooms: ['general'], message: at(5), quiet: true })).toEqual({ end: 'cancelled' });
		expect(await first).toEqual(await again);
		expect(fetchOlder).toHaveBeenCalledTimes(5);
	});

	it('loads nothing from before the retention, and says so', async () => {
		const { host, fetchOlder } = setup({ retentionDays: 1 });
		const backfill = new Backfill(host);
		// Made in November: more than a day before now.
		expect(await backfill.run({ rooms: ['general'], message: at(10) })).toEqual({ end: 'retention' });
		expect(fetchOlder).not.toHaveBeenCalled();
		expect(backfill.job).toEqual({ state: 'retention', loaded: 0, days: 1 });
		backfill.dismiss();
		expect(backfill.job).toBeUndefined();
	});

	it('says a message isn’t there once the room is loaded back past where it would be', async () => {
		const { host } = setup({ total: 300 });
		// Between two messages: none was made then.
		const ended = await new Backfill(host).run({ rooms: ['general'], message: String(Number(at(20)) + 1) });
		expect(ended).toEqual({ end: 'absent' });
	});

	it('says why it failed', async () => {
		const { host, fetchOlder } = setup();
		fetchOlder.mockRejectedValueOnce(new Error('Too many requests'));
		const backfill = new Backfill(host);
		expect(await backfill.run({ rooms: ['general'], message: at(1000) })).toEqual({ end: 'failed', error: 'Too many requests' });
		expect(backfill.job).toEqual({ state: 'failed', loaded: 0, error: 'Too many requests' });
	});

	it('loads at most two pages without the bar, never taking its limit for the message’s absence', async () => {
		const { host, fetchOlder } = setup();
		const backfill = new Backfill(host);
		expect(await backfill.run({ rooms: ['general'], message: at(10), quiet: true })).toEqual({ end: 'cancelled' });
		expect(fetchOlder).toHaveBeenCalledTimes(2);
		expect(backfill.job).toBeUndefined();
	});

	it('keeps what a page brings from after the retention’s cutoff, and asks for nothing older', async () => {
		const { host, fetchOlder, added } = setup({ cutoff: Number(at(1900)) });
		expect(await new Backfill(host).run({ rooms: ['general'], message: at(1920) })).toMatchObject({ end: 'found' });
		expect(added).toContain(at(1900));
		expect(added).not.toContain(at(1899));
		expect(await new Backfill(host).run({ rooms: ['general'], message: at(1910) })).toMatchObject({ end: 'found' });
		expect(fetchOlder).toHaveBeenCalledTimes(1);
	});

	it('loads a number of messages more without a message to find, into what this device keeps, and says when a room has none older', async () => {
		const { host, fetchOlder, added, loadOlder } = setup({ total: 500 });
		const backfill = new Backfill(host);
		expect(await backfill.run({ rooms: ['general'], entries: 300 })).toEqual({ end: 'loaded', exhausted: [], retention: [] });
		expect(added.length).toBeGreaterThanOrEqual(300);
		expect(loadOlder).not.toHaveBeenCalled();
		expect(await backfill.run({ rooms: ['general'], entries: 1000 })).toEqual({ end: 'loaded', exhausted: ['general'], retention: [] });
		expect(added).toContain(at(0));
		expect(fetchOlder.mock.calls.length).toBe(3);
	});

	it('stops at the retention, saying so, with the server’s older history still there for reading back', async () => {
		const { host, fetchOlder, added } = setup({ total: 2000, cutoff: Number(at(1700)) });
		const backfill = new Backfill(host);
		expect(await backfill.run({ rooms: ['general'], entries: 1000 })).toEqual({ end: 'loaded', exhausted: [], retention: ['general'] });
		expect(added).toContain(at(1700));
		expect(added).not.toContain(at(1699));
		expect(host.keeper!.keptFloor('general')).toEqual({ from: at(1700), older: true });
		// Asked again: nothing more to fetch.
		expect(await backfill.run({ rooms: ['general'], entries: 1000 })).toEqual({ end: 'loaded', exhausted: [], retention: ['general'] });
		expect(fetchOlder).toHaveBeenCalledTimes(2);
	});
});
