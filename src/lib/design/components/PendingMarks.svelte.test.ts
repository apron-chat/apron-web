// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import PendingMarks from './PendingMarks.svelte';
import PendingCounts from './PendingCounts.svelte';
import { button, render, unmount } from '$lib/test/dom';

afterEach(() => unmount());

describe('PendingMarks', () => {
	it('is a mark per action, oldest first, each a button named for its action and state, opening its own menu', () => {
		const onopen = vi.fn();
		render(PendingMarks, {
			marks: [{ id: 'a', state: 'waiting', label: 'Reaction: queued' }, { id: 'b', state: 'retrying', label: 'Edit: retrying' }, { id: 'c', state: 'failed', label: 'Delete: failed' }],
			onopen
		});
		const marks = [...document.querySelectorAll<HTMLButtonElement>('.ap-mark')];
		expect(marks.map((mark) => [mark.dataset.state, mark.getAttribute('aria-label'), mark.getAttribute('aria-haspopup')])).toEqual([
			['waiting', 'Reaction: queued', 'dialog'], ['retrying', 'Edit: retrying', 'dialog'], ['failed', 'Delete: failed', 'dialog']
		]);
		button('Edit: retrying').click();
		expect(onopen).toHaveBeenCalledWith('b', marks[1]);
	});

	it('going now, a spinner, sooner while all are going', () => {
		render(PendingMarks, { marks: [{ id: 'a', state: 'sending', label: 'Message: sending' }] });
		expect(button('Message: sending').querySelector('.ap-spinner')).not.toBeNull();
		expect(document.querySelector('.ap-marks')?.classList.contains('ap-marks-going')).toBe(true);
		unmount();
		render(PendingMarks, { marks: [{ id: 'a', state: 'sending', label: 'Message: sending' }, { id: 'b', state: 'waiting', label: 'Edit: queued' }] });
		expect(document.querySelector('.ap-marks')?.classList.contains('ap-marks-going')).toBe(false);
	});
});

describe('PendingCounts', () => {
	it('shows what needs you, taking you to the oldest; nothing at zero', () => {
		const onopen = vi.fn();
		render(PendingCounts, { failed: 3, label: 'general', onopen });
		button('3 couldn’t send in general: show the oldest').click();
		expect(onopen).toHaveBeenCalledOnce();
		unmount();
		render(PendingCounts, { label: 'general' });
		expect(document.querySelector('.ap-pendcounts')).toBeNull();
	});
});
