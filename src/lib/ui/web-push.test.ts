import { afterEach, describe, expect, it, vi } from 'vitest';
import { webPushConfig, webPushKey } from '$lib/protocol/client';
import { parseServerParams, pushRegisterParams } from '$lib/protocol/client-views';
import { notifyScopeNotes, notifyScopesOf, pushTriggers } from './notify-scopes';
import type { JsonObject, JsonValue } from '$lib/protocol/types';
import pushFixtures from '../../../protocol/tests/fixtures/push.json';
import type { PushRegistration } from '$lib/protocol/client';
import { base64url } from '$lib/protocol/webauthn';
import { accountServer, base64UrlToBytes, canOfferInstall, isStandalone, keepsPushOff, needsHomeScreen, offeredTriggers, pushHeldBy, pushStatusNote, sameServerKey, webPushAccount, webPushPreference, webPushRegistration, WebPushSync, type PushBrowser } from './web-push';

describe('web push', () => {
	it('decodes base64url keys, padded or not, encodes them back unpadded, and tells whether a subscription was made with the server\'s key', () => {
		expect([...base64UrlToBytes('-_8')]).toEqual([0xfb, 0xff]);
		expect([...base64UrlToBytes('-_8=')]).toEqual([0xfb, 0xff]);
		expect([...base64UrlToBytes('')]).toEqual([]);
		const key = 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM';
		const bytes = base64UrlToBytes(key);
		expect(bytes.length).toBe(65);
		expect(bytes[0]).toBe(0x04);
		expect(base64url(bytes)).toBe(key);
		expect(base64url(bytes.buffer)).toBe(key);
		expect(() => base64UrlToBytes('not+base64/url')).toThrow();
		// And tells whether a subscription was made with the server's key.
		const serverKey = 'AQIDBA';
		expect(sameServerKey(new Uint8Array([1, 2, 3, 4]).buffer, serverKey)).toBe(true);
		expect(sameServerKey(new Uint8Array([1, 2, 3, 5]).buffer, serverKey)).toBe(false);
		expect(sameServerKey(null, serverKey)).toBe(false);
		expect(sameServerKey(new Uint8Array([1]).buffer, '%%')).toBe(false);
	});

	it('registers a subscription by its endpoint and keys, as `subscription_keys`, with its triggers', () => {
		expect(webPushRegistration({ endpoint: 'https://push.example/send/abc', expirationTime: null, keys: { p256dh: 'BPk', auth: 'c2Vj' } }))
			.toEqual({ kind: 'webpush', url: 'https://push.example/send/abc', subscription_keys: { p256dh: 'BPk', auth: 'c2Vj' } });
		expect(webPushRegistration({ endpoint: 'https://push.example/send/abc', keys: { p256dh: 'BPk', auth: 'c2Vj' } }, 'a1'))
			.toEqual({ kind: 'webpush', url: 'https://push.example/send/abc', push_id: 'a1', subscription_keys: { p256dh: 'BPk', auth: 'c2Vj' } });
		expect(webPushRegistration({ endpoint: 'https://push.example/send/abc', keys: { p256dh: 'BPk', auth: 'c2Vj' } }, 'a1', ['mentions', 'private']))
			.toEqual({ kind: 'webpush', url: 'https://push.example/send/abc', push_id: 'a1', subscription_keys: { p256dh: 'BPk', auth: 'c2Vj' }, triggers: ['mentions', 'private'] });
		expect(webPushRegistration({ endpoint: 'https://push.example/send/abc', keys: { p256dh: 'BPk' } })).toBeUndefined();
		// `triggers` that select nothing are refused (§4.9.2): no registration.
		expect(webPushRegistration({ endpoint: 'https://push.example/send/abc', keys: { p256dh: 'BPk', auth: 'c2Vj' } }, 'a1', [])).toBeUndefined();
		expect(webPushRegistration({ keys: { p256dh: 'BPk', auth: 'c2Vj' } })).toBeUndefined();
	});

	it('registers as the shared fixtures\' webpush registration does (protocol/tests/fixtures/push.json)', () => {
		const fixture = pushFixtures.registrations.find((registration) => registration.name === 'webpush');
		const params = fixture?.params as { url: string; push_id: string; subscription_keys: { p256dh: string; auth: string }; triggers: string[] };
		expect(webPushRegistration({ endpoint: params.url, keys: params.subscription_keys }, params.push_id, params.triggers)).toEqual(params);
	});

	it('reads the webpush VAPID key from the server frame\'s push kinds, and the triggers it pushes for web push', () => {
		const server = { apron: 11, auth: ['guest'] };
		const hook = { signature_keys: ['whpk_MCow'], triggers: ['mentions', 'records'], modes: ['full'] };
		expect(webPushKey({ ...server, push: { webhook: hook, webpush: { vapid_key: 'BNcR' } } })).toBe('BNcR');
		// A kind other than webpush, such as a bot's `webhook` (§4.9.4), isn't one to subscribe with.
		expect(webPushKey({ ...server, push: { webhook: hook } })).toBeUndefined();
		expect(webPushKey({ ...server, push: { webpush: { vapid_key: '' } } })).toBeUndefined();
		expect(webPushKey(server)).toBeUndefined();
		expect(webPushKey(undefined)).toBeUndefined();
		// And the triggers it pushes for web push, not another kind's.
		const push = (triggers?: JsonValue[]) => ({ ...server, push: { webpush: { vapid_key: 'BNcR', ...(triggers ? { triggers } : {}) }, webhook: hook } });
		expect(offeredTriggers(push(['mentions', 'replies', 'ext:x', 3]))).toEqual(['mentions', 'replies', 'ext:x']);
		expect(offeredTriggers(push())).toEqual([]);
		// Where push doesn't alert you for `joined`, it isn't offered to you.
		expect(offeredTriggers(push(['mentions', 'joined']), false)).toEqual(['mentions']);
		expect(offeredTriggers(push(['mentions', 'joined']), true)).toEqual(['mentions', 'joined']);
		expect(offeredTriggers(undefined)).toEqual([]);
	});

	it('reads a version 10 server\'s `webpush.key` and `server.push.wake` where the version 11 fields are missing, and no `webpush.wake`', () => {
		const v10 = { apron: 10, auth: ['guest'], push: { relay: {}, webpush: { key: 'BNcR' }, wake: ['mentions', 'replies'] } };
		expect(webPushConfig(v10)).toEqual({ key: 'BNcR', triggers: ['mentions', 'replies'] });
		expect(webPushKey(v10)).toBe('BNcR');
		expect(offeredTriggers(v10)).toEqual(['mentions', 'replies']);
		// The version 11 fields come first, from any server: `triggers`, then a version 10 server's `server.push.wake`.
		expect(webPushConfig({ ...v10, push: { webpush: { vapid_key: 'BNew', key: 'BOld', triggers: ['joined'] }, wake: ['mentions'] } })).toEqual({ key: 'BNew', triggers: ['joined'] });
		// Only unreleased drafts of version 11 listed them as `webpush.wake`: never read, from any server.
		expect(webPushConfig({ ...v10, push: { webpush: { vapid_key: 'BNew', wake: ['private'] }, wake: ['mentions'] } })).toEqual({ key: 'BNew', triggers: ['mentions'] });
		const draft = { apron: 11, auth: ['guest'], push: { webpush: { vapid_key: 'BNcR', wake: ['mentions', 'private'] } } };
		expect(webPushConfig(draft)).toEqual({ key: 'BNcR' });
		expect(offeredTriggers(draft)).toEqual([]);
		// A version 11 server's version 10 fields are for version 10 clients (§4.9): not read here.
		const v11 = { ...v10, apron: 11 };
		expect(webPushConfig(v11)).toBeUndefined();
		expect(webPushConfig({ ...v11, push: { webpush: { vapid_key: 'BNcR' }, wake: ['mentions'] } })).toEqual({ key: 'BNcR' });
	});

	it('never registers a version 10 server\'s `badge` wake scope: it isn\'t a trigger, and isn\'t sent as `wake`', () => {
		// Version 10's `badge` asked for pushes that only set the badge, which version 11 dropped and this client no longer shows.
		const v10 = parseServerParams({ apron: 10, auth: ['guest'], push: { webpush: { key: 'BNcR' }, wake: ['badge', 'mentions', 'replies'] } });
		const offered = offeredTriggers(v10);
		for (const stored of [undefined, ['mentions', 'badge'], ['badge'], ['mentions', 'replies', 'private', 'joined', 'badge']]) {
			const triggers = pushTriggers(notifyScopesOf(stored), offered);
			expect(triggers, String(stored)).not.toContain('badge');
			const registration = webPushRegistration({ endpoint: 'https://push.example/a', keys: { p256dh: 'BPk', auth: 'c2Vj' } }, 'a1', triggers);
			const sent = registration && pushRegisterParams(registration, v10);
			expect(sent?.wake, String(stored)).not.toContain('badge');
			expect(sent).not.toHaveProperty('triggers');
		}
		expect(pushRegisterParams(webPushRegistration({ endpoint: 'https://push.example/a', keys: { p256dh: 'BPk', auth: 'c2Vj' } }, 'a1', pushTriggers(notifyScopesOf(['mentions', 'badge']), offered))!, v10).wake).toEqual(['mentions']);
		// Nor is it marked "Only while open": it isn't a scope to choose.
		expect(notifyScopeNotes(notifyScopesOf(['mentions', 'badge']), offered, true)).toEqual({});
	});

	it('never registers `unread`, which is for an endpoint that takes a push without a notification (§4.9.2), when the server offers it', () => {
		const server = parseServerParams({ apron: 11, auth: ['guest'], push: { webpush: { vapid_key: 'BNcR', triggers: ['mentions', 'replies', 'unread'] } } });
		const offered = offeredTriggers(server);
		for (const stored of [undefined, ['mentions'], ['unread'], ['mentions', 'replies', 'private', 'joined', 'unread']]) {
			const triggers = pushTriggers(notifyScopesOf(stored), offered);
			expect(triggers, String(stored)).not.toContain('unread');
			const registration = webPushRegistration({ endpoint: 'https://push.example/a', keys: { p256dh: 'BPk', auth: 'c2Vj' } }, 'a1', triggers);
			expect(registration?.triggers, String(stored)).not.toContain('unread');
		}
		// Offered alone, it leaves nothing to push for: push isn't registered, rather than leaving the choice to the server's defaults.
		expect(pushTriggers(notifyScopesOf(undefined), offeredTriggers(parseServerParams({ apron: 11, auth: ['guest'], push: { webpush: { vapid_key: 'BNcR', triggers: ['unread'] } } })))).toEqual([]);
		// Nor is it marked "Only while open": it isn't a scope to choose.
		expect(notifyScopeNotes(notifyScopesOf(['mentions', 'unread']), offered, true)).toEqual({});
	});

	it('reads the shared fixtures\' server frames (protocol/tests/fixtures/push.json): webpush\'s own key and triggers, other kinds ignored', () => {
		/** How this client reads the invalid ones: no `vapid_key` is no web push, and missing `triggers` read as none listed (its defaults apply). */
		const invalid: Record<string, { key?: string; offered: string[] }> = {
			'webhook-without-signature-keys': { offered: [] },
			'webpush-without-vapid-key': { offered: [] },
			'webpush-without-triggers': { key: 'BNcR', offered: [] },
			'extension-kind-with-empty-triggers': { offered: [] }
		};
		for (const { name, valid, frame } of pushFixtures.servers) {
			const server = parseServerParams(frame.params as JsonObject);
			const webpush = (frame.params.push as { webpush?: { vapid_key?: string; triggers?: string[] } }).webpush;
			const expected = valid ? { key: webpush?.vapid_key, offered: webpush?.triggers ?? [] } : invalid[name];
			expect(expected, `${name}: a case this test doesn't know`).toBeDefined();
			expect(webPushKey(server), name).toBe(expected.key);
			expect(offeredTriggers(server), name).toEqual(expected.offered);
		}
	});

	it('gives Preferences push\'s state, and an error or how deliveries go only while an account has the server\'s key', () => {
		const page = { key: 'BNcR', accountKey: 'BNcR', supported: true, homeScreen: false, active: true, heldBy: undefined, offered: ['mentions'], installable: false, error: undefined, status: undefined };
		const failing = { state: 'failing', reason: 'delivery: HTTP 429 from the push service' };
		expect(webPushPreference(page)).toEqual({ supported: true, homeScreen: false, enabled: true, offered: ['mentions'], installable: false });
		expect(webPushPreference({ ...page, status: failing })?.status).toBe(failing);
		expect(webPushPreference({ ...page, error: 'Push is for members only', status: failing })).toMatchObject({ error: 'Push is for members only', status: failing });
		// A guest (no account's key): asked to sign in, with no error or state, even if the snapshot still held one.
		const guest = webPushPreference({ ...page, accountKey: undefined, error: 'Push is for members only', status: failing });
		expect(guest).toEqual({ supported: true, homeScreen: false, enabled: true, signIn: true, offered: ['mentions'], installable: false });
		expect(guest).not.toHaveProperty('status');
		// Held by another server's account: not enabled here, and says which.
		expect(webPushPreference({ ...page, heldBy: 'chat.example' })).toMatchObject({ enabled: false, heldBy: 'chat.example' });
		// A server without web push: nothing to show.
		expect(webPushPreference({ ...page, key: undefined, accountKey: undefined, status: failing })).toBeUndefined();
	});

	it('says in plain words, in the past tense, that some pushes couldn\'t arrive, or that they are paused, from the reason (§4.9.1)', () => {
		const failing = (reason?: string) => pushStatusNote({ state: 'failing', ...(reason !== undefined ? { reason } : {}) });
		// A 4xx is the push service refusing them, in the warning tone: failing alone doesn't stop deliveries.
		expect(failing('delivery: HTTP 429 from the push service')).toEqual({ text: 'Some notifications couldn’t reach this device while Apron was closed: the push service refused them (HTTP 429).', tone: 'warn' });
		expect(failing('HTTP 413')?.text).toBe('Some notifications couldn’t reach this device while Apron was closed: the push service refused them (HTTP 413).');
		// A 5xx is the push service failing, not refusing; any other status is only what it answered.
		expect(failing('delivery: HTTP 503 from the push service')?.text).toBe('Some notifications couldn’t reach this device while Apron was closed: the push service had an error (HTTP 503).');
		expect(failing('delivery: HTTP/1.1 429 Too Many Requests')?.text).toBe('Some notifications couldn’t reach this device while Apron was closed: the push service refused them (HTTP 429).');
		expect(failing('delivery: HTTP/2 503')?.text).toBe('Some notifications couldn’t reach this device while Apron was closed: the push service had an error (HTTP 503).');
		expect(failing('delivery: HTTP 302')?.text).toBe('Some notifications couldn’t reach this device while Apron was closed (the push service answered HTTP 302).');
		// Other short text goes in brackets, without its subject or a trailing full stop.
		expect(failing('delivery: connection timed out.')?.text).toBe('Some notifications couldn’t reach this device while Apron was closed (connection timed out).');
		expect(failing('delivery:\n  TLS\thandshake\u200b failed')?.text).toBe('Some notifications couldn’t reach this device while Apron was closed (TLS handshake failed).');
		// None, an empty one, or a long one: the sentence alone.
		const general = 'Some notifications couldn’t reach this device while Apron was closed.';
		expect(failing()).toEqual({ text: general, tone: 'warn' });
		expect(failing('delivery: ')?.text).toBe(general);
		expect(failing(`delivery: ${'x'.repeat(81)}`)?.text).toBe(general);
		// Paused, in the plain tone: on the server, and why when it paused them because deliveries failed.
		expect(pushStatusNote({ state: 'paused' })).toEqual({ text: 'Notifications while Apron is closed are paused on the server.' });
		expect(pushStatusNote({ state: 'paused', reason: 'delivery: HTTP 429 from the push service' })).toEqual({ text: 'Notifications while Apron is closed are paused on the server: the push service refused them (HTTP 429).' });
		expect(pushStatusNote({ state: 'paused', reason: 'delivery: HTTP 500' })?.text).toBe('Notifications while Apron is closed are paused on the server: the push service had an error (HTTP 500).');
		expect(pushStatusNote({ state: 'paused', reason: 'delivery: connection timed out' })?.text).toBe('Notifications while Apron is closed are paused on the server (connection timed out).');
		// Going (or a webhook's verifying, or a state this client doesn't know), or nothing said: nothing to tell.
		expect(pushStatusNote({ state: 'on' })).toBeUndefined();
		expect(pushStatusNote({ state: 'verifying', reason: 'verification: HTTP 500' })).toBeUndefined();
		expect(pushStatusNote({ state: 'stalled' })).toBeUndefined();
		expect(pushStatusNote(undefined)).toBeUndefined();
	});

	it('names an account on a server, and finds its server again', () => {
		const ada = webPushAccount('wss://server.apron.chat/', 'ada');
		expect(ada).toBe('wss://server.apron.chat/\nada');
		expect(accountServer(ada)).toBe('wss://server.apron.chat/');
		expect(accountServer('wss://bare/')).toBe('wss://bare/');
	});
});

describe('installing', () => {
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	function stubBrowser(userAgent: string, options: { platform?: string; touch?: number; standalone?: boolean; displayMode?: boolean } = {}): void {
		vi.stubGlobal('navigator', { userAgent, platform: options.platform ?? '', maxTouchPoints: options.touch ?? 0, ...(options.standalone !== undefined ? { standalone: options.standalone } : {}) });
		vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === '(display-mode: standalone)' && options.displayMode === true }));
	}

	it('asks iPhone and iPad Safari to add Apron to the Home Screen, until it runs from there', () => {
		stubBrowser('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)');
		expect(needsHomeScreen()).toBe(true);
		stubBrowser('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', { platform: 'MacIntel', touch: 5 });
		expect(needsHomeScreen()).toBe(true);
		stubBrowser('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', { standalone: true });
		expect(needsHomeScreen()).toBe(false);
		stubBrowser('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', { platform: 'MacIntel' });
		expect(needsHomeScreen()).toBe(false);
	});

	it('offers Install app only when the browser offered it and Apron isn\'t installed', () => {
		stubBrowser('Mozilla/5.0 (X11; Linux x86_64) Chrome/140');
		expect(isStandalone()).toBe(false);
		expect(canOfferInstall(new Event('beforeinstallprompt'))).toBe(true);
		expect(canOfferInstall(undefined)).toBe(false);
		stubBrowser('Mozilla/5.0 (X11; Linux x86_64) Chrome/140', { displayMode: true });
		expect(isStandalone()).toBe(true);
		expect(canOfferInstall(new Event('beforeinstallprompt'))).toBe(false);
	});
});

describe('keeping push off', () => {
	it('keeps it off only for a known account: not while the page loads, before the account signs in', () => {
		// Loading: no account yet, and push isn't on for it either. Nothing to unregister.
		expect(keepsPushOff(undefined, false, undefined)).toBe(false);
		// Signed in, push on here: registered, not kept off.
		expect(keepsPushOff('wss://a/#ada', true, undefined)).toBe(false);
		// Off for this account, or held by another server: kept off.
		expect(keepsPushOff('wss://a/#ada', false, undefined)).toBe(true);
		expect(keepsPushOff('wss://a/#ada', true, 'b.example')).toBe(true);
	});
});

describe('sharing the one subscription', () => {
	const ada = 'wss://a.example/\nada';
	const bob = 'wss://b.example/\nbob';
	it('is held by another server only while its account, with another key, still has push on', () => {
		expect(pushHeldBy({ account: bob, key: 'K2' }, ada, 'K1', [ada, bob])).toBe('wss://b.example/');
		// Free once that account turned push off, or ours, or made with our key.
		expect(pushHeldBy({ account: bob, key: 'K2' }, ada, 'K1', [ada])).toBeUndefined();
		expect(pushHeldBy({ account: ada, key: 'K1' }, ada, 'K1', [ada, bob])).toBeUndefined();
		expect(pushHeldBy({ account: bob, key: 'K1' }, ada, 'K1', [ada, bob])).toBeUndefined();
		expect(pushHeldBy(undefined, ada, 'K1', [ada])).toBeUndefined();
	});
});

describe('keeping the push subscription in step', () => {
	const subscription = (endpoint: string): PushSubscriptionJSON => ({ endpoint, keys: { p256dh: 'BPk', auth: 'c2Vj' } });

	/** A browser whose subscribing waits for the test to finish it, recording what ran and whether any overlapped. */
	function fakeBrowser() {
		const log: string[] = [];
		let running = 0;
		let overlapped = false;
		const pending: Array<() => void> = [];
		let endpoint = 0;
		const step = async <T>(name: string, result: () => T): Promise<T> => {
			if (running++) overlapped = true;
			log.push(`${name} start`);
			await new Promise<void>((resolve) => pending.push(resolve));
			log.push(`${name} end`);
			running -= 1;
			return result();
		};
		const browser: PushBrowser = {
			subscribe: () => step('subscribe', () => subscription(`https://push.example/${++endpoint}`)),
			unsubscribe: () => step('unsubscribe', () => undefined),
			endpoint: async () => undefined
		};
		/** Finishes the step under way, once it has started. */
		const finish = async () => {
			await vi.waitFor(() => expect(pending.length).toBeGreaterThan(0));
			pending.shift()!();
			await new Promise((resolve) => setTimeout(resolve, 0));
		};
		return { browser, log, finish, overlapped: () => overlapped };
	}

	function fakeClient(url = 'wss://a.example/') {
		const calls: Array<[PushRegistration | undefined, string | undefined]> = [];
		const off: Array<string | undefined> = [];
		return { url, calls, off, setPushRegistration: (registration: PushRegistration | undefined, userId?: string) => { calls.push([registration, userId]); }, setPushOff: (endpoint: string | undefined) => { off.push(endpoint); } };
	}

	it('registers the subscription with the account\'s push_id and triggers', async () => {
		const { browser, finish } = fakeBrowser();
		const client = fakeClient();
		const sync = new WebPushSync(browser, (account) => `id:${account}`);
		const enabled = sync.enable(client, 'BNcR', 'ada', undefined, ['mentions', 'replies']);
		await finish();
		expect(await enabled).toBe(true);
		const registered = { kind: 'webpush', url: 'https://push.example/1', push_id: 'id:wss://a.example/\nada', subscription_keys: { p256dh: 'BPk', auth: 'c2Vj' } };
		expect(client.calls).toEqual([[{ ...registered, triggers: ['mentions', 'replies'] }, 'ada']]);
		// Empty `triggers` would push for nothing, which a server refuses (§4.9.2): the subscription is kept, but
		// unregistered, and its endpoint after each `auth`.
		const nothing = sync.enable(client, 'BNcR', 'ada', undefined, []);
		await finish();
		expect(await nothing).toBe(true);
		expect(client.calls[1]).toEqual([undefined, undefined]);
		expect(client.off).toEqual(['https://push.example/2']);
		expect(client.calls.some(([registration]) => registration && 'triggers' in registration && Array.isArray(registration.triggers) && !registration.triggers.length)).toBe(false);
		// Without triggers the server's defaults apply: no `triggers`.
		const defaults = sync.enable(client, 'BNcR', 'ada');
		await finish();
		expect(await defaults).toBe(true);
		expect(client.calls[2][0]).not.toHaveProperty('triggers');
	});

	it('registers nothing when turned off while subscribing, and unsubscribes after the subscribing ends', async () => {
		const { browser, log, finish, overlapped } = fakeBrowser();
		const client = fakeClient();
		const sync = new WebPushSync(browser, (account) => `id:${account}`);
		const enabled = sync.enable(client, 'BNcR', 'ada');
		await vi.waitFor(() => expect(log).toEqual(['subscribe start']));
		const disabled = sync.disable(client, true);
		await finish();
		await finish();
		await disabled;
		expect(await enabled).toBe(false);
		expect(log).toEqual(['subscribe start', 'subscribe end', 'unsubscribe start', 'unsubscribe end']);
		expect(overlapped()).toBe(false);
		expect(client.calls).toEqual([[undefined, undefined]]);
	});

	it('turned off and straight back on, unsubscribes first and then registers a new subscription', async () => {
		const { browser, log, finish, overlapped } = fakeBrowser();
		const client = fakeClient();
		const sync = new WebPushSync(browser, (account) => `id:${account}`);
		const disabled = sync.disable(client, true);
		const enabled = sync.enable(client, 'BNcR', 'ada');
		await finish();
		await finish();
		await disabled;
		expect(await enabled).toBe(true);
		expect(log).toEqual(['unsubscribe start', 'unsubscribe end', 'subscribe start', 'subscribe end']);
		expect(overlapped()).toBe(false);
		expect(client.calls.map(([registration]) => registration?.url)).toEqual([undefined, 'https://push.example/1']);
	});

	it('drops the subscription when released, after the subscribing under way', async () => {
		const { browser, log, finish, overlapped } = fakeBrowser();
		const client = fakeClient();
		const sync = new WebPushSync(browser, (account) => `id:${account}`);
		const enabled = sync.enable(client, 'BNcR', 'ada');
		await vi.waitFor(() => expect(log).toEqual(['subscribe start']));
		const released = sync.release();
		await finish();
		await finish();
		await released;
		expect(await enabled).toBe(false);
		expect(log).toEqual(['subscribe start', 'subscribe end', 'unsubscribe start', 'unsubscribe end']);
		expect(overlapped()).toBe(false);
	});

	it('registers nothing once the client has moved to another server or account', async () => {
		const { browser, log, finish } = fakeBrowser();
		const client = fakeClient();
		const sync = new WebPushSync(browser, (account) => `id:${account}`);
		const moved = sync.enable(client, 'BNcR', 'ada');
		await vi.waitFor(() => expect(log).toEqual(['subscribe start']));
		client.url = 'wss://b.example/';
		await finish();
		expect(await moved).toBe(false);
		client.url = 'wss://a.example/';
		let signedIn = 'ada';
		const switched = sync.enable(client, 'BNcR', 'ada', () => signedIn === 'ada');
		await vi.waitFor(() => expect(log).toHaveLength(3));
		signedIn = 'bob';
		await finish();
		expect(await switched).toBe(false);
		// Moved before subscribing started: it doesn't subscribe at all.
		const early = sync.enable(client, 'BNcR', 'ada', () => false);
		expect(await early).toBe(false);
		expect(log).toHaveLength(4);
		expect(client.calls).toEqual([]);
	});
});
