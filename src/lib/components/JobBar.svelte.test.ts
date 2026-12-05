// @vitest-environment jsdom
import { flushSync } from 'svelte';
import { describe, expect, it } from 'vitest';
import { render } from '$lib/test/dom';
import type { BackfillJob } from '$lib/ui/backfill.svelte';
import JobBar from './JobBar.svelte';

describe('JobBar', () => {
	it('shows older history loading with how far it has got and a Cancel, then why it stopped', () => {
		const calls: string[] = [];
		const props = $state({ job: { state: 'loading', loaded: 1200, estimate: 4000 } as BackfillJob, oncancel: () => calls.push('cancel'), ondismiss: () => calls.push('dismiss'), onretention: () => calls.push('retention') });
		render(JobBar, props);
		flushSync();
		const words = () => document.querySelector('[data-testid="history-job"]')?.textContent?.replace(/\s+/g, ' ').trim();
		expect(words()).toBe(`Loading history from server: ${(1200).toLocaleString()} of ~${(4000).toLocaleString()} messages`);
		[...document.querySelectorAll('button')].find((button) => button.textContent === 'Cancel')!.click();
		props.job = { state: 'retention', loaded: 0, days: 30 };
		flushSync();
		expect(words()).toBe('That’s older than your history retention (30 days), so it isn’t loaded.');
		[...document.querySelectorAll('button')].find((button) => button.textContent === 'Change retention')!.click();
		document.querySelector<HTMLButtonElement>('button[aria-label="Dismiss"]')!.click();
		props.job = { state: 'failed', loaded: 0, error: 'Too many requests' };
		flushSync();
		expect(document.querySelector('[role="alert"]')?.textContent).toContain('Couldn’t load older history: Too many requests');
		expect(calls).toEqual(['cancel', 'retention', 'dismiss']);
	});
});
