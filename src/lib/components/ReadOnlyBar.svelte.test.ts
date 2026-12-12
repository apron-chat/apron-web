// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import * as dom from '$lib/test/dom';
import ReadOnlyBar from './ReadOnlyBar.svelte';

describe('ReadOnlyBar', () => {
	it('says a signed-out session can send nothing, and offers Sign in', () => {
		const onsignin = vi.fn();
		const root = dom.render(ReadOnlyBar, { signedOut: true, onsignin });
		expect(dom.byRole('note', undefined, root).textContent?.trim()).toMatch(/^You’re signed out, so nothing can be sent here\. Sign in to go on\./);
		dom.button('Sign in', root).click();
		expect(onsignin).toHaveBeenCalledOnce();
	});

	it('offers an account that only reads no Sign in', () => {
		const root = dom.render(ReadOnlyBar, { guest: false, canSignIn: true, onsignin: vi.fn() });
		expect(dom.byRole('note', undefined, root).textContent).toContain('this server doesn’t let you post');
		expect(root.querySelector('button')).toBeNull();
	});

	it('offers a guest who only reads Sign in only where this browser has a way in', () => {
		for (const canSignIn of [true, false]) {
			const root = dom.render(ReadOnlyBar, { guest: true, canSignIn, onsignin: vi.fn() });
			expect(dom.byRole('note', undefined, root).textContent?.trim()).toMatch(/^You’re reading as a guest\. Sign in to post\./);
			expect(root.querySelector('button') !== null).toBe(canSignIn);
			dom.unmount();
		}
	});
});
