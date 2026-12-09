// @vitest-environment jsdom
import { flushSync } from 'svelte';
import { afterEach, describe, expect, it } from 'vitest';
import { deploy, resetAppPage } from '$lib/test/app-page.svelte';
import { render } from '$lib/test/dom';
import UpdateNotice from './UpdateNotice.svelte';

afterEach(resetAppPage);

const shown = () => document.body.textContent?.includes('Apron has been updated') ?? false;
const settle = async () => {
	for (let turn = 0; turn < 5; turn += 1) await Promise.resolve();
	flushSync();
};

describe('UpdateNotice', () => {
	it('offers a reload for a chunk that failed to load only once a newer deploy is found, not for a dropped connection', async () => {
		render(UpdateNotice);
		// Offline, or a server hiccup: the same deploy is still out.
		window.dispatchEvent(new Event('vite:preloadError'));
		await settle();
		expect(deploy.checks).toBe(1);
		expect(shown()).toBe(false);
		// A deploy removed the chunk.
		deploy.newer = true;
		window.dispatchEvent(new Event('vite:preloadError'));
		await settle();
		expect(shown()).toBe(true);
	});
});
