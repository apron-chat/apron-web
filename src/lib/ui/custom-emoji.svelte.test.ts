import { describe, expect, it, vi } from 'vitest';
import { CustomEmojiCatalog, RETRY_MS } from './custom-emoji.svelte';
import { animationSettings } from './animation-settings.svelte';

const server = (catalog_url: string) => ({ apron: 11, auth: ['guest'], capabilities: ['ext:emoji'], ext: { emoji: { catalog_url } } });
const ANY = () => true;
const CATALOG = { ':partyparrot:': { url: 'https://chat.example/e/parrot.gif', static_url: 'https://chat.example/e/parrot.png', width: 2, height: 1 } };

describe('the custom emoji catalog (ext:emoji)', () => {
	it('fetches only once a key is looked up, keeps it per catalog_url, and shows keys as without it until then', async () => {
		const load = vi.fn(async (url: string) => (url.endsWith('v1.json') ? CATALOG : {}));
		const emoji = new CustomEmojiCatalog(load);
		emoji.apply(server('https://chat.example/e/v1.json'), 'wss://chat.example/ws', ANY);
		expect(load).not.toHaveBeenCalled();
		expect(emoji.resolve(':partyparrot:')).toBeUndefined();
		expect(emoji.resolve(':other:')).toBeUndefined();
		expect(load).toHaveBeenCalledTimes(1);
		await vi.waitFor(() => expect(emoji.catalog).toBeDefined());
		expect(emoji.resolve(':partyparrot:')).toEqual({ src: 'https://chat.example/e/parrot.gif', alt: ':partyparrot:', width: 2, height: 1 });
		// A new catalog_url is a new catalog; the old one comes back without another fetch.
		emoji.apply(server('https://chat.example/e/v2.json'), 'wss://chat.example/ws', ANY);
		expect(emoji.resolve(':partyparrot:')).toBeUndefined();
		await vi.waitFor(() => expect(emoji.catalog).toBeDefined());
		expect(emoji.resolve(':partyparrot:')).toBeUndefined();
		emoji.apply(server('https://chat.example/e/v1.json'), 'wss://chat.example/ws', ANY);
		expect(emoji.resolve(':partyparrot:')).toBeDefined();
		expect(load).toHaveBeenCalledTimes(2);
	});

	it('shows the still copy where animations don\'t play by themselves, and asks nothing of a server without the extension', () => {
		const load = vi.fn(async () => CATALOG);
		const emoji = new CustomEmojiCatalog(load);
		const parrot = { key: ':p:', url: 'https://e.example/a.gif', static_url: 'https://e.example/a.png', tags: [], hidden: false };
		try {
			animationSettings.mode = 'always';
			expect(emoji.image(parrot).src).toBe('https://e.example/a.gif');
			animationSettings.mode = 'never';
			expect(emoji.image(parrot).src).toBe('https://e.example/a.png');
		} finally {
			animationSettings.mode = 'system';
		}
		expect(emoji.image({ key: ':p:', url: 'https://e.example/a.gif', tags: [], hidden: false }).src).toBe('https://e.example/a.gif');
		emoji.apply({ apron: 11, auth: [], capabilities: [], ext: { emoji: { catalog_url: 'https://e.example/c.json' } } }, 'wss://e.example/', ANY);
		expect(emoji.resolve(':p:')).toBeUndefined();
		emoji.need();
		expect(load).not.toHaveBeenCalled();
	});

	it('tries a catalog that failed again, waiting longer each time, while the server still names it', async () => {
		vi.useFakeTimers();
		try {
			let up = false;
			const load = vi.fn(async () => {
				if (!up) throw new Error('offline');
				return CATALOG;
			});
			const emoji = new CustomEmojiCatalog(load);
			emoji.apply(server('https://chat.example/e/v1.json'), 'wss://chat.example/', ANY);
			emoji.need();
			await vi.advanceTimersByTimeAsync(0);
			// Asked again meanwhile, it waits its turn.
			emoji.need();
			expect(load).toHaveBeenCalledTimes(1);
			await vi.advanceTimersByTimeAsync(RETRY_MS);
			expect(load).toHaveBeenCalledTimes(2);
			// Twice as long the second time.
			await vi.advanceTimersByTimeAsync(RETRY_MS);
			expect(load).toHaveBeenCalledTimes(2);
			up = true;
			await vi.advanceTimersByTimeAsync(RETRY_MS);
			expect(load).toHaveBeenCalledTimes(3);
			expect(emoji.resolve(':partyparrot:')).toBeDefined();
		} finally {
			vi.useRealTimers();
		}
	});

	it('shows the catalog this device kept at once, and keeps the server’s as it comes', async () => {
		const kept = new Map<string, unknown>([['https://chat.example/e/v1.json', CATALOG]]);
		const store = { get: async (url: string) => kept.get(url), put: vi.fn(async (url: string, json: unknown) => void kept.set(url, json)) };
		// The server can't be reached: the kept one shows.
		const offline = new CustomEmojiCatalog(async () => new Promise(() => undefined), store);
		offline.apply(server('https://chat.example/e/v1.json'), 'wss://chat.example/', ANY);
		offline.need();
		await vi.waitFor(() => expect(offline.resolve(':partyparrot:')).toBeDefined());
		// Reached: the server's replaces it, and is kept.
		const fresh = { ':other:': { url: 'https://chat.example/e/other.png' } };
		const online = new CustomEmojiCatalog(async () => fresh, store);
		online.apply(server('https://chat.example/e/v1.json'), 'wss://chat.example/', ANY);
		online.need();
		await vi.waitFor(() => expect(online.resolve(':other:')).toBeDefined());
		expect(online.resolve(':partyparrot:')).toBeUndefined();
		expect(store.put).toHaveBeenCalledWith('https://chat.example/e/v1.json', fresh);
	});

	it('tries the server again while it shows only the catalog this device kept', async () => {
		vi.useFakeTimers();
		try {
			const store = { get: async () => CATALOG, put: async () => undefined };
			let up = false;
			const fresh = { ':other:': { url: 'https://chat.example/e/other.png' } };
			const load = vi.fn(async () => {
				if (!up) throw new Error('offline');
				return fresh;
			});
			const emoji = new CustomEmojiCatalog(load, store);
			emoji.apply(server('https://chat.example/e/v1.json'), 'wss://chat.example/', ANY);
			emoji.need();
			await vi.advanceTimersByTimeAsync(0);
			expect(emoji.resolve(':partyparrot:')).toBeDefined();
			up = true;
			await vi.advanceTimersByTimeAsync(RETRY_MS);
			expect(load).toHaveBeenCalledTimes(2);
			expect(emoji.resolve(':other:')).toBeDefined();
			// Fetched: asked for no more.
			emoji.need();
			expect(load).toHaveBeenCalledTimes(2);
		} finally {
			vi.useRealTimers();
		}
	});

	it('ignores a kept catalog it can’t read', async () => {
		const store = { get: async () => { throw new Error('bad'); }, put: async () => undefined };
		const emoji = new CustomEmojiCatalog(async () => CATALOG, store);
		emoji.apply(server('https://chat.example/e/v1.json'), 'wss://chat.example/', ANY);
		emoji.need();
		await vi.waitFor(() => expect(emoji.resolve(':partyparrot:')).toBeDefined());
	});

	it('fetches a catalog only from where media may load, and once it may', async () => {
		const load = vi.fn(async () => CATALOG);
		const emoji = new CustomEmojiCatalog(load);
		let allowed = false;
		emoji.apply(server('https://tracker.example/c.json'), 'wss://chat.example/', (url) => allowed && url.startsWith('https://tracker.example/'));
		expect(emoji.resolve(':partyparrot:')).toBeUndefined();
		emoji.need();
		expect(load).not.toHaveBeenCalled();
		allowed = true;
		emoji.need();
		expect(load).toHaveBeenCalledTimes(1);
		// Inline, it asks nothing of anyone.
		const inline = new CustomEmojiCatalog(load);
		inline.apply(server(`data:application/json,${encodeURIComponent(JSON.stringify(CATALOG))}`), 'wss://chat.example/', () => false);
		inline.need();
		expect(load).toHaveBeenCalledTimes(2);
	});
});
