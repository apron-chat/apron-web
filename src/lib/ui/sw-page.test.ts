import { afterEach, describe, expect, it, vi } from 'vitest';
import { pageWithin } from './sw-page';

const page = (body: string) => new Response(body);

describe('pageWithin', () => {
	afterEach(() => vi.useRealTimers());

	it('answers with the network’s page when it comes in time', async () => {
		const cached = vi.fn(async () => page('cached'));
		expect(await (await pageWithin(Promise.resolve(page('network')), cached, 1_000)).text()).toBe('network');
		expect(cached).not.toHaveBeenCalled();
	});

	it('answers with the cached page when the network fails', async () => {
		expect(await (await pageWithin(Promise.reject(new TypeError('offline')), async () => page('cached'), 1_000)).text()).toBe('cached');
	});

	it('answers with the cached page when the network takes too long, a bad connection', async () => {
		vi.useFakeTimers();
		const answer = pageWithin(new Promise<Response>(() => undefined), async () => page('cached'), 1_000);
		await vi.advanceTimersByTimeAsync(1_000);
		expect(await (await answer).text()).toBe('cached');
	});

	it('waits for the network after all with nothing cached, and errors only if it fails', async () => {
		vi.useFakeTimers();
		let arrive!: (response: Response) => void;
		const answer = pageWithin(new Promise<Response>((resolve) => (arrive = resolve)), async () => undefined, 1_000);
		await vi.advanceTimersByTimeAsync(5_000);
		arrive(page('network'));
		expect(await (await answer).text()).toBe('network');
		const failed = await pageWithin(Promise.reject(new TypeError('offline')), async () => undefined, 1_000);
		expect(failed.type).toBe('error');
	});
});
