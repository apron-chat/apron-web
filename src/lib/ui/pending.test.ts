import { describe, expect, it } from 'vitest';
import { pendingMenu, pendingState, unclaimedTail, waitLabel, type PendingItem } from './pending';
import type { QueuedAction } from './storage';

const about = { text: 'Hello', who: 'Ada' };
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
	it('offers each kind’s own way back while it waits, and says what it waits for', () => {
		const offline = (action: QueuedAction) => pendingMenu(item(action), false, undefined, 0);
		expect(offline({ kind: 'message', id: 'a', at: 0, text: 'hi' })).toMatchObject({ title: 'Message · waiting to send', detail: 'Sends when you’re back online', tone: 'waiting' });
		expect(commands(offline({ kind: 'message', id: 'a', at: 0, text: 'hi' }))).toEqual(['edit:Edit', 'discard:Discard']);
		expect(commands(offline({ kind: 'edit', id: 'a', at: 0, target: 'm', text: 'x', about }))).toEqual(['edit:Edit again', 'discard:Discard edit']);
		expect(commands(offline({ kind: 'delete', id: 'a', at: 0, target: 'm', about }))).toEqual(['discard:Keep message']);
		expect(commands(offline({ kind: 'reactions', id: 'a', at: 0, target: 'm', emojis: ['👍'], was: [], about }))).toEqual(['discard:Undo reaction']);
	});

	it('takes nothing back that went once or is going now, the server may have it, and says so', () => {
		const sent = pendingMenu(item({ kind: 'delete', id: 'a', at: 0, target: 'm', about, sent: true }), true, undefined, 0);
		expect(sent).toMatchObject({ detail: 'Waiting for the server', note: 'Sent once already, so it goes again as it was', items: [{ command: 'discard', disabled: true }] });
		const going = pendingMenu(item({ kind: 'message', id: 'a', at: 0, text: 'hi' }), true, 'a', 0);
		expect(going).toMatchObject({ detail: 'Sending…', note: 'Being sent: it can’t be changed now' });
		expect(going.items.map((each) => [each.command, each.disabled])).toEqual([['edit', true], ['discard', true]]);
		expect(pendingMenu(item({ kind: 'message', id: 'a', at: 0, text: 'hi' }), true, undefined, 0).note).toBeUndefined();
	});

	it('says when and why it tries again, with Retry now unless the server asked for the wait', () => {
		const action: QueuedAction = { kind: 'message', id: 'a', at: 0, text: 'hi' };
		const internal = pendingMenu(item(action, 'retrying', { id: 'a', until: 12_000, why: 'The server had a problem', rateLimited: false }), true, undefined, 0);
		expect(internal).toMatchObject({ title: 'Message · trying again in 12 s', detail: 'The server had a problem', tone: 'retrying' });
		expect(commands(internal)).toEqual(['retry-now:Retry now', 'edit:Edit', 'discard:Discard']);
		const limited = pendingMenu(item(action, 'retrying', { id: 'a', until: 90_000, why: 'The server asked to wait', rateLimited: true }), true, undefined, 0);
		expect(limited.title).toBe('Message · trying again in 2 min');
		expect(commands(limited)).toEqual(['edit:Edit', 'discard:Discard']);
	});

	it('asks you once it was refused: Retry, Edit, Discard', () => {
		const menu = pendingMenu(item({ kind: 'message', id: 'a', at: 0, text: 'hi', failed: 'Too long' }, 'failed'), true, undefined, 0);
		expect(menu).toMatchObject({ title: 'Couldn’t send · message', detail: 'Too long', tone: 'failed' });
		expect(commands(menu)).toEqual(['retry:Retry', 'edit:Edit', 'discard:Discard']);
	});

	it('counts down in seconds, then minutes', () => {
		expect(waitLabel(400)).toBe('1 s');
		expect(waitLabel(59_000)).toBe('59 s');
		expect(waitLabel(61_000)).toBe('2 min');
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
