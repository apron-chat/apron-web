import { describe, expect, it, vi } from 'vitest';
import type { RoomSnapshot } from '$lib/protocol/client';
import { GAP_CHUNK, GAP_CONTEXT, HistoryGaps } from './history-gap.svelte';

/** A pane whose messages are `from` up to 399, by id; a far load brings in the rest down to 0. */
function setup(from = 300) {
	let order = Array.from({ length: 400 - from }, (_, n) => String(from + n));
	let open = 'general';
	const pane = () => ({ id: open, timeline: { order, events: Object.fromEntries(order.map((id) => [id, {}])) } }) as unknown as RoomSnapshot;
	const gaps = new HistoryGaps({ get pane() { return pane(); }, scope: 'wss://a/\nada', room: () => pane(), holdPlace: (work) => work() });
	const loadAll = async () => {
		order = Array.from({ length: 400 }, (_, n) => String(n));
		return 'found';
	};
	const elsewhere = () => (open = 'random');
	return { gaps, loadAll, elsewhere };
}

describe('HistoryGaps', () => {
	it('leaves what a far jump loaded between its message and what was shown undrawn, then draws it a chunk a frame when asked', async () => {
		const { gaps, loadAll } = setup();
		expect(await gaps.loadFar('5', loadAll)).toBe('found');
		expect(gaps.in('general')).toMatchObject({ below: String(5 + GAP_CONTEXT), above: '300' });
		expect(gaps.in('elsewhere')).toBeUndefined();
		const frames: FrameRequestCallback[] = [];
		vi.stubGlobal('requestAnimationFrame', (step: FrameRequestCallback) => frames.push(step));
		gaps.reveal();
		await Promise.resolve();
		expect(gaps.in('general')?.below).toBe(String(5 + GAP_CONTEXT + GAP_CHUNK));
		while (frames.length) {
			frames.shift()!(0);
			await Promise.resolve();
		}
		expect(gaps.in('general')).toBeUndefined();
		vi.unstubAllGlobals();
	});

	it('draws it all when the gap would be small, or the message wasn’t found', async () => {
		const near = setup(250);
		await near.gaps.loadFar('100', near.loadAll);
		expect(near.gaps.in('general')).toBeUndefined();
		const { gaps } = setup();
		await gaps.loadFar('5', async () => 'absent');
		expect(gaps.in('general')).toBeUndefined();
	});

	it('goes once the reader is elsewhere when a far jump ends, so the pane draws in full when next shown', async () => {
		const { gaps, elsewhere } = setup();
		await gaps.loadFar('5', async () => {
			elsewhere();
			return 'cancelled';
		});
		expect(gaps.in('general')).toBeUndefined();
	});
});
