import { describe, expect, it } from 'vitest';
import type { MessageRecord } from '$lib/protocol/types';
import { UnreadTracker, countElsewhere, mutedMentions, sameCounts } from './unread.svelte';
import { tabRoom, tabTitle } from './attention';
import { messageRecord, roomSnapshot as room } from '$lib/test/builders';

const me = { user_id: 'guest_me', name: 'sam' };

const message = (id: number, roomId: string, from = 'ada', fields: Partial<MessageRecord> = {}): MessageRecord => messageRecord(id, roomId, { from: { user_id: from }, ...fields });

describe('unread tracking', () => {
	it('counts arrivals from others that still stand, never history or your own messages', () => {
		const tracker = new UnreadTracker();
		tracker.observe([room('general', [message(10, 'general')], { latestLogId: '10' }), room('random', [], { latestLogId: '10' })], me, 'general', true);
		expect(tracker.total).toBe(0);
		tracker.observe([
			room('general', [message(10, 'general')]),
			room('random', [message(20, 'random'), message(21, 'random', me.user_id), message(22, 'random')])
		], me, 'general', true);
		expect(tracker.byRoom).toEqual({ random: 2 });
		expect(tracker.total).toBe(2);
		// One deleted since drops out.
		tracker.observe([room('general', [message(10, 'general')]), room('random', [message(20, 'random', 'ada', { deleted: true }), message(21, 'random', me.user_id), message(22, 'random')])], me, 'general', true);
		expect(tracker.total).toBe(1);
	});

	it('stops counting an arrival that became yours, as an account merged into yours shows', () => {
		const tracker = new UnreadTracker();
		tracker.observe([room('random', [], { latestLogId: '10' })], me, 'general', true);
		tracker.observe([room('random', [message(20, 'random', 'old_me'), message(21, 'random')])], me, 'general', true);
		expect(tracker.byRoom).toEqual({ random: 2 });
		// `old_me` was merged into yours: the timeline shows 20 as sent by you now.
		tracker.observe([room('random', [message(20, 'random', me.user_id), message(21, 'random')])], me, 'general', true);
		expect(tracker.byRoom).toEqual({ random: 1 });
	});

	it('leaves muted rooms, and threads of them, out of the count that alerts, while each keeps its own', () => {
		const tracker = new UnreadTracker();
		const rooms = (muted: boolean, messages: MessageRecord[][] = [[], [], []]) => [
			room('general', messages[0], { latestLogId: '10' }),
			room('random', messages[1], { latestLogId: '10', ...(muted ? { mutedUntil: true as const } : {}) }),
			room('t1', messages[2], { latestLogId: '10', parentRoomId: 'random' })
		];
		tracker.observe(rooms(false), me, undefined, false);
		const arrived = [[message(20, 'general')], [message(30, 'random'), message(31, 'random')], [message(40, 't1')]];
		tracker.observe(rooms(true, arrived), me, undefined, false);
		expect(tracker.byRoom).toEqual({ general: 1, random: 2, t1: 1 });
		expect(tracker.total).toBe(4);
		expect(tracker.alerting).toBe(1);
		expect(tracker.muted).toEqual({ random: 2, t1: 1 });
		// Unmuted, the room alerts again.
		tracker.observe(rooms(false, arrived), me, undefined, false);
		expect(tracker.alerting).toBe(4);
	});

	it('starts over on another server, where a room of the same name is another room', () => {
		const tracker = new UnreadTracker();
		tracker.observe([room('random', [message(20, 'random')], { latestLogId: '20' })], me, 'general', true);
		tracker.observe([room('random', [message(20, 'random'), message(22, 'random')])], me, 'general', true);
		expect(tracker.byRoom).toEqual({ random: 1 });
		tracker.reset();
		expect(tracker.total).toBe(0);
		expect(tracker.alerting).toBe(0);
		// The other server's `random` loads its history, after this page's old watermark: none of it arrived.
		tracker.observe([room('random', [message(30, 'random'), message(31, 'random')], { latestLogId: '31' })], me, 'general', true);
		expect(tracker.total).toBe(0);
	});

	it('clears a room once you read its end, or your read cursor or your own read position passes its arrivals', () => {
		const tracker = new UnreadTracker();
		tracker.observe([room('general', [], { latestLogId: '10' }), room('random', [], { latestLogId: '10' })], me, 'general', true);
		// Arrivals in the open pane count while you aren't reading its end (scrolled up, or the tab is hidden).
		const general = room('general', [message(20, 'general'), message(21, 'general')]);
		const random = room('random', [message(30, 'random'), message(31, 'random')]);
		tracker.observe([general, random], me, 'general', false);
		expect(tracker.byRoom).toEqual({ general: 2, random: 2 });
		tracker.observe([general, random], me, 'general', true);
		expect(tracker.byRoom).toEqual({ random: 2 });
		// Read on another device up to 30: only 31 is left.
		tracker.observe([general, { ...random, readMessageId: '30' }], me, 'general', true);
		expect(tracker.total).toBe(1);
		// Or up to how far you have read here, as given.
		tracker.observe([general, room('random', [message(30, 'random'), message(31, 'random'), message(32, 'random')])], me, 'general', true, () => '31');
		expect(tracker.byRoom).toEqual({ random: 1 });
	});

	it('keeps what came while the page was closed through a reload: loaded history after your read position, in joined rooms', () => {
		const tracker = new UnreadTracker();
		const general = room('general', [message(10, 'general'), message(20, 'general'), message(25, 'general', me.user_id), message(30, 'general'), message(35, 'general', 'ada', { deleted: true })], { latestLogId: '35' });
		const viewed = room('lobby', [message(10, 'lobby'), message(20, 'lobby')], { latestLogId: '20', joined: false });
		// Read through 15 here before the reload: 20 and 30 are from others and not deleted; 25 is yours.
		tracker.observe([general, viewed, room('random', [message(10, 'random')], { latestLogId: '10' })], me, 'dm', true, (entry) => (entry.id === 'random' ? undefined : '15'));
		expect(tracker.byRoom).toEqual({ general: 2 });
		// Reading the room's end, or a read position past them, clears them.
		tracker.observe([general], me, 'general', true, () => '15');
		expect(tracker.byRoom).toEqual({});
		tracker.observe([general], me, 'dm', true, () => '30');
		expect(tracker.byRoom).toEqual({});
	});

	it('counts no history where the server keeps no read cursors, as what you read on another device would count again', () => {
		const tracker = new UnreadTracker();
		const general = room('general', [message(10, 'general'), message(20, 'general')], { latestLogId: '20' });
		tracker.observe([general], me, 'dm', true, () => '15', false);
		expect(tracker.byRoom).toEqual({});
		// What arrives while the page is open still counts.
		tracker.observe([room('general', [message(10, 'general'), message(20, 'general'), message(30, 'general')])], me, 'dm', true, () => '15', false);
		expect(tracker.byRoom).toEqual({ general: 1 });
	});

	it('counts history once a read cursor arrives after the listing, as from a server that keeps them', () => {
		const tracker = new UnreadTracker();
		tracker.observe([room('general', [], { latestLogId: '30' })], me, 'dm', true);
		expect(tracker.total).toBe(0);
		// Its newest page loads, then the server's cursor for it (§4.6).
		const loaded = room('general', [message(10, 'general'), message(20, 'general'), message(30, 'general')], { latestLogId: '30' });
		tracker.observe([loaded], me, 'dm', true);
		expect(tracker.total).toBe(0);
		tracker.observe([{ ...loaded, readMessageId: '10' }], me, 'dm', true);
		expect(tracker.byRoom).toEqual({ general: 2 });
	});

	it('counts a room someone added you to from your join, also what was said there before this page saw it', () => {
		const tracker = new UnreadTracker();
		tracker.observe([room('general', [], { latestLogId: '10' })], me, 'general', true);
		// Added while away: the room arrives with its head past the join and the messages since.
		tracker.addedTo('dm');
		const joined = (dm: ReturnType<typeof room>) => ({ ...dm, timeline: { ...dm.timeline, memberships: [{ log_id: '15', entries: [{ user: me, joined: true }] }] } });
		tracker.observe([room('general'), room('dm', [], { latestLogId: '22' })], me, 'general', true);
		expect(tracker.total).toBe(0);
		// Its history loads: the join, one message before it, and two since.
		const loaded = joined(room('dm', [message(12, 'dm'), message(20, 'dm'), message(22, 'dm')], { latestLogId: '22' }));
		tracker.observe([room('general'), loaded], me, 'general', true);
		expect(tracker.byRoom).toEqual({ dm: 2 });
		// A later message adds to them, once.
		tracker.observe([room('general'), joined(room('dm', [message(12, 'dm'), message(20, 'dm'), message(22, 'dm'), message(30, 'dm')]))], me, 'general', true);
		expect(tracker.byRoom).toEqual({ dm: 3 });
		// Left, then added again later: what was said before this join doesn't count, though the room was seen before.
		tracker.addedTo('dm');
		const readded = { ...room('dm', [message(12, 'dm'), message(20, 'dm'), message(22, 'dm'), message(30, 'dm'), message(40, 'dm'), message(50, 'dm')]), timeline: { ...room('dm', [message(12, 'dm'), message(20, 'dm'), message(22, 'dm'), message(30, 'dm'), message(40, 'dm'), message(50, 'dm')]).timeline, memberships: [{ log_id: '15', entries: [{ user: me, joined: true }] }, { log_id: '35', entries: [{ user: me, joined: false }] }, { log_id: '45', entries: [{ user: me, joined: true }] }] } };
		tracker.observe([room('general'), readded], me, 'general', true);
		expect(tracker.byRoom).toEqual({ dm: 1 });
		// An older read position from before you left counts nothing before the join.
		tracker.observe([room('general'), readded], me, 'general', true, (entry) => (entry.id === 'dm' ? '12' : undefined));
		expect(tracker.byRoom).toEqual({ dm: 1 });
		// A room you joined yourself still counts only what arrives after this page saw it.
		tracker.observe([room('general'), readded, joined(room('mine', [message(20, 'mine')], { latestLogId: '20' }))], me, 'general', true);
		expect(tracker.byRoom).toEqual({ dm: 1 });
	});

	it('counts replies in a thread you are not reading, until you open it', () => {
		const tracker = new UnreadTracker();
		const thread = (messages: MessageRecord[]) => room('plans', messages, { parentRoomId: 'general', latestLogId: '10' });
		tracker.observe([room('general', [], { latestLogId: '10' }), thread([])], me, 'general', true);
		tracker.observe([room('general', []), thread([message(20, 'plans'), message(21, 'plans', me.user_id)])], me, 'general', true);
		expect(tracker.byRoom).toEqual({ plans: 1 });
		tracker.observe([room('general', []), thread([message(20, 'plans'), message(21, 'plans', me.user_id)])], me, 'plans', true);
		expect(tracker.byRoom).toEqual({});
	});

});

describe('mutedMentions', () => {
	it('counts the unread mentions in muted rooms, never more than a room has unread', () => {
		expect(mutedMentions({ random: 2, t1: 1 }, { random: 1, t1: 3, general: 5 })).toBe(2);
		expect(mutedMentions({}, { general: 5 })).toBe(0);
	});
});

describe('countElsewhere', () => {
	it('adds up every room but the one being read', () => {
		expect(countElsewhere({ general: 3, random: 2, thread_1: 4 }, 'random')).toBe(7);
		expect(countElsewhere({ general: 3 }, 'general')).toBe(0);
		expect(countElsewhere({ general: 3, random: 2 }, undefined)).toBe(5);
	});
});

describe('sameCounts', () => {
	it('says two per-room counts are the same when each room counts the same, in any order', () => {
		expect(sameCounts({ general: 3, random: 2 }, { random: 2, general: 3 })).toBe(true);
		expect(sameCounts({}, {})).toBe(true);
		expect(sameCounts({ general: 3 }, { general: 2 })).toBe(false);
		expect(sameCounts({ general: 3 }, { general: 3, random: 1 })).toBe(false);
		expect(sameCounts({ general: 3, random: 1 }, { general: 3 })).toBe(false);
	});
});

describe('tab title', () => {
	it('leads with the unread count and flashes for a mention', () => {
		expect(tabTitle(0, false)).toBe('Apron');
		expect(tabTitle(3, false)).toBe('(3) Apron');
		expect(tabTitle(1200, false)).toBe('(999+) Apron');
		expect(tabTitle(3, true)).toBe('@ You were mentioned');
	});

	it('names the thread, room and server, most specific first', () => {
		expect(tabTitle(0, false, { server: 'Example' })).toBe('Example · Apron');
		expect(tabTitle(0, false, { server: 'Example', room: 'general' })).toBe('general · Example · Apron');
		expect(tabTitle(2, false, { server: 'Example', room: 'general', thread: 'Deploy checklist' })).toBe('(2) Deploy checklist · general · Example · Apron');
		expect(tabTitle(3, true, { server: 'Example', room: 'general' })).toBe('@ You were mentioned');
	});

	it('says Apron once when the server has no name of its own', () => {
		expect(tabTitle(0, false, { server: 'Apron', room: 'general' })).toBe('general · Apron');
	});

	it('names a room by its title, unprefixed, and an untitled one by its #room_id', () => {
		expect(tabRoom({ id: 'eng', title: 'Engineering', record: { title: 'Engineering' } })).toBe('Engineering');
		expect(tabRoom({ id: 'general', title: 'general', record: { title: 'general' } })).toBe('general');
		expect(tabRoom({ id: 'priv_1', title: 'Ada Lovelace', namedForMembers: true, record: {} })).toBe('Ada Lovelace');
		expect(tabRoom({ id: 'eng', title: 'eng', record: { title: ' ' } })).toBe('#eng');
		expect(tabRoom({ id: 'eng', title: 'eng' })).toBe('#eng');
		expect(tabRoom({ id: 'eng', title: 'eng', record: { title: '\u202e' } })).toBe('#eng');
		expect(tabRoom({ id: '', title: 'Default room' })).toBe('Default room');
	});
});
