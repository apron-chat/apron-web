import type { Page, WebSocketRoute } from '@playwright/test';
import { OFFSITE } from './mock-server';

type User = { user_id: string; name?: string; roles?: string[]; status?: string };
type Connection = { ws: WebSocketRoute; you?: User; signUpName?: string };

/** What the lobby says to newcomers: the server's instructions are its description, as no protocol key carries them. */
export const LOBBY_DESCRIPTION = 'Welcome! Introduce yourself here, and an admin or moderator will welcome you in. Add a passkey to keep your place.';
/** Nina's introduction, the lobby's one message, and its `message_id`. */
export const INTRO = { id: '10', text: 'Hi! I’m Nina, here for the meetup.' };
/** The words a guest is denied with as the lobby closes. */
export const CLOSED = 'Public Lobby is closed. Ask an admin for an invite link';
/** Signs in as Ada, an admin. */
export const ADMIN_TOKEN = 'admin-token';
/** An invite: signs in as Iris, a new member. */
export const INVITE_TOKEN = 'apron_join_e2e';
/** An invite someone already used, and what the server says of it. */
export const USED_INVITE = { token: 'apron_join_used', reason: 'This invite link has already been used' };
/** The session kept by the account a guest makes, and what the server says of it once closed: it lets no one in by it. */
export const WAITING_SESSION = { token: 'wanda-token', refused: 'Server is invite-only. Ask an admin for an invite link' };

const PROJECTS_ROOM = { room_id: 'projects', title: 'Projects', log_id: '3', latest_log_id: '3', history_log_id: null };
/** Its `users` object names no one, as Go's don't: her name is her messages'. */
const NINA: User = { user_id: 'guest_9', roles: ['guest'], status: 'online' };

/** Sees only the lobby: a guest, or an account no one has welcomed yet. */
const restricted = (user: User) => Boolean(user.roles?.some((role) => role === 'guest' || role === 'waiting'));

/**
 * A scripted server with a lobby (access mode `lobby`), apart from `mockServer`, which is a public one: guests, and
 * the accounts they make with a passkey (`waiting`), see only the Public Lobby until an admin runs `/welcome`. One
 * serves every page of a test, as one server serves several people. It uses nothing beyond the core protocol.
 *
 * Closed (`setOpen(false)`), it offers no guest sign-in and makes no accounts but by invite, as a server in `private`
 * mode does: to a newcomer the two are the same.
 */
export class MockLobby {
	/** How many connections its pages have opened. */
	opened = 0;
	/** Every frame a page sent, with the `user_id` it was signed in as. */
	readonly sent: { from?: string; frame: Record<string, any> }[] = [];
	readonly #connections = new Set<Connection>();
	readonly #messages: Record<string, unknown>[] = [
		{ message_id: INTRO.id, log_id: INTRO.id, room_id: 'lobby', from: { user_id: NINA.user_id, name: 'Nina' }, body: { text: INTRO.text } }
	];
	#guests = 0;
	#logId = 100;

	constructor(private open = true) {}

	/** Answers every WebSocket `page` opens, and refuses every request off this machine. */
	async serve(page: Page): Promise<void> {
		await page.route(OFFSITE, (route) => route.abort());
		await page.routeWebSocket(/.*/, (ws) => this.#connect(ws));
	}

	/** The `params` of each request of this method sent so far. */
	requests(method: string): Record<string, any>[] {
		return this.sent.filter(({ frame }) => frame.method === method).map(({ frame }) => frame.params ?? {});
	}

	/** Closing it denies every guest (§1.1: an error without `id`, then the close); everyone else gets a new `server` frame. */
	setOpen(open: boolean): void {
		this.open = open;
		for (const conn of [...this.#connections]) {
			if (open || !conn.you?.roles?.includes('guest')) {
				this.#send(conn, this.#server());
				continue;
			}
			this.#send(conn, { error: { code: -32001, message: CLOSED } });
			this.#connections.delete(conn);
			void conn.ws.close({ code: 1008, reason: 'The Public Lobby is closed' });
		}
	}

	/** A restart: every connection drops, and the server comes back open or closed (`setOpen`). */
	restart(open: boolean): void {
		this.open = open;
		for (const conn of [...this.#connections]) {
			this.#connections.delete(conn);
			void conn.ws.close({ code: 1012, reason: 'Restarting' });
		}
	}

	#server(): Record<string, unknown> {
		return {
			method: 'server',
			params: {
				apron: 11, agent: 'apron-e2e-mock', ping: 60, capabilities: ['history', 'rooms', 'status', 'command'],
				auth: this.open ? ['guest', 'webauthn', 'token'] : ['webauthn', 'token'],
				signup: this.open ? ['webauthn', 'token'] : ['token']
			}
		};
	}

	#send(conn: Connection, frame: Record<string, unknown>): void {
		conn.ws.send(JSON.stringify(frame));
	}

	/** Everyone signed in, but for `except`. */
	#others(except: Connection): Connection[] {
		return [...this.#connections].filter((conn) => conn !== except && conn.you);
	}

	#lobby(): Record<string, unknown> {
		const present = [...this.#connections].flatMap((conn) => (conn.you ? [conn.you.user_id] : []));
		return {
			room_id: 'lobby', title: 'Public Lobby', log_id: '1', description: LOBBY_DESCRIPTION, latest_log_id: String(this.#messages.at(-1)!.log_id), history_log_id: INTRO.id,
			members: [NINA.user_id, ...present].map((user_id) => ({ user_id }))
		};
	}

	#general(you: User): Record<string, unknown> {
		return { room_id: 'general', title: 'General', log_id: '2', latest_log_id: '2', history_log_id: null, members: [{ user_id: you.user_id }] };
	}

	#users(): User[] {
		return [NINA, ...[...this.#connections].flatMap((conn) => (conn.you ? [conn.you] : []))];
	}

	/**
	 * An admin lets a waiting account in on its connection. As the servers do, this joins it to General and says nothing
	 * of the other rooms it now sees.
	 */
	#welcome(userId: string): void {
		const conn = [...this.#connections].find(({ you }) => you?.user_id === userId);
		if (!conn) return;
		conn.you = { ...conn.you!, roles: [] };
		this.#send(conn, { method: 'user', params: { you: { user_id: userId, roles: [] } } });
		this.#send(conn, { method: 'room_update', params: { joined: [this.#general(conn.you)], users: this.#users() } });
		this.#send(conn, { method: 'message', params: { room_id: 'lobby', from: { user_id: '~private', name: 'System message to you' }, body: { text: 'Ada welcomed you in.' } } });
		for (const other of this.#others(conn)) this.#send(other, { method: 'user', params: { new: conn.you } });
	}

	/**
	 * A guest came into the lobby, as the servers have it: its join is logged, a record whose `user` carries no roles,
	 * and then those already there get its current object, roles and all, so they see it's a guest (§3.3.3).
	 */
	#arrived(conn: Connection): void {
		const memberships = [{ log_id: String(++this.#logId), room_id: 'lobby', members: [{ user: { user_id: conn.you!.user_id, name: conn.you!.name }, joined: true }] }];
		for (const other of this.#others(conn)) {
			this.#send(other, { method: 'room_update', params: { memberships } });
			this.#send(other, { method: 'user', params: { new: conn.you } });
		}
	}

	/**
	 * The guest on `conn` is now the waiting account `you`: the account's join of the lobby is logged, then everyone, the
	 * connection itself too, gets `user` `new` with `old`, so what the guest posted shows as the account's (§3.3.3).
	 */
	#signedUp(conn: Connection, guest: User, you: User): void {
		const memberships = [{ log_id: String(++this.#logId), room_id: 'lobby', members: [{ user: { user_id: you.user_id, name: you.name }, joined: true }] }];
		for (const other of this.#others(conn)) this.#send(other, { method: 'room_update', params: { memberships } });
		for (const each of [...this.#others(conn), conn]) this.#send(each, { method: 'user', params: { new: you, old: { user_id: guest.user_id } } });
	}

	#connect(ws: WebSocketRoute): void {
		const conn: Connection = { ws };
		this.opened++;
		this.#connections.add(conn);
		ws.onClose(() => void this.#connections.delete(conn));
		ws.onMessage((data) => {
			const frame = JSON.parse(String(data));
			const params = frame.params ?? {};
			this.sent.push({ from: conn.you?.user_id, frame });
			const reply = (result: unknown) => this.#send(conn, { id: frame.id, result });
			const signIn = (you: User, token?: string) => {
				conn.you = { status: 'online', ...you };
				reply({ you: conn.you, ...(token ? { token } : {}) });
			};
			if (frame.method === 'ping') return this.#send(conn, { method: 'pong' });
			if (frame.method === 'auth') {
				if (params.scheme === 'guest' && this.open) {
					signIn({ user_id: `guest_${++this.#guests}`, name: `Guest ${this.#guests}`, roles: ['guest'] });
					return this.#arrived(conn);
				}
				if (params.scheme === 'token' && params.token === ADMIN_TOKEN) return signIn({ user_id: 'ada', name: 'Ada', roles: ['admin'] }, ADMIN_TOKEN);
				if (params.scheme === 'token' && params.token === INVITE_TOKEN) return signIn({ user_id: 'iris', name: 'Iris' }, 'iris-token');
				if (params.scheme === 'token' && params.token === USED_INVITE.token) return this.#send(conn, { id: frame.id, error: { code: -32001, message: USED_INVITE.reason } });
				if (params.scheme === 'token' && params.token === WAITING_SESSION.token) {
					if (!this.open) return this.#send(conn, { id: frame.id, error: { code: -32001, message: WAITING_SESSION.refused } });
					signIn({ user_id: 'wanda', name: 'Wanda', roles: ['waiting'] }, WAITING_SESSION.token);
					return this.#arrived(conn);
				}
				if (params.scheme === 'webauthn' && params.action === 'register' && conn.you) {
					if (params.step === 'begin') {
						conn.signUpName = params.name;
						return reply({
							challenge_id: 'challenge_1',
							public_key: { challenge: 'AAAA', rp: { id: new URL(ws.url()).hostname, name: 'Mock' }, user: { id: 'AAAA', name: 'guest', displayName: 'Guest' }, pubKeyCredParams: [{ type: 'public-key', alg: -7 }] }
						});
					}
					const guest = conn.you;
					signIn({ user_id: 'wanda', name: conn.signUpName, roles: ['waiting'] }, WAITING_SESSION.token);
					return this.#signedUp(conn, guest, conn.you);
				}
				return this.#send(conn, { id: frame.id, error: { code: -32001, message: 'Refused' } });
			}
			if (conn.you) {
				const all = !restricted(conn.you);
				switch (frame.method) {
					case 'status': return reply({});
					case 'room_list':
						if (params.filter === 'not_joined') return reply({ joined: [], not_joined: all ? [PROJECTS_ROOM] : [], users: this.#users() });
						return reply({ joined: [...(all ? [this.#general(conn.you)] : []), this.#lobby()], users: this.#users() });
					case 'history': {
						const lobby = params.room_id === 'lobby';
						return reply({ messages: lobby ? this.#messages : [], more: false, latest_log_id: lobby ? String(this.#messages.at(-1)!.log_id) : '2', history_log_id: lobby ? INTRO.id : null });
					}
					case 'message': {
						const id = String(++this.#logId);
						const message = { message_id: id, log_id: id, room_id: params.room_id, from: { user_id: conn.you.user_id, name: conn.you.name }, body: params.body };
						this.#messages.push(message);
						reply({ message_id: id });
						for (const each of [conn, ...this.#others(conn)]) this.#send(each, { method: 'message', params: message });
						return;
					}
					case 'command':
						reply({});
						if (params.body?.text?.startsWith('/welcome') && params.body.mentions?.[0]) this.#welcome(params.body.mentions[0]);
						return;
				}
			}
			if (frame.id !== undefined) this.#send(conn, { id: frame.id, error: { code: -32601, message: `Not in the mock: ${frame.method}` } });
		});
		this.#send(conn, this.#server());
	}
}
