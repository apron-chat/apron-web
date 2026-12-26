import { describe, expect, it, vi } from 'vitest';
import { diagnoseHandshake, originRefused } from './connection-status';

/** Why a handshake failed (EXT.md §5), and the guess where the server can't say: its origin check. */
describe('diagnoseHandshake', () => {
	const blocked = () => Promise.reject(new TypeError('Failed to fetch'));
	const opaque = () => Promise.resolve(new Response(null, { status: 200 }));

	it('reads the server’s refusal, with its wait', async () => {
		const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ error: 'Origin not allowed' }, { status: 403, headers: { 'Apron-Connection-Status': '1', 'Retry-After': '60' } }));
		const refusal = await diagnoseHandshake('ws://chat.test/ws', { fetcher, guess: true });
		expect(refusal?.message).toBe('Origin not allowed');
		expect(refusal?.until).toBeGreaterThan(Date.now());
		expect(String(fetcher.mock.calls[0][0])).toBe('http://chat.test/ws?apron_connection_status=1');
		// Read, so asked once, guess or no guess.
		expect(fetcher).toHaveBeenCalledOnce();
	});

	it('guesses the origin was turned away where a request the browser blocked answers without CORS', async () => {
		const fetcher = vi.fn<typeof fetch>().mockImplementationOnce(blocked).mockImplementationOnce(opaque);
		await expect(diagnoseHandshake('wss://chat.test/ws', { fetcher, guess: true })).resolves.toEqual({ message: originRefused() });
		expect(fetcher.mock.calls[1][0]).toEqual(fetcher.mock.calls[0][0]);
		expect(fetcher.mock.calls[1][1]).toMatchObject({ mode: 'no-cors', credentials: 'omit' });
	});

	it('says nothing where nothing answers, without guess, or at a server’s root', async () => {
		const down = vi.fn<typeof fetch>().mockImplementation(blocked);
		await expect(diagnoseHandshake('wss://chat.test/ws', { fetcher: down, guess: true })).resolves.toBeUndefined();
		expect(down).toHaveBeenCalledTimes(2);
		const unguessed = vi.fn<typeof fetch>().mockImplementationOnce(blocked).mockImplementationOnce(opaque);
		await expect(diagnoseHandshake('wss://chat.test/ws', { fetcher: unguessed })).resolves.toBeUndefined();
		expect(unguessed).toHaveBeenCalledOnce();
		// A bare host reads as the root, likely a website where the server is elsewhere (`/ws`): no guess there.
		const root = vi.fn<typeof fetch>().mockImplementationOnce(blocked).mockImplementationOnce(opaque);
		await expect(diagnoseHandshake('wss://chat.test/', { fetcher: root, guess: true })).resolves.toBeUndefined();
		expect(root).toHaveBeenCalledOnce();
	});

	it('gives up, without guessing, once its time runs out or it is cancelled', async () => {
		vi.useFakeTimers();
		try {
			const hanging = vi.fn<typeof fetch>().mockImplementation((_url, init) => new Promise((_resolve, reject) => {
				init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
			}));
			const timedOut = diagnoseHandshake('wss://chat.test/', { fetcher: hanging, guess: true });
			await vi.advanceTimersByTimeAsync(4_000);
			await expect(timedOut).resolves.toBeUndefined();
			expect(hanging).toHaveBeenCalledOnce();
			const abort = new AbortController();
			const cancelled = diagnoseHandshake('wss://chat.test/', { fetcher: hanging, guess: true, signal: abort.signal });
			abort.abort();
			await expect(cancelled).resolves.toBeUndefined();
		} finally {
			vi.useRealTimers();
		}
	});

	it('names the page’s site by its host', () => {
		vi.stubGlobal('location', { origin: 'https://web.example' });
		try {
			expect(originRefused()).toBe('Connection refused by server: Check if web.example is an allowed origin.');
		} finally {
			vi.unstubAllGlobals();
		}
		expect(originRefused('http://localhost:5173')).toContain('Check if localhost:5173 is');
		expect(originRefused('null')).toContain('Check if this app is');
	});
});
