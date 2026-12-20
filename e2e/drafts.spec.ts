import { DEVICES, expect, test } from './fixtures';
import type { MockOptions } from './mock-server';

/**
 * Unsent drafts kept on this device (`DraftKeeper`): the app's own route, whose storage is real, against the scripted
 * server. A reload, as of a crashed or closed tab, brings each room's draft back, and one emptied stays empty.
 * Sending one, which the scripted server doesn't take, empties it as clearing does (`pane-drafts.svelte.test.ts`).
 */
test.use({ ...DEVICES.desktop, serviceWorkers: 'allow' });

test('a draft, and an edit of a room’s title and description, outlast a reload', async ({ preview, page }) => {
	await test.step('a draft outlasts a reload, until it is emptied', async () => {
		await preview.openRoot();
		await preview.composer().click();
		await page.keyboard.type('Half a thought');
		await page.keyboard.press('Shift+Enter');
		await page.keyboard.type('and its second line');
		await page.reload();
		await expect(page.getByTestId('connection-status')).toHaveText('Connected');
		await expect(preview.composer()).toContainText('Half a thought');
		await expect(preview.composer()).toContainText('and its second line');

		await preview.composer().click();
		await page.keyboard.press('ControlOrMeta+A');
		await page.keyboard.press('Backspace');
		await expect(preview.composer()).toHaveText('');
		await page.reload();
		await expect(page.getByTestId('connection-status')).toHaveText('Connected');
		await expect(preview.composer()).toHaveText('');
		expect(await page.evaluate(() => Object.keys(localStorage).filter((item) => item.startsWith('apron.draft:')))).toEqual([]);
	});

	await test.step('an edit of a room’s title and description outlasts a reload as a draft, and Cancel asks before discarding it', async () => {
		await preview.forget();
		await preview.openRoot();
		await page.getByTestId('room-actions').click();
		await page.getByTestId('edit-room').click();
		const sheet = page.getByTestId('description-sheet');
		const title = page.getByRole('textbox', { name: 'Room title', exact: true });
		await expect(title).toHaveValue('General');
		// The description has the keyboard as the editor opens.
		await expect(page.getByTestId('description-input')).toBeFocused();
		await page.keyboard.type('Where we say hello');
		await title.fill('General chat');
		await expect(page.locator('.ap-roomhead-draft')).toHaveText('Unsaved draft');

		await page.reload();
		await expect(page.getByTestId('connection-status')).toHaveText('Connected');
		await expect(sheet).toHaveCount(0);
		// No description to show its draft beside: Description says so, and takes it up.
		const description = page.getByTestId('show-description');
		await expect(description).toHaveAccessibleName('Show the room description, unsaved draft');
		await description.click();
		await expect(title).toHaveValue('General chat');
		await expect(page.getByTestId('description-input')).toHaveText('Where we say hello');
		await expect(page.locator('.ap-roomhead-draft')).toHaveText('Unsaved draft');

		await test.step('Cancel asks first: kept on No, gone on Yes', async () => {
			page.once('dialog', (dialog) => dialog.dismiss());
			await page.getByRole('button', { name: 'Cancel', exact: true }).click();
			await expect(title).toHaveValue('General chat');
			page.once('dialog', (dialog) => dialog.accept());
			await page.getByRole('button', { name: 'Cancel', exact: true }).click();
			await expect(sheet).toHaveCount(0);
			await expect(page.getByTestId('show-description')).toHaveCount(0);
		});
		await expect.poll(() => page.evaluate(() => Object.keys(localStorage).filter((item) => item.startsWith('apron.draft:')))).toEqual([]);
	});
});

test('what is queued offline outlasts a reload, and goes once connected, signed in with no network too', async ({ preview, page }) => {
	// Several cases in one page, each from a fresh start: longer than one case is given.
	test.slow();
	await test.step('what is queued offline outlasts a reload, and goes once connected', async () => {
		// The rooms' listing held after the drop, so nothing goes before the reload; the reloaded page's is answered.
		let holding = false;
		const held: (() => void)[] = [];
		const options: MockOptions = { takeMessages: true, sent: [], holdRoomList: (send) => void (holding ? held.push(send) : send()) };
		await preview.openRoot(options);
		holding = true;
		await page.context().setOffline(true);
		options.drop!();
		await expect(page.getByTestId('connection-status')).toHaveText('Offline – Showing local history');
		await preview.composer().click();
		await page.keyboard.type('Written offline');
		await page.keyboard.press('Enter');
		await expect(page.getByTestId('message-list').locator('article.ap-msg-unconfirmed:not([data-message-id])')).toContainText('Written offline');
		// Kept with the room's draft on this device.
		const kept = () => page.evaluate(() => Object.entries(localStorage).filter(([key]) => key.startsWith('apron.draft:')).flatMap(([, value]) => (JSON.parse(value) as { queued?: { text?: string }[] }).queued ?? []).map((action) => action.text));
		await expect.poll(kept).toEqual(['Written offline']);
		const queuedId = await page.evaluate(() => Object.entries(localStorage).filter(([key]) => key.startsWith('apron.draft:')).flatMap(([, value]) => (JSON.parse(value) as { queued?: { id: string }[] }).queued ?? [])[0]?.id);

		await page.context().setOffline(false);
		const messages = () => options.sent!.filter((frame) => frame.method === 'message').map((frame) => [frame.id, frame.params?.body?.text]);
		// Listed again only once the reload has replaced the page: the page before it, back online first, would otherwise send
		// it too, as the same request. `domcontentloaded` comes only with a new document, where `framenavigated` would come
		// too with the page changing its own address in place. Lists asked for before then are answered then: the old page's
		// went with its connection, and a reloaded page quick to ask isn't left waiting.
		let sentBeforeReload: unknown[] | undefined;
		page.once('domcontentloaded', () => {
			sentBeforeReload = messages();
			holding = false;
			for (const send of held.splice(0)) send();
		});
		await page.reload();
		await expect(page.getByTestId('connection-status')).toHaveText('Connected');
		// Sent once, after the reload, as the request it was queued as; then it's off the queue, and off the device.
		await expect.poll(messages).toEqual([[queuedId, 'Written offline']]);
		expect(sentBeforeReload).toEqual([]);
		// This server never sends the message back: it shows after the timeline until the page stops waiting for it.
		await expect(page.getByTestId('message-list').locator('article.ap-msg-unconfirmed:not([data-message-id])')).toHaveCount(0, { timeout: 15_000 });
		await expect.poll(kept).toEqual([]);
		// And still once: the reloaded page sent it no second time while it waited.
		expect(messages()).toEqual([[queuedId, 'Written offline']]);
	});

	await test.step('signed in, what is queued offline outlasts a reload with no network, shown as it was, and goes once back', async () => {
		await preview.forget();
		const options: MockOptions = { takeMessages: true, sent: [], token: 'account-token', you: { user_id: 'grace', name: 'Grace' } };
		await preview.openRoot(options);
		// The app's files cached by its service worker, which opens it with no network.
		await preview.cachedForOffline();
		await page.context().setOffline(true);
		options.drop!();
		await expect(page.getByTestId('connection-status')).toHaveText('Offline – Showing local history');
		await preview.composer().click();
		await page.keyboard.type('Written offline');
		await page.keyboard.press('Enter');
		await expect(page.getByTestId('message-list').locator('article.ap-msg-unconfirmed:not([data-message-id])')).toContainText('Written offline');
		const kept = () => page.evaluate(() => Object.entries(localStorage).filter(([key]) => key.startsWith('apron.draft:')).flatMap(([, value]) => (JSON.parse(value) as { queued?: { text?: string }[] }).queued ?? []).map((action) => action.text));
		await expect.poll(kept).toEqual(['Written offline']);

		// Opened again with no network, as the account kept on this device: its rooms, and the queue, as they were.
		await page.reload();
		await expect(page.getByTestId('connection-status')).toHaveText('Offline – Showing local history');
		await expect(page.getByTestId('message-list').locator('article.ap-msg-unconfirmed:not([data-message-id])')).toContainText('Written offline');
		await expect(page.getByTestId('message-list').locator('article.ap-msg-unconfirmed:not([data-message-id])').getByTestId('pending-mark')).toHaveAttribute('data-state', 'waiting');

		await page.context().setOffline(false);
		await expect.poll(() => options.sent!.filter((frame) => frame.method === 'message').map((frame) => frame.params?.body?.text)).toEqual(['Written offline']);
		// This server never sends the message back: it shows after the timeline until the page stops waiting for it.
		await expect(page.getByTestId('message-list').locator('article.ap-msg-unconfirmed:not([data-message-id])')).toHaveCount(0, { timeout: 15_000 });
	});
});
