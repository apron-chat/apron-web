import { describe, expect, it } from 'vitest';
import { pendingMenu, pendingState, unclaimedTail, type PendingItem } from './pending';
import type { QueuedAction } from './storage';

const about = { text: 'Hello', who: 'Ada' };
const NONE: ReadonlySet<string> = new Set();
const item = (action: QueuedAction, state: PendingItem['state'] = 'waiting', hold?: PendingItem['hold']): PendingItem => ({ key: 'k', action, state, ...(hold ? { hold } : {}) });
const commands = (menu: ReturnType<typeof pendingMenu>) => menu.items.map((each) => `${each.command}:${each.label}`);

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
		expect(commands(offline({ kind: 'message', id: 'a', at: 0, text: 'hi' }))).toEqual(['edit:Edit', 'discard:Discard']);
		expect(commands(offline({ kind: 'edit', id: 'a', at: 0, target: 'm', text: 'x', about }))).toEqual(['edit:Edit again', 'discard:Discard edit']);
		expect(commands(offline({ kind: 'delete', id: 'a', at: 0, target: 'm', about }))).toEqual(['discard:Keep message']);
		expect(commands(offline({ kind: 'reactions', id: 'a', at: 0, target: 'm', emojis: ['👍'], was: [], about }))).toEqual(['discard:Undo reaction']);
	});

	it('takes nothing back that went once or is going now: the server may have it', () => {
		const sent = pendingMenu(item({ kind: 'delete', id: 'a', at: 0, target: 'm', about, sent: true }), true, NONE);
		expect(sent).toMatchObject({ items: [{ command: 'discard', disabled: true }] });
		expect(sent.note).toBeUndefined();
		const going = pendingMenu(item({ kind: 'message', id: 'a', at: 0, text: 'hi', sent: { embeds: [] } }), true, new Set(['a']));
		expect(going).toMatchObject({ kind: 'Message', status: 'Sending' });
		expect(going.items.map((each) => [each.command, each.disabled])).toEqual([['edit', true], ['discard', true]]);
		// Still waiting for its link previews, it hasn't gone: taken back then, it doesn't.
		const previewing = pendingMenu(item({ kind: 'message', id: 'a', at: 0, text: 'hi' }), true, new Set(['a']));
		expect(previewing).toMatchObject({ status: 'Sending' });
		expect(previewing.items.some((each) => each.disabled)).toBe(false);
		// An add of people is never marked gone once: it's locked while it goes.
		const adding = pendingMenu(item({ kind: 'members', id: 'a', at: 0, userIds: ['u'], names: ['Bo'] }), true, new Set(['a']));
		expect(adding).toMatchObject({ kind: 'Add member', status: 'Sending', items: [{ command: 'discard', disabled: true }] });
	});

	it('says it tries again, with the server’s words, and Retry now unless the server asked for the wait', () => {
		const action: QueuedAction = { kind: 'message', id: 'a', at: 0, text: 'hi' };
		const internal = pendingMenu(item(action, 'retrying', { id: 'a', until: 12_000, why: 'Database busy', rateLimited: false }), true, NONE);
		expect(internal).toMatchObject({ kind: 'Message', status: 'Retrying', detail: 'Database busy', tone: 'retrying' });
		expect(commands(internal)).toEqual(['retry-now:Retry now', 'edit:Edit', 'discard:Discard']);
		const limited = pendingMenu(item(action, 'retrying', { id: 'a', until: 90_000, why: 'Rate limited', rateLimited: true }), true, NONE);
		expect(limited).toMatchObject({ status: 'Retrying', detail: 'Rate limited' });
		expect(commands(limited)).toEqual(['edit:Edit', 'discard:Discard']);
	});

	it('says why what waits behind a wait the server asked of every room waits', () => {
		const menu = pendingMenu(item({ kind: 'message', id: 'b', at: 0, text: 'hi' }, 'waiting', { id: 'a', until: 30_000, why: 'Rate limited', rateLimited: true }), true, NONE);
		expect(menu).toMatchObject({ status: 'Queued', detail: 'Rate limited' });
	});

	it('asks you once it was refused: Retry, Edit, Discard', () => {
		const menu = pendingMenu(item({ kind: 'message', id: 'a', at: 0, text: 'hi', failed: 'Too long' }, 'failed'), true, NONE);
		expect(menu).toMatchObject({ kind: 'Message', status: 'Failed', detail: 'Too long', tone: 'failed' });
		expect(menu.note).toBeUndefined();
		expect(commands(menu)).toEqual(['retry:Retry', 'edit:Edit', 'discard:Discard']);
		// Given up on, gone once with no answer that says so: it may have gone through.
		const unsure = pendingMenu(item({ kind: 'message', id: 'a', at: 0, text: 'hi', sent: { embeds: [] }, failed: 'No answer' }, 'failed'), true, NONE);
		expect(unsure).toMatchObject({ note: 'May have gone through' });
		expect(commands(unsure)).toEqual(['retry:Retry', 'edit:Edit', 'discard:Discard']);
	});
});

describe('unclaimedTail', () => {
	const sent = (id: string, text: string) => ({ action: { kind: 'message' as const, id, at: 0, text, sent: { embeds: [] } } });
	const timeline = (...records: [id: string, from: string, text: string][]) => ({
		order: records.map(([id]) => id),
		events: Object.fromEntries(records.map(([id, from, text]) => [id, { from: { user_id: from }, body: { text } }]))
	});

	it('leaves out what arrived before its answer: yours, the same text, newer than the room was as it went', () => {
		const tail = [sent('q1', 'hi'), sent('q2', 'hi'), { action: { kind: 'message' as const, id: 'q3', at: 0, text: 'hi' } }];
		const since = (id: string) => (id === 'q3' ? undefined : '100');
		expect(unclaimedTail(tail, timeline(['90', 'me', 'hi'], ['101', 'ada', 'hi']), 'me', since)).toBe(tail);
		// One copy is claimed once: the second of the same text still shows, and one not gone yet always does.
		expect(unclaimedTail(tail, timeline(['90', 'me', 'hi'], ['101', 'me', 'hi']), 'me', since).map((each) => each.action.id)).toEqual(['q2', 'q3']);
		expect(unclaimedTail(tail, timeline(['101', 'me', 'hi'], ['102', 'me', 'hi']), 'me', since).map((each) => each.action.id)).toEqual(['q3']);
		expect(unclaimedTail(tail, timeline(['101', 'me', 'other']), 'me', since)).toBe(tail);
	});

	it('claims nothing for one refused, or with no record of when it went', () => {
		const tail = [{ action: { ...sent('q1', 'hi').action, failed: 'No' } }, sent('q2', 'hi')];
		expect(unclaimedTail(tail, timeline(['101', 'me', 'hi']), 'me', (id) => (id === 'q1' ? '100' : undefined))).toBe(tail);
	});
});
