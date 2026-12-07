import { describe, expect, it } from 'vitest';
import type { MessageRecord } from '$lib/protocol/types';
import { MentionTracker } from './mentions.svelte';
import { roomSnapshot as room } from '$lib/test/builders';

const me = { user_id: 'guest_me', name: 'sam' };

const mention = (id: number, roomId: string, log = id): MessageRecord => ({
	message_id: String(id), log_id: String(log), room_id: roomId, from: { user_id: 'ada' }, body: { text: `@guest_me look ${id}`, mentions: ['guest_me'] }
});

const plain = (id: number, roomId: string, text: string, log = id): MessageRecord => ({
	message_id: String(id), log_id: String(log), room_id: roomId, from: { user_id: 'ada' }, body: { text }
});

describe('mention tracking', () => {
	it('never pings history, including a thread’s history loaded after it was first seen', () => {
		const tracker = new MentionTracker();
		const general = room('general', [mention(10, 'general')], { latestLogId: '10' });
		const thread = room('t1', [], { parentRoomId: 'general', latestLogId: '20', loaded: false });
		tracker.observe([general, thread], me, 'general', true);
		// The thread's history arrives when it is opened: older than its watermark, so no ping.
		tracker.observe([general, room('t1', [mention(15, 't1'), mention(20, 't1')], { parentRoomId: 'general', latestLogId: '20' })], me, 'general', true);
		expect(tracker.pinged).toEqual([]);
		expect(tracker.byRoom).toEqual({});
		tracker.dispose();
	});

	it('pings new arrivals and badges a thread’s mentions on the thread alone, which the sidebar lists under its room', () => {
		const tracker = new MentionTracker();
		const general = room('general', [], { latestLogId: '10' });
		const thread = room('t1', [], { parentRoomId: 'general', latestLogId: '10' });
		tracker.observe([general, thread], me, 'general', true);
		const arrived = tracker.observe([general, room('t1', [mention(30, 't1')], { parentRoomId: 'general' })], me, 'general', true);
		expect(arrived.map((event) => event.message_id)).toEqual(['30']);
		expect(tracker.pinged).toEqual(['30']);
		expect(tracker.byRoom).toEqual({ t1: 1 });
		// In the open pane, above the fold: it joins the jump bar instead.
		tracker.observe([room('general', [mention(40, 'general')]), room('t1', [mention(30, 't1')], { parentRoomId: 'general' })], me, 'general', false);
		expect(tracker.unseen).toEqual(['40']);
		expect(tracker.byRoom).toEqual({ t1: 1 });
		// A mention in the room itself, read elsewhere, badges the room; opening the thread clears only the thread's.
		tracker.observe([room('general', [mention(40, 'general'), mention(50, 'general')]), room('t1', [mention(30, 't1')], { parentRoomId: 'general' })], me, 'elsewhere', true);
		expect(tracker.byRoom).toEqual({ general: 1, t1: 1 });
		tracker.clearRoom('t1');
		expect(tracker.byRoom).toEqual({ general: 1 });
		tracker.dispose();
	});

	it('counts mentions in history after your read position on their row, without a ping, until read past', () => {
		const tracker = new MentionTracker();
		const dm = room('dm', [mention(10, 'dm'), mention(20, 'dm'), plain(25, 'dm', 'no mention'), mention(30, 'dm')], { latestLogId: '30' });
		const arrived = tracker.observe([dm, room('lobby', [mention(20, 'lobby')], { latestLogId: '20', joined: false })], me, 'general', true, () => '15');
		expect(arrived).toEqual([]);
		expect(tracker.pinged).toEqual([]);
		expect(tracker.byRoom).toEqual({ dm: 2 });
		// Where the server keeps no read cursors, the page knows no read position for this: nothing from before counts.
		const unsynced = new MentionTracker();
		unsynced.observe([dm], me, 'general', true, () => undefined);
		expect(unsynced.byRoom).toEqual({});
		// Opening it clears only what arrived while the page was open; reading past them clears these.
		tracker.clearRoom('dm');
		tracker.observe([dm], me, 'general', true, () => '15');
		expect(tracker.byRoom).toEqual({ dm: 2 });
		tracker.observe([dm], me, 'general', true, () => '30');
		expect(tracker.byRoom).toEqual({});
		// A live mention adds to it.
		tracker.observe([room('dm', [mention(10, 'dm'), mention(20, 'dm'), plain(25, 'dm', 'no mention'), mention(30, 'dm'), mention(40, 'dm')])], me, 'general', true, () => '15');
		expect(tracker.byRoom).toEqual({ dm: 3 });
		tracker.dispose();
	});

	it('goes by body.mentions alone, and pings an edit that adds you', () => {
		const tracker = new MentionTracker();
		tracker.observe([room('general', [], { latestLogId: '10' })], me, 'elsewhere', true);
		// Text that names you is not a mention; a listed mention need not be in the text.
		const quiet = plain(20, 'general', 'thanks @guest_me');
		const listed: MessageRecord = { ...plain(21, 'general', 'thanks everyone'), body: { text: 'thanks everyone', mentions: ['guest_me'] } };
		tracker.observe([room('general', [quiet, listed])], me, 'elsewhere', true);
		expect(tracker.pinged).toEqual(['21']);
		expect(tracker.byRoom).toEqual({ general: 1 });
		// An edit that adds you pings once; editing again does not.
		const edited: MessageRecord = { ...mention(20, 'general', 30) };
		tracker.observe([room('general', [edited, listed])], me, 'elsewhere', true);
		expect(tracker.pinged).toEqual(['21', '20']);
		tracker.observe([room('general', [mention(20, 'general', 31), listed])], me, 'elsewhere', true);
		expect(tracker.arrived).toBe(2);
		expect(tracker.byRoom).toEqual({ general: 2 });
		tracker.dispose();
	});

	it('does not ping a later snapshot of a message from before the watermark that it had not loaded', () => {
		const tracker = new MentionTracker();
		tracker.observe([room('general', [], { latestLogId: '10' })], me, 'elsewhere', true);
		// Republished after its author's user_id changed (or edited) at log 30, but posted at 5, before the watermark.
		tracker.observe([room('general', [mention(5, 'general', 30), mention(31, 'general')])], me, 'elsewhere', true);
		expect(tracker.pinged).toEqual(['31']);
		tracker.dispose();
	});
});
