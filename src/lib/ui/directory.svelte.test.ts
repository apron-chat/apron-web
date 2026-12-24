import { flushSync } from 'svelte';
import { describe, expect, it } from 'vitest';
import type { ClientSnapshot, RoomListing } from '$lib/protocol/client';
import { renderMarkdown } from '$lib/protocol/markdown';
import type { Identity, ServerParams } from '$lib/protocol/types';
import { directory } from './directory.svelte';
import { mediaSettings } from './media-settings.svelte';
import { blankSnapshot } from './session.svelte';

const ada: Identity = { user_id: 'ada', name: 'Ada' };
const bo: Identity = { user_id: 'bo', name: 'Bo' };

const listing = (id: string, title: string): RoomListing => ({ id, title, record: { room_id: id, title }, members: [], joined: true });

/** What the client emits for every frame: fresh records around the same identities. */
function snapshot(users: Identity[], fields: Partial<ClientSnapshot> = {}): ClientSnapshot {
	return {
		...blankSnapshot(),
		authenticated: true,
		you: ada,
		users: Object.fromEntries(users.map((user) => [user.user_id, user])),
		recordedUsers: {},
		userAliases: {},
		rooms: [],
		directory: [listing('lobby', 'Lobby')],
		...fields
	};
}

/** Renders bodies the way a message row does, counting how often any of them re-renders. */
function renderRows(count: number): { renders: () => number; html: () => string[]; stop: () => void } {
	let renders = 0;
	const html: string[] = [];
	const stop = $effect.root(() => {
		for (let index = 0; index < count; index++) {
			const body = $derived.by(() => {
				renders++;
				return renderMarkdown(`**hi** @bo, see #lobby (${index})`, directory.resolve, directory.resolveRoom);
			});
			$effect(() => {
				html[index] = body;
			});
		}
	});
	flushSync();
	return { renders: () => renders, html: () => html, stop };
}

describe('directory', () => {
	it('re-renders no message bodies for a frame that changes no one', () => {
		directory.apply(snapshot([ada, bo]), undefined);
		const rows = renderRows(200);
		const before = rows.renders();
		for (let frame = 0; frame < 10; frame++) {
			directory.apply(snapshot([ada, bo], { typing: [{ room: 'lobby', from: bo }] }), undefined);
			flushSync();
		}
		expect(rows.renders() - before).toBe(0);
		rows.stop();
	});

	it('re-renders bodies when a name or a room title changes', () => {
		directory.apply(snapshot([ada, bo]), undefined);
		const rows = renderRows(3);
		expect(rows.html()[0]).toContain('@Bo');
		directory.apply(snapshot([ada, { user_id: 'bo', name: 'Bobby' }]), undefined);
		flushSync();
		expect(rows.html()[0]).toContain('@Bobby');
		directory.apply(snapshot([ada, { user_id: 'bo', name: 'Bobby' }], { directory: [listing('lobby', 'Front hall')] }), undefined);
		flushSync();
		expect(rows.html()[0]).toContain('Front hall');
		rows.stop();
	});

	it('renders and resolves field by field: the kept object, then the recorded one, then the user_id', () => {
		directory.apply(snapshot([ada, { user_id: 'bo', avatar: 'https://example.com/bo.png' }]), 'https://example.com');
		// Bo's kept object has no name: the message's from supplies it, the kept one the avatar.
		expect(directory.name({ user_id: 'bo', name: 'Bo then' })).toBe('Bo then');
		expect(directory.avatar({ user_id: 'bo', name: 'Bo then' })).toBe('https://example.com/bo.png');
		// Ada's kept name wins over an old from.
		expect(directory.name({ user_id: 'ada', name: 'Ada Lovelace' })).toBe('Ada');
		// No kept object and no name anywhere: the user_id.
		expect(directory.name({ user_id: 'guest_7' })).toBe('guest_7');
		// A mention of someone known only from a record resolves by the recorded name.
		directory.apply(snapshot([ada], { recordedUsers: { guest_7: { user_id: 'guest_7', name: 'Seven' } } }), undefined);
		expect(directory.resolve('guest_7')).toEqual({ kind: 'user', id: 'guest_7', name: 'Seven', me: false });
		expect(directory.resolve('guest_8')).toBeUndefined();
	});

	it('keeps a cleared field cleared, whatever a stale record says (§3.3)', () => {
		const cleared: Identity = { user_id: 'cy', name: '', avatar: '' };
		const stale = { user_id: 'cy', name: 'Cy', avatar: 'https://example.com/cy.png' };
		directory.apply(snapshot([ada, cleared], { recordedUsers: { cy: stale } }), undefined);
		// An empty name shows as the user_id, and the recorded one doesn't come back, nor its avatar.
		expect(directory.name(stale)).toBe('cy');
		expect(directory.avatar(stale)).toBeUndefined();
		expect(directory.sharesName({ user_id: 'cy' })).toBe(false);
		expect(directory.resolve('cy')).toEqual({ kind: 'user', id: 'cy', name: 'cy', me: false });
	});

	it('tells when another known user shows under the same name, unless the name is the user\'s own user_id', () => {
		const impostor = { user_id: 'guest_9', name: 'Ada' };
		directory.apply(snapshot([ada, bo], { recordedUsers: { guest_9: impostor, bo: { user_id: 'bo', name: 'Bo' } } }), undefined);
		// A kept user and one known only from a message share "Ada": both show their handle.
		expect(directory.sharesName(impostor)).toBe(true);
		expect(directory.sharesName(ada)).toBe(true);
		// Bo's kept and recorded objects are the same user.
		expect(directory.sharesName({ user_id: 'bo', name: 'Bo' })).toBe(false);
		// Mentions of either Ada carry their user_id after the name.
		expect(directory.resolve('guest_9')).toEqual({ kind: 'user', id: 'guest_9', name: 'Ada', me: false, shared: true });
		expect(renderMarkdown('@ada @guest_9 @bo', directory.resolve)).toBe(
			'<button type="button" class="ap-chip ap-mention ap-mention-me" data-user-id="ada" title="@ada">@Ada (ada)</button> <button type="button" class="ap-chip ap-mention" data-user-id="guest_9" title="@guest_9">@Ada (guest_9)</button> <button type="button" class="ap-chip ap-mention" data-user-id="bo" title="@bo">@Bo</button>'
		);
		// An old message of Ada's renders under her kept name, and a retired ID counts as the identity that replaced it,
		// whatever is still kept of it: it's no one else to know, mention or add.
		directory.apply(snapshot([ada, bo, { user_id: 'guest_2', name: 'Guest' }], { recordedUsers: { guest_2: { user_id: 'guest_2', name: 'Ada' } }, userAliases: { guest_2: 'ada' } }), undefined);
		expect(directory.known().map((user) => user.user_id)).toEqual(['ada', 'bo']);
		expect(directory.name({ user_id: 'guest_2', name: 'Guest' })).toBe('Ada');
		expect(directory.sharesName({ user_id: 'guest_2', name: 'Guest' })).toBe(false);
		expect(directory.sharesName(ada)).toBe(false);
		// Not for a name that is the user's own user_id; whoever else shows under it still does.
		const hyfen = { user_id: 'hyfen', name: 'hyfen' };
		const nameless = { user_id: 'mo' };
		const impostors = { guest_3: { user_id: 'guest_3', name: 'hyfen' }, guest_4: { user_id: 'guest_4', name: 'mo' } };
		directory.apply(snapshot([ada, hyfen, nameless], { recordedUsers: impostors }), undefined);
		expect(directory.sharesName(hyfen)).toBe(false);
		expect(directory.sharesName(nameless)).toBe(false);
		// Whoever else shows under that name still shows their handle.
		expect(directory.sharesName(impostors.guest_3)).toBe(true);
		expect(directory.sharesName(impostors.guest_4)).toBe(true);
	});

	it('shows names and roles without bidi embeddings and overrides, and tells names alike once they are dropped (§3.5.2)', () => {
		// Built, not written: the Svelte compiler warns of a bidi override in a string literal.
		const rlo = String.fromCodePoint(0x202e);
		const mallory = { user_id: 'mallory', name: `A${rlo}da`, roles: [`ad${rlo}min`] };
		directory.apply(snapshot([ada, mallory]), undefined);
		expect(directory.name(mallory)).toBe('Ada');
		expect(directory.person(mallory)).toEqual({ user_id: 'mallory', name: 'Ada', roles: ['admin'] });
		// Shown as "Ada", Mallory passes for no one: both show their handle.
		expect(directory.sharesName(mallory)).toBe(true);
		expect(directory.sharesName(ada)).toBe(true);
		expect(renderMarkdown('@mallory', directory.resolve)).toContain('@Ada (mallory)');
		// The kept object is as sent.
		expect(mallory.name).toBe(`A${rlo}da`);
	});

	it('reads a status (§4.5) from the kept object only, following renames', () => {
		const stale = { user_id: 'cy', name: 'Cy', status: 'online' };
		directory.apply(snapshot([ada, { ...bo, status: 'idle' }, { user_id: 'dee', status: 'away' }], { recordedUsers: { cy: stale, guest_5: { user_id: 'guest_5' } }, userAliases: { guest_5: 'bo' } }), undefined);
		expect(directory.status(bo)).toBe('idle');
		// A retired ID reads the identity that replaced it.
		expect(directory.status({ user_id: 'guest_5' })).toBe('idle');
		// Passed through as sent: an unknown value is the renderer's to call offline.
		expect(directory.status({ user_id: 'dee' })).toBe('away');
		// A status in a recorded object (a `from`) is as of its record, not now.
		expect(directory.status(stale)).toBeUndefined();
		// No status kept: none to show.
		expect(directory.status(ada)).toBeUndefined();
		expect(directory.status(undefined)).toBeUndefined();
		// An empty status clears it (§3.3): the same as none.
		directory.apply(snapshot([{ ...ada, status: '' }]), undefined);
		expect(directory.status(ada)).toBeUndefined();
	});

	it('draws Apron links as chips that say what they are, from what it knows, with the link and its server under them', () => {
		const server = 'wss://chat.example/ws';
		const thread: RoomListing = { ...listing('t1', 'Deploy'), parentRoomId: 'lobby' };
		directory.apply(snapshot([ada, bo], { directory: [listing('lobby', 'Lobby')], threadDirectory: { lobby: [thread] } }), undefined, server);
		const https = (keys: string, at = server) => `https://link.apron.chat/#server=${at}&${keys}`;
		expect(directory.resolveLink('apron:?room=lobby')).toEqual({ kind: 'room', href: https('room=lobby'), label: 'Lobby', title: 'Open #Lobby' });
		expect(directory.resolveLink('apron:?room=t1')).toEqual({ kind: 'thread', href: https('room=t1'), label: 'Deploy', detail: ' in #Lobby', title: 'Open Deploy, a thread in #Lobby' });
		expect(directory.resolveLink(https('room=lobby&message=12'))).toEqual({ kind: 'message', href: https('room=lobby&message=12'), label: 'Message', detail: ' in #Lobby', title: 'A message in #Lobby' });
		// A room not known here is its room_id.
		expect(directory.resolveLink('apron:?room=r-8f2a&message=3')?.detail).toBe(' in #r-8f2a');
		expect(directory.resolveLink('apron:?room=r-8f2a')?.label).toBe('r-8f2a');
		expect(directory.resolveLink('apron:?room=lobby&user=bo')).toEqual({ kind: 'user', href: https('room=lobby&user=bo'), label: '@Bo', title: 'Bo in #Lobby' });
		// No form but those two (Appendix A.4).
		expect(directory.resolveLink('web+apron:?room=lobby')).toBeUndefined();
		// Another server's is no mention of a place here: its server and what it is, nothing looked up, whatever this one knows.
		const other = 'wss://other.example/';
		expect(directory.resolveLink(https('room=lobby&message=12', other))).toEqual({
			kind: 'message', elsewhere: true, href: https('room=lobby&message=12', other), label: 'other.example', detail: ' · Message', title: 'A message on other.example, another server: opens in a new tab'
		});
		expect(directory.resolveLink(`apron:?server=${other}&room=t1`)).toMatchObject({ kind: 'room', elsewhere: true, label: 'other.example', detail: ' · Room' });
		// Another endpoint on the same host is another server too, named by its path as well as its host.
		expect(directory.resolveLink(https('room=lobby', 'wss://chat.example/'))).toMatchObject({ elsewhere: true, label: 'chat.example' });
		expect(directory.resolveLink(https('room=eng', 'wss://chat.example/piper'))).toMatchObject({ elsewhere: true, label: 'chat.example/piper', title: 'A room on chat.example/piper, another server: opens in a new tab' });
		for (const href of ['apron:?room=lobby&user=zed', `apron:?server=${other}&room=lobby&user=bo`, `apron:?server=${server}&token=inv_1&room=lobby`, `apron:?server=${server}`, 'https://example.com/']) {
			expect(directory.resolveLink(href), href).toBeUndefined();
		}
	});


	it('loads media by the frame it is given, the session\'s, over the snapshot\'s', () => {
		const cy: Identity = { user_id: 'cy', name: 'Cy', avatar: 'https://media.example/cy.png' };
		const frame = (origins: string[]) => ({ apron: 11, auth: ['guest'], capabilities: ['ext:media'], ext: { media: { origins } } });
		const named = frame(['https://media.example']);
		try {
			mediaSettings.update('trusted', []);
			// Still connecting: the kept view's frame stands in for the one the connection hasn't sent.
			directory.apply(blankSnapshot(), 'https://example.com', 'wss://example.com/', named);
			expect(directory.avatar(cy)).toBe('https://media.example/cy.png');
			// The frame given wins over the snapshot's, either way.
			directory.apply(snapshot([ada], { server: named }), 'https://example.com', 'wss://example.com/', frame([]));
			expect(directory.avatar(cy)).toBeUndefined();
			directory.apply(snapshot([ada], { server: frame([]) }), 'https://example.com', 'wss://example.com/', named);
			expect(directory.avatar(cy)).toBe('https://media.example/cy.png');
		} finally {
			directory.apply(blankSnapshot(), undefined);
			mediaSettings.update('trusted', [], []);
		}
	});

	it('loads avatars and images in messages from where media may load from, as Preferences choose', () => {
		const away: Identity = { user_id: 'cy', name: 'Cy', avatar: 'https://gravatar.example/cy.png' };
		const home: Identity = { user_id: 'di', name: 'Di', avatar: 'https://example.com/di.png' };
		const image = () => directory.mediaGate.src('https://gravatar.example/x.png');
		const plain: Identity = { user_id: 'ed', name: 'Ed', avatar: 'http://gravatar.example/ed.png' };
		directory.apply(snapshot([ada, away, home, plain], { server: { apron: 11, auth: ['guest'], capabilities: ['ext:media'], ext: { media: { origins: ['https://media.example'] } } } }), 'https://example.com');
		try {
			// Server and trusted sites: the server's own and those it names; anything else in the timeline asks.
			mediaSettings.update('trusted', []);
			expect(directory.mediaOrigins).toEqual(['https://media.example']);
			expect(directory.avatar(home)).toBe('https://example.com/di.png');
			expect(directory.avatar(away)).toBeUndefined();
			expect(directory.mediaGate.src('https://media.example/a.png')).toBe('https://media.example/a.png');
			expect(image()).toBeUndefined();
			expect(directory.mediaGate.ask('https://gravatar.example/x.png')).toEqual({ url: 'https://gravatar.example/x.png', host: 'gravatar.example', origin: 'https://gravatar.example' });
			// Load: that one, on this page, and nothing else from there.
			directory.loadOnce('https://gravatar.example/x.png');
			expect(image()).toBe('https://gravatar.example/x.png');
			expect(directory.mediaGate.ask('https://gravatar.example/x.png')).toBeUndefined();
			expect(directory.mediaGate.src('https://gravatar.example/y.png')).toBeUndefined();
			expect(directory.avatar(away)).toBeUndefined();
			// Always load: the site, avatars too, an avatar elsewhere only over https.
			mediaSettings.trust('https://gravatar.example');
			expect(directory.avatar(away)).toBe('https://gravatar.example/cy.png');
			expect(directory.avatar(plain)).toBeUndefined();
			expect(directory.mediaGate.src('https://gravatar.example/y.png')).toBe('https://gravatar.example/y.png');
			// Block: over the trust, avatars too.
			mediaSettings.block('https://gravatar.example');
			expect(directory.avatar(away)).toBeUndefined();
			expect(directory.mediaGate.src('https://gravatar.example/x.png')).toBeUndefined();
			expect(directory.mediaGate.ask('https://gravatar.example/z.png')).toBeUndefined();
			mediaSettings.update('any', [], ['https://gravatar.example']);
			expect(directory.mediaGate.src('https://gravatar.example/x.png')).toBeUndefined();
			expect(directory.avatarGateFor('wss://elsewhere.example').src('https://gravatar.example/x.png')).toBeUndefined();
			mediaSettings.update('any', ['https://gravatar.example'], []);
			mediaSettings.update('any', []);
			expect(directory.mediaGate.src('https://anywhere.example/a.png')).toBe('https://anywhere.example/a.png');
			expect(directory.mediaGate.ask('https://anywhere.example/a.png')).toBeUndefined();
			expect(directory.mediaGate.src('ftp://anywhere.example/a.png')).toBeUndefined();
			expect(directory.avatar(away)).toBe('https://gravatar.example/cy.png');
			// An export opened without its images: back to the server's own, whatever was chosen, until a choice.
			mediaSettings.limit();
			mediaSettings.load();
			expect(mediaSettings.policy).toBe('trusted');
			expect(directory.avatar(away)).toBeUndefined();
		} finally {
			mediaSettings.update('trusted', [], []);
		}
	});
});

describe('directory: remote users (ext:remote)', () => {
	const server = (capabilities: string[]): ServerParams => ({ apron: 10, auth: ['guest'], capabilities });
	const REMOTE = server(['ext:remote']);
	const sam: Identity = { user_id: 'sam', name: 'Sam' };
	const remoteSam: Identity = { user_id: 'sam@a.example', name: 'Sam', ext: { remote: { server: 'wss://a.example/ws', user_id: 'sam' } } };
	const link: Identity = { user_id: 'link-a', name: 'Link bot', roles: ['bot'], ext: { remote: { server: 'wss://a.example/ws' } } };

	it('shows a remote user as "Name (host)", from the kept user object, else the recorded one', () => {
		directory.apply(snapshot([ada, sam, remoteSam, link], { server: REMOTE }), undefined);
		expect(directory.name(remoteSam)).toBe('Sam');
		expect(directory.remoteHost(remoteSam)).toBe('a.example');
		expect(directory.label(remoteSam)).toBe('Sam (a.example)');
		expect(directory.label(sam)).toBe('Sam');
		// A link is no remote user: the room it joined is shared with its server.
		expect([directory.remoteHost(link), directory.linkHost(link), directory.label(link)]).toEqual([undefined, 'a.example', 'Link bot']);
		expect(directory.linkHost(remoteSam)).toBeUndefined();
		// Only recorded (a message's `from`), never kept; kept without `ext`, the recorded one's.
		directory.apply(snapshot([ada], { server: REMOTE, recordedUsers: { 'sam@a.example': remoteSam } }), undefined);
		expect(directory.label(remoteSam)).toBe('Sam (a.example)');
		directory.apply(snapshot([ada, { user_id: 'sam@a.example', name: 'Samuel' }], { server: REMOTE }), undefined);
		expect(directory.label(remoteSam)).toBe('Samuel (a.example)');
	});

	it('tells a remote user from this server’s by the host, with no @user_id, and still marks one named like it', () => {
		directory.apply(snapshot([ada, sam, remoteSam], { server: REMOTE }), undefined);
		expect(directory.sharesName(sam)).toBe(false);
		expect(directory.sharesName(remoteSam)).toBe(false);
		// Someone here who names themselves as the remote user shows: both get their @user_id.
		const mallory: Identity = { user_id: 'mallory', name: 'Sam (a.example)' };
		directory.apply(snapshot([ada, sam, remoteSam, mallory], { server: REMOTE }), undefined);
		expect(directory.sharesName(mallory)).toBe(true);
		expect(directory.sharesName(remoteSam)).toBe(true);
		expect(directory.sharesName(sam)).toBe(false);
	});

	it('mentions a remote user as @Name (host)', () => {
		directory.apply(snapshot([ada, sam, remoteSam], { server: REMOTE }), undefined);
		expect(directory.resolve('sam@a.example')).toMatchObject({ kind: 'user', name: 'Sam (a.example)' });
		expect(directory.resolve('sam')).toMatchObject({ kind: 'user', name: 'Sam' });
		expect(directory.resolve('sam')?.kind === 'user' && directory.resolve('sam')).not.toHaveProperty('shared');
	});

	it('shows remote users as local ones without the capability, the @user_id telling the two Sams apart', () => {
		directory.apply(snapshot([ada, sam, remoteSam, link], { server: server(['ext']) }), undefined);
		expect([directory.label(remoteSam), directory.remoteHost(remoteSam), directory.linkHost(link)]).toEqual(['Sam', undefined, undefined]);
		expect(directory.sharesName(remoteSam)).toBe(true);
		expect(directory.resolve('sam@a.example')).toMatchObject({ name: 'Sam', shared: true });
	});

	it('shows a relayed user by where they are from (server), not the link that wrote them here (via)', () => {
		const relayed: Identity = { user_id: 'kim@irc.libera.chat', name: 'kim', ext: { remote: { server: 'ircs://irc.libera.chat:6697', via: 'wss://a.example/ws', user_id: 'kim' } } };
		directory.apply(snapshot([ada, relayed], { server: REMOTE }), undefined);
		expect([directory.label(relayed), directory.remoteHost(relayed), directory.linkHost(relayed)]).toEqual(['kim (irc.libera.chat)', 'irc.libera.chat', undefined]);
	});

	it('says how a room is shared: Shared host with its remote.links, Shared remote hosted by its remote.server, never from its members', () => {
		const text = (room: Parameters<typeof directory.federation>[0]) => directory.federation(room)?.text;
		const room = (remote: object) => ({ record: { ext: { remote } } });
		directory.apply(snapshot([ada, remoteSam, link], { server: REMOTE }), undefined);
		// A link among the members, or remote users, say nothing: only the room's own record does.
		const withLink = { members: [ada, link, remoteSam], record: { room_id: 'ops', ext: {} } };
		expect(text(withLink)).toBeUndefined();
		expect(text(undefined)).toBeUndefined();
		const shared = directory.federation(room({ links: ['wss://b.example/ws', 'ircs://irc.libera.chat:6697', 'wss://b.example/ws'] }));
		expect(shared).toEqual({
			text: 'Shared host · with b.example, irc.libera.chat',
			title: 'This room lives here; people on b.example, irc.libera.chat read and write in it too',
			remote: false
		});
		// The same words are the same object, so rows given it don't draw again.
		expect(directory.federation(room({ links: ['wss://b.example/ws', 'ircs://irc.libera.chat:6697'] }))).toBe(shared);
		expect(text(room({ links: ['ws://127.0.0.1:8190/ws'] }))).toBe('Shared host · with 127.0.0.1:8190');
		// A mirror room: hosted where the original room lives (server), whatever link it came through (via).
		const mirror = room({ server: 'wss://c.example/ws', via: 'wss://a.example/ws', room_id: 'r1' });
		expect(directory.federation(mirror)).toEqual({ text: 'Shared remote · hosted by c.example', title: 'This room lives on c.example: what you write here goes there first', remote: true });
		// A mirror room shared on: both.
		expect(directory.federation(room({ server: 'wss://c.example/ws', room_id: 'r1', links: ['https://slack.com', 'ircs://irc.libera.chat:6697'] }))).toEqual({
			text: 'Shared remote · hosted by c.example, also with slack.com, irc.libera.chat',
			title: 'This room lives on c.example: what you write here goes there first. People on slack.com, irc.libera.chat read and write in it too',
			remote: true
		});
		// Links that name no host are left out.
		expect(text(room({ links: ['not an address', 42] }))).toBeUndefined();
		directory.apply(snapshot([ada, link], { server: server([]) }), undefined);
		expect(text(mirror)).toBeUndefined();
	});
});
