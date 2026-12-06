// @vitest-environment jsdom
import { flushSync } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClientSnapshot, Notice, RoomListing, UploadState } from '$lib/protocol/client';
import type { Identity, MessageRecord } from '$lib/protocol/types';
import { messageRecord, roomSnapshot } from '$lib/test/builders';
import { directory } from './directory.svelte';
import type { ApronLink } from './apron-link';
import { linkedRoomIn, messageView, noticeView, sourceEmbed, UPLOAD_STALE_MS, type LinkedRoom, type MessageCaps, type MessageContext, type MessageRow } from './message-view';
import { avatarHue } from './messages';
import { idWhen } from './time';
import { blankSnapshot } from './session.svelte';
import { setLiveFetch } from '$lib/protocol/live-text';

const you: Identity = { user_id: 'you', name: 'You' };
const ada: Identity = { user_id: 'ada', name: 'Ada', roles: ['admin', '', 'admin', 7 as unknown as string], avatar: 'data:image/png;base64,iVBORw0KGgo=' };
const NONE: MessageCaps = { reply: false, edit: false, startThread: false, select: false, removeReply: false, react: false, link: false };

const SERVER = 'wss://chat.example/ws';

/** The directory of a page on SERVER that knows `users` and, unless `fields` says otherwise, the room `ops`. */
function know(users: Record<string, Identity>, fields: Partial<ClientSnapshot> = {}): void {
	directory.apply({ ...blankSnapshot(), authenticated: true, you, users: { you, ...users }, recordedUsers: {}, userAliases: {}, rooms: [roomSnapshot('ops')], ...fields }, 'https://chat.example', SERVER);
}

function row(fields: Partial<MessageRow> = {}): MessageRow {
	return { grouped: false, reactions: [], mention: false, pinged: false, highlighted: false, selecting: false, selected: false, editing: false, caps: NONE, ...fields };
}

/** A page on SERVER that has `records` and `rooms` loaded, and resolves a link only to them, on SERVER. */
function context(records: MessageRecord[] = [], uploads: Record<string, UploadState> = {}, rooms: LinkedRoom[] = [], editors = false): MessageContext {
	const resolve = (id: string) => records.find((record) => record.message_id === id);
	const here = (link: ApronLink) => link.server === undefined || link.server === SERVER;
	return {
		resolve,
		linked: (link) => (here(link) ? resolve(link.message!) : undefined),
		linkedRoom: (link) => (here(link) ? rooms.find((room) => room.id === link.room) : undefined),
		server: SERVER,
		uploads,
		editors
	};
}

beforeEach(() => know({ ada }));
afterEach(() => directory.forget());

describe('messageView', () => {
	it('shows the sender as the directory keeps them: name, current user_id, the roles there are, a loadable avatar and a hue', () => {
		const view = messageView(messageRecord(1710000000000, 'ops', { from: { user_id: 'ada', name: 'Old' } }), row(), context());
		expect(view.sender).toEqual({ user_id: 'ada', name: 'Ada', roles: ['admin'], avatar: ada.avatar, hue: avatarHue('ada') });
		expect([view.id, view.timestamp]).toEqual(['1710000000000', 1710000000000]);
	});

	it('gives the handle only where another user shows under the same name', () => {
		expect(messageView(messageRecord(1), row(), context()).sender.handle).toBeUndefined();
		know({ ada, ada2: { user_id: 'ada2', name: 'Ada' } });
		expect(messageView(messageRecord(2), row(), context()).sender.handle).toBe('ada');
	});

	it('renders the body once, as Markdown only when it says so, and marks code blocks', () => {
		const plain = messageView(messageRecord(1, 'ops', { body: { text: '**hi** <b>' } }), row(), context());
		expect(plain.body).toEqual({ html: '**hi** &lt;b&gt;', markdown: false, code: false });
		const markdown = messageView(messageRecord(2, 'ops', { body: { text: '**hi**\n\n```\nx\n```', format: 'markdown' } }), row(), context());
		expect(markdown.body?.markdown).toBe(true);
		expect(markdown.body?.html).toContain('<strong>hi</strong>');
		expect(markdown.body?.code).toBe(true);
	});

	it('says who edited a message its sender shares the text of, by name, only where the server has ext:editors', () => {
		const ext = { editors: { 'body.text': 'mentioned', edited_by: 'ada' } };
		const shared = messageRecord(1, 'ops', { from: { user_id: 'you' }, ext });
		expect(messageView(shared, row(), context([], {}, [], true)).editedBy).toBe('Ada');
		// Without the extension the server wouldn't have set it, so anyone could have: it doesn't show.
		expect(messageView(messageRecord(2, 'ops', { from: { user_id: 'you' }, ext }), row(), context()).editedBy).toBeUndefined();
		// The sender's own save carries none.
		expect(messageView(messageRecord(3, 'ops', { from: { user_id: 'ada' }, ext }), row(), context([], {}, [], true)).editedBy).toBeUndefined();
		// An editor under the sender's name is told apart by their user_id.
		know({ ada, mallory: { user_id: 'mallory', name: 'Ada' } });
		const posing = { editors: { 'body.text': 'mentioned', edited_by: 'mallory' } };
		expect(messageView(messageRecord(4, 'ops', { from: { user_id: 'ada' }, ext: posing }), row(), context([], {}, [], true)).editedBy).toBe('Ada (@mallory)');
	});

	it('marks a message edited when its snapshot is later than its creation, whatever changed it', () => {
		const sent = 1724803200042;
		const at = (fields: Partial<MessageRecord> = {}) => messageView(messageRecord(sent, 'ops', { log_id: String(sent + 5000), ...fields }), row(), context());
		expect(messageView(messageRecord(sent, 'ops'), row(), context()).edited).toBeUndefined();
		const edited = at();
		expect(edited.edited).toBe(true);
		expect(edited.editedAt).toBe(sent + 5000);
		// A log ID that isn't a time still marks it, with no time to show.
		expect(at({ log_id: 'b7' })).toMatchObject({ edited: true });
		expect(at({ log_id: 'b7' }).editedAt).toBeUndefined();
		// Whatever came after it was posted: a file, a terminal's output, live text.
		for (const kind of ['upload', 'terminal', 'append']) expect(at({ body: { text: 'see', embeds: [{ kind, embed_id: 'e1', url: 'https://chat.example/f/1' }] } }).edited).toBe(true);
		// Still uploading, the message is as it was posted (the snapshot that created it), so no mark.
		expect(messageView(messageRecord(sent, 'ops', { body: { text: 'see', embeds: [{ kind: 'upload', embed_id: 'e1' }] } }), row(), context()).edited).toBeUndefined();
		// A link preview removed: the text was saved.
		expect(at({ body: { text: 'see', embeds: [{ kind: 'link', url: 'https://example.com/' }] } }).edited).toBe(true);
		// A move counts too.
		expect(at({ prev_room_id: 'general' }).edited).toBe(true);
		// A tombstone has no text to mark.
		expect(at({ deleted: true, body: undefined }).edited).toBeUndefined();
	});

	it('leaves out the body of a message with no text and of a tombstone, but not of a system line', () => {
		expect(messageView(messageRecord(1, 'ops', { body: { text: '' } }), row(), context()).body).toBeUndefined();
		const tomb = messageView(messageRecord(2, 'ops', { deleted: true, body: undefined }), row({ reactions: [{ emoji: '👍', count: 1, mine: false, title: '', label: '', reactors: [] }] }), context());
		expect([tomb.deleted, tomb.body, tomb.reactions]).toEqual([true, undefined, undefined]);
		expect(messageView(messageRecord(3, 'ops', { from: { user_id: '~room' }, body: { text: '' } }), row(), context()).body).toEqual({ html: '', markdown: false, code: false });
	});

	it('shows a system message as a line, scoped ones titled as the server names their sender, and either as a message in select mode', () => {
		const line = messageView(messageRecord(1, 'ops', { from: { user_id: '~server', name: 'Server' } }), row(), context());
		expect([line.system, line.scope, line.sender.name]).toEqual([true, 'server', 'Server (~server)']);
		const selecting = messageView(messageRecord(2, 'ops', { from: { user_id: '~server', name: 'Server' } }), row({ selecting: true }), context());
		expect([selecting.system, selecting.selecting]).toEqual([undefined, true]);
	});

	it('quotes the message a reply names, with its mentions picked out, or says it is being looked for, can be, or is unavailable', () => {
		const quoted = messageRecord(5, 'other', { from: { user_id: 'ada' }, body: { text: 'ping @you in #ops\nmore' } });
		const reply = messageView(messageRecord(6, 'ops', { from: you, reply_to: { message_id: '5' } }), row(), context([quoted])).reply;
		expect(reply).toEqual({ id: '5', name: 'Ada', avatar: ada.avatar, hue: avatarHue('ada'), snippet: ['ping ', { user_id: 'you', name: 'You', me: true }, ' in ', { roomId: 'ops', name: 'ops', thread: undefined, hash: true }] });
		// A markdown one reads as plain text, its mentions still picked out.
		const marked = messageRecord(10, 'other', { from: { user_id: 'ada' }, body: { text: '**ping** `@you`', format: 'markdown' } });
		expect(messageView(messageRecord(11, 'ops', { reply_to: { message_id: '10' } }), row(), context([marked])).reply?.snippet).toEqual(['ping ', { user_id: 'you', name: 'You', me: true }]);
		expect(messageView(messageRecord(7, 'ops', { reply_to: { message_id: '5' } }), row(), context([{ ...quoted, deleted: true }])).reply).toEqual({ id: '5', name: 'Ada', avatar: ada.avatar, hue: avatarHue('ada'), deleted: true });
		expect(messageView(messageRecord(8, 'ops', { reply_to: { message_id: '404' } }), row(), context()).reply).toEqual({});
		// Not found but being looked for (in what this device kept, or paging back): says so rather than unavailable.
		const replying = messageRecord(12, 'ops', { reply_to: { message_id: '404' } });
		expect(messageView(replying, row(), { ...context(), unresolved: () => 'loading' }).reply).toEqual({ loading: true });
		// Not loaded, and paging back may find it: a quote that looks for it, asked of the reply and the id it quotes.
		const unresolved = vi.fn(() => 'findable' as const);
		expect(messageView(messageRecord(13, 'ops', { reply_to: { message_id: '404' } }), row(), { ...context(), unresolved }).reply).toEqual({ id: '404', unloaded: true });
		expect(unresolved).toHaveBeenCalledWith(expect.objectContaining({ message_id: '13' }), '404');
		expect(messageView(messageRecord(9, 'ops', { reply_to: { message_id: '5' }, deleted: true }), row(), context([quoted])).reply).toBeUndefined();
	});

	it('shows a remote sender’s server after their name, on their message and in a reply’s quote (ext:remote)', () => {
		const sam: Identity = { user_id: 'sam@a.example', name: 'Sam', ext: { remote: { server: 'wss://a.example/ws', user_id: 'sam' } } };
		know({ 'sam@a.example': sam }, { server: { apron: 10, auth: ['guest'], capabilities: ['ext:remote'] } });
		const quoted = messageRecord(5, 'ops', { from: { user_id: 'sam@a.example' }, body: { text: 'the trace' } });
		expect(messageView(quoted, row(), context()).sender).toMatchObject({ name: 'Sam', origin: 'a.example' });
		expect(messageView(messageRecord(6, 'ops', { from: you, reply_to: { message_id: '5' } }), row(), context([quoted])).reply).toMatchObject({ name: 'Sam', origin: 'a.example' });
		// Without the extension, as anyone's.
		know({ 'sam@a.example': sam }, { server: { apron: 10, auth: ['guest'], capabilities: [] } });
		expect(messageView(messageRecord(7, 'ops', { from: you, reply_to: { message_id: '5' } }), row(), context([quoted])).reply).not.toHaveProperty('origin');
	});

	describe('a remote user’s text, read relative to their server (ext:remote)', () => {
		const REMOTE = { server: { apron: 11, auth: ['guest'], capabilities: ['ext:remote'] } };
		const remote = (id: string, name: string, server: string): Identity => ({ user_id: `${id}@${new URL(server).host}`, name, ext: { remote: { server, user_id: id } } });
		const bob = remote('bob', 'Bob', 'wss://b.example/ws');
		const dave = remote('dave', 'Dave', 'wss://b.example/ws');
		const carol: Identity = { user_id: 'carol', name: 'Carol' };
		const chip = (id: string, label: string) => `<button type="button" class="ap-chip ap-mention" data-user-id="${id}" title="@${id}">@${label}</button>`;
		const TEXT = 'Done, @carol@a.example and @dave.';
		const by = (from: Identity, body: MessageRecord['body'], id = 1) => messageView(messageRecord(id, 'ops', { from: { user_id: from.user_id }, body }), row(), context());

		it('the recipe’s example on a.example, the owner: @carol@a.example is carol here, @dave is dave@b.example', () => {
			know({ carol, [dave.user_id]: dave, [bob.user_id]: bob }, REMOTE);
			expect(by(bob, { text: TEXT, mentions: ['carol', 'dave@b.example'] }).body?.html).toBe(`Done, ${chip('carol', 'Carol')} and ${chip('dave@b.example', 'Dave (b.example)')}.`);
		});

		it('the recipe’s example on c.example, another mirror: a third server’s carol keeps her ID', () => {
			const carolA = remote('carol', 'Carol', 'wss://a.example/ws');
			know({ [carolA.user_id]: carolA, [dave.user_id]: dave, [bob.user_id]: bob }, REMOTE);
			expect(by(bob, { text: TEXT, mentions: ['carol@a.example', 'dave@b.example'] }).body?.html).toBe(`Done, ${chip('carol@a.example', 'Carol (a.example)')} and ${chip('dave@b.example', 'Dave (b.example)')}.`);
		});

		it('leaves as written what refers to no one mentions lists, and the origin’s roles and rooms', () => {
			know({ carol, [dave.user_id]: dave, [bob.user_id]: bob }, REMOTE);
			// @carol is b.example's carol, whom no one mentions; @dave isn't listed; nor is @dave@b.example.
			const html = by(bob, { text: '@carol @dave @dave@b.example @&admin #ops', mentions: ['carol'] }).body?.html;
			expect(html).toBe('@carol @dave @dave@b.example @&amp;admin #ops');
		});

		it('gives an Apron link without server the origin’s, as a chip of another server and in the href', () => {
			know({ [bob.user_id]: bob }, REMOTE);
			const view = by(bob, { text: 'see apron:?room=ops and [it](apron:?room=ops&message=12)', format: 'markdown' });
			expect(view.body?.html).toContain('href="https://link.apron.chat/#server=wss://b.example/ws&amp;room=ops"');
			expect(view.body?.html).toContain('ap-linkchip-elsewhere');
			expect(view.body?.html).toContain('href="apron:?server=wss://b.example/ws&amp;room=ops&amp;message=12"');
			// Not this server's room ops: no card for it.
			expect(view.linkCards).toBeUndefined();
		});

		it('reads a reply’s quote of a remote user’s message the same way', () => {
			know({ carol, [dave.user_id]: dave, [bob.user_id]: bob }, REMOTE);
			const quoted = messageRecord(5, 'ops', { from: { user_id: bob.user_id }, body: { text: TEXT, mentions: ['carol', 'dave@b.example'] } });
			expect(messageView(messageRecord(6, 'ops', { from: you, reply_to: { message_id: '5' } }), row(), context([quoted])).reply?.snippet).toEqual([
				'Done, ', { user_id: 'carol', name: 'Carol', me: false }, ' and ', { user_id: 'dave@b.example', name: 'Dave (b.example)', me: false }, '.'
			]);
		});

		it('reads a local user’s text as ever, and anyone’s without the extension', () => {
			know({ carol, [dave.user_id]: dave, [bob.user_id]: bob }, REMOTE);
			const local = by(carol, { text: '@dave@b.example @carol #ops apron:?room=ops' }).body?.html;
			expect(local).toContain(chip('dave@b.example', 'Dave (b.example)'));
			expect(local).toContain('data-user-id="carol"');
			expect(local).toContain('data-room-id="ops"');
			expect(local).toContain('href="https://link.apron.chat/#server=wss://chat.example/ws&amp;room=ops"');
			know({ carol, [dave.user_id]: dave, [bob.user_id]: bob }, { server: { apron: 11, auth: ['guest'], capabilities: [] } });
			expect(by(bob, { text: '@dave #ops', mentions: ['dave@b.example'] }, 2).body?.html).toContain('data-room-id="ops"');
		});
	});

	it('shows a card for each link to a loaded message, in order, at most three, and none for one only its path is known of', () => {
		know({ ada }, { rooms: [roomSnapshot('ops'), roomSnapshot('t1', [], { title: '', untitled: true, parentRoomId: 'ops' })] });
		const linkedOps = messageRecord(1710000000000, 'ops', { from: { user_id: 'ada' }, body: { text: 'ship it @you\n\n\nnow\nthen\nlater' } });
		const linkedThread = messageRecord(1710000000001, 't1', { from: { user_id: 'ada' }, deleted: true, body: undefined });
		const text = [
			'see https://link.apron.chat/#server=wss://chat.example/ws&room=ops&message=1710000000000.',
			'and apron:?room=t1&message=1710000000001,',
			'not loaded apron:?room=ops&message=404',
			'elsewhere https://link.apron.chat/#server=wss://other.example/&room=ops&message=1710000000000'
		].join('\n');
		const https = (keys: string, server = 'wss://chat.example/ws') => `https://link.apron.chat/#server=${server}&${keys}`;
		const sender = { name: 'Ada', avatar: ada.avatar, hue: avatarHue('ada') };
		expect(messageView(messageRecord(7, 'ops', { from: you, body: { text } }), row(), context([linkedOps, linkedThread])).linkCards).toEqual([
			{
				kind: 'message', href: https('room=ops&message=1710000000000'), server: 'chat.example/ws', in: { id: 'ops', title: 'ops' }, sender,
				timestamp: 1710000000000, time: idWhen('1710000000000'), snippet: ['ship it ', { user_id: 'you', name: 'You', me: true }, '\nnow\nthen']
			},
			{ kind: 'message', href: https('room=t1&message=1710000000001'), server: 'chat.example/ws', in: { id: 't1', thread: true }, sender, timestamp: 1710000000001, time: idWhen('1710000000001'), deleted: true }
		]);
		// One not loaded, or on another server, would be its path alone, which its chip says already: none.
		const unknown = 'apron:?room=ops&message=404 https://link.apron.chat/#server=wss://other.example/&room=ops&message=1710000000000';
		expect(messageView(messageRecord(8, 'ops', { body: { text: unknown } }), row(), context([linkedOps])).linkCards).toBeUndefined();
		// Three at most, of those with more to show, however many links come before them.
		const many = [404, 405, 1, 2, 3, 4].map((id) => `apron:?room=ops&message=${id}`).join(' ');
		const loaded = [1, 2, 3, 4].map((id) => messageRecord(id, 'ops'));
		expect(messageView(messageRecord(13, 'ops', { body: { text: many } }), row(), context(loaded)).linkCards?.map((card) => card.timestamp)).toEqual([1, 2, 3]);
		// A link to the message itself, one in code, a tombstone's, and a system line's show none.
		expect(messageView(messageRecord(9, 'ops', { body: { text: 'apron:?room=ops&message=9' } }), row(), context()).linkCards).toBeUndefined();
		expect(messageView(messageRecord(10, 'ops', { body: { text: '`apron:?room=ops&message=1`', format: 'markdown' } }), row(), context()).linkCards).toBeUndefined();
		expect(messageView(messageRecord(11, 'ops', { deleted: true, body: { text: 'apron:?room=ops&message=1' } }), row(), context()).linkCards).toBeUndefined();
		expect(messageView(messageRecord(12, 'ops', { from: { user_id: '~server' }, body: { text: 'apron:?room=ops&message=1' } }), row(), context()).linkCards).toBeUndefined();
	});

	it('shows a room or thread that is joined or listed with its name, the room a thread is in, its size and its description as text, and none for one with only a name', () => {
		know({ ada }, { rooms: [roomSnapshot('ops', [], { title: 'Ops' }), roomSnapshot('t1', [], { title: 'Deploy', parentRoomId: 'ops' }), roomSnapshot('bare', [], { title: 'Bare' })] });
		const rooms: LinkedRoom[] = [{ id: 'ops', description: 'All things **ops**.\n\nSee the [runbook](https://example.com).', members: 12, private: true }, { id: 't1', parentRoomId: 'ops', members: 3 }, { id: 'bare' }];
		const https = (room: string) => `https://link.apron.chat/#server=wss://chat.example/ws&room=${room}`;
		const text = 'apron:?room=ops and apron:?room=t1 and apron:?room=bare and apron:?room=gone and apron:?room=ops&user=ada';
		expect(messageView(messageRecord(7, 'ops', { body: { text } }), row(), context([], {}, rooms)).linkCards).toEqual([
			{ kind: 'room', href: https('ops'), server: 'chat.example/ws', room: { id: 'ops', title: 'Ops' }, description: 'All things ops.\nSee the runbook.', members: 12, private: true },
			{ kind: 'thread', href: https('t1'), server: 'chat.example/ws', room: { id: 't1', title: 'Deploy', thread: true }, in: { id: 'ops', title: 'Ops' }, members: 3 }
		]);
	});

	it('shows one card for one place written twice, with its server and without', () => {
		know({ ada }, { rooms: [roomSnapshot('ops', [], { title: 'Ops' })] });
		const text = `apron:?room=ops and https://link.apron.chat/#server=${SERVER}&room=ops`;
		expect(messageView(messageRecord(7, 'ops', { body: { text } }), row(), context([], {}, [{ id: 'ops', description: 'Ops things' }])).linkCards).toHaveLength(1);
	});

	it('leaves out a preview another client sent for a place it shows a card for, and keeps one for a place it has none for', () => {
		const loaded = messageRecord(1, 'ops', { body: { text: 'hi' } });
		const og = { title: 'Apron' };
		const text = 'apron:?room=ops&message=1 and apron:?room=ops&message=404';
		const embeds = [
			// Its server written, its keys in another order: the same place as the card's.
			{ kind: 'link', url: `https://link.apron.chat/#message=1&room=ops&server=${SERVER}`, og },
			{ kind: 'link', url: 'https://link.apron.chat/#room=ops&message=404', og },
			{ kind: 'link', url: 'https://link.apron.chat/#server=wss://other.example/&room=ops&message=1', og },
			{ kind: 'link', url: 'https://example.com/', og }
		];
		const view = messageView(messageRecord(7, 'ops', { body: { text, embeds } }), row(), context([loaded]));
		expect(view.linkCards).toHaveLength(1);
		expect(view.embeds?.map((item) => [item.key, (item.embed as { url?: string }).url])).toEqual([1, 2, 3].map((index) => [String(index), embeds[index].url]));
		// Without the card, as before the message it links is loaded, the preview shows.
		expect(messageView(messageRecord(8, 'ops', { body: { text, embeds } }), row(), context()).embeds).toHaveLength(4);
		// Nothing left to show is no embeds.
		expect(messageView(messageRecord(9, 'ops', { body: { text, embeds: embeds.slice(0, 1) } }), row(), context([loaded])).embeds).toBeUndefined();
	});

	it('shows no card for a link in code, which the body doesn’t link, and one for a link Markdown percent-encodes', () => {
		const loaded = messageRecord(11, 'général', { body: { text: 'bonjour' } });
		for (const text of ['    apron:?room=ops&message=11', '``apron:?room=ops&message=11``', '```\napron:?room=ops&message=11\n```']) {
			expect(messageView(messageRecord(7, 'ops', { body: { text, format: 'markdown' } }), row(), context([loaded])).linkCards, text).toBeUndefined();
		}
		const encoded = messageView(messageRecord(8, 'ops', { body: { text: `<https://link.apron.chat/#server=${SERVER}&room=général&message=11>`, format: 'markdown' } }), row(), context([loaded]));
		expect(encoded.linkCards?.map((card) => [card.in, card.snippet])).toEqual([[{ id: 'général', unknown: true }, ['bonjour']]]);
	});

	it('draws a hostile room title or id in a chip as text, its link to this server under it', () => {
		const title = '"><img src=x onerror=alert(1)> & co';
		know({ ada }, { rooms: [roomSnapshot('ops'), roomSnapshot('evil', [], { title })] });
		const text = 'see apron:?room=evil and apron:?room=%22%3E%3Cimg%3E and apron:?room=%22%3E%3Cimg%20src%3Dx%3E';
		const box = document.createElement('div');
		box.innerHTML = messageView(messageRecord(7, 'ops', { body: { text, format: 'markdown' } }), row(), context()).body!.html;
		expect(box.querySelector('img')).toBeNull();
		const [named, unknown, ...more] = box.querySelectorAll('a.ap-linkchip');
		expect([named.textContent, named.getAttribute('title'), named.getAttribute('href')]).toEqual([title, `Open #${title}`, `https://link.apron.chat/#server=${SERVER}&room=evil`]);
		expect([unknown.textContent, unknown.getAttribute('href')]).toEqual(['"><img>', `https://link.apron.chat/#server=${SERVER}&room=%22%3E%3Cimg%3E`]);
		// A room_id with a space is no room_id (§2.4): a plain link, not a chip.
		expect(more).toEqual([]);
		expect(box.querySelectorAll('a')).toHaveLength(3);
	});

	it('draws neither chip nor card for a link with a key it doesn’t know, or malformed, though it links it', () => {
		know({ ada }, { rooms: [roomSnapshot('ops', [], { title: 'Ops' })] });
		const loaded = messageRecord(5, 'ops', { body: { text: 'here' } });
		for (const href of ['apron:?room=ops&message=5&utm_source=x', `https://link.apron.chat/#server=${SERVER}&room=ops&&message=5`, 'apron:?room=ops&message=5&message=5', 'apron:?room=ops&message=05']) {
			const view = messageView(messageRecord(7, 'ops', { body: { text: `see ${href}` } }), row(), context([loaded]));
			const box = document.createElement('div');
			box.innerHTML = view.body!.html;
			expect([box.querySelectorAll('a').length, box.querySelectorAll('.ap-linkchip').length, view.linkCards], href).toEqual([1, 0, undefined]);
		}
	});

	it('shows a card once its message is loaded, and hands back the same view until then', () => {
		const records: MessageRecord[] = [];
		const event = messageRecord(7, 'ops', { body: { text: 'apron:?room=ops&message=5' } });
		const before = messageView(event, row(), context(records));
		expect(before.linkCards).toBeUndefined();
		expect(messageView(event, row(), context(records))).toBe(before);
		records.push(messageRecord(5, 'ops', { body: { text: 'here' } }));
		expect(messageView(event, row(), context(records)).linkCards?.[0]).toMatchObject({ sender: { name: 'Ada' }, snippet: ['here'] });
	});

	it('lists embeds with their uploads, and lets your own go unless it is the last thing in the message or still being written', () => {
		const embeds = [{ kind: 'upload', embed_id: 'e1', title: 'a' }, { kind: 'upload', embed_id: 'e2', title: 'b' }, { kind: 'link' }];
		const uploads = { e1: { name: 'a', progress: 0.5 }, e2: { name: 'b', failed: 'no' } };
		const own = row({ caps: { ...NONE, edit: true } });
		const view = messageView(messageRecord(1710000000000, 'ops', { body: { text: '', embeds } }), own, context([], uploads));
		expect(view.embeds?.map((item) => [item.key, item.upload?.progress, item.removable])).toEqual([['e1', 0.5, undefined], ['e2', undefined, true], ['2', undefined, true]]);
		expect(sourceEmbed(view.embeds![0].embed)).toBe(embeds[0]);
		expect(view.embeds?.[0].embed).toEqual(embeds[0]);
		// Drawn again, an embed is the same, so its row is kept; its HTML never reaches the design system.
		expect(messageView(messageRecord(1710000000000, 'ops', { body: { text: '', embeds } }), own, context([], uploads)).embeds?.[0].embed).toBe(view.embeds?.[0].embed);
		const html = messageView(messageRecord(1710000000001, 'ops', { body: { text: 'x', embeds: [{ kind: 'html', html: '<img src=x onerror=alert(1)>' }] } }), own, context([], uploads));
		expect(html.embeds?.[0].embed).toEqual({ kind: 'html' });
		expect(view.embeds?.[0].detail).toBe(`Ada · ${view.time}`);
		// The only embed of a message without text, anyone else's, or in select mode: no (x).
		expect(messageView(messageRecord(2, 'ops', { body: { text: '', embeds: [embeds[2]] } }), own, context()).embeds?.[0].removable).toBeUndefined();
		expect(messageView(messageRecord(3, 'ops', { body: { text: 'x', embeds } }), row(), context([], uploads)).embeds?.[2].removable).toBeUndefined();
		expect(messageView(messageRecord(4, 'ops', { body: { text: 'x', embeds } }), row({ selecting: true, caps: { ...NONE, edit: true } }), context([], uploads)).embeds?.[2].removable).toBeUndefined();
	});

	it('shows an upload no one here is writing as failed once it has pended UPLOAD_STALE_MS, and not before', () => {
		const pending = { body: { text: '', embeds: [{ embed_id: 'p1', kind: 'upload', title: 'iss.png' }] } };
		const at = (ago: number) => messageView(messageRecord(Date.now() - ago, 'ops', pending), row(), context()).embeds?.[0].upload;
		expect(at(UPLOAD_STALE_MS - 60_000)).toBeUndefined();
		expect(at(UPLOAD_STALE_MS + 60_000)).toEqual({ name: 'iss.png', failed: true });
		// This client's own write says how it's going, however long it takes.
		const writing = messageView(messageRecord(Date.now() - 2 * UPLOAD_STALE_MS, 'ops', pending), row(), context([], { p1: { name: 'iss.png', progress: 0.4 } }));
		expect(writing.embeds?.[0].upload).toEqual({ name: 'iss.png', progress: 0.4 });
		// A finished upload is never stale.
		const done = { body: { text: '', embeds: [{ embed_id: 'p2', kind: 'upload', title: 'ok.png', url: 'https://chat.example/f/ok' }] } };
		expect(messageView(messageRecord(Date.now() - 2 * UPLOAD_STALE_MS, 'ops', done), row(), context()).embeds?.[0].upload).toBeUndefined();
	});

	it('reads the uploads only for a message with embeds', () => {
		const uploads = vi.fn(() => ({}));
		const reading: MessageContext = { resolve: () => undefined, linked: () => undefined, linkedRoom: () => undefined, server: SERVER, get uploads() { return uploads(); } };
		messageView(messageRecord(1), row(), reading);
		expect(uploads).not.toHaveBeenCalled();
		messageView(messageRecord(2, 'ops', { body: { text: '', embeds: [{ kind: 'link' }] } }), row(), reading);
		expect(uploads).toHaveBeenCalledOnce();
	});

	it('carries where the row sits and what the viewer may do', () => {
		const caps = { ...NONE, reply: true };
		const reactions = [{ emoji: '👍', count: 1, mine: true, title: 'You', label: '👍', reactors: [you] }];
		expect(messageView(messageRecord(1), row({ grouped: true, mention: true, pinged: true, highlighted: true, selecting: true, selected: true, editing: true, caps, reactions }), context()))
			.toMatchObject({ grouped: true, mention: true, pinged: true, highlighted: true, selecting: true, selected: true, editing: true, caps, reactions });
	});

	it('hands back the same view while nothing it shows changed, and a new one when something did', () => {
		const event = messageRecord(1);
		const first = messageView(event, row({ caps: { ...NONE } }), context());
		expect(messageView(event, row({ caps: { ...NONE }, reactions: [] }), context())).toBe(first);
		const highlighted = messageView(event, row({ highlighted: true }), context());
		expect(highlighted).not.toBe(first);
		expect(highlighted.highlighted).toBe(true);
		expect(messageView(event, row({ highlighted: true, caps: { ...NONE, reply: true } }), context()).caps?.reply).toBe(true);
		const chip = { emoji: '👍', count: 1, mine: false, title: 'Ada', label: '👍 1 reaction. Add yours', reactors: [] };
		const reacted = messageView(event, row({ reactions: [chip] }), context());
		expect(messageView(event, row({ reactions: [{ ...chip }] }), context())).toBe(reacted);
		expect(messageView(event, row({ reactions: [{ ...chip, count: 2 }] }), context()).reactions?.[0].count).toBe(2);
	});

	it('follows a rename, read where it is tracked', () => {
		const event = messageRecord(1, 'ops', { body: { text: 'hi @ada' } });
		const cleanup = $effect.root(() => {
			const view = $derived(messageView(event, row(), context()));
			const seen: string[] = [];
			$effect(() => {
				seen.push(`${view.sender.name}|${view.body?.html}`);
			});
			flushSync();
			know({ ada: { ...ada, name: 'Ada L' } });
			flushSync();
			expect(seen).toHaveLength(2);
			expect(seen[1]).toContain('Ada L|');
			expect(seen[1]).toContain('@Ada L');
		});
		cleanup();
	});
});

describe('messageView read receipts', () => {
	it('keeps the same view while its receipts are the same array, and makes a new one when they change', () => {
		const event = messageRecord(1710000000500);
		const faces = [{ user_id: 'bob', name: 'Bob' }];
		const first = messageView(event, row({ seenBy: faces }), context());
		expect(first.seenBy).toBe(faces);
		expect(messageView(event, row({ seenBy: faces }), context())).toBe(first);
		const moved = messageView(event, row({ seenBy: [{ user_id: 'cy' }] }), context());
		expect(moved).not.toBe(first);
		expect(messageView(event, row(), context())).not.toHaveProperty('seenBy');
	});
});

describe('a message with live text appended (§4.8.5)', () => {
	/** `GET url`'s response, written by the test as bytes; every request is counted. */
	function serve() {
		let controller!: ReadableStreamDefaultController<Uint8Array>;
		const urls: string[] = [];
		setLiveFetch(async (url) => {
			urls.push(url);
			return new Response(new ReadableStream<Uint8Array>({ start: (c) => (controller = c) }));
		});
		return { urls, push: (chunk: Uint8Array | string) => controller.enqueue(typeof chunk === 'string' ? new TextEncoder().encode(chunk) : chunk), end: () => controller.close() };
	}

	/** The views a tracked reader of the message's view gets, as they come. */
	function follow(event: MessageRecord): { views: ReturnType<typeof messageView>[]; stop: () => void } {
		const views: ReturnType<typeof messageView>[] = [];
		const stop = $effect.root(() => {
			$effect(() => {
				views.push(messageView(event, row(), context()));
			});
		});
		flushSync();
		return { views, stop };
	}

	afterEach(() => setLiveFetch());

	const append = (url: string, text = 'Here is the plan:\n\n') =>
		messageRecord(1710000000500, 'ops', { body: { text, format: 'markdown', embeds: [{ embed_id: 'e1', kind: 'append', url }] } });

	it('shows the body and the text so far as one Markdown text, with no card, Writing… until GET ends, then the text whole', async () => {
		const server = serve();
		const { views, stop } = follow(append('https://chat.example/a/1'));
		try {
			const last = () => views.at(-1)!;
			expect(last().body?.html).toContain('Here is the plan:');
			expect([last().writing, last().embeds]).toEqual([true, undefined]);
			await vi.waitFor(() => expect(server.urls).toEqual(['https://chat.example/a/1']));
			// Bytes cut mid-character decode as one: → is E2 86 92.
			server.push('1. **Roll back** the index ');
			server.push(new Uint8Array([0xe2, 0x86]));
			server.push(new Uint8Array([0x92]));
			server.push(' then **renew');
			await vi.waitFor(() => expect(last().body?.html).toContain('<strong>renew</strong>'));
			expect(last().body?.html).toMatch(/<p>Here is the plan:<\/p>\s*<ol>\s*<li><strong>Roll back<\/strong> the index → then <strong>renew<\/strong><\/li>/);
			expect(last().body?.markdown).toBe(true);
			expect(last().writing).toBe(true);
			server.push(' the cert');
			server.end();
			// Ended: shown as written, no longer settled, and no Writing… while the snapshot that finishes it is on its way.
			await vi.waitFor(() => expect(last().writing).toBeUndefined());
			expect(last().body?.html).toContain('then **renew the cert');
		} finally {
			stop();
		}
	});

	it('shows the text after its edits: a backspace and a form feed revise only the streamed text, never body.text', async () => {
		const server = serve();
		const event = append('https://chat.example/a/4', 'Plan:');
		const { views, stop } = follow(event);
		try {
			const last = () => views.at(-1)!;
			await vi.waitFor(() => expect(server.urls).toEqual(['https://chat.example/a/4']));
			server.push(' roll bakc');
			await vi.waitFor(() => expect(last().body?.html).toContain('Plan: roll bakc'));
			server.push('\b\bck the **index');
			await vi.waitFor(() => expect(last().body?.html).toContain('Plan: roll back the <strong>index</strong>'));
			// More backspaces than the streamed text has: it is gone, and the body as recorded shows whole.
			server.push('\b'.repeat(40));
			await vi.waitFor(() => expect(last().body?.html).not.toContain('roll'));
			expect(last().body?.html).toContain('<p>Plan:</p>');
			server.push(' draft\f renew the *cert*');
			await vi.waitFor(() => expect(last().body?.html).toContain('<p>Plan: renew the <em>cert</em></p>'));
			expect(last().body?.html).not.toContain('draft');
			server.end();
			await vi.waitFor(() => expect(last().writing).toBeUndefined());
			expect(last().body?.html).toContain('<p>Plan: renew the <em>cert</em></p>');
			expect(event.body?.text).toBe('Plan:');
		} finally {
			stop();
		}
	});

	it('stops at a definitive refusal of GET url, as at its end: keeps what it shows, without Writing…', async () => {
		const urls: string[] = [];
		setLiveFetch(async (url) => {
			urls.push(url);
			return new Response('Too many readers', { status: 403 });
		});
		const { views, stop } = follow(append('https://chat.example/a/3'));
		try {
			await vi.waitFor(() => expect(views.at(-1)!.writing).toBeUndefined());
			expect(views.at(-1)!.body?.html).toContain('Here is the plan:');
			await new Promise((resolve) => setTimeout(resolve, 10));
			expect(urls).toEqual(['https://chat.example/a/3']);
		} finally {
			stop();
		}
	});

	it('loads live text only from the chat server, and then shows just the body', async () => {
		const server = serve();
		const { views, stop } = follow(append('https://elsewhere.example/a/1'));
		try {
			await new Promise((resolve) => setTimeout(resolve, 10));
			expect(server.urls).toEqual([]);
			expect([views.at(-1)!.body?.html.includes('Here is the plan'), views.at(-1)!.writing]).toEqual([true, undefined]);
		} finally {
			stop();
		}
	});

	it('shows Waiting to stream… while an append has no url, its write not started, and loads nothing', async () => {
		const server = serve();
		const event = messageRecord(1710000000502, 'ops', { body: { text: 'Plan:', format: 'markdown', embeds: [{ embed_id: 'e1', kind: 'append' }] } });
		const { views, stop } = follow(event);
		try {
			await new Promise((resolve) => setTimeout(resolve, 10));
			expect(server.urls).toEqual([]);
			expect([views.at(-1)!.body?.html.includes('Plan:'), views.at(-1)!.waiting, views.at(-1)!.writing]).toEqual([true, true, undefined]);
		} finally {
			stop();
		}
	});

	it('shows nothing of a body still empty but Writing…, and lists the other embeds as usual', () => {
		serve();
		const event = messageRecord(1710000000501, 'ops', { body: { text: '', embeds: [{ embed_id: 'e1', kind: 'append', url: 'https://chat.example/a/2' }, { embed_id: 'e2', kind: 'terminal', url: 'https://chat.example/t/2' }] } });
		const { views, stop } = follow(event);
		try {
			expect(views.at(-1)!.body).toBeUndefined();
			expect(views.at(-1)!.writing).toBe(true);
			expect(views.at(-1)!.embeds?.map((item) => item.embed.kind)).toEqual(['terminal']);
		} finally {
			stop();
		}
	});
});

describe('linkedRoomIn', () => {
	const listing = (id: string, fields: Partial<RoomListing> = {}, record: Partial<RoomListing['record']> = {}): RoomListing => ({ id, title: id, record: { room_id: id, ...record }, members: [], joined: false, ...fields });

	it('reads a room joined or opened first, then one listed, and a listing’s size only where it has members or a count', () => {
		const rooms = [roomSnapshot('ops', [], { description: 'Ops things', members: [ada, you], private: true })];
		const listed = new Map([
			['ops', listing('ops', {}, { description: 'stale' })],
			['t1', listing('t1', { parentRoomId: 'ops' }, { description: 'Deploys', private: true })],
			['big', listing('big', { members: [ada], memberCount: 40 })],
			['few', listing('few', { members: [ada] })]
		]);
		expect(linkedRoomIn(rooms, listed, 'ops')).toEqual({ id: 'ops', description: 'Ops things', members: 2, private: true });
		expect(linkedRoomIn(rooms, listed, 't1')).toEqual({ id: 't1', parentRoomId: 'ops', description: 'Deploys', private: true });
		expect(linkedRoomIn(rooms, listed, 'big')?.members).toBe(40);
		expect(linkedRoomIn(rooms, listed, 'few')?.members).toBe(1);
		expect(linkedRoomIn(rooms, listed, 'gone')).toBeUndefined();
	});
});

describe('noticeView', () => {
	it('titles a notice by its sender as the server names it, for only you unless its sender says otherwise', () => {
		const notice: Notice = { key: 'n', room_id: 'ops', from: { user_id: 'bot', name: 'Bot' }, body: { text: 'done' }, after: '1', at: 1710000000000 };
		expect(noticeView(notice)).toEqual({ sender: { user_id: 'bot', name: 'Bot (bot)' }, timestamp: 1710000000000, body: { html: 'done', markdown: false, code: false }, system: true, scope: 'private' });
		expect(noticeView({ ...notice, from: { user_id: '~server' } })).toMatchObject({ sender: { name: '~server' }, scope: 'server' });
	});
});
