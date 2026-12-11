import { describe, expect, it } from 'vitest';
import { pendingLabel, pendingMenu, pendingState, tailClaims, type PendingItem } from './pending';
import type { QueuedAction } from './storage';

const about = { text: 'Hello', who: 'Ada' };
const NONE: ReadonlySet<string> = new Set();
const item = (action: QueuedAction, state: PendingItem['state'] = 'waiting', hold?: PendingItem['hold']): PendingItem => ({ key: 'k', action, state, ...(hold ? { hold } : {}) });
/** Its buttons, the corner's (taking it back) last. */
const commands = (menu: ReturnType<typeof pendingMenu>) => [...menu.items.map((each) => `${each.command}:${each.label}`), ...(menu.discardable ? ['discard'] : [])];

describe('pendingState', () => {
	it('is failed when refused, retrying while it is what holds the queue back, else waiting', () => {
		const hold = { id: 'a', until: 0, why: 'x', rateLimited: false };
		expect(pendingState({ kind: 'delete', id: 'a', at: 0, target: 'm', about, failed: 'no' }, hold)).toBe('failed');
		expect(pendingState({ kind: 'delete', id: 'a', at: 0, target: 'm', about }, hold)).toBe('retrying');
		expect(pendingState({ kind: 'delete', id: 'b', at: 0, target: 'm', about }, hold)).toBe('waiting');
	});
});

describe('pendingMenu', () => {
	it('offers each kind’s own way back while it waits', () => {
		const offline = (action: QueuedAction) => pendingMenu(item(action), false, NONE);
		expect(offline({ kind: 'message', id: 'a', at: 0, text: 'hi' })).toMatchObject({ kind: 'Message', status: 'Queued', tone: 'waiting' });
		expect(offline({ kind: 'message', id: 'a', at: 0, text: 'hi' }).detail).toBeUndefined();
		expect(commands(offline({ kind: 'message', id: 'a', at: 0, text: 'hi' }))).toEqual(['edit:Edit', 'discard']);
		expect(commands(offline({ kind: 'edit', id: 'a', at: 0, target: 'm', text: 'x', about }))).toEqual(['edit:Edit again', 'discard']);
		expect(commands(offline({ kind: 'delete', id: 'a', at: 0, target: 'm', about }))).toEqual(['discard']);
		expect(commands(offline({ kind: 'reactions', id: 'a', at: 0, target: 'm', emojis: ['👍'], was: [], about }))).toEqual(['discard']);
	});

	it('names a message’s files after its text', () => {
		const files = [{ key: 'a/0', title: 'shot.png', type: 'image/png', size: 3 }, { key: 'a/1', title: 'notes.txt', type: 'text/plain', size: 3 }];
		expect(pendingMenu(item({ kind: 'message', id: 'a', at: 0, text: 'look', files }), false, NONE).preview).toBe('look · shot.png, notes.txt');
		expect(pendingMenu(item({ kind: 'message', id: 'a', at: 0, text: '', files }), false, NONE).preview).toBe('shot.png, notes.txt');
	});

	it('lets one gone once be discarded between tries, not edited; while a try is out, a spinner instead', () => {
		const sent = pendingMenu(item({ kind: 'message', id: 'a', at: 0, text: 'hi', sent: { embeds: [] } }), true, NONE);
		expect(sent).toMatchObject({ kind: 'Message', status: 'Queued', items: [], discardable: true });
		expect(sent.busy).toBeUndefined();
		const retrying = pendingMenu(item({ kind: 'delete', id: 'a', at: 0, target: 'm', about, sent: true }, 'retrying', { id: 'a', until: 0, why: 'No answer', rateLimited: false }), true, NONE);
		expect(commands(retrying)).toEqual(['retry-now:Retry now', 'discard']);
		const going = pendingMenu(item({ kind: 'message', id: 'a', at: 0, text: 'hi', sent: { embeds: [] } }), true, new Set(['a']));
		expect(going).toMatchObject({ kind: 'Message', status: 'Sending', items: [], busy: true });
		expect(going.discardable).toBeUndefined();
		// Still waiting for its link previews, it hasn't gone: taken back then, it doesn't.
		const previewing = pendingMenu(item({ kind: 'message', id: 'a', at: 0, text: 'hi' }), true, new Set(['a']));
		expect(previewing).toMatchObject({ status: 'Sending' });
		expect(commands(previewing)).toEqual(['edit:Edit', 'discard']);
	});

	it('says it tries again, with the server’s words, and Retry now unless the server asked for the wait', () => {
		// Retrying, it has gone once (`sent`): the server may have it, so it isn't offered to edit.
		const action: QueuedAction = { kind: 'message', id: 'a', at: 0, text: 'hi', sent: { embeds: [], since: '1' } };
		const internal = pendingMenu(item(action, 'retrying', { id: 'a', until: 12_000, why: 'Database busy', rateLimited: false }), true, NONE);
		expect(internal).toMatchObject({ kind: 'Message', status: 'Retrying', detail: 'Error: Database busy', tone: 'retrying' });
		expect(commands(internal)).toEqual(['retry-now:Retry now', 'discard']);
		const limited = pendingMenu(item(action, 'retrying', { id: 'a', until: 90_000, why: 'Rate limited', rateLimited: true }), true, NONE);
		expect(limited).toMatchObject({ status: 'Retrying', detail: 'Error: Rate limited' });
		expect(commands(limited)).toEqual(['discard']);
	});

	it('says why what waits behind a wait the server asked of every room waits', () => {
		const menu = pendingMenu(item({ kind: 'message', id: 'b', at: 0, text: 'hi' }, 'waiting', { id: 'a', until: 30_000, why: 'Rate limited', rateLimited: true }), true, NONE);
		expect(menu).toMatchObject({ status: 'Queued', detail: 'Error: Rate limited' });
	});

	it('shows a line of what it does: its text without markdown, the text it deletes, the reactions and their message', () => {
		const line = (action: QueuedAction) => pendingMenu(item(action), false, NONE).preview;
		expect(line({ kind: 'message', id: 'a', at: 0, text: 'Ship **it**\n\nnow' })).toBe('Ship it now');
		expect(line({ kind: 'edit', id: 'a', at: 0, target: 'm', text: 'Fixed', about })).toBe('Fixed');
		expect(line({ kind: 'delete', id: 'a', at: 0, target: 'm', about })).toBe('Hello');
		expect(line({ kind: 'reactions', id: 'a', at: 0, target: 'm', emojis: ['👍'], was: ['❤️'], about })).toBe('👍 −❤️ · Hello');
	});

	it('asks you once it was refused: Retry, Edit, and taking it back in the corner', () => {
		const menu = pendingMenu(item({ kind: 'message', id: 'a', at: 0, text: 'hi', failed: 'Too long' }, 'failed'), true, NONE);
		expect(menu).toMatchObject({ kind: 'Message', status: 'Failed', detail: 'Error: Too long', tone: 'failed' });
		expect(menu.note).toBeUndefined();
		expect(commands(menu)).toEqual(['retry:Retry', 'edit:Edit', 'discard']);
		// Given up on, gone once with no answer that says so: it may have gone through.
		const unsure = pendingMenu(item({ kind: 'message', id: 'a', at: 0, text: 'hi', sent: { embeds: [] }, failed: 'No answer' }, 'failed'), true, NONE);
		expect(unsure).toMatchObject({ note: 'May have gone through' });
		expect(commands(unsure)).toEqual(['retry:Retry', 'edit:Edit', 'discard']);
	});
});

describe('pendingLabel', () => {
	it('names the action and its state, or that it is going now', () => {
		const item: PendingItem = { key: 'k', action: { kind: 'message', id: 'm1', at: 0, text: 'hi' }, state: 'waiting' };
		expect(pendingLabel(item)).toBe('Message: queued');
		expect(pendingLabel(item, true)).toBe('Message: sending');
	});
});

describe('tailClaims', () => {
	const sent = (id: string, text: string, since = '100') => ({ action: { kind: 'message' as const, id, at: 0, text, sent: { embeds: [], ...(since ? { since } : {}) } } });
	const timeline = (...records: [id: string, from: string, text: string][]) => ({
		order: records.map(([id]) => id),
		events: Object.fromEntries(records.map(([id, from, text]) => [id, { from: { user_id: from }, body: { text } }]))
	});
	const claimed = (claims: Map<{ action: { id: string } }, string>) => [...claims].map(([item, id]) => [item.action.id, id]);

	it('claims what arrived before its answer, as the message it is: yours, the same text, newer than the room was as it went', () => {
		const tail = [sent('q1', 'hi'), sent('q2', 'hi'), { action: { kind: 'message' as const, id: 'q3', at: 0, text: 'hi' } }];
		expect(tailClaims(tail, timeline(['90', 'me', 'hi'], ['101', 'ada', 'hi']), 'me').size).toBe(0);
		// One copy is claimed once: the second of the same text still shows, and one not gone yet always does.
		expect(claimed(tailClaims(tail, timeline(['90', 'me', 'hi'], ['101', 'me', 'hi']), 'me'))).toEqual([['q1', '101']]);
		expect(claimed(tailClaims(tail, timeline(['101', 'me', 'hi'], ['102', 'me', 'hi']), 'me'))).toEqual([['q1', '101'], ['q2', '102']]);
		expect(tailClaims(tail, timeline(['101', 'me', 'other']), 'me').size).toBe(0);
	});

	it('claims nothing for one refused, or with no record of when it went', () => {
		const tail = [{ action: { ...sent('q1', 'hi').action, failed: 'No' } }, sent('q2', 'hi', '')];
		expect(tailClaims(tail, timeline(['101', 'me', 'hi']), 'me').size).toBe(0);
	});
});
