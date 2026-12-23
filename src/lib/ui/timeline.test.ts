import { describe, expect, it } from 'vitest';
import { ProtocolStore, applyRecords, decodeHistoryRecords, timelineEvents, type MembershipRecord } from '$lib/protocol/reducer';
import { markdownText } from '$lib/protocol/markdown';
import type { MessageRecord } from '$lib/protocol/types';
import type { RoomSnapshot } from '$lib/protocol/client-types';
import { byActivity, escapeMarkdown, buildRoomTimeline, collapseGap, historyHead, localOnly, markServerEnd, serverHistoryStart, inHeldOrder, newDividerBefore, sidebarRooms, sidebarSections, steady, threadEntries, threadEntry, threadDescriptionFor, threadDescriptionText, threadLatest, threadsWithNews, threadLostPrivacy, threadStartedFrom, threadTitleFor, type TimelineItem } from './timeline';
import { isGrouped, dayLabel, GROUP_WINDOW_MS } from './time';
import { messageSnippet, peopleIn, rangeBetween, spanOf } from './messages';
import { roomSnapshot as room } from '$lib/test/builders';

const DAY = 24 * 60 * 60 * 1000;
const base = Date.UTC(2026, 8, 14, 12, 0, 0);

const message = (offset: number, from: string, fields: Partial<MessageRecord> = {}): MessageRecord => ({
	message_id: String(base + offset),
	log_id: String(base + offset),
	room_id: 'general',
	from: { user_id: from, name: from[0].toUpperCase() + from.slice(1) },
	body: { text: `${from} says ${offset}` },
	...fields
});

const kinds = (items: TimelineItem[]) => items.map((item) => item.kind);

describe('grouping', () => {
	it('groups a sender’s consecutive messages inside the window', () => {
		expect(isGrouped(message(0, 'alice'), message(1000, 'alice'))).toBe(true);
		expect(isGrouped(message(0, 'alice'), message(GROUP_WINDOW_MS, 'alice'))).toBe(false);
		expect(isGrouped(message(0, 'alice'), message(1000, 'bob'))).toBe(false);
		expect(isGrouped(undefined, message(0, 'alice'))).toBe(false);
	});

	it('starts a new group at a reply, unless it was deleted', () => {
		const reply = { reply_to: { message_id: String(base) } };
		expect(isGrouped(message(0, 'alice'), message(1000, 'alice', reply))).toBe(false);
		expect(isGrouped(message(0, 'alice'), message(1000, 'alice', { ...reply, deleted: true }))).toBe(true);
		expect(isGrouped(message(1000, 'alice', reply), message(2000, 'alice'))).toBe(true);
	});

	it('labels days relative to now', () => {
		const now = new Date(base + 6 * 60 * 60 * 1000);
		expect(dayLabel(message(0, 'alice'), now)).toBe('Today');
		expect(dayLabel(message(-DAY, 'alice'), now)).toBe('Yesterday');
		expect(dayLabel(message(-3 * DAY, 'alice'), now)).not.toMatch(/Today|Yesterday/);
		expect(dayLabel(message(0, 'alice', { message_id: 'opaque' }), now)).toBe('');
		// Another year spells the year out.
		expect(dayLabel(message(-400 * DAY, 'alice'), now)).toMatch(/\d{4}/);
		expect(dayLabel(message(-3 * DAY, 'alice'), now)).not.toMatch(/\d{4}/);
	});
});

describe('thread grouping', () => {
	const general = room('general');
	const ops = room('ops');
	const deploy = room('t1', [], { parentRoomId: 'general', title: 'Deploy' });
	const orphan = room('t2', [], { parentRoomId: 'gone', title: 'Orphan' });

	it('lists private rooms apart from the rest, by private and parent_room_id alone, with their threads under them', () => {
		const dm = room('private_1724803950000', [], { private: true, namedForMembers: true, title: 'Bob' });
		const launch = room('launch', [], { private: true, title: 'Launch' });
		const secret = room('t3', [], { parentRoomId: 'launch', private: true, title: 'Secret' });
		// A room whose id looks private but isn't, and an orphaned private thread, stay with the rooms.
		const lookalike = room('private_9', []);
		const lost = room('t4', [], { parentRoomId: 'gone', private: true, title: 'Lost' });
		const sections = sidebarSections([general, dm, launch, secret, lookalike, lost]);
		expect(sections.rooms.map((entry) => entry.id)).toEqual(['general', 'private_9', 't4']);
		expect(sections.private.map((entry) => entry.id)).toEqual(['private_1724803950000', 'launch']);
		expect(threadEntries([general, launch, secret], 'launch').map((entry) => entry.id)).toEqual(['t3']);
	});

	it('lists top-level rooms, keeps threads under their parent, and keeps orphaned threads reachable', () => {
		const rooms = [general, deploy, ops, orphan];
		expect(sidebarRooms(rooms).map((entry) => entry.id)).toEqual(['general', 'ops', 't2']);
		expect(threadEntries(rooms, 'general').map((entry) => entry.id)).toEqual(['t1']);
		expect(threadEntries(rooms, 'ops')).toEqual([]);
		expect(threadEntries(rooms, undefined)).toEqual([]);
	});

	it('lists a room’s threads most recently active first: by newest message, else its log’s head, else its creation', () => {
		const rooms = [
			general,
			room('old', [message(1000, 'bob', { room_id: 'old' })], { parentRoomId: 'general' }),
			room('quiet', [], { parentRoomId: 'general' }),
			room('head', [], { parentRoomId: 'general', latestLogId: String(base + 3000) }),
			room('new', [message(5000, 'dana', { room_id: 'new' })], { parentRoomId: 'general', latestLogId: String(base + 2000) }),
			room(String(base + 4000), [], { parentRoomId: 'general' })
		];
		expect(threadEntries(rooms, 'general').map((entry) => entry.id)).toEqual(['new', String(base + 4000), 'head', 'old', 'quiet']);
		// Ties go by room_id, so the order holds still.
		const tied = [room('b', [], { parentRoomId: 'general', latestLogId: '7' }), room('a', [], { parentRoomId: 'general', latestLogId: '7' })];
		expect(threadEntries(tied, 'general').map((entry) => entry.id)).toEqual(['a', 'b']);
		expect([threadEntry(tied[0]), threadEntry(tied[1])].sort(byActivity).map((entry) => entry.id)).toEqual(['a', 'b']);
	});

	it('marks a thread shared with other servers by its own record (ext:remote), and none without the extension', async () => {
		const { directory } = await import('./directory.svelte');
		const { blankSnapshot } = await import('./session.svelte');
		const shared = room('t1', [], { parentRoomId: 'general', record: { room_id: 't1', parent_room_id: 'general', title: 't1', ext: { remote: { server: 'wss://a.example/ws' } } } as RoomSnapshot['record'] });
		expect(threadEntry(shared).federation).toBeUndefined();
		directory.apply({ ...blankSnapshot(), authenticated: true, server: { apron: 11, auth: ['guest'], capabilities: ['ext:remote'] } }, undefined);
		try {
			expect(threadEntry(shared).federation?.text).toBe('Shared remote · hosted by a.example');
			expect(threadEntry(room('t2', [], { parentRoomId: 'general' })).federation).toBeUndefined();
		} finally {
			directory.forget();
		}
	});

	it('keeps a held order: new entries lead, gone ones drop out', () => {
		const entries = [{ id: 'c' }, { id: 'd' }, { id: 'a' }];
		expect(inHeldOrder(entries, ['a', 'b', 'c']).map((entry) => entry.id)).toEqual(['d', 'a', 'c']);
		expect(inHeldOrder(entries, []).map((entry) => entry.id)).toEqual(['c', 'd', 'a']);
	});

	it('counts a thread’s messages only once its history has loaded, and shows its newest faces', () => {
		const first = message(1000, 'bob', { room_id: 't1' });
		const second = message(2000, 'dana', { room_id: 't1' });
		const third = message(3000, 'bob', { room_id: 't1', deleted: true, body: undefined });
		const loaded = threadEntry(room('t1', [first, second, third], { parentRoomId: 'general', title: 'Deploy' }));
		expect(loaded).toMatchObject({ id: 't1', parentRoomId: 'general', title: 'Deploy', count: 3, loaded: true, latestMessage: third });
		expect(loaded.participants.map((person) => person.user_id)).toEqual(['dana', 'bob']);
		const partial = threadEntry(room('t1', [first], { parentRoomId: 'general', loaded: false }));
		expect(partial.count).toBeUndefined();
		expect(partial.latestMessage).toBe(first);
	});

	it('finds a thread started from a message by its first reply', () => {
		const parent = room('general', [message(0, 'alice')]);
		const started = room('t9', [message(1000, 'bob', { room_id: 't9', reply_to: { message_id: String(base) } })], { parentRoomId: 'general' });
		expect(threadStartedFrom([parent, started], 'general', String(base))).toBe('t9');
		expect(threadStartedFrom([parent, started], 'general', String(base + 1))).toBeUndefined();
		// Only its newest page loaded: the first loaded reply may just quote the message.
		expect(threadStartedFrom([parent, { ...started, olderAvailable: true }], 'general', String(base))).toBeUndefined();
		expect(threadStartedFrom([parent, { ...started, loaded: false }], 'general', String(base))).toBeUndefined();
	});

	it('tells when a new thread of a private room came out visible to others', () => {
		const secret = { id: 'ops', private: true };
		// Created without `private`, a thread takes its parent's (§4.2.4).
		expect(threadLostPrivacy([secret, { id: 't1', private: true }], 'ops', 't1')).toBe(false);
		expect(threadLostPrivacy([secret, { id: 't1' }], 'ops', 't1')).toBe(true);
		expect(threadLostPrivacy([{ id: 'general' }, { id: 't1' }], 'general', 't1')).toBe(false);
		// Not known yet: nothing to say.
		expect(threadLostPrivacy([secret], 'ops', 't1')).toBe(false);
	});

	it('anchors a card at the thread’s creation', () => {
		// Opaque room IDs: the first record seen, which later edits don't move.
		expect(threadEntry(room('opaque', [], { parentRoomId: 'general', firstRecordLogId: '40', record: { room_id: 'opaque', log_id: '90' } })).anchor).toBe('40');
		expect(threadEntry(room(String(base + 5000), [], { parentRoomId: 'general' })).anchor).toBe(String(base + 5000));
		expect(threadEntry(room('opaque', [], { parentRoomId: 'general', record: { room_id: 'opaque', log_id: '42' } })).anchor).toBe('42');
	});

	it('previews the description as text and the latest message on one line, with its sender', () => {
		const latest = message(1000, 'bob', { room_id: 't1', body: { text: 'latest\n  words' } });
		const entry = threadEntry(room('t1', [latest], { parentRoomId: 'general', description: 'Line **one**\nLine two\n\n- Line three' }));
		expect(threadDescriptionText(entry)).toBe('Line one\nLine two\nLine three');
		expect(threadLatest(entry)).toEqual({ sender: 'Bob', text: 'latest words' });
		expect(entry.lastReplyId).toBe(latest.message_id);
		expect(threadLatest({ latestMessage: { ...latest, deleted: true } })).toEqual({ sender: '', text: 'Message deleted' });
		expect(threadLatest({ latestMessage: message(1, 'bob', { body: { embeds: [{ kind: 'image' }] } }) })).toMatchObject({ text: 'Attachment' });
		expect(threadLatest({ latestMessage: undefined })).toBeUndefined();
		// Shown without bidi embeddings and overrides (§3.5.2).
		expect(threadLatest({ latestMessage: message(2, 'bob', { body: { text: 'evil\u202Egnp.exe' } }) })).toMatchObject({ text: 'evilgnp.exe' });
		expect(threadDescriptionText({ description: undefined })).toBe('');
	});

	it('titles a new thread after its message’s first line', () => {
		expect(threadTitleFor(message(0, 'alice', { body: { text: '\n  Deploy   the thing \nmore' } }))).toBe('Deploy the thing');
		expect([...threadTitleFor(message(0, 'alice', { body: { text: 'x'.repeat(80) } }))]).toHaveLength(60);
		expect(threadTitleFor(message(0, 'alice', { body: { embeds: [{ kind: 'image' }] } }))).toBe('Thread');
		// A markdown body's spoilers stay hidden in the title, as in the thread's latest line.
		const spoiler = message(0, 'alice', { body: { text: 'The butler ||did it||', format: 'markdown' } });
		expect(threadTitleFor(spoiler)).toBe('The butler ▒▒▒▒▒');
		expect(threadLatest({ latestMessage: spoiler })).toMatchObject({ text: 'The butler ▒▒▒▒▒' });
		expect(threadTitleFor(undefined)).toBe('Thread');
	});

	it('begins a thread’s description with its message quoted, shortened', () => {
		const unquote = (quoted: string) => quoted.split('\n').map((row) => row.replace(/^> ?/, '')).join('\n');
		expect(threadDescriptionFor(message(0, 'alice', { body: { text: '  Why did the **4pm** deploy fail?\n\nThe runner looked fine.\n', format: 'markdown' } }))).toBe('> Why did the **4pm** deploy fail?\n>\n> The runner looked fine.');
		expect(threadDescriptionFor(message(0, 'alice', { body: { text: 'Deploy?' } }))).toBe('> Deploy?');
		expect([...unquote(threadDescriptionFor(message(0, 'alice', { body: { text: 'x'.repeat(600), format: 'markdown' } }))!)]).toHaveLength(500);
		expect(threadDescriptionFor(message(0, 'alice', { body: { embeds: [{ kind: 'image' }] } }))).toBeUndefined();
		expect(threadDescriptionFor(message(0, 'alice', { deleted: true }))).toBeUndefined();
		// Plain text stays the same text once read as Markdown.
		expect(threadDescriptionFor(message(0, 'alice', { body: { text: '1. not a list\n*not bold* # nor a heading' } }))).toBe('> 1\\. not a list\n> \\*not bold\\* \\# nor a heading');
		expect(markdownText(threadDescriptionFor(message(0, 'alice', { body: { text: '1. not a list\n> nor a quote' } }))!)).toBe('1. not a list\n> nor a quote');
		// A long one is cut on a line boundary, closing the code fence it leaves open, all inside the quote.
		const fenced = `Look:\n${'word '.repeat(60)}\n\`\`\`\n${'const x = 1;\n'.repeat(40)}\`\`\``;
		const quoted = threadDescriptionFor(message(0, 'alice', { body: { text: fenced, format: 'markdown' } }))!;
		expect(quoted.split('\n').every((row) => row === '>' || row.startsWith('> '))).toBe(true);
		const cut = unquote(quoted);
		expect(cut.split('\n').filter((row) => row.startsWith('```'))).toHaveLength(2);
		expect(cut.endsWith('…')).toBe(true);
		expect(cut.split('\n').filter((row) => row.startsWith('const')).every((row) => row === 'const x = 1;')).toBe(true);
		// Setext underlines, entities, and indents stay text too.
		expect(markdownText(escapeMarkdown('Title\n===\na &lt; b\n    not code'))).toBe('Title\n===\na &lt; b\n    not code');
		// A four-backtick fence closes with four.
		const long = unquote(threadDescriptionFor(message(0, 'alice', { body: { text: `Code:\n\`\`\`\`\n${'x = 1\n'.repeat(120)}\`\`\`\``, format: 'markdown' } }))!);
		expect(long).toMatch(/\n````\n\n…$/);
	});
});

describe('room view', () => {
	const now = new Date(base + 2 * DAY);
	const first = message(0, 'alice');
	const plain = message(1000, 'bob');
	const later = message(2 * DAY, 'alice');
	// A thread started from the first message a moment later: the message stays, the card follows it.
	const started = threadEntry(room(String(base + 500), [], { parentRoomId: 'general', title: 'Deploy', description: 'Deploy?' }));
	const moved = threadEntry(room(String(base + 1500), [], { parentRoomId: 'general', title: 'Moved' }));
	const bare = threadEntry(room(String(base + DAY), [], { parentRoomId: 'general', title: 'Bare' }));

	it('keeps every message and puts each card where its thread was started, with date dividers, and is just the messages without threads', () => {
		const items = buildRoomTimeline({ messages: [first, plain, later], threads: [bare, moved, started], now });
		expect(kinds(items)).toEqual(['date', 'message', 'thread', 'message', 'thread', 'date', 'thread', 'date', 'message']);
		expect(items[1]).toMatchObject({ event: first });
		expect(items[2]).toMatchObject({ key: `thread:${base + 500}` });
		expect(items[3]).toMatchObject({ event: plain, grouped: false });
		expect(items[4]).toMatchObject({ key: `thread:${base + 1500}` });
		expect(items[6]).toMatchObject({ key: `thread:${base + DAY}` });
		expect(items[7]).toMatchObject({ label: 'Today' });
		// Without threads, just the messages.
		const plainItems = buildRoomTimeline({ messages: [first, message(1000, 'alice')], threads: [], now });
		expect(kinds(plainItems)).toEqual(['date', 'message', 'message']);
		expect(plainItems[2]).toMatchObject({ grouped: true });
		expect(buildRoomTimeline({ messages: [], threads: [bare], now }).map((item) => item.kind)).toEqual(['date', 'thread']);
	});

	it('keeps the items and entries that say the same as last time (steady), and the whole list while they all do', () => {
		const build = (threads = [threadEntry(room(String(base + 500), [], { parentRoomId: 'general', title: 'Deploy' }))]) => buildRoomTimeline({ messages: [first, plain, later], threads, now });
		const last = build();
		// Made afresh from the same records: every item a new object, the list the same.
		expect(steady(last, build())).toBe(last);
		// A message more: the rest kept as they were, and the new one as it comes.
		const more = message(2 * DAY + 1000, 'bob');
		const next = steady(last, buildRoomTimeline({ messages: [first, plain, later, more], threads: [threadEntry(room(String(base + 500), [], { parentRoomId: 'general', title: 'Deploy' }))], now }));
		expect(next).not.toBe(last);
		expect(next.slice(0, last.length).every((item, index) => item === last[index])).toBe(true);
		expect(next[last.length]).toMatchObject({ event: more, grouped: false });
		// A renamed thread: its card is new, the messages kept.
		const renamed = steady(last, build([threadEntry(room(String(base + 500), [], { parentRoomId: 'general', title: 'Ship' }))]));
		expect(renamed.filter((item, index) => item !== last[index]).map((item) => item.key)).toEqual([`thread:${base + 500}`]);
		// Entries by id, the same way.
		const entries = [started, moved];
		expect(steady(entries, [{ ...started }, { ...moved, participants: [...moved.participants] }])).toBe(entries);
		expect(steady(entries, [{ ...started, count: 3 }, { ...moved }])[1]).toBe(moved);
	});
});

describe('renames', () => {
	it('places each rename by its log position and breaks grouping around it, else is just its messages with date dividers', () => {
		const first = message(1000, 'bob', { room_id: 't1' });
		const second = message(3000, 'bob', { room_id: 't1' });
		const renames = [{ log_id: String(base + 2000), title: 'Deploy', previous: '' }, { log_id: String(base + 4000), title: 'Deploy v2', previous: 'Deploy' }];
		const items = buildRoomTimeline({ messages: [first, second], renames });
		expect(kinds(items)).toEqual(['date', 'message', 'renamed', 'message', 'renamed']);
		expect(items[2]).toMatchObject({ title: 'Deploy' });
		expect(items[3]).toMatchObject({ grouped: false });
		expect(items[4]).toMatchObject({ title: 'Deploy v2' });
		// Without renames, just its messages with date dividers.
		expect(kinds(buildRoomTimeline({ messages: [message(1000, 'bob'), message(2000, 'bob')] }))).toEqual(['date', 'message', 'message']);
	});

	it('merges renames with cards and membership records by log position, a rename ending a run of joins', () => {
		const card = { ...threadEntry(room('t1', [message(2500, 'bob', { room_id: 't1' })], { parentRoomId: 'general' })), anchor: String(base + 2500) };
		const items = buildRoomTimeline({
			messages: [message(0, 'alice'), message(9000, 'alice')],
			threads: [card],
			renames: [{ log_id: String(base + 2000), title: 'Ops', previous: 'Dev' }],
			memberships: [
				{ log_id: String(base + 1000), entries: [{ user: { user_id: 'bob' }, joined: true }] },
				{ log_id: String(base + 3000), entries: [{ user: { user_id: 'carol' }, joined: true }] }
			]
		});
		expect(kinds(items)).toEqual(['date', 'message', 'members', 'renamed', 'thread', 'members', 'message']);
	});
});

describe('message helpers', () => {
	it('quotes the first non-empty line, shortened', () => {
		expect(messageSnippet(message(0, 'alice', { body: { text: '\n\n  first line  \nsecond' } }))).toBe('first line');
		expect(messageSnippet(message(0, 'alice', { body: { text: 'x'.repeat(130) } }))).toHaveLength(120);
		expect(messageSnippet(message(0, 'alice', { body: { embeds: [{ kind: 'image' }] } }))).toBe('Attachment');
		expect(messageSnippet(message(0, 'alice', { body: {} }))).toBe('Empty message');
		// A link's card: three lines as written, each trimmed, about 280 characters.
		expect(messageSnippet(message(0, 'alice', { body: { text: ' one \n\n\ntwo\n three\nfour' } }), 3, 280)).toBe('one\ntwo\nthree');
		expect(messageSnippet(message(0, 'alice', { body: { text: 'y'.repeat(300) } }), 3, 280)).toHaveLength(280);
	});

	it('lists the people a room has seen, newest first, with the viewer always present, or only its listed members', () => {
		const me = { user_id: 'sam', name: 'Sam' };
		const people = peopleIn([message(0, 'alice'), message(1, 'bob'), message(2, 'alice')], me);
		expect(people.map((p) => [p.id, p.me ?? false])).toEqual([['alice', false], ['bob', false], ['sam', true]]);
		expect(peopleIn([message(0, 'sam')], me)).toEqual([{ id: 'sam', name: 'Sam', me: true }]);
		// Only the listed members, when the room has a members list.
		const messages = [message(0, 'alice'), message(1, 'bob'), message(2, 'carol')];
		// Bob has left; Dana has joined but has not spoken.
		expect(peopleIn(messages, me, [{ user_id: 'alice' }, { user_id: 'carol' }, { user_id: 'dana' }]).map((p) => p.id)).toEqual(['carol', 'alice', 'dana', 'sam']);
		expect(peopleIn(messages, me, []).map((p) => p.id)).toEqual(['sam']);
		// Only some of the members listed: whoever wrote here may be one too.
		expect(peopleIn(messages, me, [{ user_id: 'dana' }], 4).map((p) => p.id)).toEqual(expect.arrayContaining(['alice', 'dana', 'sam']));
		const left = (joinedAgain: boolean) => [{ log_id: '8', entries: [{ user: { user_id: 'alice' }, joined: false }] }, ...(joinedAgain ? [{ log_id: '9', entries: [{ user: { user_id: 'alice' }, joined: true }] }] : [])];
		expect(peopleIn(messages, me, [{ user_id: 'dana' }], 4, left(false)).map((p) => p.id)).not.toContain('alice');
		expect(peopleIn(messages, me, [{ user_id: 'dana' }], 4, left(true)).map((p) => p.id)).toContain('alice');
		expect(peopleIn(messages, me, [{ user_id: 'dana' }], 1).map((p) => p.id)).toEqual(['dana', 'sam']);
		// Memberships keep the list current: posting without joining does not make a member.
		expect(peopleIn(messages, me, [{ user_id: 'alice' }]).map((p) => p.id)).toEqual(['alice', 'sam']);
	});

	it('fills ranges along the timeline order', () => {
		const order = ['a', 'b', 'c', 'd', 'e'];
		expect(rangeBetween(order, 'd', 'b')).toEqual(['b', 'c', 'd']);
		expect(rangeBetween(order, 'a', 'zz')).toEqual(['a', 'zz']);
		expect(spanOf(order, ['e', 'b'])).toEqual(['b', 'c', 'd', 'e']);
		expect(spanOf(order, ['c'])).toEqual(['c']);
	});
});

describe('transient notices and threads not joined', () => {
	const notice = (key: string, after: string) => ({
		key, room_id: 'general', from: { user_id: '~private', name: 'Only you' }, body: { text: key }, after, at: base
	});

	it('places each notice after the messages it followed, and never groups across it', () => {
		const first = message(0, 'alice');
		const second = message(1000, 'alice');
		const third = message(2000, 'alice');
		const items = buildRoomTimeline({
			messages: [first, second, third],
			threads: [],
			notices: [notice('late', String(base + 5000)), notice('between', first.message_id)]
		});
		expect(items.filter((item) => item.kind !== 'date').map((item) => item.kind === 'notice' ? item.notice.key : item.kind === 'message' ? `${item.event.message_id === first.message_id ? 'first' : item.event.message_id === second.message_id ? 'second' : 'third'}${item.grouped ? '+' : ''}` : item.kind))
			.toEqual(['first', 'between', 'second', 'third+', 'late']);
		const thread = buildRoomTimeline({ messages: [first, second], notices: [notice('reply', second.message_id)] });
		expect(kinds(thread)).toEqual(['date', 'message', 'message', 'notice']);
	});

	it('lists only the joined threads with news under a room that isn’t open', () => {
		const rooms = [
			room('general'),
			room('t1', [], { parentRoomId: 'general', title: 'Replies' }),
			room('t2', [], { parentRoomId: 'general', title: 'Mention' }),
			room('t3', [], { parentRoomId: 'general', title: 'Quiet' }),
			room('t4', [], { parentRoomId: 'general', title: 'Read only', joined: false }),
			room('t5', [], { parentRoomId: 'ops', title: 'Elsewhere' })
		];
		const unread = { t1: 2, t4: 1, t5: 3 };
		const mentions = { t2: 1 };
		expect(threadsWithNews(rooms, 'general', unread, mentions).map((entry) => entry.id)).toEqual(['t1', 't2']);
		expect(threadsWithNews(rooms, 'general', {}, {})).toEqual([]);
	});

	it('lists a thread open without joining as a card, but never as a room of its own', () => {
		const viewed = room('t3', [message(5, 'bob', { room_id: 't3' })], { parentRoomId: 'general', title: 'Read only', joined: false });
		const orphan = room('t4', [], { parentRoomId: 'gone', title: 'Orphan', joined: false });
		expect(sidebarRooms([room('general'), viewed, orphan]).map((entry) => entry.id)).toEqual(['general']);
		const [entry] = threadEntries([room('general'), viewed], 'general');
		expect(entry).toMatchObject({ id: 't3', joined: false, loaded: true, count: 1 });
	});

	it('gives a listed thread not joined a card with its description, anchored at its creation', () => {
		const first = message(0, 'alice');
		const joined = room('t1', [], { parentRoomId: 'general', title: 'Deploy' });
		const listing = {
			id: 't2', title: 'Incident', parentRoomId: 'general', latestLogId: String(base + 60_000), members: [], joined: false,
			record: { room_id: 't2', log_id: String(base + 1), parent_room_id: 'general', private: true, title: 'Incident', description: 'Pager went *off*' }
		};
		const entries = threadEntries([room('general', [first]), joined], 'general', [listing, { ...listing, id: 't1' }]);
		expect(entries.map((entry) => [entry.id, entry.joined])).toEqual([['t1', true], ['t2', false]]);
		const card = entries[1];
		expect(card).toMatchObject({ title: 'Incident', description: 'Pager went *off*', private: true, anchor: String(base + 1), loaded: false, participants: [] });
		expect(card.count).toBeUndefined();
		expect(threadDescriptionText(card)).toBe('Pager went off');
		expect(card.lastReplyId).toBe(String(base + 60_000));
		expect(kinds(buildRoomTimeline({ messages: [first], threads: entries }))).toEqual(['date', 'message', 'thread', 'thread']);
	});
});

describe('join and leave lines', () => {
	const now = new Date(base + 2 * DAY);
	const joins = (offset: number, ...entries: [string, boolean][]): MembershipRecord => ({
		log_id: String(base + offset),
		entries: entries.map(([id, joined]) => ({ user: { user_id: id, name: id[0].toUpperCase() + id.slice(1) }, joined }))
	});
	/** Each item as a short label: a message by sender (`+` when grouped), a line by who joined and left. */
	const shape = (items: TimelineItem[]) => items.map((item) => {
		if (item.kind === 'message') return `${item.event.from.user_id}${item.grouped ? '+' : ''}`;
		if (item.kind === 'members') return `+${item.joined.map((user) => user.user_id).join(',')}/-${item.left.map((user) => user.user_id).join(',')}`;
		return item.kind;
	});

	it('places each record at its log_id among the messages, by time against a notice, and a message after a line starts a new group', () => {
		const items = buildRoomTimeline({
			messages: [message(0, 'alice'), message(2000, 'alice'), message(4000, 'alice')],
			threads: [],
			memberships: [joins(1000, ['bob', true]), joins(5000, ['carol', false])],
			now
		});
		expect(shape(items)).toEqual(['date', 'alice', '+bob/-', 'alice', 'alice+', '+/-carol']);
		expect(items[2]).toMatchObject({ key: `members:${base + 1000}`, logId: String(base + 1000) });
		// A notice in the same gap as a line goes by time.
		const notice = (at: number) => ({ key: 'n', room_id: 'general', from: { user_id: '~private' }, body: { text: 'n' }, after: String(base), at });
		const input = { messages: [message(0, 'alice')], threads: [], memberships: [joins(1000, ['bob', true])], now };
		expect(shape(buildRoomTimeline({ ...input, notices: [notice(base + 500)] }))).toEqual(['date', 'alice', 'notice', '+bob/-']);
		expect(shape(buildRoomTimeline({ ...input, notices: [notice(base + 1500)] }))).toEqual(['date', 'alice', '+bob/-', 'notice']);
	});

	it('merges consecutive records into one line, keyed by the first and timed by the last', () => {
		const items = buildRoomTimeline({
			messages: [message(0, 'alice'), message(9000, 'alice')],
			threads: [],
			memberships: [joins(1000, ['bob', true]), joins(2000, ['carol', true]), joins(3000, ['dave', false])],
			now
		});
		expect(shape(items)).toEqual(['date', 'alice', '+bob,carol/-dave', 'alice']);
		expect(items[2]).toMatchObject({ key: `members:${base + 1000}`, logId: String(base + 3000) });
	});

	it('leaves no line for a run that nets to nothing, and does not break the group around it', () => {
		const items = buildRoomTimeline({
			messages: [message(0, 'alice'), message(3000, 'alice')],
			threads: [],
			memberships: [joins(1000, ['guest_1', true]), joins(2000, ['guest_1', false])],
			now
		});
		expect(shape(items)).toEqual(['date', 'alice', 'alice+']);
	});

	it('breaks a run at a message, a thread card, a notice, and a date divider, which a line on a new day gets', () => {
		const card = threadEntry(room(String(base + 1500), [], { parentRoomId: 'general', title: 'Card' }));
		const items = buildRoomTimeline({
			messages: [message(0, 'alice'), message(4000, 'alice')],
			threads: [card],
			notices: [{ key: 'n', room_id: 'general', from: { user_id: '~private' }, body: { text: 'n' }, after: String(base + 4000), at: base }],
			memberships: [
				joins(1000, ['bob', true]), joins(2000, ['bob', false]), joins(3000, ['carol', true]),
				joins(5000, ['dave', true]), joins(DAY, ['erin', true]), joins(DAY + 1000, ['erin', false])
			],
			now
		});
		// bob joined before the card and left after it: two lines. The next day's churn nets to nothing, and gets no divider.
		expect(shape(items)).toEqual(['date', 'alice', '+bob/-', 'thread', '+carol/-bob', 'alice', 'notice', '+dave/-']);
		// A line on a new day gets its date divider.
		const nextDay = buildRoomTimeline({ messages: [message(0, 'alice')], threads: [], memberships: [joins(1000, ['bob', true]), joins(DAY, ['carol', true])], now });
		expect(shape(nextDay)).toEqual(['date', 'alice', '+bob/-', 'date', '+carol/-']);
		expect(nextDay[3]).toMatchObject({ label: 'Yesterday' });
	});

	it('shows a compacted record’s entries as one line, and skips a baseline without breaking the run', () => {
		const baseline = joins(2000, ...Array.from({ length: 25 }, (_, index): [string, boolean] => [`member${index}`, true]));
		const items = buildRoomTimeline({
			messages: [message(0, 'alice')],
			threads: [],
			memberships: [joins(1000, ['bob', true], ['carol', true], ['dave', false]), baseline, joins(3000, ['erin', true])],
			now
		});
		expect(shape(items)).toEqual(['date', 'alice', '+bob,carol,erin/-dave']);
		expect(shape(buildRoomTimeline({ messages: [message(0, 'alice')], threads: [], memberships: [baseline], now }))).toEqual(['date', 'alice']);
	});

	it('orders memberships that history delivered out of order by log_id', () => {
		const store = new ProtocolStore();
		const membership = (offset: number, id: string, joined: boolean) => ({ log_id: String(base + offset), room_id: 'general', members: [{ user: { user_id: id, name: id }, joined }] });
		// The newest page first, then an older one, with a live record repeated in history.
		store.putMembership({ log_id: String(base + 5000), room_id: 'general', user: { user_id: 'dave', name: 'dave' }, joined: true });
		applyRecords(store, decodeHistoryRecords({
			messages: [message(2000, 'alice'), message(4000, 'alice')],
			memberships: [membership(5000, 'dave', true), membership(3000, 'carol', true)]
		}));
		applyRecords(store, decodeHistoryRecords({
			messages: [message(0, 'alice')],
			memberships: [membership(1000, 'bob', true), { log_id: String(base + 500), room_id: 'general', members: [{ user: { user_id: 'bob' }, joined: false }, { user: { user_id: 'erin' }, joined: true }] }]
		}));
		const state = store.timeline('general');
		expect(state.memberships.map((record) => [record.log_id, record.entries.length])).toEqual([
			[String(base + 500), 2], [String(base + 1000), 1], [String(base + 3000), 1], [String(base + 5000), 1]
		]);
		// The member list keeps only the latest per user; the log keeps every record.
		expect(store.members('general')?.map((user) => user.user_id)).toEqual(['dave', 'carol', 'bob', 'erin']);
		const items = buildRoomTimeline({ messages: timelineEvents(state), threads: [], memberships: state.memberships, now });
		// bob left and came back with nothing between: of that run, only erin's join shows.
		expect(shape(items)).toEqual(['date', 'alice', '+erin/-', 'alice', '+carol/-', 'alice', '+dave/-']);
		// The log is published as the same array until it changes.
		expect(store.timeline('general').memberships).toBe(state.memberships);
		store.putMembership({ log_id: String(base + 6000), room_id: 'general', user: { user_id: 'carol' }, joined: false });
		expect(store.timeline('general').memberships).not.toBe(state.memberships);
		// Retention drops the records below the bound with the messages.
		store.evictBefore('general', String(base + 3000));
		expect(store.timeline('general').memberships.map((record) => record.log_id)).toEqual([String(base + 3000), String(base + 5000), String(base + 6000)]);
	});
});

describe('the New divider', () => {
	const ids = (offsets: number[], from = 'alice') => buildRoomTimeline({ messages: offsets.map((offset) => message(offset, from)), now: new Date(base) });
	const at = (offset: number) => String(base + offset);

	it('goes above the first message after your read position, unless you wrote it', () => {
		expect(newDividerBefore(ids([1, 2, 3]), at(1), undefined, false)).toBe(at(2));
		expect(newDividerBefore(ids([1, 2, 3]), at(3), undefined, false)).toBeUndefined();
		expect(newDividerBefore(ids([1, 2], 'ada'), at(1), { user_id: 'ada' }, false)).toBeUndefined();
	});

	it('shows nowhere while older unread messages are still to load, and above the oldest once there are none', () => {
		// Read long ago: the oldest loaded message is unread, and so are the older ones not loaded yet.
		expect(newDividerBefore(ids([5, 6, 7]), at(1), undefined, true)).toBeUndefined();
		// Paged back to your read position: it goes where it belongs.
		expect(newDividerBefore(ids([1, 2, 5, 6, 7]), at(1), undefined, true)).toBe(at(2));
		// The start of what is retained: everything loaded is unread.
		expect(newDividerBefore(ids([5, 6, 7]), at(1), undefined, false)).toBe(at(5));
	});
});

describe('historyHead', () => {
	const DAY = 86_400_000;
	const now = Date.UTC(2026, 11, 4);
	const record = { room_id: 'r', log_id: String(now - 30 * DAY) };
	const cut = { historyLogId: String(now - 2 * DAY), record };
	it('marks where retention cut history short of the room’s start, named for what ends there', () => {
		// Kept here back that far, or kept whatever its age, with nothing older here: both end there.
		expect(historyHead(room('r', [], cut), now - 7 * DAY)).toBe('History ends here');
		expect(historyHead(room('r', [], cut), undefined)).toBe('History ends here');
		// Kept for less long than the server keeps it, or not kept here: the server's.
		expect(historyHead(room('r', [], cut), now - DAY)).toBe('Server history ends here');
		expect(historyHead(room('r', [], cut), null)).toBe('Server history ends here');
		// Counted positions, not times: kept here as far as can be told.
		expect(historyHead(room('r', [], { historyLogId: '50', record: { room_id: 'r', log_id: '10' } }), now - DAY)).toBe('History ends here');
	});

	it('ends at this device’s history once what only it keeps is all loaded, whatever the room’s start', () => {
		expect(historyHead(room('r', [], { historyLogId: '50', localLoaded: true }), null)).toBe('Local history ends here');
		expect(historyHead(room('r', [], { historyLogId: '50', localLoaded: true, olderAvailable: true }), undefined)).toBeUndefined();
	});

	it('marks where the server’s history ends among what only this device keeps, above the date line that heads it', () => {
		const at = (n: number) => message(n, 'ada', { message_id: String(n), log_id: String(n), room_id: 'r' });
		const shows = (ns: number[]) => room('r', ns.map(at), { historyLogId: '50', ...(ns[0] < 50 ? { localLoaded: true as const } : {}) });
		const items: TimelineItem[] = [
			{ kind: 'message', key: '10', event: at(10), grouped: false },
			{ kind: 'date', key: 'date:x', label: 'Today' },
			{ kind: 'message', key: '50', event: at(50), grouped: false },
			{ kind: 'message', key: '60', event: at(60), grouped: true }
		];
		expect(serverHistoryStart(items, shows([10, 50, 60]))).toBe(1);
		expect(markServerEnd(items, shows([10, 50, 60])).map((item) => item.key)).toEqual(['10', 'server-history-end', 'date:x', '50', '60']);
		expect(markServerEnd(items, shows([50, 60]))).toBe(items);
		// Above the line, what only this device has is marked so: it can't be replied to, edited or reacted to.
		expect(markServerEnd(items, shows([10, 50, 60])).filter((item) => item.kind === 'message' && item.local).map((item) => item.key)).toEqual(['10']);
		// Nothing older loaded, or none of it only this device's: no line.
		expect(serverHistoryStart(items.slice(1), shows([50, 60]))).toBeUndefined();
		expect(serverHistoryStart(items, shows([50, 60]))).toBeUndefined();
		// A message moved in since keeps its older `message_id`, but the server has it: logged at or after the floor.
		const moved = { kind: 'message' as const, key: '20', event: message(20, 'ada', { message_id: '20', log_id: '55', room_id: 'r' }), grouped: false };
		expect(markServerEnd([items[0], moved, ...items.slice(1)], shows([10, 20, 50, 60])).map((item) => item.key)).toEqual(['10', 'server-history-end', '20', 'date:x', '50', '60']);
		expect(localOnly(at(10), '50')).toBe(true);
		expect(localOnly(at(50), '50')).toBe(false);
		expect(localOnly(at(10), null)).toBe(false);
	});

	it('is the room’s start once all of it is loaded back to its first record, or nothing is retrievable', () => {
		expect(historyHead(room('r', [], { historyLogId: '100', record: { room_id: 'r', log_id: '100' } }), null)).toBe('start');
		expect(historyHead(room('r', [], { historyLogId: '90', firstRecordLogId: '100', record: { room_id: 'r', log_id: '100' } }), null)).toBe('start');
		expect(historyHead(room('r', [], { historyLogId: null }), null)).toBe('start');
		expect(historyHead(room('r', [], { ...cut, historyLogId: record.log_id }), undefined)).toBe('start');
	});

	it('is nothing until all of it is loaded, or where nothing says where the room starts', () => {
		for (const fields of [{ olderAvailable: true }, { recovering: true }, { loaded: false }, { record: undefined }]) {
			expect(historyHead(room('r', [], { ...cut, ...fields }), undefined), JSON.stringify(fields)).toBeUndefined();
		}
		expect(historyHead(room('r', []), undefined)).toBeUndefined();
	});
});

describe('collapseGap', () => {
	const at = (n: number) => message(n, 'ada', { message_id: String(n), log_id: String(n) });
	const row = (n: number): TimelineItem => ({ kind: 'message', key: String(n), event: at(n), grouped: false });
	const items: TimelineItem[] = [row(10), row(20), row(30), { kind: 'date', key: 'date:a', label: 'Monday' }, row(40), { kind: 'date', key: 'date:b', label: 'Today' }, row(50), row(60)];
	it('folds what lies between a jump’s message and what was shown into one gap, the date heading what follows kept', () => {
		expect(collapseGap(items, { below: '10', above: '50' }).map((item) => item.key)).toEqual(['10', 'history-gap', 'date:b', '50', '60']);
		expect(collapseGap(items, { below: '10', above: '50' })[1]).toEqual({ kind: 'gap', key: 'history-gap', count: 3 });
		// Before the message is found: all that is older than what was shown.
		expect(collapseGap(items, { above: '50' }).map((item) => item.key)).toEqual(['history-gap', 'date:b', '50', '60']);
	});

	it('leaves the items as they are with no gap, or nothing in it', () => {
		expect(collapseGap(items, undefined)).toBe(items);
		expect(collapseGap(items, { below: '40', above: '50' })).toBe(items);
	});
});
