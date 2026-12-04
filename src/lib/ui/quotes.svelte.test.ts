import { flushSync } from 'svelte';
import { describe, expect, it, vi } from 'vitest';
import type { RoomSnapshot } from '$lib/protocol/client';
import type { MessageRecord } from '$lib/protocol/types';
import { roomSnapshot } from '$lib/test/builders';
import type { BackfillAsk, BackfillEnd } from './backfill.svelte';
import { Quotes, type QuotesHost } from './quotes.svelte';

const message = (id: number, room = 'general'): MessageRecord => ({ message_id: String(id), log_id: String(id), room_id: room, from: { user_id: 'ada' }, body: { text: `m${id}` } });
/** Lets the lookups queued while drawing run, and land. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

/**
 * A page whose `general` has loaded messages 1000–1049, one a second (older from 1000 back), with a thread `t` in it;
 * this device keeps `kept`, and loading back finds what `ends` says.
 */
function page({ kept = [] as number[], keeping = true, ends = (): BackfillEnd => ({ end: 'found', room: 'general' }) } = {}) {
	const rooms: Record<string, RoomSnapshot> = {
		general: roomSnapshot('general', Array.from({ length: 50 }, (_, n) => message(1000 + n)), { olderAvailable: true, olderBefore: '1000', latestLogId: '1049' }),
		t: roomSnapshot('t', [message(2000, 't')], { parentRoomId: 'general' })
	};
	const keptMessages = vi.fn(async (_server: string, _you: string, ids: readonly string[]) => new Map(ids.filter((id) => kept.includes(Number(id))).map((id) => [id, message(Number(id))])));
	const run = vi.fn(async (_ask: BackfillAsk) => ends());
	const host: { -readonly [K in keyof QuotesHost]: QuotesHost[K] } = {
		server: 'wss://a/', you: 'ada',
		keeper: keeping ? { keptMessages } : undefined,
		backfill: { run, loading: () => false, busy: false },
		room: (id) => rooms[id],
		loaded: (id) => Object.values(rooms).map((room) => room.timeline.events[id]).find(Boolean),
		loadFar: (_message, work) => work()
	};
	return { host, quotes: new Quotes(host), keptMessages, run, rooms };
}

describe('Quotes', () => {
	it('finds a quote loaded here, else kept on this device, all asked for at once in one read, and updates what reads it', async () => {
		const { quotes, keptMessages } = page({ kept: [10] });
		expect(quotes.resolve('1005')).toEqual(message(1005));
		let shown: MessageRecord | undefined;
		const stop = $effect.root(() => {
			$effect(() => {
				shown = quotes.resolve('10');
			});
		});
		flushSync();
		expect(quotes.resolve('20')).toBeUndefined();
		expect(quotes.state(message(1049), '10')).toBe('loading');
		await settle();
		flushSync();
		expect(shown).toEqual(message(10));
		expect(keptMessages).toHaveBeenCalledTimes(1);
		expect(keptMessages).toHaveBeenCalledWith('wss://a/', 'ada', ['10', '20']);
		// Each is looked for once.
		quotes.resolve('20');
		await settle();
		expect(keptMessages).toHaveBeenCalledTimes(1);
		stop();
	});

	it('says a quote not found is findable while loading back may reach it, from the reply’s room then a thread’s, and unavailable once past it', async () => {
		const { quotes, rooms } = page();
		quotes.resolve('500');
		quotes.resolve('2');
		await settle();
		expect(quotes.state(message(1049), '500')).toBe('findable');
		expect(quotes.rooms('t', '500')).toEqual(['general']);
		// Not loaded yet: not known.
		rooms.general = { ...rooms.general, loaded: false };
		expect(quotes.state(message(1049), '500')).toBe('loading');
		// Loaded back past it.
		rooms.general = { ...rooms.general, loaded: true, olderBefore: '400' };
		expect(quotes.state(message(1049), '500')).toBeUndefined();
	});

	it('follows one by loading back to it into the room, and calls it unavailable once loading finds it absent', async () => {
		const { quotes, run, host } = page();
		const reply = message(1049);
		expect(await quotes.find(reply, '500', { still: () => true })).toBe(true);
		expect(run).toHaveBeenLastCalledWith(expect.objectContaining({ rooms: ['general'], message: '500', show: true }));
		host.backfill = { ...host.backfill, run: vi.fn(async () => ({ end: 'absent' as const })) };
		quotes.resolve('600');
		await settle();
		expect(await quotes.find(reply, '600')).toBe(false);
		expect(quotes.state(reply, '600')).toBeUndefined();
	});

	it('loads one a page or so back by itself, once, without the bar', async () => {
		const { quotes, run } = page();
		quotes.resolve('900');
		await settle();
		// A hundred back, at one a second.
		expect(quotes.state(message(1049), '900')).toBe('findable');
		expect(quotes.state(message(1049), '900')).toBe('findable');
		await settle();
		expect(run).toHaveBeenCalledTimes(1);
		expect(run).toHaveBeenCalledWith(expect.objectContaining({ message: '900', show: false, quiet: true }));
		// Far back: only when followed.
		quotes.resolve('5');
		await settle();
		quotes.state(message(1049), '5');
		await settle();
		expect(run).toHaveBeenCalledTimes(1);
	});

	it('remembers per server and account, and looks again once keeping comes back', async () => {
		const { quotes, host, keptMessages } = page({ kept: [10] });
		quotes.resolve('10');
		await settle();
		expect(quotes.resolve('10')).toEqual(message(10));
		host.you = 'grace';
		expect(quotes.resolve('10')).toBeUndefined();
		await settle();
		expect(keptMessages).toHaveBeenLastCalledWith('wss://a/', 'grace', ['10']);
		host.you = 'ada';
		const keeper = host.keeper;
		host.keeper = undefined;
		expect(quotes.resolve('10')).toBeUndefined();
		expect(quotes.lookingUp('10')).toBe(false);
		host.keeper = keeper;
		expect(quotes.resolve('10')).toBeUndefined();
		expect(quotes.lookingUp('10')).toBe(true);
		await settle();
		expect(quotes.resolve('10')).toEqual(message(10));
		expect(keptMessages).toHaveBeenCalledTimes(3);
	});
});
