import { flushSync } from 'svelte';
import { describe, expect, it, vi } from 'vitest';
import type { MessageRecord } from '$lib/protocol/types';
import { KeptMessages, type KeptMessagesHost } from './kept-messages.svelte';

const record = (id: string): MessageRecord => ({ message_id: id, log_id: id, room_id: 'general', from: { user_id: 'ada' }, body: { text: `kept ${id}` } });

/** A keeper that keeps `ids` for `you` on `server`, and counts its reads. */
function keeperOf(ids: string[], server = 'wss://a/', you = 'ada') {
	const keptMessages = vi.fn(async (asked: string, account: string, wanted: readonly string[]) =>
		new Map(asked === server && account === you ? wanted.filter((id) => ids.includes(id)).map((id) => [id, record(id)] as const) : []));
	return { keptMessages };
}

/** Lets the microtask that reads and the read itself finish. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('KeptMessages', () => {
	it('looks up what is asked for in one read, says so meanwhile, and then hands back what is kept or null', async () => {
		const keeper = keeperOf(['1']);
		const kept = new KeptMessages({ keeper, server: 'wss://a/', you: 'ada' });
		expect(kept.get('1')).toBeUndefined();
		expect(kept.get('2')).toBeUndefined();
		expect(kept.looking('1')).toBe(true);
		await settle();
		expect(keeper.keptMessages).toHaveBeenCalledTimes(1);
		expect(keeper.keptMessages).toHaveBeenCalledWith('wss://a/', 'ada', ['1', '2']);
		expect(kept.get('1')).toEqual(record('1'));
		expect(kept.get('2')).toBeNull();
		expect(kept.looking('1')).toBe(false);
		expect(kept.looking('2')).toBe(false);
		// Each is looked for once.
		await settle();
		expect(keeper.keptMessages).toHaveBeenCalledTimes(1);
	});

	it('updates what reads it once a lookup lands', async () => {
		const kept = new KeptMessages({ keeper: keeperOf(['1']), server: 'wss://a/', you: 'ada' });
		let shown: MessageRecord | null | undefined;
		const stop = $effect.root(() => {
			$effect(() => {
				shown = kept.get('1');
			});
		});
		flushSync();
		expect(shown).toBeUndefined();
		await settle();
		flushSync();
		expect(shown).toEqual(record('1'));
		stop();
	});

	it('reads nothing without a keeper, and starts over for another account', async () => {
		const host: { -readonly [K in keyof KeptMessagesHost]: KeptMessagesHost[K] } = { keeper: undefined, server: 'wss://a/', you: 'ada' };
		const kept = new KeptMessages(host);
		expect(kept.get('1')).toBeNull();
		expect(kept.looking('1')).toBe(false);
		host.keeper = keeperOf(['1'], 'wss://a/', 'grace');
		expect(kept.get('1')).toBeUndefined();
		await settle();
		expect(kept.get('1')).toBeNull();
		host.you = 'grace';
		expect(kept.get('1')).toBeUndefined();
		await settle();
		expect(kept.get('1')).toEqual(record('1'));
	});

	it('looks again once keeping comes back, rather than hand back what was found in history since gone', async () => {
		const host: { -readonly [K in keyof KeptMessagesHost]: KeptMessagesHost[K] } = { keeper: keeperOf(['1']), server: 'wss://a/', you: 'ada' };
		const kept = new KeptMessages(host);
		kept.get('1');
		await settle();
		expect(kept.get('1')).toEqual(record('1'));
		const keeper = host.keeper;
		host.keeper = undefined;
		expect(kept.get('1')).toBeNull();
		// Kept again, and empty now.
		host.keeper = keeperOf([]);
		expect(kept.get('1')).toBeUndefined();
		await settle();
		expect(kept.get('1')).toBeNull();
		expect(keeper).not.toBe(host.keeper);
	});
});
