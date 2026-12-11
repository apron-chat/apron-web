/**
 * The connected server's custom emoji (extension `ext:emoji`): its catalog,
 * fetched the first time something needs it (the picker opens, or a key is
 * shown) and kept per `catalog_url` for the page's lifetime, and on this device
 * (`CatalogStore`), so a page opened offline, or on a bad connection, shows
 * them at once. Until it has arrived, keys show as they do without the
 * extension: as text, and in reactions as a placeholder. A fetch that fails is
 * tried again, waiting longer each time.
 */
import { catalogUrlOf, EMOJI_KEY, parseCatalog, type CustomEmoji, type EmojiCatalog } from '$lib/protocol/custom-emoji';
import { serverOrigin } from '$lib/protocol/embeds';
import type { CustomEmojiImage } from '$lib/protocol/markdown';
import type { ServerParams } from '$lib/protocol/types';
import { animationSettings } from './animation-settings.svelte';

/** The largest catalog fetched, in characters: more is no catalog. */
const CATALOG_MAX = 4 * 1024 * 1024;

/** Fetches a catalog's JSON: no credentials and no referrer, so it reveals nothing the server doesn't put in its URL. */
export type CatalogFetch = (url: string) => Promise<unknown>;

/** Where catalogs are kept on this device, by `catalog_url`: the last one fetched only. */
export interface CatalogStore {
	get(url: string): Promise<unknown>;
	put(url: string, json: unknown): Promise<void>;
}

/** The Cache API's: kept apart from the app's files, which each deploy replaces. */
const CATALOG_CACHE = 'apron-emoji';

const cacheStore: CatalogStore = {
	async get(url) {
		if (typeof caches === 'undefined') return undefined;
		const response = await (await caches.open(CATALOG_CACHE)).match(url);
		return response ? ((await response.json()) as unknown) : undefined;
	},
	async put(url, json) {
		if (typeof caches === 'undefined') return;
		const cache = await caches.open(CATALOG_CACHE);
		// The one in use only: another server's, or this one's before it changed, goes.
		for (const request of await cache.keys()) if (request.url !== url) await cache.delete(request);
		await cache.put(url, new Response(JSON.stringify(json), { headers: { 'content-type': 'application/json' } }));
	}
};

/** The first wait before a failed fetch is tried again; each failure doubles it, up to `RETRY_MAX_MS`. */
export const RETRY_MS = 30_000;
export const RETRY_MAX_MS = 10 * 60_000;

const fetchCatalog: CatalogFetch = async (url) => {
	const response = await fetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'follow' });
	if (!response.ok) throw new Error(`The emoji catalog answered ${response.status}`);
	const text = await response.text();
	if (text.length > CATALOG_MAX) throw new Error('The emoji catalog is too large');
	return JSON.parse(text) as unknown;
};

export class CustomEmojiCatalog {
	/** The connected server's `catalog_url`, while it lists `ext:emoji`. */
	url = $state<string | undefined>();
	/** Its catalog, once fetched. */
	catalog = $state.raw<EmojiCatalog | undefined>();
	/** Animated images don't play by themselves (Preferences' Media): emoji show their `static_url` where they have one. */
	get still(): boolean {
		return !animationSettings.autoplay;
	}
	/** The chat server's origin, which emoji images may also load from (§4.8.6). */
	private origin: string | undefined;
	/**
	 * Whether the catalog may be fetched from where it is: from where Preferences' Media lets images load, as its
	 * emoji's do, since a fetch tells a site as much as an image does. Asked each time, so a catalog not allowed
	 * comes once the viewer allows it.
	 */
	private allows: (url: string) => boolean = () => false;
	/** Catalogs fetched, by URL: a catalog stays as long as its URL does. */
	private readonly fetched = new Map<string, EmojiCatalog>();
	/** The URLs fetched from the server this visit: one shown only as this device kept it is still tried again. */
	private readonly fresh = new Set<string>();
	/** The URLs being fetched, or waiting to be tried again. */
	private readonly asked = new Set<string>();
	/** How many times in a row each URL's fetch failed: the next waits longer. */
	private readonly failures = new Map<string, number>();

	constructor(private readonly load: CatalogFetch = fetchCatalog, private readonly store: CatalogStore = cacheStore) {}

	/**
	 * Follows the server frame of the server at `serverUrl`: its catalog, fetched already or not yet, and fetched
	 * only where `allows` says it may be.
	 */
	apply(server: ServerParams | undefined, serverUrl: string | undefined, allows: (url: string) => boolean): void {
		const url = catalogUrlOf(server);
		this.origin = serverUrl ? serverOrigin(serverUrl) : undefined;
		this.allows = allows;
		if (url === this.url) return;
		this.url = url;
		this.catalog = url ? this.fetched.get(url) : undefined;
	}

	/**
	 * Asks for the catalog, once: the picker opened, or a key is shown. Safe
	 * to call while rendering, since nothing changes until it has arrived.
	 */
	need(): void {
		const url = this.url;
		if (!url || this.fresh.has(url) || this.asked.has(url)) return;
		// Inline, it is fetched from nowhere.
		const inline = url.startsWith('data:');
		if (!inline && !this.allows(url)) return;
		this.asked.add(url);
		const origin = this.origin;
		const take = (json: unknown) => {
			const catalog = parseCatalog(json, origin);
			this.fetched.set(url, catalog);
			if (this.url === url) this.catalog = catalog;
		};
		// What this device kept shows at once; the server's replaces it as it comes.
		if (!inline && !this.fetched.has(url)) this.store.get(url).then((json) => json !== undefined && !this.fresh.has(url) && take(json)).catch(() => undefined);
		this.load(url).then(
			(json) => {
				this.fresh.add(url);
				this.failures.delete(url);
				take(json);
				if (!inline) this.store.put(url, json).catch(() => undefined);
			},
			() => {
				// Tried again, waiting longer each time, while it is still the server's catalog and not here.
				const failures = (this.failures.get(url) ?? 0) + 1;
				this.failures.set(url, failures);
				setTimeout(() => {
					this.asked.delete(url);
					if (this.url === url) this.need();
				}, Math.min(RETRY_MS * 2 ** (failures - 1), RETRY_MAX_MS));
			}
		);
	}


	/** The emoji for a key, once the catalog has it; asks for the catalog when a key is looked up before it arrived. */
	lookup(key: string): CustomEmoji | undefined {
		const catalog = this.catalog;
		if (!catalog) {
			if (this.url && EMOJI_KEY.test(key)) this.need();
			return undefined;
		}
		return catalog.get(key);
	}

	/** How an emoji shows: its still copy where animated images don't play by themselves, and its hover text. */
	image(emoji: CustomEmoji): CustomEmojiImage {
		return {
			src: this.still && emoji.static_url ? emoji.static_url : emoji.url,
			alt: emoji.alt ?? emoji.key,
			...(emoji.width && emoji.height ? { width: emoji.width, height: emoji.height } : {})
		};
	}

	/** Resolves a key in text to its image (for `renderMarkdown`), or nothing to leave it text. */
	readonly resolve = (key: string): CustomEmojiImage | undefined => {
		const emoji = this.lookup(key);
		return emoji ? this.image(emoji) : undefined;
	};
}

/** The one catalog the page shows, for the server it is connected to. */
export const customEmoji = new CustomEmojiCatalog();
