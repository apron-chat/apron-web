import { describe, expect, it } from 'vitest';
import { precache, type PrecacheDeps } from './sw-precache';

/** A browser of one older cache (`kept`) and a server (`serve`), recording what was asked and what was kept. */
function setup(kept: Record<string, Response>, serve: (path: string, headers: Record<string, string>) => Response) {
	const asked: { path: string; headers: Record<string, string> }[] = [];
	const put = new Map<string, Response>();
	const deps: PrecacheDeps = {
		immutable: (path) => path.startsWith('/_app/immutable/'),
		previous: async (path) => kept[path],
		fetch: async (path, headers) => {
			asked.push({ path, headers });
			return serve(path, headers);
		},
		put: async (path, response) => {
			put.set(path, response);
		}
	};
	return { deps, asked, put };
}

const ok = (body: string, headers: Record<string, string> = {}) => new Response(body, { status: 200, headers });

describe('precache', () => {
	it('copies a file named for its contents from an older cache, without asking', async () => {
		const old = ok('chunk');
		const { deps, asked, put } = setup({ '/_app/immutable/chunks/A.js': old }, () => ok('new'));
		expect(await precache(['/_app/immutable/chunks/A.js'], deps)).toEqual({ copied: 1, unchanged: 0, downloaded: 0 });
		expect(asked).toEqual([]);
		expect(put.get('/_app/immutable/chunks/A.js')).toBe(old);
	});

	it('downloads a file named for its contents that no older cache holds, with no validator', async () => {
		const { deps, asked, put } = setup({}, () => ok('chunk'));
		expect(await precache(['/_app/immutable/chunks/B.js'], deps)).toEqual({ copied: 0, unchanged: 0, downloaded: 1 });
		expect(asked).toEqual([{ path: '/_app/immutable/chunks/B.js', headers: {} }]);
		expect(await put.get('/_app/immutable/chunks/B.js')?.text()).toBe('chunk');
	});

	it('keeps any other file when the server says it is unchanged (304), by its ETag', async () => {
		const old = ok('icon', { etag: '"v1"' });
		const { deps, asked, put } = setup({ '/icon-192.png': old }, () => new Response(null, { status: 304 }));
		expect(await precache(['/icon-192.png'], deps)).toEqual({ copied: 0, unchanged: 1, downloaded: 0 });
		expect(asked).toEqual([{ path: '/icon-192.png', headers: { 'if-none-match': '"v1"' } }]);
		expect(put.get('/icon-192.png')).toBe(old);
	});

	it('downloads any other file again when it changed, though an older cache holds it', async () => {
		const { deps, put } = setup({ '/': ok('old page', { etag: '"v1"' }) }, () => ok('new page', { etag: '"v2"' }));
		expect(await precache(['/'], deps)).toEqual({ copied: 0, unchanged: 0, downloaded: 1 });
		expect(await put.get('/')?.text()).toBe('new page');
	});

	it('asks by its date when the kept copy has no ETag', async () => {
		const date = 'Sun, 06 Dec 2026 10:00:00 GMT';
		const { deps, asked } = setup({ '/manifest.webmanifest': ok('{}', { 'last-modified': date }) }, () => new Response(null, { status: 304 }));
		expect(await precache(['/manifest.webmanifest'], deps)).toEqual({ copied: 0, unchanged: 1, downloaded: 0 });
		expect(asked[0].headers).toEqual({ 'if-modified-since': date });
	});

	it('downloads a kept file with no validator, as it can’t tell whether it changed', async () => {
		const { deps, asked } = setup({ '/robots.txt': ok('old') }, () => ok('new'));
		expect(await precache(['/robots.txt'], deps)).toEqual({ copied: 0, unchanged: 0, downloaded: 1 });
		expect(asked[0].headers).toEqual({});
	});

	it('fails when a file can’t be had, so the install fails', async () => {
		const { deps } = setup({}, () => new Response('gone', { status: 404 }));
		await expect(precache(['/_app/immutable/chunks/C.js'], deps)).rejects.toThrow('/_app/immutable/chunks/C.js: 404');
	});
});
