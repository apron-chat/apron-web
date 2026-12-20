import type { Page } from '@playwright/test';
import { DEVICES, expect, test } from './fixtures';

/**
 * Search local history (`SearchDialog`): `/`, Ctrl+Alt+/ (⌘⌥/) or the room header's ⋯ menu, text, and `user:` and `room:`
 * filters; and its rooms and threads, the other mode, Ctrl/⌘K. On `/__preview`, which keeps nothing on the device, it searches what the page holds; history.spec.ts
 * searches what a reload kept.
 */

test.use(DEVICES.desktop);

/** The button beside its title, how far back history is kept, opens Preferences at History, where that is chosen. */
async function historyLink(page: Page): Promise<void> {
	await page.getByTestId('room-actions').first().click();
	await page.getByTestId('search-history').click();
	const search = page.getByRole('dialog', { name: 'Search Local History' });
	await search.getByRole('button', { name: '30 Days of history kept, in Preferences' }).click();
	await expect(search).toHaveCount(0);
	const preferences = page.getByRole('dialog', { name: 'Preferences' });
	await expect(preferences).toBeVisible();
	await expect(preferences.getByTestId('history-retention')).toBeVisible();
}

test('suggests people and rooms, narrows, opens results, stays out of other dialogs, searches rooms and threads with Ctrl/⌘K, and loads more from the server', async ({ preview, page }) => {
	// Several cases in one page, each from a fresh start: longer than one case is given.
	test.slow();
	await test.step('suggests people for user: and rooms for room:, narrows by room and by person, and opens a result in its room', async () => {
		await preview.open();

		await test.step('suggests people for user: and rooms for room:, as the composer does for @ and #', async () => {
			await page.keyboard.press('ControlOrMeta+Alt+/');
			const search = page.getByRole('dialog', { name: 'Search Local History' });
			const field = search.getByRole('combobox');
			const suggestions = search.getByTestId('search-suggestions');

			await field.fill('thread user:@li');
			await expect(suggestions.getByRole('option')).toHaveCount(1);
			await expect(suggestions).toContainText('Linus');
			await expect(field).toHaveAttribute('aria-controls', (await suggestions.getAttribute('id'))!);
			await field.press('Enter');
			await expect(field).toHaveValue('thread user:@linus ');
			await expect(suggestions).toHaveCount(0);
			await expect(search.getByTestId('search-results').getByRole('option')).toHaveCount(2);

			await field.pressSequentially('room:eng');
			await expect(suggestions).toContainText('engineering');
			await field.press('Tab');
			await expect(field).toHaveValue('thread user:@linus room:#engineering ');
			await expect(search.getByTestId('search-results').getByRole('option')).toHaveCount(1);

			// Escape puts the suggestions away first; then, as in any search field, it clears it, and then closes.
			await field.pressSequentially('room:');
			await expect(suggestions).toBeVisible();
			await field.press('Escape');
			await expect(suggestions).toHaveCount(0);
			await expect(field).toHaveValue('thread user:@linus room:#engineering room:');
			await field.press('Escape');
			await expect(field).toHaveValue('');
			await expect(search).toBeVisible();
			await field.press('Escape');
			await expect(search).toHaveCount(0);
		});

		await test.step('narrows by room and by person, and opens a result in its room', async () => {
			await page.getByTestId('room-actions').click();
			await page.getByTestId('search-history').click();
			const search = page.getByRole('dialog', { name: 'Search Local History' });
			await expect(search).toContainText('Messages loaded on this page.');
			const field = search.getByRole('combobox');
			const results = search.getByTestId('search-results').getByRole('option');

			// Opened from a room, it starts narrowed to that room, the caret after it.
			await expect(field).toHaveValue('room:#general ');
			await field.pressSequentially('thread');
			await expect(field).toHaveValue('room:#general thread');
			await expect(results).toHaveCount(3);
			await expect(results.locator('.ap-search-room')).toHaveText(['general', 'general', 'general']);

			await field.fill('thread');
			await expect(results).toHaveCount(4);
			await field.fill('thread user:@linus');
			await expect(results).toHaveCount(2);
			await expect(results.locator('.ap-search-who')).toHaveText(['Linus', 'Linus']);
			await field.fill('room:#engineering thread');
			await expect(results).toHaveCount(1);
			await expect(results.first()).toContainText('engineering');

			await results.first().click();
			await expect(search).toHaveCount(0);
			await expect(page.getByRole('heading', { level: 1 })).toHaveText('engineering');
			await expect(page.locator('article[data-message-id]', { hasText: 'Engineering room preview' })).toBeInViewport();
		});
	});

	await test.step('/, Ctrl+Alt+/ and Ctrl/⌘K open no search over another dialog, the history kept opens its preferences, and opened from a thread, search starts narrowed to it', async () => {
		await preview.fresh();

		await test.step('/, Ctrl+Alt+/ and Ctrl/⌘K open no search over another dialog', async () => {
			await page.getByRole('button', { name: /^Open preferences/ }).click();
			await expect(page.getByRole('dialog', { name: 'Preferences' })).toBeVisible();
			await page.keyboard.press('ControlOrMeta+Alt+/');
			await expect(page.getByRole('dialog', { name: 'Search Local History' })).toHaveCount(0);
			await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
			await page.keyboard.press('/');
			await expect(page.getByRole('dialog', { name: 'Search Local History' })).toHaveCount(0);
			await page.keyboard.press('ControlOrMeta+k');
			await expect(page.getByRole('dialog', { name: 'Search Local History' })).toHaveCount(0);
			await page.keyboard.press('Escape');
			await expect(page.getByRole('dialog', { name: 'Preferences' })).toHaveCount(0);
			await page.keyboard.press('ControlOrMeta+Alt+/');
			await expect(page.getByRole('dialog', { name: 'Search Local History' })).toBeVisible();
		});

		await test.step('/ outside a field opens it, and is typed in one', async () => {
			const search = page.getByRole('dialog', { name: 'Search Local History' });
			await search.getByRole('combobox').press('Escape');
			await search.getByRole('combobox').press('Escape');
			await expect(search).toHaveCount(0);
			await preview.composer().click();
			await page.keyboard.press('/');
			await expect(preview.composer()).toHaveText('/');
			await expect(search).toHaveCount(0);
			await page.keyboard.press('Backspace');
			await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
			await page.keyboard.press('/');
			await expect(search).toBeVisible();
		});

		await test.step('the history kept, beside the title, opens the history preferences', async () => {
			// The search just opened, closed: Escape clears the field, then closes it.
			const search = page.getByRole('dialog', { name: 'Search Local History' });
			await search.getByRole('combobox').press('Escape');
			await search.getByRole('combobox').press('Escape');
			await expect(search).toHaveCount(0);
			await historyLink(page);
		});

		await test.step('opened from a thread, it starts narrowed to that thread', async () => {
			await page.keyboard.press('Escape');
			await expect(page.getByRole('dialog', { name: 'Preferences' })).toHaveCount(0);
			await preview.openThread('thread_deploy');
			await page.keyboard.press('ControlOrMeta+Alt+/');
			await expect(page.getByRole('dialog', { name: 'Search Local History' }).getByRole('combobox')).toHaveValue('room:#thread_deploy ');
		});
	});

	await test.step('Ctrl/⌘K searches rooms and threads: joined ones first, → into a room\'s threads, listed from the server, one not joined opens to read, and Ctrl+Alt+/ searches messages from there', async () => {
		await preview.fresh();
		await page.keyboard.press('ControlOrMeta+k');
		const search = page.getByRole('dialog', { name: 'Search Local History' });
		const field = search.getByRole('combobox');
		const results = search.getByTestId('search-results').getByRole('option');

		await test.step('with nothing typed it lists what you know of, joined first; typing narrows it, in any case', async () => {
			await expect(search.getByRole('button', { name: 'Rooms and threads' })).toHaveAttribute('aria-pressed', 'true');
			await expect(results.first()).toBeVisible();
			await expect(search.locator('.ap-search-group')).toHaveText([/^Joined\d+$/, /^Not joined\d+$/]);
			await field.fill('OFF');
			await expect(results).toHaveCount(1);
			await expect(results.first()).toContainText('Offsite planning');
			await expect(results.first()).toContainText('in general');
			await expect(search.locator('.ap-search-group')).toHaveText(['Not joined1']);
			await expect(results.first().locator('mark')).toHaveText('Off');
		});

		await test.step('→ on a room searches its threads, and Backspace takes that away again', async () => {
			await field.fill('gen');
			await expect(results.first()).toContainText('general');
			await field.press('ArrowRight');
			await expect(field).toHaveValue('room:#general ');
			await expect(results).toHaveText([/Expired cert on the runner/, /Deploy checklist/, /On-call rotation/, /Logo feedback/, /Offsite planning/]);
			await expect(search.locator('.ap-search-group')).toHaveText(['Joined2', 'Not joined3']);
			// Its threads you haven't joined are listed from the server, as the rooms list lists the open room's.
			await expect(search.locator('.ap-search-foot')).toHaveText('Threads you haven’t joined: the 3 the server lists, its most recently active.');
			await field.press('Backspace');
			await expect(field).toHaveValue('');
		});

		await test.step('Ctrl+Alt+/ (⌘⌥/) switches to messages, keeping what is typed, and Ctrl/⌘K back', async () => {
			await field.fill('deploy');
			await field.press('ControlOrMeta+Alt+/');
			await expect(search.getByRole('button', { name: 'Messages' })).toHaveAttribute('aria-pressed', 'true');
			await expect(search.getByRole('combobox')).toHaveValue('deploy');
			await expect(search.locator('.ap-search-row').first()).toBeVisible();
			await search.getByRole('combobox').press('ControlOrMeta+k');
			await expect(search.getByRole('button', { name: 'Rooms and threads' })).toHaveAttribute('aria-pressed', 'true');
			// From the switch itself, and while room: suggestions show, too.
			await search.getByRole('button', { name: 'Messages' }).focus();
			await page.keyboard.press('ControlOrMeta+Alt+/');
			await expect(search.getByRole('button', { name: 'Messages' })).toHaveAttribute('aria-pressed', 'true');
			await page.keyboard.press('ControlOrMeta+k');
			await field.fill('room:');
			await expect(search.getByTestId('search-suggestions')).toBeVisible();
			await expect(search.getByTestId('search-suggestions')).not.toContainText('Deploy checklist');
			await field.press('ControlOrMeta+Alt+/');
			await expect(search.getByRole('button', { name: 'Messages' })).toHaveAttribute('aria-pressed', 'true');
			await search.getByRole('combobox').press('ControlOrMeta+k');
			await expect(search.getByRole('button', { name: 'Rooms and threads' })).toHaveAttribute('aria-pressed', 'true');
		});

		await test.step('/ is typed in the field, and Ctrl/⌘F is left to the browser’s find', async () => {
			await field.fill('');
			await field.press('/');
			await expect(field).toHaveValue('/');
			await expect(search.getByRole('button', { name: 'Rooms and threads' })).toHaveAttribute('aria-pressed', 'true');
			// Read after every other listener: none took the key from the browser.
			await page.evaluate(() => window.addEventListener('keydown', (event) => event.key === 'f' && ((window as unknown as { prevented?: boolean }).prevented = event.defaultPrevented)));
			await field.press('ControlOrMeta+f');
			expect(await page.evaluate(() => (window as unknown as { prevented?: boolean }).prevented)).toBe(false);
			await expect(search.getByRole('button', { name: 'Rooms and threads' })).toHaveAttribute('aria-pressed', 'true');
		});

		await test.step('a thread not joined opens to read, under its room, with Join in its header', async () => {
			await field.fill('logo');
			await field.press('Enter');
			await expect(search).toHaveCount(0);
			await expect(page).toHaveURL(/#room=general&thread=thread_logo/);
			await expect(page.getByRole('button', { name: 'Join thread' })).toBeVisible();
		});
	});

	await test.step('with more history than the first page, Load More from Server pages older messages into the rooms searched, and searches them too', async () => {
		await preview.fresh('', { filler: { general: 120 } });
		await page.keyboard.press('ControlOrMeta+Alt+/');
		const search = page.getByRole('dialog', { name: 'Search Local History' });
		const field = search.getByRole('combobox');
		const results = search.getByTestId('search-results').getByRole('option');
		await field.fill('room:#general Message 1');
		// It opens on the room alone (`room:#general `), whose newest, Message 120, comes first too: the oldest of the
		// first page's matches, last, is what says these are the words' results and not the room's.
		await expect(results.first()).toContainText('Message 120 of 120');
		await expect(results.last()).toContainText('Message 100 of 120');
		const before = await results.count();
		await expect(search.locator('.ap-search-foot')).toContainText('Older messages in general are on the server.');
		// Each press pages back once in each room searched, until the server has nothing older.
		const load = search.getByRole('button', { name: 'Load More from Server' });
		for (let press = 0; press < 5 && await load.isVisible(); press++) {
			await load.click();
			await expect(search.locator('.ap-search-foot [aria-busy="true"]')).toHaveCount(0);
		}
		await expect(search.locator('.ap-search-foot')).toContainText('Everything the server has in general is loaded, and searched.');
		await expect(search.getByRole('button', { name: 'Load More from Server' })).toHaveCount(0);
		// "Message 1", 10 to 19, and 100 to 120 of 120.
		await expect(results).toHaveCount(32);
		expect(before).toBeLessThan(32);
	});
});


test.describe('on a phone', () => {
	test.use(DEVICES.phone);

	test('the title links to the history preferences, from a room', async ({ preview, page }) => {
		await preview.open();
		await historyLink(page);
	});
});
