import type { PushRegistration, PushStatus } from '$lib/protocol/client';
import { webPushConfig } from '$lib/protocol/client-views';
import type { ServerParams } from '$lib/protocol/types';
import { base64url } from '$lib/protocol/webauthn';
import { pushIdFor } from './storage';

/**
 * Web push (§4.9, kind `webpush`): this browser's one push subscription, made
 * with the server's VAPID key and registered with `push_register`. The
 * service worker shows what arrives.
 */

/** What Preferences shows for push, on a server that offers web push. */
export interface WebPushPreference {
	/** This browser can subscribe here. */
	supported: boolean;
	/** iPhone or iPad Safari outside a Home Screen app, where push isn't offered. */
	homeScreen: boolean;
	/** On for this account, and notifications are allowed. */
	enabled: boolean;
	/** On, but this browser's subscription is another server's for now (its host and path, `serverLabel`): turning it on here moves it. */
	heldBy?: string;
	/** The server offers push, but only to a signed-in account, and this is a guest. */
	signIn?: boolean;
	/** The triggers the server advertises for web push (§4.9.2); empty when it lists none. */
	offered: string[];
	/** The browser offers to install Apron (`beforeinstallprompt`), and it isn't installed. */
	installable: boolean;
	error?: string;
	/** How the server's deliveries to this browser go, as its latest `push_register` result said (§4.9.1). */
	status?: PushStatus;
}

/** What the page knows about push, from which `webPushPreference` builds what Preferences shows. */
export interface WebPushPage {
	/** The server's VAPID key (`webPushKey`), whoever is signed in: the server offers web push. */
	key: string | undefined;
	/** The same key, only while an account is signed in: a guest has none. */
	accountKey: string | undefined;
	supported: boolean;
	homeScreen: boolean;
	/** Push is on for the account here (`PushSettings`). */
	active: boolean;
	heldBy: string | undefined;
	offered: string[];
	installable: boolean;
	/** The browser couldn't subscribe, or the server refused the registration (the snapshot's `pushError`). */
	error: string | undefined;
	/** The snapshot's `pushStatus`. */
	status: PushStatus | undefined;
}

/**
 * What Preferences shows for push: nothing on a server that doesn't offer web push. Without an account's key (a
 * guest), it asks to sign in, and shows neither an error nor how deliveries go: neither can be a guest's.
 */
export function webPushPreference(page: WebPushPage): WebPushPreference | undefined {
	const { key, accountKey, active, heldBy, error, status, ...shown } = page;
	if (!key) return undefined;
	return {
		...shown,
		enabled: active && !heldBy,
		...(heldBy ? { heldBy } : {}),
		...(accountKey ? {} : { signIn: true }),
		...(error && accountKey ? { error } : {}),
		...(status && accountKey ? { status } : {})
	};
}

/** The longest part of a `reason` shown as it is, in brackets; a longer one is left out. */
const REASON_SHOWN_MAX = 80;

/**
 * What to tell the user about a registration whose `state` is `"failing"` or `"paused"` (§4.9.1), from its `reason`
 * where that says more. Failing means the server gave up on a delivery, which alone doesn't stop the others, and the
 * state is only as new as the latest `push_register` (once a connection): so it says, in the past tense, that some
 * couldn't arrive, in the warning tone (`tone`). Paused is server policy, said plainly. Undefined for any other
 * `state` (`"on"`) or none.
 */
export function pushStatusNote(status: PushStatus | undefined): { text: string; tone?: 'warn' } | undefined {
	if (status?.state !== 'failing' && status?.state !== 'paused') return undefined;
	const why = reasonText(status.reason) ?? '';
	if (status.state === 'failing') return { text: `Some notifications couldn’t reach this device while Apron was closed${why}.`, tone: 'warn' };
	return { text: `Notifications while Apron is closed are paused on the server${why}.` };
}

/**
 * Why deliveries failed, to end a sentence (`pushStatusNote`), from a `reason`, which is for programs,
 * `<subject>: <why>` by convention, such as `"delivery: HTTP 429 from the push service"`: an HTTP status as what
 * the push service did (`: ` and a clause: a 4xx refused them, a 5xx had an error), other short text in brackets.
 * Undefined when it says nothing usable, or too much to show.
 */
function reasonText(reason: string | undefined): string | undefined {
	// Its subject, `delivery` or `verification`, comes before `: `; what follows says why.
	const why = reason?.replace(/^(?:delivery|verification):\s*/i, '').replace(/\s+/g, ' ').replace(/[\p{Cc}\p{Cf}]/gu, '').trim().replace(/[.\s]+$/, '');
	if (!why) return undefined;
	const http = /\bHTTP(?:\/[\d.]+)?\s*(\d{3})\b/i.exec(why);
	if (http) {
		const code = Number(http[1]);
		if (code >= 400 && code < 500) return `: the push service refused them (HTTP ${code})`;
		if (code >= 500 && code < 600) return `: the push service had an error (HTTP ${code})`;
		return ` (the push service answered HTTP ${code})`;
	}
	return why.length <= REASON_SHOWN_MAX ? ` (${why})` : undefined;
}

/**
 * The triggers a server advertises for web push in `server.push.webpush.triggers`
 * (§4.9.2; a version 10 server's wake scopes, `webPushConfig`), ours or
 * third-party (`ext:`), that it pushes for you: `joined` only while `joined`
 * is true, so it reads as alerting only while open otherwise, and isn't
 * registered.
 */
export function offeredTriggers(server: ServerParams | undefined, joined = true): string[] {
	const triggers = webPushConfig(server)?.triggers ?? [];
	return triggers.filter((trigger): trigger is string => typeof trigger === 'string' && trigger !== '' && (joined || trigger !== 'joined'));
}

/**
 * Whether the page keeps push off for the account signed in (`account`,
 * `webPushAccount`): push isn't on for it here, or the subscription is held
 * by another server (`heldBy`). Before an account is known (a page loading,
 * a guest) there is nothing to keep off: doing so would unregister the
 * browser's endpoint only for push to register it again once the account
 * signs in.
 */
export function keepsPushOff(account: string | undefined, active: boolean, heldBy: string | undefined): boolean {
	return account !== undefined && (!active || heldBy !== undefined);
}

/** Apron runs as an installed app (a Home Screen or desktop app window). */
export function isStandalone(): boolean {
	const nav = globalThis.navigator as (Navigator & { standalone?: boolean }) | undefined;
	return nav?.standalone === true || globalThis.matchMedia?.('(display-mode: standalone)').matches === true;
}

/** Whether to offer Install app: the browser offered it (`beforeinstallprompt`), and Apron isn't running installed. */
export function canOfferInstall(prompt: unknown): boolean {
	return Boolean(prompt) && !isStandalone();
}

/** Chromium's `beforeinstallprompt` event, which TypeScript's DOM types lack. */
export interface InstallPromptEvent extends Event {
	prompt(): Promise<void>;
	userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

/** Decodes base64url (padded or not), such as a VAPID public key. Throws on anything else. */
export function base64UrlToBytes(value: string): Uint8Array<ArrayBuffer> {
	if (!/^[A-Za-z0-9_-]*={0,2}$/.test(value)) throw new Error('Not base64url');
	const base64 = value.replace(/=+$/, '').replace(/-/g, '+').replace(/_/g, '/');
	const binary = atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, '='));
	const bytes = new Uint8Array(binary.length);
	for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
	return bytes;
}

/** Whether a subscription's `applicationServerKey` is this base64url key. */
export function sameServerKey(current: ArrayBuffer | null | undefined, key: string): boolean {
	if (!current) return false;
	try {
		return base64url(current) === base64url(base64UrlToBytes(key));
	} catch {
		return false;
	}
}

/**
 * The server holding this browser's one push subscription, when it isn't
 * `account`'s to use: another account's, made with another key, whose push
 * is still on here (one of `accounts`). Accounts on servers with the same key
 * share it. Undefined when it is free or usable.
 */
export function pushHeldBy(owner: { account: string; key: string } | undefined, account: string | undefined, key: string | undefined, accounts: readonly string[]): string | undefined {
	if (!owner || owner.account === account || owner.key === key || !accounts.includes(owner.account)) return undefined;
	return accountServer(owner.account);
}

/**
 * The `push_register` params for a subscription (`PushSubscription.toJSON()`),
 * if it is complete, with its `push_id` and `triggers` (undefined: the
 * server's defaults), in version 11's terms (§4.9.3): the subscription's
 * `keys` go as `subscription_keys`. `ChatClient` sends them to a server of
 * version 10 as `keys` and `wake` (`pushRegisterParams`). Undefined for empty
 * `triggers` too, which a server refuses (§4.9.2): pushing for nothing is no
 * registration.
 */
export function webPushRegistration(subscription: PushSubscriptionJSON, pushId?: string, triggers?: readonly string[]): PushRegistration | undefined {
	const { endpoint, keys } = subscription;
	if (!endpoint || !keys?.p256dh || !keys.auth || triggers?.length === 0) return undefined;
	return { kind: 'webpush', url: endpoint, ...(pushId ? { push_id: pushId } : {}), subscription_keys: { p256dh: keys.p256dh, auth: keys.auth }, ...(triggers ? { triggers: [...triggers] } : {}) };
}

/** One account on one server, as push is turned on for it. */
export function webPushAccount(serverUrl: string, userId: string): string {
	return `${serverUrl}\n${userId}`;
}

/** The server of an account (`webPushAccount`). */
export function accountServer(account: string): string {
	const at = account.indexOf('\n');
	return at < 0 ? account : account.slice(0, at);
}

/** Whether this browser can subscribe to web push here. */
export function webPushSupported(): boolean {
	return Boolean(globalThis.isSecureContext && globalThis.navigator?.serviceWorker && 'PushManager' in globalThis && 'Notification' in globalThis);
}

/** iPhone and iPad Safari offer web push only to a site added to the Home Screen. */
export function needsHomeScreen(): boolean {
	const nav = globalThis.navigator;
	if (!nav || isStandalone()) return false;
	return /iPad|iPhone|iPod/.test(nav.userAgent) || (nav.platform === 'MacIntel' && nav.maxTouchPoints > 1);
}

/** This browser's push subscription; tests stand in for it. */
export interface PushBrowser {
	/** Subscribes with the server's key, keeping a subscription made with it and replacing one made with another. */
	subscribe(key: string): Promise<PushSubscriptionJSON>;
	/** Drops the subscription, if there is one. */
	unsubscribe(): Promise<void>;
	/** The subscription's endpoint, if there is one. */
	endpoint(): Promise<string | undefined>;
}

/** How long to wait for the service worker before giving up on subscribing. */
const READY_WAIT_MS = 10_000;

/** The active service worker's registration, or a rejection after `READY_WAIT_MS` (one that never activates). */
function serviceWorkerReady(): Promise<ServiceWorkerRegistration> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	const timeout = new Promise<never>((_, reject) => {
		timer = setTimeout(() => reject(new Error('The service worker isn’t ready')), READY_WAIT_MS);
	});
	return Promise.race([navigator.serviceWorker.ready, timeout]).finally(() => clearTimeout(timer));
}

const browserPush: PushBrowser = {
	async subscribe(key) {
		const registration = await serviceWorkerReady();
		let subscription = await registration.pushManager.getSubscription();
		if (subscription && !sameServerKey(subscription.options.applicationServerKey, key)) {
			await subscription.unsubscribe();
			subscription = null;
		}
		subscription ??= await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: base64UrlToBytes(key) });
		return subscription.toJSON();
	},
	async unsubscribe() {
		const registration = await navigator.serviceWorker?.getRegistration();
		const subscription = await registration?.pushManager.getSubscription();
		await subscription?.unsubscribe();
	},
	async endpoint() {
		const registration = await navigator.serviceWorker?.getRegistration();
		return (await registration?.pushManager.getSubscription())?.endpoint ?? undefined;
	}
};

/** What push registers on: `ChatClient`. */
interface PushClient {
	readonly url: string;
	setPushRegistration(registration: PushRegistration | undefined, userId?: string): void;
	setPushOff(url: string | undefined): void;
}

/**
 * Keeps this browser's one push subscription in step with what the page
 * wants. Subscribing and unsubscribing run one at a time, in the order asked,
 * and a newer call supersedes an older one still in flight: it registers
 * nothing once turned off, or once its client has moved to another server
 * or account.
 */
export class WebPushSync {
	private run = 0;
	private queue: Promise<unknown> = Promise.resolve();

	/** `pushIdOf` gives an account's `push_id` (`pushIdFor`, kept in storage). */
	constructor(readonly browser: PushBrowser = browserPush, private readonly pushIdOf: (account: string) => string = pushIdFor) {}

	/**
	 * Runs subscription steps one at a time: in this tab in the order asked,
	 * and across tabs under the `apron-push` Web Lock where the browser has
	 * one, so two tabs can't subscribe and unsubscribe at once.
	 */
	private serially<T>(step: () => Promise<T>): Promise<T> {
		const locked = (): Promise<T> => {
			const locks = globalThis.navigator?.locks;
			return locks ? (locks.request('apron-push', step) as Promise<T>) : step();
		};
		const next = this.queue.then(locked, locked);
		this.queue = next.catch(() => undefined);
		return next;
	}

	/**
	 * Subscribes with the server's key and registers the subscription for the
	 * account `userId` on `client`'s server, pushing for `triggers` (§4.9.2; undefined: the server's defaults). `current`
	 * says whether that is still the account signed in there. Empty `triggers`
	 * push for nothing, which a server refuses: the subscription is kept for
	 * the account, but unregistered (`setPushOff`, after each `auth`), until
	 * triggers the server pushes for register it. Resolves whether it took the
	 * subscription; rejects if the browser couldn't subscribe.
	 */
	async enable(client: PushClient, key: string, userId: string, current: () => boolean = () => true, triggers?: readonly string[]): Promise<boolean> {
		const run = ++this.run;
		const url = client.url;
		const live = () => run === this.run && client.url === url && current();
		// Worked out before subscribing, with nothing to wait for: Safari subscribes only close to the user's tap.
		const id = this.pushIdOf(webPushAccount(url, userId));
		const subscription = await this.serially(async () => (live() ? this.browser.subscribe(key) : undefined));
		if (!subscription || !live()) return false;
		if (triggers?.length === 0) {
			client.setPushRegistration(undefined);
			client.setPushOff(subscription.endpoint);
			return true;
		}
		const registration = webPushRegistration(subscription, id, triggers);
		if (!registration) throw new Error('The browser returned an incomplete push subscription');
		client.setPushRegistration(registration, userId);
		return true;
	}

	/**
	 * Turns push off on `client`: supersedes a subscription in flight,
	 * unregisters, and with `unsubscribe` drops the browser's subscription,
	 * after whatever subscribing is under way.
	 */
	async disable(client: PushClient, unsubscribe: boolean): Promise<void> {
		this.run += 1;
		client.setPushRegistration(undefined);
		if (unsubscribe) await this.serially(() => this.browser.unsubscribe());
	}

	/** Drops the browser's subscription when no account here has push on any more, after whatever is under way. */
	async release(): Promise<void> {
		this.run += 1;
		await this.serially(() => this.browser.unsubscribe());
	}
}
