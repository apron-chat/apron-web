import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { flushSync } from 'svelte';
import { createTimeline } from '$lib/protocol/reducer';
import { capabilitiesOf, type ChatClient, type ClientSnapshot, type RoomSnapshot } from '$lib/protocol/client';
import type { MessageRecord } from '$lib/protocol/types';
import { blankSnapshot, RECONNECT_QUIET_MS, SessionView, type HeldSession } from './session.svelte';

const message = (id: string, room = 'general'): MessageRecord => ({ message_id: id, log_id: id, room_id: room, from: { user_id: 'ada' }, body: { text: id } });

function room(id: string, ids: string[], fields: Partial<RoomSnapshot> = {}): RoomSnapshot {
	const timeline = { ...createTimeline(id), events: Object.fromEntries(ids.map((m) => [m, message(m, id)])), order: ids };
	return { id, title: id, joined: true, timeline, recovering: false, loaded: true, loading: false, notices: [], ...fields };
}

const ada = { user_id: 'ada', name: 'Ada' };
const kept: HeldSession = {
	rooms: [room('general', ['1', '2'], { recovering: true, loaded: false }), room('thread_1', ['3'], { parentRoomId: 'general', recovering: true, loaded: false })],
	activeRoom: 'general',
	you: ada,
	threadDirectory: { general: [{ id: 'thread_9', title: 'Older thread', joined: false } as never] }
};

const client = () => ({ selectRoom: vi.fn(), awaitRoom: vi.fn() }) as unknown as ChatClient & { selectRoom: ReturnType<typeof vi.fn>; awaitRoom: ReturnType<typeof vi.fn> };
const ready = (fields: Partial<ClientSnapshot> = {}): ClientSnapshot => ({ ...blankSnapshot(), status: 'connected', authenticated: true, you: ada, roomsListed: true, ...fields });

describe('SessionView, primed with a view kept on this device', () => {
	it('is in doubt while it connects with the view from before up, and says so after a while', () => {
		vi.useFakeTimers();
		onTestFinished(() => { vi.useRealTimers(); });
		const session = new SessionView();
		session.prime(kept);
		session.apply({ ...blankSnapshot(), status: 'connecting' }, client());
		flushSync();
		expect(session.connectionInDoubt).toBe(true);
		vi.advanceTimersByTime(5_000);
		expect(session.connectionWords).toBe('Connecting…');
		session.apply(ready({ rooms: [room('general', ['1', '2'])], activeRoom: 'general' }), client());
		flushSync();
		expect(session.connectionInDoubt).toBe(false);
		expect(session.connectionWords).toBeUndefined();
		session.dispose();
	});

	it('shows it while the session comes up, as catching up, and keeps nothing of it', () => {
		const session = new SessionView();
		session.prime(kept);
		flushSync();
		expect(session.showingHeld).toBe(true);
		expect(session.rooms.map((r) => r.id)).toEqual(['general', 'thread_1']);
		expect(session.activeRoom?.timeline.order).toEqual(['1', '2']);
		expect(session.activeRoomHeld).toBe(true);
		expect(session.you).toEqual(ada);
		expect(session.keepable).toBeUndefined();
		// The thread cards come from the same view as its messages.
		expect(session.threadSource('general').directory).toEqual(kept.threadDirectory!.general);
	});

	it('keeps the open room’s copy up while the live one recovers and its threads are listed, then changes over', () => {
		const session = new SessionView();
		const chat = client();
		session.prime(kept);
		const recovering = room('general', [], { recovering: true });
		session.apply(ready({ rooms: [recovering], activeRoom: 'general' }), chat);
		flushSync();
		expect(session.showingHeld).toBe(false);
		expect(session.activeRoom?.timeline.order).toEqual(['1', '2']);
		expect(session.activeRoomHeld).toBe(true);

		const live = room('general', ['1', '2', '4']);
		session.awaitThreads('general');
		session.apply(ready({ rooms: [live], activeRoom: 'general' }), chat);
		flushSync();
		// Recovered, but its threads aren't listed yet: still the copy, so its cards don't arrive on their own.
		expect(session.activeRoom?.timeline.order).toEqual(['1', '2']);

		session.awaitThreads(undefined);
		flushSync();
		expect(session.activeRoom).toBe(live);
		expect(session.activeRoomHeld).toBe(false);
		// Now the live view is what's held, and what's worth keeping.
		expect(session.keepable?.rooms).toEqual([live]);
	});

	it('opens the kept view’s room again once the server lists it', () => {
		const session = new SessionView();
		const chat = client();
		session.prime({ ...kept, activeRoom: 'thread_1' });
		// Until then, its history goes first.
		session.apply({ ...blankSnapshot(), status: 'connecting' }, chat);
		expect(chat.awaitRoom).toHaveBeenLastCalledWith('thread_1');
		session.apply(ready({ rooms: [room('general', []), room('thread_1', [])], activeRoom: 'general' }), chat);
		expect(chat.selectRoom).toHaveBeenCalledWith('thread_1');
		expect(chat.awaitRoom).toHaveBeenLastCalledWith(undefined);
	});

	it('stands in with its server frame until the server sends its own, which then stands in through a reconnect', () => {
		const frame = (agent: string) => ({ apron: 11, agent, auth: ['token'], capabilities: ['ext:media'] });
		const session = new SessionView();
		const chat = client();
		session.prime({ ...kept, server: frame('kept') });
		session.apply({ ...blankSnapshot(), status: 'connecting' }, chat);
		expect(session.server?.agent).toBe('kept');
		// The server's frame replaces the kept one, even through a drop before the session is ready.
		session.apply({ ...blankSnapshot(), status: 'connecting', server: frame('live') }, chat);
		expect(session.server?.agent).toBe('live');
		session.apply({ ...blankSnapshot(), status: 'reconnecting', disconnectedAt: 1 }, chat);
		expect(session.server?.agent).toBe('live');
		session.apply(ready({ server: frame('live'), rooms: [room('general', ['1'])], activeRoom: 'general' }), chat);
		expect(session.server?.agent).toBe('live');
		// A drop: the client forgets the frame, the held view (this connection's, not the kept one) keeps it.
		session.apply({ ...blankSnapshot(), status: 'reconnecting', disconnectedAt: 1 }, chat);
		expect(session.server?.agent).toBe('live');
		session.apply({ ...blankSnapshot(), status: 'offline' }, chat);
		expect(session.server).toBeUndefined();
		// A sign-out forgets it.
		const signedOut = new SessionView();
		signedOut.prime({ ...kept, server: frame('kept') });
		signedOut.forget();
		signedOut.apply({ ...blankSnapshot(), status: 'connecting' }, chat);
		expect(signedOut.server).toBeUndefined();
	});

	it('drops it when the session signs in as someone else, and comes too late once the session is ready', () => {
		const session = new SessionView();
		session.prime(kept);
		session.apply(ready({ you: { user_id: 'bo' }, roomsListed: false }), client());
		flushSync();
		expect(session.rooms).toEqual([]);
		expect(session.server).toBeUndefined();
		expect(session.showingHeld).toBe(false);
		// Primed once the session is ready, it comes too late.
		const late = new SessionView();
		late.apply(ready({ rooms: [room('general', ['9'])], activeRoom: 'general' }), client());
		late.prime(kept);
		flushSync();
		expect(late.activeRoom?.timeline.order).toEqual(['9']);
	});

	it('keeps a thread’s copy, not loaded on this connection, to stand in until it loads', () => {
		const session = new SessionView();
		const chat = client();
		session.prime(kept);
		const unloaded = room('thread_1', [], { parentRoomId: 'general', loaded: false });
		session.apply(ready({ rooms: [room('general', [], { recovering: true }), unloaded], activeRoom: 'general' }), chat);
		flushSync();
		expect(session.heldCopy(unloaded)?.timeline.order).toEqual(['3']);

		// The room recovers and its live view is held: the thread's copy stays held, and kept, in place of the empty room.
		const general = room('general', ['1', '2', '4']);
		session.apply(ready({ rooms: [general, unloaded], activeRoom: 'general' }), chat);
		flushSync();
		expect(session.activeRoom).toBe(general);
		expect(session.heldCopy(unloaded)?.timeline.order).toEqual(['3']);
		expect(session.keepable?.rooms.map((r) => r.timeline.order)).toEqual([['1', '2', '4'], ['3']]);

		// Loading, still the copy; loaded, or failed, the live one.
		expect(session.heldCopy({ ...unloaded, loading: true })?.timeline.order).toEqual(['3']);
		expect(session.heldCopy(room('thread_1', ['3', '5'], { parentRoomId: 'general' }))).toBeUndefined();
		expect(session.heldCopy(room('thread_1', [], { parentRoomId: 'general' }))).toBeUndefined();
		expect(session.heldCopy({ ...unloaded, recoveryError: 'History failed' })).toBeUndefined();
	});

	it('gives a thread card its copy’s messages while nothing has happened in the thread since', () => {
		const session = new SessionView();
		const chat = client();
		session.prime({ ...kept, rooms: [kept.rooms[0], { ...kept.rooms[1], latestLogId: '3' }] });
		const general = room('general', ['1', '2']);
		const thread = (head: string) => room('thread_1', [], { parentRoomId: 'general', loaded: false, latestLogId: head });
		session.apply(ready({ rooms: [general, thread('3')], activeRoom: 'general' }), chat);
		flushSync();
		const card = session.threadSource('general').rooms.find((r) => r.id === 'thread_1');
		expect(card?.timeline.order).toEqual(['3']);
		expect(card?.loaded).toBe(false);

		// A newer head: the copy's newest reply isn't the newest any more, so the card shows what's live.
		session.apply(ready({ rooms: [general, thread('6')], activeRoom: 'general' }), chat);
		flushSync();
		expect(session.threadSource('general').rooms.find((r) => r.id === 'thread_1')?.timeline.order).toEqual([]);
	});
});

describe('SessionView.starting', () => {
	it('is true until the rooms are listed, unless something went wrong', () => {
		const session = new SessionView();
		session.apply({ ...blankSnapshot(), status: 'connecting' }, client());
		flushSync();
		expect(session.starting).toBe(true);
		session.apply({ ...blankSnapshot(), status: 'offline' }, client());
		flushSync();
		expect(session.starting).toBe(false);
		session.apply({ ...blankSnapshot(), status: 'connecting', signInNeeded: 'webauthn' }, client());
		flushSync();
		expect(session.starting).toBe(false);
		session.apply(ready(), client());
		flushSync();
		expect(session.starting).toBe(false);
	});
});

describe('SessionView through a reconnect', () => {
	const server = { apron: 11, auth: ['token'], capabilities: ['history', 'rooms', 'status', 'embed:upload'] };
	const live = (fields: Partial<ClientSnapshot> = {}) => ready({ server, capabilities: capabilitiesOf(server), rooms: [room('general', ['1'])], activeRoom: 'general', passkeySession: true, signedInWith: 'token', signInMethods: ['token'], ...fields });
	const dropped = (at: number, fields: Partial<ClientSnapshot> = {}): ClientSnapshot => ({ ...blankSnapshot(), status: 'reconnecting', disconnectedAt: at, ...fields });

	it('keeps quiet for its first moments, from when it began trying where someone could see it', () => {
		vi.useFakeTimers();
		onTestFinished(() => { vi.useRealTimers(); });
		const session = new SessionView();
		session.apply(live(), client());
		session.apply(dropped(Date.now(), { retryingSince: Date.now() }), client());
		expect(session.reconnectQuiet).toBe(true);
		vi.advanceTimersByTime(RECONNECT_QUIET_MS - 1);
		expect(session.reconnectQuiet).toBe(true);
		// Through catching up after it's back, too: the moment counts from the start of the way back.
		session.apply(live({ rooms: [room('general', ['1'], { recovering: true })] }), client());
		expect(session.reconnectQuiet).toBe(true);
		vi.advanceTimersByTime(1);
		expect(session.reconnectQuiet).toBe(false);
		session.dispose();
	});

	it('counts a stall only while someone could see it: not the time a hidden tab waited', () => {
		vi.useFakeTimers();
		onTestFinished(() => { vi.useRealTimers(); });
		const session = new SessionView();
		session.apply(live(), client());
		// Dropped while hidden, and waited there a minute: not trying, so not stalled.
		const at = Date.now();
		session.apply(dropped(at), client());
		vi.advanceTimersByTime(60_000);
		session.apply(dropped(at), client());
		expect(session.stalled).toBe(false);
		expect(session.reconnectQuiet).toBe(false);
		// Shown again: quiet at first, and stalled only after the full window from there.
		session.apply(dropped(at, { retryingSince: Date.now() }), client());
		expect(session.reconnectQuiet).toBe(true);
		expect(session.stalled).toBe(false);
		vi.advanceTimersByTime(9_999);
		expect(session.stalled).toBe(false);
		vi.advanceTimersByTime(1);
		expect(session.stalled).toBe(true);
		session.dispose();
	});

	it('counts a stall from the check that found the socket dead, and not from a check it answered', () => {
		vi.useFakeTimers();
		onTestFinished(() => { vi.useRealTimers(); });
		const session = new SessionView();
		session.apply(live(), client());
		// Back after a while: the check is answered, and the next drop counts from itself.
		session.apply(live({ checkingConnection: true }), client());
		vi.advanceTimersByTime(3_000);
		session.apply(live(), client());
		vi.advanceTimersByTime(60_000);
		session.apply(dropped(Date.now(), { retryingSince: Date.now() }), client());
		vi.advanceTimersByTime(9_999);
		expect(session.stalled).toBe(false);
		vi.advanceTimersByTime(1);
		expect(session.stalled).toBe(true);
		session.apply(live(), client());
		// The check goes unanswered for 5 s, and the way back after it: stalled 10 s from the check, not from the drop.
		session.apply(live({ checkingConnection: true }), client());
		vi.advanceTimersByTime(5_000);
		session.apply(dropped(Date.now(), { retryingSince: Date.now() }), client());
		vi.advanceTimersByTime(4_999);
		expect(session.stalled).toBe(false);
		vi.advanceTimersByTime(1);
		expect(session.stalled).toBe(true);
		session.dispose();
	});

	it('says a long check in words, stalls while the check still waits, and counts afresh from Try Again', () => {
		vi.useFakeTimers();
		onTestFinished(() => { vi.useRealTimers(); });
		const session = new SessionView();
		const chat = Object.assign(client(), { retryNow: vi.fn() });
		session.apply(live(), chat);
		// Back after a while: a patient check (30 s) waits on a socket that may be dead.
		session.apply(live({ checkingConnection: true }), chat);
		flushSync();
		expect(session.connectionInDoubt).toBe(true);
		vi.advanceTimersByTime(4_999);
		expect(session.connectionWords).toBeUndefined();
		vi.advanceTimersByTime(1);
		expect(session.connectionWords).toBe('Connecting…');
		vi.advanceTimersByTime(4_999);
		expect(session.reconnectNeedsAttention).toBe(false);
		vi.advanceTimersByTime(1);
		// Ten seconds back, with the check still waiting: it needs you, as a stalled reconnect would.
		expect(session.stalled).toBe(true);
		expect(session.reconnectNeedsAttention).toBe(true);
		// Try Again drops the socket and starts over: its stall counts from now, not from the check.
		session.retryNow(chat);
		expect(chat.retryNow).toHaveBeenCalledOnce();
		session.apply(dropped(Date.now(), { retryingSince: Date.now() }), chat);
		flushSync();
		expect(session.stalled).toBe(false);
		expect(session.connectionWords).toBeUndefined();
		vi.advanceTimersByTime(5_000);
		expect(session.connectionWords).toBe('Reconnecting…');
		vi.advanceTimersByTime(4_999);
		expect(session.stalled).toBe(false);
		vi.advanceTimersByTime(1);
		expect(session.stalled).toBe(true);
		session.apply(live(), chat);
		flushSync();
		expect(session.connectionInDoubt).toBe(false);
		expect(session.connectionWords).toBeUndefined();
		session.dispose();
	});

	it('keeps what it showed of the session while reconnecting, stalled too, as offline', () => {
		vi.useFakeTimers();
		onTestFinished(() => { vi.useRealTimers(); });
		const session = new SessionView();
		session.apply(live(), client());
		flushSync();
		session.apply(dropped(Date.now(), { retryingSince: Date.now() }), client());
		flushSync();
		expect(session.ready).toBe(false);
		expect(session.steady).toBe(true);
		expect(session.capabilities.status).toBe(true);
		expect(session.capabilities['embed:upload']).toBe(true);
		expect(session.passkeySession).toBe(true);
		expect(session.signInMethods).toEqual(['token']);
		// Stalled: it says so, and keeps all the rest, so what this device keeps for the account still reads.
		vi.advanceTimersByTime(10_000);
		flushSync();
		expect(session.stalled).toBe(true);
		expect(session.reconnectNeedsAttention).toBe(true);
		expect(session.steady).toBe(true);
		expect(session.passkeySession).toBe(true);
		expect(session.signInMethods).toEqual(['token']);
		expect(session.capabilities.status).toBe(true);
		// Nothing that needs the server there and then is offered: it's read locally by now.
		expect(session.reachable).toBe(false);
		session.dispose();
	});

	it('keeps nothing through a reconnect once signed out or offline', () => {
		const session = new SessionView();
		session.apply(live(), client());
		session.apply({ ...blankSnapshot(), status: 'offline' }, client());
		session.apply(dropped(Date.now(), { retryingSince: Date.now() }), client());
		flushSync();
		expect(session.steady).toBe(false);
		expect(session.passkeySession).toBe(false);
		session.dispose();
	});
});

describe('SessionView with no network', () => {
	const server = { apron: 11, auth: ['token'], capabilities: ['history', 'rooms', 'status'] };
	const live = () => ready({ server, capabilities: capabilitiesOf(server), rooms: [room('general', ['1'])], activeRoom: 'general', signedInWith: 'token', signInMethods: ['token'] });
	const dropped = (at: number): ClientSnapshot => ({ ...blankSnapshot(), you: { user_id: 'ada' }, status: 'reconnecting', disconnectedAt: at, retryingSince: at });

	it('says it’s offline, past the quiet moments, and never that the way back needs you', () => {
		vi.useFakeTimers();
		onTestFinished(() => { vi.useRealTimers(); });
		const session = new SessionView();
		session.apply(live(), client());
		session.setNetwork(true);
		// Connected still: the network going says nothing until the connection goes with it.
		expect(session.offline).toBe(false);
		session.apply(dropped(Date.now()), client());
		expect([session.offline, session.offlineShown, session.away]).toEqual([true, false, true]);
		vi.advanceTimersByTime(60_000);
		session.apply(dropped(Date.now() - 60_000), client());
		expect(session.offlineShown).toBe(true);
		expect(session.stalled).toBe(true);
		expect(session.reconnectNeedsAttention).toBe(false);
		session.dispose();
	});

	it('counts the way back from the network’s return: quiet at first, stalled only after the full window', () => {
		vi.useFakeTimers();
		onTestFinished(() => { vi.useRealTimers(); });
		const session = new SessionView();
		session.apply(live(), client());
		session.setNetwork(true);
		const at = Date.now();
		session.apply(dropped(at), client());
		vi.advanceTimersByTime(60_000);
		session.setNetwork(false);
		expect(session.offline).toBe(false);
		expect(session.reconnectQuiet).toBe(true);
		expect(session.stalled).toBe(false);
		expect(session.reconnectNeedsAttention).toBe(false);
		vi.advanceTimersByTime(RECONNECT_QUIET_MS);
		expect(session.reconnectQuiet).toBe(false);
		vi.advanceTimersByTime(10_000);
		expect(session.stalled).toBe(true);
		session.dispose();
	});

	it('reads what this device holds once a way back outlasts its first moments, the browser online or not', () => {
		vi.useFakeTimers();
		onTestFinished(() => { vi.useRealTimers(); });
		const session = new SessionView();
		session.apply(live(), client());
		expect(session.readingLocally).toBe(false);
		// A bad connection: the browser says it's online, but the way back takes a while.
		expect(session.reachable).toBe(true);
		session.apply(dropped(Date.now()), client());
		expect([session.offline, session.readingLocally]).toEqual([false, false]);
		// Expected back in a moment: what needs the server can still be asked, and waits that moment.
		expect(session.reachable).toBe(true);
		vi.advanceTimersByTime(RECONNECT_QUIET_MS);
		expect([session.offline, session.readingLocally]).toEqual([false, true]);
		expect(session.reachable).toBe(false);
		// Back: it reads the server's again.
		session.apply(live(), client());
		expect(session.readingLocally).toBe(false);
		// Offline, at once.
		session.setNetwork(true);
		session.apply(dropped(Date.now()), client());
		expect([session.offline, session.readingLocally]).toEqual([true, true]);
		expect(session.reachable).toBe(false);
		session.dispose();
	});

	it('is not reading locally once disconnected on purpose', () => {
		vi.useFakeTimers();
		onTestFinished(() => { vi.useRealTimers(); });
		const session = new SessionView();
		session.apply(live(), client());
		session.apply({ ...blankSnapshot(), status: 'offline' }, client());
		vi.advanceTimersByTime(RECONNECT_QUIET_MS);
		expect(session.readingLocally).toBe(false);
		session.dispose();
	});

	it('is not offline once disconnected on purpose', () => {
		const session = new SessionView();
		session.apply(live(), client());
		session.setNetwork(true);
		session.apply({ ...blankSnapshot(), status: 'offline' }, client());
		expect([session.offline, session.away]).toEqual([false, false]);
		session.dispose();
	});

	it('is signed out, not away, while held or while its connection found no way to sign in by itself', () => {
		const session = new SessionView();
		session.apply(live(), client());
		const you = session.you;
		session.apply({ ...blankSnapshot(), status: 'reconnecting', disconnectedAt: 1, you }, client());
		expect([session.signedOut, session.away]).toEqual([false, true]);
		session.apply({ ...blankSnapshot(), status: 'reconnecting', disconnectedAt: 1, you, held: true }, client());
		expect([session.signedOut, session.away]).toEqual([true, false]);
		// Sign in reconnects, and the new connection, as a lobby closed to guests, offers no way in it takes by itself.
		session.apply({ ...blankSnapshot(), status: 'connected', you, signInDeclined: true }, client());
		expect([session.signedOut, session.away]).toEqual([true, false]);
		// It stays so as that connection drops: Sign in is offered, nothing is asked of the server, and no network is still signed out.
		session.apply(live(), client());
		session.apply({ ...blankSnapshot(), status: 'reconnecting', disconnectedAt: 1, you, signInDeclined: true }, client());
		expect([session.away, session.reachable, session.connectionInDoubt, session.reconnectNeedsAttention]).toEqual([false, false, false, true]);
		session.networkOffline = true;
		expect([session.offline, session.reconnectNeedsAttention]).toEqual([false, false]);
		// A denial that left the session open (§1.1) signs nobody out.
		session.networkOffline = false;
		session.apply({ ...live(), held: true }, client());
		expect([session.ready, session.signedOut, session.reconnectNeedsAttention]).toEqual([true, false, false]);
		session.dispose();
	});
});

describe('SessionView after a reconnect', () => {
	const server = { apron: 11, auth: ['token'], capabilities: ['history', 'rooms'] };
	const live = (fields: Partial<ClientSnapshot> = {}) => ready({ server, capabilities: capabilitiesOf(server), rooms: [room('general', ['1'])], activeRoom: 'general', ...fields });
	const dropped = (at: number, fields: Partial<ClientSnapshot> = {}): ClientSnapshot => ({ ...blankSnapshot(), status: 'reconnecting', disconnectedAt: at, retryingSince: at, ...fields });

	it('keeps a guest who only reads reading through a quiet reconnect', () => {
		const session = new SessionView();
		session.apply(live({ readOnly: true }), client());
		session.apply(dropped(Date.now()), client());
		flushSync();
		expect(session.steady).toBe(true);
		expect(session.readOnly).toBe(true);
		session.dispose();
	});

	it('keeps a guest who only reads reading through a reconnect that errs or stalls, not once signed out', () => {
		vi.useFakeTimers();
		onTestFinished(() => { vi.useRealTimers(); });
		const writer = new SessionView();
		const reader = new SessionView();
		writer.apply(live(), client());
		reader.apply(live({ readOnly: true }), client());
		// An error the way back met: it needs someone at once, with no quiet moment.
		writer.apply(dropped(Date.now(), { error: 'auth request timed out' }), client());
		reader.apply(dropped(Date.now(), { error: 'auth request timed out' }), client());
		flushSync();
		expect(reader.reconnectNeedsAttention).toBe(true);
		expect(reader.readOnly).toBe(true);
		expect(writer.readOnly).toBe(false);
		reader.apply(dropped(Date.now()), client());
		vi.advanceTimersByTime(10_000);
		flushSync();
		expect(reader.stalled).toBe(true);
		expect(reader.readOnly).toBe(true);
		// Signed out: nothing is kept.
		reader.apply(dropped(Date.now(), { held: true }), client());
		flushSync();
		expect(reader.readOnly).toBe(false);
		writer.dispose();
		reader.dispose();
	});

	it('keeps nothing of the last account through a restart, such as signing out', () => {
		const session = new SessionView();
		session.apply(live({ passkeySession: true }), client());
		// A restart reconnects with no drop to come back from.
		session.apply({ ...blankSnapshot(), status: 'reconnecting' }, client());
		flushSync();
		expect(session.steady).toBe(false);
		expect(session.passkeySession).toBe(false);
		session.dispose();
	});

	it('shows Try Again under way at once: no quiet moment for the attempt it asked for', () => {
		const session = new SessionView();
		const chat = { selectRoom: vi.fn(), awaitRoom: vi.fn(), retryNow: vi.fn(() => session.apply(dropped(Date.now() - 20_000, { retryingSince: Date.now() }), chat)) } as unknown as ChatClient;
		session.apply(live(), chat);
		session.apply(dropped(Date.now() - 20_000), chat);
		expect(session.reconnectQuiet).toBe(false);
		session.retryNow(chat);
		expect(session.reconnectQuiet).toBe(false);
		expect(session.stalled).toBe(false);
		session.dispose();
	});
});

describe('SessionView quiet moments', () => {
	it('gives each reconnect its own, even one that starts at the same time as the last', () => {
		vi.useFakeTimers();
		onTestFinished(() => { vi.useRealTimers(); });
		const session = new SessionView();
		const at = Date.now();
		const away = (fields: Partial<ClientSnapshot> = {}): ClientSnapshot => ({ ...blankSnapshot(), status: 'reconnecting', disconnectedAt: at, ...fields });
		session.apply(ready(), client());
		session.apply(away({ retryingSince: at }), client());
		expect(session.reconnectQuiet).toBe(true);
		vi.advanceTimersByTime(RECONNECT_QUIET_MS);
		expect(session.reconnectQuiet).toBe(false);
		// Back, then away again on a clock that hasn't moved (a coarse one, or a test's).
		vi.setSystemTime(at);
		session.apply(ready(), client());
		session.apply(away({ retryingSince: at }), client());
		expect(session.reconnectQuiet).toBe(true);
		session.dispose();
	});
});

describe('SessionView, snapshot by snapshot', () => {
	const server = { apron: 9, auth: ['token'], capabilities: ['history', 'rooms'] };
	const live = (rooms: RoomSnapshot[], fields: Partial<ClientSnapshot> = {}) => ready({ server, capabilities: capabilitiesOf(server), rooms, activeRoom: 'general', ...fields });

	it('checks again only what reads a part that changed', () => {
		const general = room('general', ['1']);
		const ops = room('ops', ['2']);
		const session = new SessionView();
		const chat = client();
		session.apply(live([general, ops]), chat);
		const seen = { rooms: 0, activeRoomId: 0, capabilities: 0, general: 0, ops: 0 };
		const cleanup = $effect.root(() => {
			$effect(() => void (session.rooms, seen.rooms++));
			$effect(() => void (session.activeRoomId, seen.activeRoomId++));
			$effect(() => void (session.capabilities, seen.capabilities++));
			$effect(() => void (session.room('general'), seen.general++));
			$effect(() => void (session.room('ops'), seen.ops++));
		});
		flushSync();
		expect(seen).toEqual({ rooms: 1, activeRoomId: 1, capabilities: 1, general: 1, ops: 1 });

		// A new snapshot saying the same, in fresh lists and objects, as the client makes each one.
		session.apply(live([general, ops], { pending: [] }), chat);
		flushSync();
		expect(seen).toEqual({ rooms: 1, activeRoomId: 1, capabilities: 1, general: 1, ops: 1 });

		// A message in ops: the rooms and ops change, not general.
		const opsAfter = room('ops', ['2', '3']);
		session.apply(live([general, opsAfter]), chat);
		flushSync();
		expect(seen).toEqual({ rooms: 2, activeRoomId: 1, capabilities: 1, general: 1, ops: 2 });
		expect(session.room('ops')).toBe(opsAfter);
		expect(session.room('general')).toBe(general);

		// Ops left: gone from the rooms, and from room().
		session.apply(live([general]), chat);
		flushSync();
		expect(session.room('ops')).toBeUndefined();
		expect(seen.ops).toBe(3);
		cleanup();
	});

	it('keeps the uploads, waits, typing and listings while each says the same, though the client makes them afresh', () => {
		const general = room('general', ['1']);
		const upload = { status: 'uploading', progress: 0.5 } as never;
		const listing = (id: string, members: string[]) => ({ id, title: id, record: {}, members: members.map((user_id) => ({ user_id })), joined: false }) as never;
		const lobby = listing('lobby', []);
		const thread = listing('thread_9', []);
		const parts = (fields: Partial<ClientSnapshot> = {}) => live([general], {
			// A copy each time, as the client gives every snapshot its own.
			uploads: { up_1: { ...(upload as object) } as never },
			limits: { message: { until: 1000 } },
			typing: [{ room: 'general', from: ada }],
			directory: [{ ...(lobby as object) } as never],
			threadDirectory: { general: [{ ...(thread as object) } as never] },
			...fields
		});
		const session = new SessionView();
		const chat = client();
		session.apply(parts(), chat);
		const seen = { uploads: 0, limits: 0, typing: 0, directory: 0, threadDirectory: 0 };
		const cleanup = $effect.root(() => {
			$effect(() => void (session.uploads, seen.uploads++));
			$effect(() => void (session.limits, seen.limits++));
			$effect(() => void (session.typing, seen.typing++));
			$effect(() => void (session.directory, seen.directory++));
			$effect(() => void (session.threadDirectory, seen.threadDirectory++));
		});
		flushSync();
		const first = { ...seen };
		session.apply(parts(), chat);
		flushSync();
		expect(seen).toEqual(first);
		// Someone stops typing: only the typing changes.
		session.apply(parts({ typing: [] }), chat);
		flushSync();
		expect(seen).toEqual({ ...first, typing: first.typing + 1 });
		// The wait runs longer, and a listing changes.
		session.apply(parts({ typing: [], limits: { message: { until: 2000 } }, directory: [listing('lobby', ['ada'])] }), chat);
		flushSync();
		expect(seen).toEqual({ ...first, typing: first.typing + 1, limits: first.limits + 1, directory: first.directory + 1 });
		expect(session.limits?.message?.until).toBe(2000);
		// The upload moves on, each snapshot with a copy of it: the part changes with it, so its progress shows.
		session.apply(parts({ typing: [], limits: { message: { until: 2000 } }, directory: [listing('lobby', ['ada'])], uploads: { up_1: { status: 'uploading', progress: 0.75 } as never } }), chat);
		flushSync();
		expect(seen.uploads).toBe(first.uploads + 1);
		expect(session.uploads.up_1).toMatchObject({ progress: 0.75 });
		cleanup();
	});

	it('gives the held rooms by id while it shows them', () => {
		const session = new SessionView();
		session.prime(kept);
		flushSync();
		expect(session.room('thread_1')).toBe(kept.rooms[1]);
		session.apply(live([room('general', ['1', '2', '4'])]), client());
		flushSync();
		expect(session.room('general')?.timeline.order).toEqual(['1', '2', '4']);
		expect(session.room('thread_1')).toBeUndefined();
	});
});
