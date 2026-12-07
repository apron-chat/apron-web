// @vitest-environment jsdom
import { flushSync } from 'svelte';
import { describe, expect, it, vi } from 'vitest';
import SelectionBar from './SelectionBar.svelte';
import * as dom from '$lib/test/dom';

function render(props: Record<string, unknown>) {
	dom.render(SelectionBar, { count: 2, ...props });
}

const buttons = () => [...document.querySelectorAll('button')].map((button) => button.textContent);

describe('SelectionBar', () => {
	it('offers Move to…, which opens the caller’s picker, and New thread and Select between only when you can use them', () => {
		const onmove = vi.fn();
		render({ onmove });
		expect(buttons()).toEqual(['Cancel', 'Move to…']);
		const move = dom.button('Move to…');
		expect(move.getAttribute('aria-haspopup')).toBe('dialog');
		move.click();
		flushSync();
		expect(onmove).toHaveBeenCalledExactlyOnceWith();
		dom.unmount();
		render({ onnewthread: vi.fn(), onselectrange: vi.fn(), testid: 'bar' });
		expect(buttons()).toEqual(['Select between', 'Cancel', 'New thread']);
		dom.unmount();
		render({ count: 0, onmove });
		expect(dom.button('Move to…').disabled).toBe(true);
	});

	it('offers Copy to clipboard, and says Copied only once the copy worked', async () => {
		const oncopy = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
		render({ oncopy });
		expect(buttons()).toEqual(['Cancel', 'Copy to clipboard']);
		const copy = () => [...document.querySelectorAll('button')].find((button) => button.textContent !== 'Cancel') as HTMLButtonElement;
		copy().click();
		await vi.waitFor(() => expect(oncopy).toHaveBeenCalledTimes(1));
		flushSync();
		expect(buttons()).toEqual(['Cancel', 'Copy to clipboard']);
		copy().click();
		await vi.waitFor(() => expect(buttons()).toEqual(['Cancel', 'Copied']));
	});

	it('says how many messages the server refused to move', () => {
		render({ denied: { failed: 1, total: 3 } });
		expect(document.querySelector('[role=alert]')?.textContent).toBe('1 of 3 couldn’t be moved');
	});
});
