import type { Page, WebSocketRoute } from '@playwright/test';
import { NOW } from '../scripts/qa/lib/helpers.js';

/** Any URL off this machine. */
export const OFFSITE = /^https?:\/\/(?!127\.0\.0\.1[:/]|localhost[:/])/;

/** Where the scripted server's uploads are written (§4.8.3): a test routes these itself, else they're refused as offsite. */
export const UPLOADS = 'https://uploads.e2e.invalid/write';

/**
 * What a test changes about the scripted server: `server` frame fields (§3.1), fields of `you` (§3.3), and a `token`
 * its `auth` answers with, which makes the session an account's rather than a guest's. With a `token`, a guest `auth` after
 * the first (signing out) gets a new guest, without the token or those fields. `sent` collects every frame the page sends.
 */
export type MockOptions = {
	server?: Record<string, unknown>;
	/** What the server at an address says in its `server` frame, over `server`, for a link or a typed address to another server. */
	servers?: Record<string, Record<string, unknown>>;
	/** Every address the page opened a WebSocket to, in order. */
	opened?: string[];
	you?: Record<string, unknown>;
	token?: string;
	/** The account a passkey signs in to (`auth` with `scheme: "webauthn"`, §4.10): its `you`. Without it, the mock has no passkeys. */
	passkey?: Record<string, unknown>;
	/**
	 * Passkeys only on the server's passkey page (§4.10.1): a `webauthn` begin answers with `external`
	 * at this `url` and no `public_key`, and a finish with a `code` signs in as `passkey`.
	 */
	passkeyPage?: string;
	/**
	 * The server's passkey page besides a ceremony in the page (§4.10.1): a `webauthn` begin answers
	 * with `public_key` and `external` at this `url`; a finish signs in as `passkey`, with a credential or a `code`.
	 */
	passkeyPageBeside?: string;
	/**
	 * External sign-in (§4.12): a begin answers with `external` at this `url`, and an `external` request with a `code`
	 * signs in as `you`, with `token`. Add `external` to the server's `auth` with `server` too.
	 */
	external?: { url: string; you: Record<string, unknown>; token?: string };
	sent?: Record<string, any>[];
	/** The same, each with the address it went to: the page may be talking to more than one server at once. */
	sentTo?: { url: string; frame: Record<string, any> }[];
	/** General's history, oldest first, each message's `log_id` its `message_id` (§3.5); none by default. */
	history?: Record<string, unknown>[];
	/** Each `room_list` answer is handed here instead of being sent, for the test to send when it likes: a server slow to list its rooms. */
	holdRoomList?: (send: () => void) => void;
	/** Set by `mockServer` once the page connects: sends the page a frame, such as a live `message`. */
	deliver?: (frame: Record<string, unknown>) => void;
	/** Set by `mockServer` once the page connects: closes the connection, as a network going would. */
	drop?: () => void;
	/** While it says so, the server can't be reached: each connection closes as soon as it opens, as with a network that has no way through. */
	unreachable?: () => boolean;
	/** While it says so, a connection opens and then hears nothing, as on a network that lets the handshake through and no more. */
	silent?: () => boolean;
	/**
	 * Answers the messages sent (`message`, §4.4) as taken, with a new `message_id`, and a write URL under `UPLOADS` for
	 * each new upload; without it, refuses them as it does anything it doesn't know.
	 */
	takeMessages?: boolean;
	/**
	 * With `takeMessages`: each message taken is broadcast before its answer, as a server's is (§4.4), with a `message_id`
	 * by the tests' clock, and kept in General's `history`; the same request again is answered as it was (§1.2).
	 */
	echoMessages?: boolean;
	/** Asked as each message is sent: an error to answer it with instead (a refusal, or the server failing on it), or none. */
	messageError?: () => { code: number; message: string; data?: unknown } | undefined;
	/** Given, each message's answer waits until it calls `answer`, as a slow server's would. */
	holdMessages?: (answer: () => void) => void;
	/** Holds each `history` answer until the test calls `answer`, as a slow catch-up would. */
	holdHistory?: (answer: () => void) => void;
	/**
	 * An access mode other than `public` (`MockAccess`): the server answers as one in `lobby` or `private` mode instead,
	 * and every other option but `sent`, `opened`, `server`, `unreachable` and `silent` is ignored. One `MockAccess` can serve several pages, as
	 * one server serves several people.
	 */
	access?: MockAccess;
};

/**
 * A scripted server for the app's own route (`/`), which, unlike `/__preview`, connects to a real backend
 * (`wss://server.apron.chat` by default) and shows the connect screen and sign-in. Every WebSocket the page
 * opens is answered here instead, and every request off this machine is refused, so no test reaches the
 * network. It offers guests, passkeys, email and tokens (a server that lists `email` lists `token`, §4.11), and
 * has one room, `General`, with no history unless `history` gives it some, all in one page. With capability
 * `status` (§4.5), General's other members show their status: Bob online, and Ada offline, last seen two hours
 * before the tests' clock (`seen`, §4.5.2).
 */
export async function mockServer(page: Page, options: MockOptions = {}): Promise<void> {
	await page.route(OFFSITE, (route) => route.abort());
	let auths = 0;
	let posted = 0;
	/** What each message request was answered with, by its `id` (`echoMessages`). */
	const answered = new Map<unknown, unknown>();
	if (options.echoMessages) options.history ??= [];
	await page.routeWebSocket(/.*/, (ws) => {
		options.opened?.push(ws.url());
		if (options.unreachable?.()) return void ws.close();
		if (options.silent?.()) return;
		if (options.access) return options.access.serve(ws, options);
		let you: Record<string, unknown> = { user_id: 'guest_1', name: 'Guest 1', status: 'online', ...options.you };
		// Complete objects, as the listing carries them: the shown status, and `seen` with a shown `offline`.
		const ada = { user_id: 'ada', name: 'Ada', status: 'offline', seen: String(NOW.getTime() - 2 * 60 * 60 * 1000) };
		const bob = { user_id: 'bob', name: 'Bob', status: 'online' };
		const history = options.history ?? [];
		const latest = String(history.at(-1)?.log_id ?? '1');
		const oldest = history.length ? String(history[0].log_id) : null;
		options.deliver = (frame) => ws.send(JSON.stringify(frame));
		options.drop = () => void ws.close();
		const general = { room_id: 'general', title: 'General', log_id: '1', latest_log_id: latest, history_log_id: oldest, members: [{ user_id: you.user_id }, { user_id: ada.user_id }, { user_id: bob.user_id }] };
		ws.onMessage((data) => {
			const frame = JSON.parse(String(data));
			options.sent?.push(frame);
			options.sentTo?.push({ url: ws.url(), frame });
			const reply = (result: unknown) => frame.id !== undefined && ws.send(JSON.stringify({ id: frame.id, result }));
			switch (frame.method) {
				case 'ping': return ws.send(JSON.stringify({ method: 'pong' }));
				case 'auth': {
					if (options.external && frame.params?.scheme === 'external') {
						if (frame.params.code === undefined) return reply({ external: { url: options.external.url } });
						you = { status: 'online', ...options.external.you };
						return reply({ you, ...(options.external.token ? { token: options.external.token } : {}) });
					}
					if (options.passkeyPage && options.passkey && frame.params?.scheme === 'webauthn') {
						if (frame.params.step === 'begin') return reply({ challenge_id: 'challenge_1', external: { url: options.passkeyPage } });
						you = { status: 'online', ...options.passkey };
						return reply({ you });
					}
					if (options.passkey && frame.params?.scheme === 'webauthn') {
						// Nothing is verified: `begin` gives a challenge for this server's host, and `finish` signs in as the account.
						if (frame.params.step === 'begin') {
							const host = new URL(ws.url()).hostname;
							// A new passkey's options carry their RP ID in `rp`, as a sign-in's do in `rpId`.
							const publicKey = frame.params.action === 'register'
								? { challenge: 'AAAA', rp: { id: host, name: 'Mock Chat' }, user: { id: 'dXNlcl9oYW5kbGU', name: 'grace', displayName: 'Grace' }, pubKeyCredParams: [{ type: 'public-key', alg: -7 }] }
								: { challenge: 'AAAA', rpId: host };
							return reply({ challenge_id: 'challenge_1', public_key: publicKey, ...(options.passkeyPageBeside ? { external: { url: options.passkeyPageBeside } } : {}) });
						}
						you = { status: 'online', ...options.passkey };
						return reply({ you });
					}
					if (options.token && frame.params?.scheme === 'guest' && auths++ > 0) {
						you = { user_id: 'guest_2', name: 'Guest 2', status: 'online' };
						return reply({ you });
					}
					return reply({ you, ...(options.token ? { token: options.token } : {}) });
				}
				case 'me': {
					you = { ...you, ...(typeof frame.params?.name === 'string' ? { name: frame.params.name } : {}) };
					return reply({ you });
				}
				case 'room_list': {
					const send = () => reply({ joined: [general], users: [you, ada, bob] });
					return options.holdRoomList ? options.holdRoomList(send) : send();
				}
				// Idle reports (§4.5.3): taken, and kept nowhere.
				case 'status': return reply({});
				case 'history': {
					// From `after` on (inclusive, §4.3), when given: a catch-up asks only for what it missed.
					const after = frame.params?.after;
					const messages = frame.params?.room_id !== 'general' ? [] : after === undefined ? history : history.filter((each) => BigInt(each.log_id) >= BigInt(after));
					const bounds = messages.length ? { first_log_id: String(messages[0].log_id), last_log_id: String(messages.at(-1)!.log_id) } : {};
					const answer = () => reply({ messages, ...bounds, more: false, latest_log_id: latest, history_log_id: oldest });
					return options.holdHistory ? options.holdHistory(answer) : answer();
				}
				case 'message': {
					// A save of your message (§4.4) with `echoMessages`: each new upload in it made, as a post's are.
					if (options.takeMessages && options.echoMessages && frame.params?.message_id !== undefined) {
						const record = options.history?.find((each) => each.message_id === frame.params.message_id) as Record<string, any> | undefined;
						if (!record) return ws.send(JSON.stringify({ id: frame.id, error: { code: -32602, message: 'No such message' } }));
						posted += 1;
						const results: Array<Record<string, unknown>> = [];
						const embeds = (Array.isArray(frame.params.body?.embeds) ? frame.params.body.embeds : []).map((embed: Record<string, unknown>, index: number) => {
							if (embed?.kind !== 'upload' || embed.embed_id !== undefined) return embed;
							const made = { embed_id: `u${posted}-${index}`, kind: 'upload', write_url: `${UPLOADS}/m${posted}/${index}` };
							results.push(made);
							return { ...embed, embed_id: made.embed_id };
						});
						record.body = { ...frame.params.body, embeds };
						delete record.deleted;
						ws.send(JSON.stringify({ method: 'message', params: record }));
						return reply({ message_id: record.message_id, ...(results.length ? { embeds: results } : {}) });
					}
					if (!options.takeMessages || frame.params?.message_id !== undefined) break;
					const answer = () => {
						const error = options.messageError?.();
						if (error) return ws.send(JSON.stringify({ id: frame.id, error }));
						if (options.echoMessages && answered.has(frame.id)) return reply(answered.get(frame.id));
						posted += 1;
						const embeds: unknown[] = Array.isArray(frame.params?.body?.embeds) ? frame.params.body.embeds : [];
						const uploads = embeds.filter((embed) => (embed as { kind?: unknown; embed_id?: unknown } | null)?.kind === 'upload' && (embed as { embed_id?: unknown }).embed_id === undefined);
						const results = uploads.map((_, index) => ({ embed_id: `u${posted}-${index}`, kind: 'upload', write_url: `${UPLOADS}/m${posted}/${index}` }));
						const messageId = options.echoMessages ? String(NOW.getTime() + posted) : `m${posted}`;
						const result = { message_id: messageId, ...(results.length ? { embeds: results } : {}) };
						if (options.echoMessages) {
							let upload = 0;
							const stored = embeds.map((embed) => (uploads.includes(embed) ? { ...(embed as object), embed_id: results[upload++].embed_id } : embed));
							const record = { message_id: messageId, log_id: messageId, room_id: frame.params?.room_id, from: { user_id: you.user_id }, body: { ...frame.params?.body, ...(stored.length ? { embeds: stored } : {}) } };
							options.history!.push(record);
							answered.set(frame.id, result);
							ws.send(JSON.stringify({ method: 'message', params: record }));
						}
						reply(result);
					};
					return options.holdMessages ? options.holdMessages(answer) : answer();
				}
			}
			if (frame.id !== undefined) ws.send(JSON.stringify({ id: frame.id, error: { code: -32601, message: `Not in the mock: ${frame.method}` } }));
		});
		ws.send(JSON.stringify({ method: 'server', params: { apron: 11, agent: 'apron-e2e-mock', auth: ['guest', 'webauthn', 'email', 'token'], signup: ['guest', 'webauthn'], ping: 60, capabilities: ['history', 'rooms', 'status'], ...options.server, ...options.servers?.[ws.url()] } }));
	});
}

/** A user object, as the mock keeps and sends it. */
type User = Record<string, unknown> & { user_id: string; name?: string };

/**
 * An account the mock keeps, by its session token: a member, or a waiting account (one made by signing up in `lobby`
 * mode, which sees only the lobby until welcomed). `general`: it has joined General.
 */
type Account = { you: User; waiting: boolean; general: boolean; token: string };

/** One page's connection to the mock: who it signed in as, if anyone. */
type Connection = { ws: WebSocketRoute; base: Record<string, unknown>; you?: User; account?: Account; welcomed: boolean; signUpName?: string };

/** What the lobby says to newcomers: the server's instructions are its description, as no protocol key carries them. */
export const LOBBY_DESCRIPTION = 'Welcome! Introduce yourself here, and an admin or moderator will welcome you in. Add a passkey to keep your place.';
const LOBBY_ROOM = { room_id: 'lobby', title: 'Public Lobby', log_id: '1', description: LOBBY_DESCRIPTION };
const GENERAL_ROOM = { room_id: 'general', title: 'General', log_id: '2' };
const PROJECTS_ROOM = { room_id: 'projects', title: 'Projects', log_id: '3', latest_log_id: '3', history_log_id: null };
const PRIVATE_SENDER = { user_id: '~private', name: 'System message to you' };

/**
 * A server in an access mode other than `public` (PLAN §4), for `mockServer`'s `access`, with nothing beyond the core
 * protocol: what a newcomer is told comes from the lobby's description and `~private` notices.
 *
 * - `lobby`: guests, and accounts made with a passkey, see only the Public Lobby until an admin runs `/welcome
 *   <user_id>` (`welcome`). Guests show the display role `guest`; a guest welcomed `welcomed` besides, until it
 *   makes an account on its connection, which is then a member; a waiting account is let in at once, joined to
 *   General (`room_update` `joined`), and sees Projects, which it hasn't joined, once it lists rooms. `setOpen(false)` (or Ada's
 *   `/lobby close`) closes the lobby: each guest gets a `~private` notice, then a `denied` error without `id` (§1.1), and its
 *   connection closes; new connections are offered no guest sign-in, and one asked for is `unsupported`.
 *   `opened` counts the connections every page opened.
 * - `private`: no guests. An invite token (`INVITE_TOKEN`) makes a member account.
 *
 * Accounts: `admin-token` signs in as Ada (an admin), `member-token` as Bob. The lobby holds an intro from another
 * guest, Nina (`guest_9`). Every connection on every page it serves shares its state.
 */
export class MockAccess {
	static readonly INVITE_TOKEN = 'apron_join_e2e';
	open: boolean;
	readonly accounts = new Map<string, Account>([
		['admin-token', { you: { user_id: 'ada', name: 'Ada', roles: ['admin'] }, waiting: false, general: true, token: 'admin-token' }],
		['member-token', { you: { user_id: 'bob', name: 'Bob' }, waiting: false, general: true, token: 'member-token' }]
	]);
	readonly connections: Connection[] = [];
	/** How many connections the pages it serves have opened. */
	opened = 0;
	/** Every frame a page sent, with the `user_id` it was signed in as. */
	readonly sent: { from?: string; frame: Record<string, any> }[] = [];
	#guests = 0;
	#logId = 100;
	readonly #lobbyHistory: Record<string, unknown>[] = [
		{ message_id: '10', log_id: '10', room_id: 'lobby', from: { user_id: 'guest_9', name: 'Nina' }, body: { text: 'Hi! I’m Nina, here for the meetup.' } }
	];
	/** Nina's join, under the name she joined with. */
	readonly #lobbyMemberships: Record<string, unknown>[] = [
		{ log_id: '9', room_id: 'lobby', members: [{ user: { user_id: 'guest_9', name: 'Guest 9' }, joined: true }] }
	];

	constructor(readonly mode: 'lobby' | 'private', options: { open?: boolean } = {}) {
		this.open = options.open ?? true;
	}

	/** Seeds a waiting account, as one a passkey made in an earlier visit. */
	waiting(userId: string, token: string): void {
		this.accounts.set(token, { you: { user_id: userId, name: userId[0].toUpperCase() + userId.slice(1), roles: ['waiting'] }, waiting: true, general: false, token });
	}

	/** Closes every connection signed in as no one, as a server does that waits only so long for a sign-in. */
	dropUnsigned(): void {
		for (const conn of [...this.connections]) if (!conn.you) void conn.ws.close({ code: 1008, reason: 'authentication timed out' });
	}

	/** Sees only the lobby: a guest, or a waiting account. */
	#restricted(conn: Connection): boolean {
		return this.mode === 'lobby' && conn.you !== undefined && (conn.account === undefined || conn.account.waiting);
	}

	/** The `server` frame (§3.1): guests only in `lobby` mode while it's open; tokens for invites in either. */
	#frame(base: Record<string, unknown>): Record<string, unknown> {
		const guests = this.mode === 'lobby' && this.open;
		return {
			apron: 11, agent: 'apron-e2e-mock', ping: 60, capabilities: ['history', 'rooms', 'status', 'command', 'ext:command_list'], ...base,
			auth: guests ? ['guest', 'webauthn', 'token'] : ['webauthn', 'token'],
			signup: guests ? ['webauthn', 'token'] : ['token']
		};
	}

	#send(conn: Connection, frame: Record<string, unknown>): void {
		conn.ws.send(JSON.stringify(frame));
	}

	#notice(conn: Connection, room: string, text: string): void {
		this.#send(conn, { method: 'message', params: { room_id: room, from: PRIVATE_SENDER, body: { text } } });
	}

	#lobby(conn: Connection): Record<string, unknown> {
		const restricted = this.connections.filter((other) => other.you && this.#restricted(other)).map((other) => other.you!.user_id);
		const members = [...new Set(['guest_9', ...restricted, ...(conn.you ? [conn.you.user_id] : [])])].map((user_id) => ({ user_id }));
		return { ...LOBBY_ROOM, latest_log_id: String(this.#lobbyHistory.at(-1)?.log_id ?? '1'), history_log_id: '9', members };
	}

	#general(conn: Connection): Record<string, unknown> {
		return { ...GENERAL_ROOM, latest_log_id: '2', history_log_id: null, members: [{ user_id: 'ada' }, { user_id: 'bob' }, ...(conn.account?.general ? [{ user_id: conn.you!.user_id }] : [])] };
	}

	/** The rooms this connection sees: the lobby alone while restricted; General, joined or not, and Projects besides once a member. */
	#rooms(conn: Connection): { joined: Record<string, unknown>[]; not_joined: Record<string, unknown>[] } {
		if (this.#restricted(conn)) return { joined: [this.#lobby(conn)], not_joined: [] };
		return conn.account?.general
			? { joined: [this.#general(conn), this.#lobby(conn)], not_joined: [PROJECTS_ROOM] }
			: { joined: [this.#lobby(conn)], not_joined: [this.#general(conn), PROJECTS_ROOM] };
	}

	#sees(conn: Connection, roomId: unknown): boolean {
		const rooms = this.#rooms(conn);
		return [...rooms.joined, ...rooms.not_joined].some((room) => room.room_id === roomId);
	}

	#users(conn: Connection): User[] {
		// Nina's current object names no one, as Go's carry no name: her name is her messages'.
		const known: User[] = [{ user_id: 'guest_9', roles: ['guest'], status: 'online' }, { user_id: 'ada', name: 'Ada', roles: ['admin'] }, { user_id: 'bob', name: 'Bob' }];
		for (const other of this.connections) if (other.you && !known.some((user) => user.user_id === other.you!.user_id)) known.push(other.you);
		return known.filter((user) => user.user_id !== conn.you?.user_id).concat(conn.you ? [conn.you] : []);
	}

	/**
	 * The server's `/welcome <user_id>`, as an admin runs it (PLAN §4.4, §4.5, with its new name): a guest's connection is
	 * welcomed, and a waiting account let in on each of its connections, joined to General, as the Go and Cloudflare
	 * servers do: no `room_update` `updated` tells it of the rooms it now sees. Returns what the admin is told.
	 */
	welcome(userId: string, by = 'Ada'): string {
		const id = userId.replace(/^@/, '');
		const conns = this.connections.filter((conn) => conn.you?.user_id === id);
		if (!conns.length) throw new Error(`no one connected is ${id}`);
		const account = conns[0].account;
		if (account && !account.waiting) return `${id} is already a member.`;
		if (account) {
			account.waiting = false;
			account.general = true;
			account.you = { ...account.you, roles: [] };
			for (const conn of conns) {
				conn.you = account.you;
				this.#send(conn, { method: 'user', params: { you: { user_id: id, roles: [] } } });
				this.#send(conn, { method: 'room_update', params: { joined: [this.#general(conn)], users: this.#users(conn) } });
				this.#notice(conn, 'lobby', `${by} welcomed you in.`);
			}
			// Those who share a room with it (the lobby, General) see it without `waiting`; its `server` frame becomes a member's.
			for (const other of this.connections) if (other.you && other.you.user_id !== id) this.#send(other, { method: 'user', params: { new: { ...account.you, roles: [] } } });
			for (const conn of conns) this.#send(conn, { method: 'server', params: this.#frame(conn.base) });
			return `You welcomed ${id} in.`;
		}
		for (const conn of conns) {
			conn.welcomed = true;
			conn.you = { ...conn.you!, roles: ['guest', 'welcomed'] };
			this.#send(conn, { method: 'user', params: { you: { user_id: id, roles: ['guest', 'welcomed'] } } });
			this.#notice(conn, 'lobby', `${by} welcomed you. Add a passkey to finish joining; until you do, closing this page ends your visit.`);
		}
		// Everyone else sees the role.
		for (const other of this.connections) if (other.you && other.you.user_id !== id) this.#send(other, { method: 'user', params: { new: { user_id: id, roles: ['guest', 'welcomed'] } } });
		return `You welcomed ${id}. They join once they add a passkey.`;
	}

	/** What `ext:command_list` lists for an admin. */
	static readonly ADMIN_COMMANDS = [
		{ name: 'welcome', hint: '[<user_id>|@user]', description: 'Let someone in from the Public Lobby: mentioned, named, or the author of the message replied to.', uses: ['body.mentions', 'reply_to'], group: 'role' },
		{ name: 'lobby', hint: '[open|close]', description: 'Show whether the Public Lobby is open, or open or close it to newcomers.', group: 'role' }
	];

	/** The message a guest is denied with as the lobby closes, and a guest sign-in or sign-up refused while it is closed. */
	static readonly CLOSED = 'Public Lobby is closed. Ask an admin for an invite link';
	/** A guest sign-in or sign-up refused in `private` mode. */
	static readonly INVITE_ONLY = 'Server is invite-only. Ask an admin for an invite link';

	/**
	 * `/lobby open|close`: closing it ends every guest's session, as §1.1 has it: a `~private` notice, then an error
	 * without `id`, `denied`, after which clients don't reconnect by themselves, then the close.
	 */
	setOpen(open: boolean): void {
		this.open = open;
		for (const conn of [...this.connections]) {
			if (!open && conn.you && !conn.account) {
				this.#send(conn, { method: 'message', params: { from: PRIVATE_SENDER, body: { text: 'The Public Lobby is closed.' } } });
				this.#send(conn, { error: { code: -32001, message: MockAccess.CLOSED } });
				void conn.ws.close({ code: 1008, reason: 'The Public Lobby is closed' });
				continue;
			}
			// Every other connection gets a new `server` frame, a visitor's on the sign-in screen included.
			this.#send(conn, { method: 'server', params: this.#frame(conn.base) });
		}
	}

	serve(ws: WebSocketRoute, options: MockOptions): void {
		const base = { ...options.server };
		const conn: Connection = { ws, base, welcomed: false };
		this.opened++;
		this.connections.push(conn);
		ws.onClose(() => {
			const at = this.connections.indexOf(conn);
			if (at >= 0) this.connections.splice(at, 1);
		});
		ws.onMessage((data) => {
			const frame = JSON.parse(String(data));
			options.sent?.push(frame);
			this.sent.push({ from: conn.you?.user_id, frame });
			const reply = (result: unknown) => frame.id !== undefined && ws.send(JSON.stringify({ id: frame.id, result }));
			const refuse = (code: number, message: string) => frame.id !== undefined && ws.send(JSON.stringify({ id: frame.id, error: { code, message } }));
			const params = frame.params ?? {};
			const signedIn = (you: User, account?: Account) => {
				conn.you = you;
				conn.account = account;
				conn.welcomed = false;
				reply({ you, ...(account ? { token: account.token } : {}) });
			};
			switch (frame.method) {
				case 'ping': return ws.send(JSON.stringify({ method: 'pong' }));
				case 'auth': {
					if (params.scheme === 'guest') {
						// Not a scheme the server offers now (§3.2): `unsupported`.
						if (this.mode === 'private' || !this.open) return refuse(-32601, this.mode === 'private' ? MockAccess.INVITE_ONLY : MockAccess.CLOSED);
						this.#guests++;
						return signedIn({ user_id: `guest_${this.#guests}`, name: `Guest ${this.#guests}`, roles: ['guest'], status: 'online' });
					}
					if (params.scheme === 'token') {
						if (params.token === MockAccess.INVITE_TOKEN) {
							const account = { you: { user_id: 'iris', name: typeof params.name === 'string' && params.name ? params.name : 'Iris', status: 'online' }, waiting: false, general: true, token: 'iris-token' };
							this.accounts.set(account.token, account);
							return signedIn(account.you, account);
						}
						const account = this.accounts.get(params.token);
						if (!account) return refuse(-32001, 'Unknown token');
						return signedIn({ ...account.you, status: 'online' }, account);
					}
					if (params.scheme === 'webauthn' && params.action === 'register') {
						if (this.mode === 'private' || (!this.open && !conn.you)) return refuse(-32001, this.mode === 'private' ? MockAccess.INVITE_ONLY : MockAccess.CLOSED);
						if (params.step === 'begin') {
							if (typeof params.name === 'string' && params.name) conn.signUpName = params.name;
							const rpId = new URL(ws.url()).hostname;
							return reply({ challenge_id: 'challenge_1', public_key: { challenge: 'AAAA', rp: { id: rpId, name: 'Mock' }, user: { id: 'AAAA', name: params.name ?? 'guest', displayName: params.name ?? 'guest' }, pubKeyCredParams: [{ type: 'public-key', alg: -7 }] } });
						}
						// A welcomed guest's passkey makes a member; any other sign-up, a waiting account. From a guest's connection,
						// the account is the guest under a new `user_id`, as Cloudflare's server has it: the account's logged join of
						// the lobby goes first (the guest's gets no logged leave), then everyone else, and the connection itself after
						// its `auth` result, gets `user` `new` with `old`, so what the guest posted shows as the account's (§3.3.3).
						// Its `new` carries the account's roles, not `guest`. A welcomed guest's account, a member, is joined to General
						// (`room_update` `joined`) after the `auth` result, as both servers do.
						const member = conn.welcomed;
						const guest = conn.you && !conn.account ? conn.you : undefined;
						const account: Account = member
							? { you: { user_id: 'grace', name: conn.signUpName ?? 'Grace', status: 'online' }, waiting: false, general: true, token: 'grace-token' }
							: { you: { user_id: 'wanda', name: conn.signUpName ?? 'Wanda', roles: ['waiting'], status: 'online' }, waiting: true, general: false, token: 'wanda-token' };
						this.accounts.set(account.token, account);
						signedIn(account.you, account);
						if (member) this.#send(conn, { method: 'room_update', params: { joined: [this.#general(conn)], users: this.#users(conn) } });
						if (guest) {
							const logId = String(++this.#logId);
							const members = [{ user: { user_id: account.you.user_id, name: account.you.name }, joined: true }];
							const renamed = { method: 'user', params: { new: account.you, old: { user_id: guest.user_id } } };
							for (const other of this.connections) {
								if (!other.you) continue;
								if (other !== conn) this.#send(other, { method: 'room_update', params: { memberships: [{ log_id: logId, room_id: 'lobby', members }] } });
								this.#send(other, renamed);
							}
						}
						return;
					}
					return refuse(-32602, 'Not in the mock');
				}
				case 'me': {
					if (!conn.you) return refuse(-32001, 'Sign in first');
					conn.you = { ...conn.you, ...(typeof params.name === 'string' ? { name: params.name } : {}) };
					return reply({ you: conn.you });
				}
				case 'room_list': {
					if (!conn.you) return refuse(-32001, 'Sign in first');
					const rooms = this.#rooms(conn);
					if (typeof params.room_id === 'string') {
						const joined = rooms.joined.filter((room) => room.room_id === params.room_id);
						const notJoined = rooms.not_joined.filter((room) => room.room_id === params.room_id);
						if (!joined.length && !notJoined.length) return refuse(-32602, 'No such room');
						return reply({ joined, not_joined: notJoined, users: this.#users(conn) });
					}
					return reply(params.filter === 'not_joined' ? { joined: [], not_joined: rooms.not_joined, users: this.#users(conn) } : { joined: rooms.joined, users: this.#users(conn) });
				}
				case 'status': return reply({});
				// The commands this user may use (`ext:command_list`): Ada's `/welcome` and `/lobby`, as both servers list them
				// to admins and moderators; none for anyone else.
				case 'ext:command_list': return reply({ commands: conn.account?.you.user_id === 'ada' ? MockAccess.ADMIN_COMMANDS : [] });
				case 'history': {
					if (!conn.you || !this.#sees(conn, params.room_id)) return refuse(-32602, 'No such room');
					const lobby = params.room_id === 'lobby';
					const messages = lobby ? this.#lobbyHistory : [];
					return reply({ messages, ...(lobby ? { memberships: this.#lobbyMemberships } : {}), more: false, latest_log_id: lobby ? String(messages.at(-1)?.log_id ?? '1') : '2', history_log_id: lobby ? '9' : null });
				}
				case 'message': {
					if (!conn.you || !this.#sees(conn, params.room_id)) return refuse(-32602, 'No such room');
					const id = String(++this.#logId);
					const message = { message_id: id, log_id: id, room_id: params.room_id, from: { user_id: conn.you.user_id, name: conn.you.name }, body: params.body };
					if (params.room_id === 'lobby') this.#lobbyHistory.push(message);
					reply({ message_id: id });
					for (const other of this.connections) if (other.you && this.#rooms(other).joined.some((room) => room.room_id === params.room_id)) this.#send(other, { method: 'message', params: message });
					return;
				}
				case 'command': {
					const text = String(params.body?.text ?? '');
					const welcome = /^\/welcome(?:\s+(\S+))?\s*$/.exec(text);
					const lobby = /^\/lobby(?:\s+(open|close))?\s*$/.exec(text);
					if (lobby && conn.account?.you.user_id === 'ada') {
						if (lobby[1]) this.setOpen(lobby[1] === 'open');
						this.#notice(conn, params.room_id ?? 'lobby', `The Public Lobby is ${lobby[1] ? 'now ' : ''}${this.open ? 'open' : 'closed'}.`);
						return reply({});
					}
					if (welcome && conn.account?.you.user_id === 'ada') {
						// Its target, as the servers find it: the one mention (several name no one), else the one word typed (with
						// or without `@`), else the author of the message replied to.
						const mentions: unknown[] = Array.isArray(params.body?.mentions) ? params.body.mentions : [];
						if (mentions.length > 1) return refuse(-32602, 'Usage: /welcome [<user_id>|@user], mentioning at most one user');
						const replied = this.#lobbyHistory.find((message) => message.message_id === params.reply_to?.message_id);
						const target = mentions.length === 1 ? String(mentions[0]) : welcome[1] ?? (replied?.from as User | undefined)?.user_id;
						if (!target) return refuse(-32602, 'Usage: /welcome [<user_id>|@user], or in reply to their message');
						let said: string;
						try {
							said = this.welcome(target);
						} catch {
							return refuse(-32602, 'No such user');
						}
						this.#notice(conn, params.room_id ?? 'lobby', said);
						return reply({});
					}
					return refuse(-32001, 'Not allowed');
				}
				default:
					if (frame.id !== undefined) refuse(-32601, `Not in the mock: ${frame.method}`);
			}
		});
		ws.send(JSON.stringify({ method: 'server', params: this.#frame(base) }));
	}
}
