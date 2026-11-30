import { flushSync } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PushRegistration } from '$lib/protocol/client';
import { PushSettings, type PushSettingsClient } from './push-settings.svelte';
import { WebPushSync, type PushBrowser } from './web-push';
import { memoryStorage } from '$lib/test/storage';

const values = new Map<string, string>();

beforeEach(() => {
	vi.stubGlobal('localStorage', memoryStorage(values));
});

afterEach(() => {
	values.clear();
	vi.unstubAllGlobals();
});

/** One browser's push subscription, shared by its tabs. */
function fakeBrowser() {
	const state = { subscribed: false, unsubscribes: 0 };
	const browser: PushBrowser = {
		subscribe: async () => {
			state.subscribed = true;
			return { endpoint: 'https://push.example/1', keys: { p256dh: 'BPk', auth: 'c2Vj' } };
		},
		unsubscribe: async () => {
			if (state.subscribed) state.unsubscribes += 1;
			state.subscribed = false;
		},
		endpoint: async () => (state.subscribed ? 'https://push.example/1' : undefined)
	};
	return { browser, state };
}

function fakeClient(url = 'wss://a.example/'): PushSettingsClient & { registrations: Array<PushRegistration | undefined>; off: Array<string | undefined> } {
	const client = {
		url,
		registrations: [] as Array<PushRegistration | undefined>,
		off: [] as Array<string | undefined>,
		setPushRegistration: (registration: PushRegistration | undefined) => { client.registrations.push(registration); },
		setPushOff: (offUrl: string | undefined) => { client.off.push(offUrl); }
	};
	return client;
}

/** A tab: its settings, over the browser's shared subscription and storage. */
function tab(browser: PushBrowser, badge = vi.fn(), ids = vi.fn(async () => undefined)) {
	const settings = new PushSettings({ sync: new WebPushSync(browser, (account) => `id-${account.split('\n')[1]}`), setBadge: badge, saveEnabledIds: ids, pushIdOf: (account) => `id-${account.split('\n')[1]}` });
	settings.load();
	return { settings, badge, ids };
}

const ada = 'wss://a.example/\nada';

describe('a subscription the push service replaced', () => {
	/** A browser whose subscription the push service can replace, as the service worker subscribes again. */
	function replaceable() {
		let endpoint = 'https://push.example/1';
		const browser: PushBrowser = {
			subscribe: async () => ({ endpoint, keys: { p256dh: 'BPk', auth: 'c2Vj' } }),
			unsubscribe: async () => undefined,
			endpoint: async () => endpoint
		};
		return { browser, replace: (next: string) => (endpoint = next) };
	}
	const note = (replaced: boolean) => {
		const state = { replaced };
		return { state, registerAgain: { load: async () => state.replaced, clear: vi.fn(async () => void (state.replaced = false)) } };
	};
	const settingsFor = (browser: PushBrowser, registerAgain: { load(): Promise<boolean>; clear(): Promise<void> }) => {
		const pushIdOf = (account: string) => `id-${account.split('\n')[1]}`;
		const settings = new PushSettings({ sync: new WebPushSync(browser, pushIdOf), saveEnabledIds: async () => undefined, pushIdOf, registerAgain });
		settings.load();
		return settings;
	};

	it('registers the new one from a tab already open, and forgets the worker’s note once it has', async () => {
		const { browser, replace } = replaceable();
		const { state, registerAgain } = note(false);
		const settings = settingsFor(browser, registerAgain);
		const client = fakeClient();
		await settings.turnOn(client, 'ada', 'K1', undefined, true);
		expect(client.registrations.at(-1)?.url).toBe('https://push.example/1');
		replace('https://push.example/2');
		state.replaced = true;
		await settings.registerAgain();
		expect(client.registrations.at(-1)).toMatchObject({ url: 'https://push.example/2', push_id: 'id-ada' });
		expect(state.replaced).toBe(false);
	});

	it('leaves it to the next start’s registering when the worker noted it while no tab was open, then forgets the note', async () => {
		const { browser } = replaceable();
		values.set('apron.webPushAccounts', JSON.stringify([ada]));
		const { state, registerAgain } = note(true);
		const settings = settingsFor(browser, registerAgain);
		// Read on load, before any account has registered here: nothing to register yet, and the note stays.
		await new Promise((settle) => setTimeout(settle, 0));
		expect(registerAgain.clear).not.toHaveBeenCalled();
		const client = fakeClient();
		await settings.enable(client, 'K1', 'ada', undefined);
		await vi.waitFor(() => expect(state.replaced).toBe(false));
		expect(client.registrations.at(-1)?.url).toBe('https://push.example/1');
	});

	it('registers nothing while push is kept off here', async () => {
		const { browser, replace } = replaceable();
		const { registerAgain } = note(false);
		const settings = settingsFor(browser, registerAgain);
		const client = fakeClient();
		await settings.turnOn(client, 'ada', 'K1', undefined, true);
		await settings.keepOff(client);
		const before = client.registrations.length;
		replace('https://push.example/2');
		await settings.registerAgain();
		expect(client.registrations).toHaveLength(before);
	});
});

describe('push settings', () => {
	it('turns push on for an account, subscribing and registering with its push_id, and mirrors the enabled ids', async () => {
		const { browser, state } = fakeBrowser();
		const { settings, ids } = tab(browser);
		const client = fakeClient();
		await settings.turnOn(client, 'ada', 'K1', ['mentions'], true);
		expect(settings.accounts).toEqual([ada]);
		expect(state.subscribed).toBe(true);
		expect(client.registrations.at(-1)).toMatchObject({ kind: 'webpush', push_id: 'id-ada', triggers: ['mentions'] });
		expect(settings.owner).toEqual({ account: ada, key: 'K1' });
		expect(ids).toHaveBeenLastCalledWith(['id-ada']);
	});

	it('registers nothing while none of the checked scopes is pushed, unregistering the endpoint instead, until one is', async () => {
		const { browser, state } = fakeBrowser();
		const { settings } = tab(browser);
		const client = fakeClient();
		// `triggers` that select nothing are refused (§4.9.2): push stays on and keeps the subscription, unregistered.
		await settings.turnOn(client, 'ada', 'K1', [], true);
		expect(state.subscribed).toBe(true);
		expect(settings.owner).toEqual({ account: ada, key: 'K1' });
		expect(client.registrations).toEqual([undefined]);
		expect(client.off.at(-1)).toBe('https://push.example/1');
		expect(settings.error).toBeUndefined();
		// Checking a scope the server pushes registers at once.
		await settings.enable(client, 'K1', 'ada', ['mentions']);
		expect(client.off.at(-1)).toBeUndefined();
		expect(client.registrations.at(-1)).toMatchObject({ kind: 'webpush', url: 'https://push.example/1', triggers: ['mentions'] });
	});

	it('turns push off for an account signing out while offline, and drops the subscription once no account has push on', async () => {
		const { browser, state } = fakeBrowser();
		const { settings, badge, ids } = tab(browser);
		const client = fakeClient();
		await settings.turnOn(client, 'ada', 'K1', undefined, true);
		// Offline: the client can't tell the server, but push still goes off here.
		await settings.signedOut(client, ada);
		expect(settings.accounts).toEqual([]);
		expect(settings.owner).toBeUndefined();
		expect(state.subscribed).toBe(false);
		expect(client.registrations.at(-1)).toBeUndefined();
		expect(ids).toHaveBeenLastCalledWith([]);
		expect(badge).toHaveBeenCalledWith(0);
		// Signing out of an account push was off for changes nothing.
		await settings.signedOut(client, 'wss://a.example/\nbob');
		expect(state.unsubscribes).toBe(1);
		// While another account has push on, the subscription stays for it.
		await settings.turnOn(fakeClient(), 'ada', 'K1', undefined, true);
		await settings.turnOn(fakeClient(), 'bob', 'K1', undefined, true);
		await settings.turnOff(fakeClient(), ada);
		expect(settings.accounts).toEqual(['wss://a.example/\nbob']);
		expect(state.subscribed).toBe(true);
	});

	it('unregisters the browser\'s endpoint after each auth while push is off for the account signed in', async () => {
		const { browser } = fakeBrowser();
		const { settings } = tab(browser);
		await settings.turnOn(fakeClient(), 'bob', 'K1', undefined, true);
		const client = fakeClient();
		await settings.keepOff(client);
		expect(client.registrations).toEqual([undefined]);
		expect(client.off).toEqual(['https://push.example/1']);
	});

	it('shows why subscribing failed', async () => {
		const { browser } = fakeBrowser();
		browser.subscribe = async () => { throw new Error('denied'); };
		const { settings } = tab(browser);
		await settings.turnOn(fakeClient(), 'ada', 'K1', undefined, true);
		expect(settings.error).toMatch(/couldn’t subscribe/);
	});

	it('is followed by another tab, which sees push on, the subscription held by another server, and it freed again', async () => {
		const { browser, state } = fakeBrowser();
		const first = tab(browser);
		const second = tab(browser);
		await first.settings.turnOn(fakeClient(), 'ada', 'K1', undefined, true);
		second.settings.storageChanged('apron.webPushAccounts');
		second.settings.storageChanged('apron.webPushOwner');
		expect(second.settings.isOn(ada)).toBe(true);
		// The second tab is on another server, with another key, with push on too: held by the first's.
		const carl = 'wss://c.example/\ncarl';
		await second.settings.turnOn(fakeClient('wss://c.example/'), 'carl', undefined, undefined, false);
		first.settings.storageChanged('apron.webPushAccounts');
		expect(second.settings.heldBy(carl, 'K2')).toBe('wss://a.example/');
		// Turning it off in the first tab frees it, and the second tab sees that.
		await first.settings.turnOff(fakeClient(), ada);
		second.settings.storageChanged('apron.webPushAccounts');
		second.settings.storageChanged('apron.webPushOwner');
		expect(second.settings.heldBy(carl, 'K2')).toBeUndefined();
		// Carl still has push on, so the subscription stays for it to take.
		expect(state.subscribed).toBe(true);
	});

	it('drops the subscription on load when no account here has push on', async () => {
		const { browser, state } = fakeBrowser();
		state.subscribed = true;
		values.set('apron.webPushOwner', JSON.stringify({ account: ada, key: 'K1' }));
		const { settings } = tab(browser);
		await vi.waitFor(() => expect(state.subscribed).toBe(false));
		expect(settings.owner).toBeUndefined();
		expect(values.has('apron.webPushOwner')).toBe(false);
	});

	it('runs subscription steps under the apron-push lock where the browser has one', async () => {
		const request = vi.fn(async (_name: string, step: () => Promise<unknown>) => step());
		vi.stubGlobal('navigator', { locks: { request } });
		const { browser } = fakeBrowser();
		const { settings } = tab(browser);
		await settings.turnOn(fakeClient(), 'ada', 'K1', undefined, true);
		expect(request.mock.calls.map((call) => call[0])).toContain('apron-push');
	});
});

describe('the account\'s push_id', () => {
	it('is made and kept by follow, from an effect, so a derivation only reads it', () => {
		const made = vi.fn((account: string) => `id-${account}`);
		const settings = new PushSettings({ pushIdOf: made, saveEnabledIds: async () => undefined });
		let derived: string | undefined;
		const stop = $effect.root(() => {
			const read = $derived(settings.accountPushId);
			$effect(() => {
				derived = read;
			});
		});
		flushSync();
		expect(derived).toBeUndefined();
		expect(made).not.toHaveBeenCalled();
		settings.follow('wss://a/\nada');
		flushSync();
		expect(made).toHaveBeenCalledTimes(1);
		expect(derived).toBe('id-wss://a/\nada');
		settings.follow(undefined);
		flushSync();
		expect(derived).toBeUndefined();
		expect(made).toHaveBeenCalledTimes(1);
		stop();
	});
});
