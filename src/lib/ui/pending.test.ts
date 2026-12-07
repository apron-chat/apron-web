import { describe, expect, it } from 'vitest';
import { pendingMenu, pendingState, waitLabel, type PendingItem } from './pending';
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

	it('takes nothing back that went once or is going now: the server may have it', () => {
		const sent = pendingMenu(item({ kind: 'delete', id: 'a', at: 0, target: 'm', about, sent: true }), true, undefined, 0);
		expect(sent).toMatchObject({ detail: 'Sending…', items: [] });
		expect(pendingMenu(item({ kind: 'message', id: 'a', at: 0, text: 'hi' }), true, 'a', 0).items).toEqual([]);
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
