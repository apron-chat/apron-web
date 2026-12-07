import { DEVICES, expect, test, type Preview } from './fixtures';
import type { MockOptions } from './mock-server';

/**
 * Offline (behavior.md, "**Offline**"): with no network, the page keeps what it has to read and search, says it's offline
 * rather than reconnecting, queues what you send above the composer, and says when it's back. The browser's network
 * is played with Playwright's offline mode; the memory server's sockets, which live in the page, are dropped as the
 * network going would drop them, and the client waits for the network before connecting again.
 */

test.use({ ...DEVICES.desktop, knobs: { capabilities: ['status'] } });

/** The network goes: the browser says it's offline, and the connection drops with it. */
async function goOffline(preview: Preview): Promise<void> {
	await preview.page.context().setOffline(true);
	await preview.page.evaluate(() => {
		const server = (window as unknown as { __apronPreview: { sockets: Set<{ close(): void }> } }).__apronPreview;
		for (const socket of [...server.sockets]) socket.close();
	});
}

function goOnline(preview: Preview): Promise<void> {
	return preview.page.context().setOffline(false);
}

/** The offline banner, once the way back's first quiet moments have passed. */
function banner(preview: Preview) {
	return preview.page.locator('.ap-status-offline').filter({ hasText: 'Offline – Showing local history' });
}

/** The messages the memory server has for a room, newest last, by their text. */
function posted(preview: Preview, roomId: string): Promise<string[]> {
	return preview.page.evaluate((room) => {
		type Server = { messages?: Map<string, { room_id: string; body?: { text?: string } }> | Array<{ room_id: string; body?: { text?: string } }> };
		const server = (window as unknown as { __apronPreview: Server }).__apronPreview;
		const all = server.messages instanceof Map ? [...server.messages.values()] : server.messages ?? [];
		return all.filter((message) => message.room_id === room).map((message) => message.body?.text ?? '');
	}, roomId);
}

/** How many messages this device keeps, for every server and account. */
function keptMessages(preview: Preview): Promise<number> {
	return preview.page.evaluate(async () => {
		let total = 0;
		for (const { name } of await indexedDB.databases()) {
			if (!name?.startsWith('apron-history:')) continue;
			total += await new Promise<number>((resolve) => {
				const request = indexedDB.open(name);
				request.onsuccess = () => {
					const db = request.result;
					if (!db.objectStoreNames.contains('records')) { db.close(); return resolve(0); }
					const all = db.transaction('records').objectStore('records').getAll();
					all.onsuccess = () => { resolve(all.result.filter((row: { kind: string }) => row.kind === 'm').length); db.close(); };
				};
				request.onerror = () => resolve(0);
			});
		}
		return total;
	});
}

test('offline, the page says so, keeps what you can do here, and queues what you send until it is back', async ({ preview, page }) => {
	await preview.open('#room=general');
	await goOffline(preview);
	await expect(banner(preview)).toBeVisible();
	// Nothing to retry: the network isn't there.
	await expect(page.getByRole('button', { name: 'Try Again' })).toHaveCount(0);
	// Centred on the header's bottom edge, and screen readers hear it too.
	const head = (await page.locator('.ap-roomhead').boundingBox())!;
	const pill = (await banner(preview).boundingBox())!;
	expect(Math.abs(pill.y + pill.height / 2 - (head.y + head.height))).toBeLessThan(1);
	await expect(page.getByTestId('connection-status')).toHaveText('Offline – Showing local history');
	// The account bar says it too, the offline symbol in the avatar's place, and stays when the banner is put away.
	await expect(page.locator('.ap-profile-offline .ap-profile-sub')).toHaveText('Offline');
	// The tab's icon greys too, for a tab in the background.
	await expect(page.locator('link[rel="icon"]')).toHaveAttribute('href', /favicon-offline/);
	// The member list shows everyone offline: no one can be seen to be online.
	await expect(page.locator('.ap-memberlist-sectionhead')).toHaveText([/^Offline/]);

	// Reply and React work (what they do is queued); what else asks the server shows, waiting.
	const last = page.getByTestId('message-list').locator('article[data-message-id]').last();
	await last.hover();
	await expect(last.getByRole('button', { name: 'Reply to message' })).toBeVisible();
	await expect(last.getByRole('button', { name: 'React', exact: true })).not.toHaveAttribute('aria-disabled', 'true');
	await expect(last.getByRole('button', { name: 'Start thread' })).toHaveAttribute('aria-disabled', 'true');

	// Sent while offline: queued above the composer, in order, and the composer empties.
	await preview.composer().click();
	await page.keyboard.type('First while away');
	await page.keyboard.press('Enter');
	await page.keyboard.type('Second while away');
	await page.keyboard.press('Enter');
	const queued = page.getByTestId('queued-action');
	await expect(queued).toHaveText(['First while away', 'Second while away']);
	await expect(page.getByTestId('send-queue')).toContainText('2 waiting to send');
	// The room's row counts them.
	await expect(page.getByTestId('room-queued')).toHaveText('2');
	await expect(preview.composer()).toHaveText('');

	// Edit takes one back into the message box; sent again, it goes after the other.
	await queued.first().getByRole('button', { name: 'Edit' }).click();
	await expect(queued).toHaveText(['Second while away']);
	await expect(preview.composer()).toHaveText('First while away');
	await page.keyboard.type(', edited');
	await page.keyboard.press('Enter');
	await expect(queued).toHaveText(['Second while away', 'First while away, edited']);

	// Back: they go in order, the queue goes, and the page says it's back.
	await goOnline(preview);
	await expect(banner(preview)).toHaveCount(0);
	await expect(page.getByTestId('send-queue')).toHaveCount(0);
	await expect(page.getByTestId('room-queued')).toHaveCount(0);
	await expect(page.locator('link[rel="icon"]')).not.toHaveAttribute('href', /favicon-offline/);
	await expect(preview.message('Second while away')).toBeVisible();
	await expect(preview.message('First while away, edited')).toBeVisible();
	const texts = await page.getByTestId('message-list').locator('article[data-message-id]').allTextContents();
	expect(texts.findIndex((text) => text.includes('Second while away'))).toBeLessThan(texts.findIndex((text) => text.includes('First while away, edited')));
	await expect(page.getByTestId('back-online')).toContainText('Back online');
	await expect(page.getByTestId('back-online')).toContainText('2 sent');
	await expect(page.locator('.ap-profile-offline')).toHaveCount(0);
	await expect(page.locator('.ap-memberlist-sectionhead').first()).toHaveText(/^Online/);
});

test('Discard drops a queued message; the banner, put away, stays away until the network goes again', async ({ preview, page }) => {
	await preview.open('#room=general');
	await goOffline(preview);
	await expect(banner(preview)).toBeVisible();
	await page.getByTestId('offline-dismiss').click();
	await expect(banner(preview)).toHaveCount(0);
	await expect(page.getByTestId('connection-status')).toHaveText('Offline – Showing local history');
	await preview.composer().click();
	await page.keyboard.type('Never mind');
	await page.keyboard.press('Enter');
	await page.getByTestId('queued-action').getByRole('button', { name: 'Discard' }).click();
	await expect(page.getByTestId('send-queue')).toHaveCount(0);
	await goOnline(preview);
	await expect(page.getByTestId('back-online')).toBeVisible();
	await expect(preview.message('Never mind')).toHaveCount(0);
	await goOffline(preview);
	await expect(banner(preview)).toBeVisible();
});

test('offline, reactions, edits and deletes are queued too, the timeline unchanged, and go once it is back', async ({ preview, page }) => {
	await preview.open('#room=general');
	// Two of mine, sent while connected: one to edit, one to delete.
	await preview.composer().click();
	await page.keyboard.type('Mine to edit');
	await page.keyboard.press('Enter');
	await page.keyboard.type('Mine to delete');
	await page.keyboard.press('Enter');
	await preview.waitForSent('message', (params) => params.body?.text === 'Mine to delete');
	const toDelete = preview.message('Mine to delete');
	await expect(async () => {
		await toDelete.hover();
		await expect(toDelete.getByRole('button', { name: 'More actions', exact: true })).toBeVisible({ timeout: 1000 });
	}).toPass();
	await goOffline(preview);
	await expect(banner(preview)).toBeVisible();
	const queued = page.getByTestId('queued-action');

	const row = preview.message('Try markdown');
	await row.hover();
	await row.getByRole('group', { name: 'Quick reactions' }).getByRole('button').filter({ hasText: '👍' }).click();
	await expect(queued.and(page.locator('[data-kind="reactions"]'))).toContainText(/React\s*👍\s*Grace Hopper: Try markdown/);

	const mine = preview.message('Mine to edit');
	await mine.hover();
	await mine.getByRole('button', { name: 'Edit message', exact: true }).click();
	await expect(page.getByRole('textbox', { name: 'Edit message', exact: true })).toBeFocused();
	await page.keyboard.type(', edited away');
	await page.keyboard.press('Enter');
	await expect(queued.and(page.locator('[data-kind="edit"]'))).toHaveText(/Edit\s*Mine to edit, edited away/);

	page.once('dialog', (dialog) => void dialog.accept());
	await toDelete.hover();
	await toDelete.getByRole('button', { name: 'More actions', exact: true }).click();
	await page.getByRole('button', { name: 'Delete message', exact: true }).click();
	await expect(queued.and(page.locator('[data-kind="delete"]'))).toContainText('Mine to delete');
	await expect(page.getByTestId('send-queue')).toContainText('3 waiting to send');
	// The timeline shows none of it yet.
	await expect(row.getByTestId('reaction-chip')).toHaveCount(0);
	await expect(preview.message('Mine to edit, edited away')).toHaveCount(0);
	await expect(toDelete).toBeVisible();

	await goOnline(preview);
	await expect(page.getByTestId('send-queue')).toHaveCount(0);
	await expect(row.getByTestId('reaction-chip')).toHaveCount(1);
	await expect(preview.message('Mine to edit, edited away')).toBeVisible();
	await expect(preview.message('Mine to delete')).toHaveCount(0);
	await expect(page.getByTestId('back-online')).toContainText('3 sent');
});

test('a long queue shows its latest two, the rest behind a toggle', async ({ preview, page }) => {
	await preview.open('#room=general');
	await goOffline(preview);
	await expect(banner(preview)).toBeVisible();
	await preview.composer().click();
	for (let n = 1; n <= 5; n++) {
		await page.keyboard.type(`Queued ${n}`);
		await page.keyboard.press('Enter');
	}
	const queued = page.getByTestId('queued-action');
	await expect(queued).toHaveText(['Queued 4', 'Queued 5']);
	const toggle = page.getByTestId('send-queue-toggle');
	await expect(toggle).toHaveText('Show 3 more');
	await toggle.click();
	await expect(queued).toHaveCount(5);
	await expect(toggle).toHaveText('Show less');
	await expect(page.getByTestId('room-queued')).toHaveText('5');
	// Down to two, it puts itself away.
	for (let n = 0; n < 3; n++) await queued.first().getByRole('button', { name: 'Discard' }).click();
	await expect(queued).toHaveText(['Queued 4', 'Queued 5']);
	await expect(toggle).toHaveCount(0);
});

test('offline, search finds what is here, and a thread not opened before says it waits for the network', async ({ preview, page }) => {
	await preview.open('#room=general');
	await goOffline(preview);
	await expect(banner(preview)).toBeVisible();
	await page.keyboard.press('Escape');
	await page.locator('body').press('/');
	const search = page.getByRole('dialog');
	await expect(search).toBeVisible();
	await page.keyboard.type('Welcome');
	await expect(search.getByText(/Welcome to Apron!/).first()).toBeVisible();
	await search.getByRole('button', { name: /close/i }).first().click();
	await expect(search).toHaveCount(0);

	await preview.openThread('thread_cert');
	await expect(page.locator('.ap-empty-offline')).toContainText('Not available offline');
	await goOnline(preview);
	await expect(page.locator('.ap-empty-offline')).toHaveCount(0);
});

test('offline, a reaction queued with the mouse on the messages leaves them where they are, until the mouse leaves', async ({ preview, page }) => {
	await preview.open('#room=general');
	await preview.composer().click();
	for (const text of ['A short one', 'Then another', 'And a third']) {
		await page.keyboard.type(text);
		await page.keyboard.press('Enter');
		await preview.waitForSent('message', (params) => params.body?.text === text);
	}
	await goOffline(preview);
	await expect(banner(preview)).toBeVisible();
	// At the latest, the mouse on a message clear of where the send queue comes up: nothing needs scrolling to reach it.
	const row = preview.message('A short one');
	await expect(row).toBeInViewport({ ratio: 1 });
	const at = (await row.boundingBox())!;
	await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2);
	await row.getByRole('group', { name: 'Quick reactions' }).getByRole('button').filter({ hasText: '👍' }).click();
	await expect(page.getByTestId('send-queue')).toBeVisible();
	// The panel coming up above the composer didn't push it up: a second click lands on the same message.
	await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
	expect((await row.boundingBox())!.y).toBe(at.y);
	// Once the mouse is off the messages, they catch up: the latest shows above the panel again.
	await preview.composer().hover();
	const latest = preview.message('And a third');
	await expect.poll(async () => {
		const queue = (await page.getByTestId('send-queue').boundingBox())!;
		const last = (await latest.boundingBox())!;
		return Math.round(last.y + last.height) <= Math.round(queue.y);
	}).toBe(true);
});

test.describe('on a phone', () => {
	test.use({ ...DEVICES.phone, knobs: { capabilities: ['status'] } });

	test('offline, the pill is a row of its own above the room header, and × puts it away', async ({ preview, page }) => {
		await preview.open('#room=general');
		await goOffline(preview);
		await expect(banner(preview)).toBeVisible();
		const head = (await page.locator('.ap-roomhead').boundingBox())!;
		const pill = (await banner(preview).boundingBox())!;
		expect(pill.y + pill.height).toBeLessThanOrEqual(head.y + 0.5);
		expect(pill.width).toBe(page.viewportSize()!.width);
		await page.getByTestId('offline-dismiss').click();
		await expect(banner(preview)).toHaveCount(0);
		// The header takes the top again.
		await expect.poll(async () => (await page.locator('.ap-roomhead').boundingBox())!.y).toBeLessThan(pill.height);
	});
});

test('offline, a reaction queued in a thread read without joining goes once back, as it would have online', async ({ preview, page }) => {
	await preview.open();
	await preview.openThread('thread_deploy');
	await preview.openRoom('general');
	page.once('dialog', (shown) => void shown.accept());
	const row = page.locator('[data-testid="thread-list"] button[data-thread="thread_deploy"]');
	await row.hover();
	await page.getByRole('button', { name: 'Leave Deploy checklist', exact: true }).click();
	await preview.waitForSent('room_leave', (p) => p.room_id === 'thread_deploy');
	await page.goBack();
	await expect(page.getByTestId('join-room')).toBeVisible();

	await goOffline(preview);
	await expect(banner(preview)).toBeVisible();
	const reply = preview.message('Thread replies are ordinary messages');
	await reply.hover();
	await reply.getByRole('group', { name: 'Quick reactions' }).getByRole('button').filter({ hasText: '👍' }).click();
	await expect(page.getByTestId('queued-action')).toHaveCount(1);

	await goOnline(preview);
	await preview.waitForSent('reactions', (p) => p.emojis?.includes('👍'));
	await expect(page.getByTestId('send-queue')).toHaveCount(0);
	// Read, not joined: going back didn't join it.
	expect((await preview.sent('room_join')).filter((p) => p.room_id === 'thread_deploy')).toEqual([]);
});

test('offline, an empty thread opened before says it is empty, not that it waits for the network', async ({ preview, page }) => {
	await preview.open();
	await page.getByRole('button', { name: 'New thread in general', exact: true }).click();
	const dialog = page.getByRole('dialog');
	await dialog.getByRole('textbox', { name: 'Thread title', exact: true }).fill('Just me');
	await dialog.getByRole('button', { name: 'Start thread', exact: true }).click();
	await expect(preview.heading()).toHaveText('general › Just me');
	await expect(page.getByText('No replies yet')).toBeVisible();
	await goOffline(preview);
	await expect(banner(preview)).toBeVisible();
	await expect(page.getByText('No replies yet')).toBeVisible();
	await expect(page.locator('.ap-empty-offline')).toHaveCount(0);
});

test('a way back that takes a while, the browser still online, shows what this device kept rather than loading', async ({ preview, page }) => {
	// A bad connection: the browser says it's online, but the server can't be reached, so it's reconnecting, not offline.
	let unreachable = false;
	const from = { user_id: 'bob', name: 'Bob' };
	const history = Array.from({ length: 5 }, (_, n) => ({ message_id: String(10 + n), log_id: String(10 + n), room_id: 'general', from, body: { text: `Kept message ${n}` } }));
	const options: MockOptions = { token: 'account-token', you: { user_id: 'grace', name: 'Grace' }, history, unreachable: () => unreachable };
	await preview.openRoot(options);
	await expect(preview.message('Kept message 4')).toBeVisible();
	// Written to this device, which it does a moment after.
	await expect.poll(() => keptMessages(preview), { timeout: 10_000 }).toBe(5);

	// Reloaded with no way through: the room shows its history as this device kept it, not placeholders that never fill.
	unreachable = true;
	await page.reload();
	await expect(page.getByTestId('connection-status')).toHaveText(/Reconnect/);
	await expect(preview.message('Kept message 4')).toBeVisible();
	await expect(preview.message('Kept message 0')).toBeVisible();
	await expect(page.getByText('Loading messages…')).toHaveCount(0);
	// Not offline: the account bar says it's reconnecting, and nothing says offline.
	await expect(banner(preview)).toHaveCount(0);

	// Through again: the live room replaces it.
	unreachable = false;
	await expect(page.getByTestId('connection-status')).toHaveText('Connected', { timeout: 30_000 });
	await expect(preview.message('Kept message 4')).toBeVisible();
});

test('a reload whose connection opens and then hears nothing shows what this device kept at once, not after the wait', async ({ preview, page }) => {
	// Still connecting, not yet reconnecting: what this device kept shows all the same, while it waits.
	let silent = false;
	const from = { user_id: 'bob', name: 'Bob' };
	const history = Array.from({ length: 5 }, (_, n) => ({ message_id: String(10 + n), log_id: String(10 + n), room_id: 'general', from, body: { text: `Kept message ${n}` } }));
	const options: MockOptions = { token: 'account-token', you: { user_id: 'grace', name: 'Grace' }, history, silent: () => silent };
	await preview.openRoot(options);
	await expect(preview.message('Kept message 4')).toBeVisible();
	await expect.poll(() => keptMessages(preview), { timeout: 10_000 }).toBe(5);

	silent = true;
	await page.reload();
	// Well before the connection would be given up on (10 s).
	await expect(preview.message('Kept message 0')).toBeVisible({ timeout: 3_000 });
	await expect(preview.message('Kept message 4')).toBeVisible();
	await expect(page.getByText('Loading messages…')).toHaveCount(0);
	await expect(page.getByTestId('connection-status')).not.toHaveText('Connected');
});

test('offline, what needs the server there and then says so at once rather than hanging: leaving, creating a room', async ({ preview, page }) => {
	await preview.open('#room=general');
	await goOffline(preview);
	await expect(banner(preview)).toBeVisible();
	// Leave says when it can be, without asking first or waiting for a request to give up.
	let asked = false;
	page.on('dialog', (shown) => { asked = true; void shown.dismiss(); });
	await page.getByTestId('room-list').getByRole('button', { name: 'Expired cert on the runner', exact: true }).hover();
	await page.getByRole('button', { name: 'Leave Expired cert on the runner', exact: true }).click();
	await expect(page.getByText('Leave once you’re back online')).toBeVisible();
	expect(asked).toBe(false);
	// Create room opens, and says why it won't create yet.
	await page.getByRole('button', { name: 'Create room', exact: true }).click();
	const dialog = page.getByRole('dialog');
	await expect(dialog.getByText('Create rooms once you’re back online')).toBeVisible();
	await expect(dialog.getByRole('button', { name: 'Create room', exact: true })).toBeDisabled();
	await page.keyboard.press('Escape');
	// Back: it can.
	await goOnline(preview);
	await expect(banner(preview)).toHaveCount(0);
	await page.getByRole('button', { name: 'Create room', exact: true }).click();
	await expect(dialog.getByRole('button', { name: 'Create room', exact: true })).toBeEnabled();
});
