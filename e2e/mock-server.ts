import type { Page } from '@playwright/test';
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
