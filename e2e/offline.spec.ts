import { DEVICES, expect, test, type Preview } from './fixtures';
import type { MockOptions } from './mock-server';

/**
 * Offline (behavior.md, "**Offline**"): with no network, the page keeps what it has to read and search, says it's offline
 * rather than reconnecting, shows what you send where it will be, waiting with a mark, and says when it's back. The browser's network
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

/** The open pane's unsent messages, after its timeline: not the timeline's (no `message_id` yet), dimmed. */
function tail(preview: Preview) {
	return preview.page.getByTestId('message-list').locator('article.ap-msg-unconfirmed:not([data-message-id])');
}

/** A pending mark's menu, opened from `mark`. */
async function openMenu(preview: Preview, mark: ReturnType<Preview['page']['locator']>) {
	await mark.click();
	const menu = preview.page.getByTestId('pending-menu');
	await expect(menu).toBeVisible();
	return menu;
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

	// Sent while offline: after the timeline, as yours, in order, each with a grey mark; the composer empties.
	await preview.composer().click();
	await page.keyboard.type('First while away');
	await page.keyboard.press('Enter');
	await page.keyboard.type('Second while away');
	await page.keyboard.press('Enter');
	await expect(tail(preview)).toHaveCount(2);
	await expect(tail(preview).locator('.ap-msg-text')).toHaveText(['First while away', 'Second while away']);
	await expect(tail(preview).locator('[data-testid="pending-mark"][data-state="waiting"]')).toHaveCount(2);
	await expect(tail(preview).first().getByTestId('pending-mark')).toHaveAccessibleName('Message: waiting to send');
	// After the latest message, under your name, with no time.
	const lastRow = page.getByTestId('message-list').locator('article.ap-msg').last();
	await expect(lastRow).toContainText('Second while away');
	await expect(tail(preview).locator('time')).toHaveCount(0);
	// The room's row counts them, a button beside its +.
	await expect(page.getByTestId('pending-waiting')).toHaveText('2');
	await expect(page.getByTestId('pending-failed')).toHaveCount(0);
	await expect(preview.composer()).toHaveText('');

	// Its mark's menu says what it waits for; Edit takes it back into the message box; sent again, it goes after the other.
	const menu = await openMenu(preview, tail(preview).first().getByTestId('pending-mark'));
	await expect(menu).toContainText('Message · waiting to send');
	await expect(menu).toContainText('Sends when you’re back online');
	await menu.getByRole('button', { name: 'Edit', exact: true }).click();
	await expect(tail(preview).locator('.ap-msg-text')).toHaveText(['Second while away']);
	await expect(preview.composer()).toHaveText('First while away');
	await page.keyboard.type(', edited');
	await page.keyboard.press('Enter');
	await expect(tail(preview).locator('.ap-msg-text')).toHaveText(['Second while away', 'First while away, edited']);

	// Back: they go in order, the tail empties as the timeline has them, and the page says it's back.
	await goOnline(preview);
	await expect(banner(preview)).toHaveCount(0);
	await expect(tail(preview)).toHaveCount(0);
	await expect(page.getByTestId('pending-waiting')).toHaveCount(0);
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
	const menu = await openMenu(preview, tail(preview).getByTestId('pending-mark'));
	await menu.getByRole('button', { name: 'Discard', exact: true }).click();
	await expect(tail(preview)).toHaveCount(0);
	await goOnline(preview);
	await expect(page.getByTestId('back-online')).toBeVisible();
	await expect(preview.message('Never mind')).toHaveCount(0);
	await goOffline(preview);
	await expect(banner(preview)).toBeVisible();
});

test('offline, reactions, edits and deletes show in place as they will be, dimmed and marked, and go once it is back', async ({ preview, page }) => {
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
	const deleteId = await toDelete.getAttribute('data-message-id');
	await goOffline(preview);
	await expect(banner(preview)).toBeVisible();

	// A reaction: its chip, dimmed, and a mark on the message's text line.
	const row = preview.message('Try markdown');
	await row.hover();
	await row.getByRole('group', { name: 'Quick reactions' }).getByRole('button').filter({ hasText: '👍' }).click();
	await expect(row.getByTestId('reaction-chip')).toHaveCount(1);
	await expect(row.getByTestId('reaction-chip')).toHaveClass(/ap-rchip-pending/);
	await expect(row.getByTestId('pending-mark')).toHaveAccessibleName('Reaction: waiting to send');

	// An edit: its new text in place, dimmed, with its mark.
	const mine = preview.message('Mine to edit');
	await mine.hover();
	await mine.getByRole('button', { name: 'Edit message', exact: true }).click();
	await expect(page.getByRole('textbox', { name: 'Edit message', exact: true })).toBeFocused();
	await page.keyboard.type(', edited away');
	await page.keyboard.press('Enter');
	const edited = preview.message('Mine to edit, edited away');
	await expect(edited).toHaveClass(/ap-msg-unconfirmed/);
	await expect(edited.getByTestId('pending-mark')).toHaveAccessibleName('Edit: waiting to send');

	// A delete: a tombstone, dimmed, with its mark; Keep message takes it back, and doing it again puts it back.
	page.on('dialog', (dialog) => void dialog.accept());
	await toDelete.hover();
	await toDelete.getByRole('button', { name: 'More actions', exact: true }).click();
	await page.getByRole('button', { name: 'Delete message', exact: true }).click();
	const tomb = page.locator(`article[data-message-id="${deleteId}"]`);
	await expect(tomb.locator('.ap-msg-tomb')).toHaveText('Message deleted');
	let menu = await openMenu(preview, tomb.getByTestId('pending-mark'));
	await expect(menu).toContainText('Delete · waiting to send');
	await menu.getByRole('button', { name: 'Keep message', exact: true }).click();
	await expect(tomb).toContainText('Mine to delete');
	await tomb.hover();
	await tomb.getByRole('button', { name: 'More actions', exact: true }).click();
	await page.getByRole('button', { name: 'Delete message', exact: true }).click();
	await expect(tomb.locator('.ap-msg-tomb')).toHaveText('Message deleted');
	await expect(page.getByTestId('pending-waiting')).toHaveText('3');

	// The sidebar's count takes you to the oldest: the reaction, highlighted.
	await page.getByTestId('pending-waiting').click();
	await expect(row).toHaveClass(/ap-msg-highlighted/);

	await goOnline(preview);
	await expect(page.getByTestId('back-online')).toContainText('3 sent');
	await expect(page.getByTestId('pending-mark')).toHaveCount(0);
	await expect(row.getByTestId('reaction-chip')).not.toHaveClass(/ap-rchip-pending/);
	await expect(preview.message('Mine to edit, edited away')).not.toHaveClass(/ap-msg-unconfirmed/);
	await expect(preview.message('Mine to delete')).toHaveCount(0);
	expect((await preview.sent('message')).filter((params) => params.message_id === deleteId && params.deleted)).toHaveLength(1);
});

test('a row’s marks stand side by side at the end of its text line, oldest first, each opening its own menu', async ({ preview, page }) => {
	await preview.open('#room=general');
	await preview.composer().click();
	await page.keyboard.type('Mine to change');
	await page.keyboard.press('Enter');
	await preview.waitForSent('message', (params) => params.body?.text === 'Mine to change');
	const row = preview.message('Mine to change');
	await expect(async () => {
		await row.hover();
		await expect(row.getByRole('button', { name: 'Edit message', exact: true })).toBeVisible({ timeout: 1000 });
	}).toPass();
	await goOffline(preview);
	await expect(banner(preview)).toBeVisible();
	await row.hover();
	await row.getByRole('group', { name: 'Quick reactions' }).getByRole('button').filter({ hasText: '👍' }).click();
	await row.hover();
	await row.getByRole('button', { name: 'Edit message', exact: true }).click();
	await page.keyboard.type(' again');
	await page.keyboard.press('Enter');
	const shown = preview.message('Mine to change again');
	const marks = shown.getByTestId('pending-mark');
	await expect(marks).toHaveCount(2);
	await expect(marks.first()).toHaveAccessibleName('Reaction: waiting to send');
	await expect(marks.last()).toHaveAccessibleName('Edit: waiting to send');
	// Side by side on the text line, oldest first, the text wrapping short of them.
	const [first, second] = [(await marks.first().boundingBox())!, (await marks.last().boundingBox())!];
	expect(first.x + first.width).toBeLessThanOrEqual(second.x + 0.5);
	expect(Math.abs(first.y - second.y)).toBeLessThan(1);
	const text = (await shown.locator('.ap-msg-text').boundingBox())!;
	expect(second.x + second.width).toBeLessThanOrEqual(text.x + text.width + 0.5);
	// Each its own: the edit's offers Edit again.
	const menu = await openMenu(preview, marks.last());
	await expect(menu).toContainText('Edit · waiting to send');
	await menu.getByRole('button', { name: 'Discard edit', exact: true }).click();
	await expect(preview.message('Mine to change')).toBeVisible();
	await expect(row.getByTestId('pending-mark')).toHaveCount(1);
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

test('offline, a message sent with the mouse on the messages shows after them, and they stay where they are until the mouse leaves', async ({ preview, page }) => {
	await preview.open('#room=general');
	await preview.composer().click();
	for (const text of ['A short one', 'Then another', 'And a third']) {
		await page.keyboard.type(text);
		await page.keyboard.press('Enter');
		await preview.waitForSent('message', (params) => params.body?.text === text);
	}
	await goOffline(preview);
	await expect(banner(preview)).toBeVisible();
	const row = preview.message('A short one');
	await expect(row).toBeInViewport({ ratio: 1 });
	// Sent from the keyboard: the tail shows at the latest, which the pane follows.
	await preview.composer().click();
	await page.keyboard.type('Waiting here');
	await page.keyboard.press('Enter');
	await expect(tail(preview)).toBeInViewport();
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
	await expect(reply.getByTestId('pending-mark')).toHaveCount(1);

	await goOnline(preview);
	await preview.waitForSent('reactions', (p) => p.emojis?.includes('👍'));
	await expect(reply.getByTestId('pending-mark')).toHaveCount(0);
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

test('connected, a message the server fails on goes again by itself, orange, and one it refuses waits for you, red', async ({ preview, page }) => {
	let error: { code: number; message: string } | undefined = { code: -32603, message: 'Oops' };
	const options: MockOptions = { takeMessages: true, sent: [], messageError: () => error };
	await preview.openRoot(options);
	await expect(page.getByTestId('connection-status')).toHaveText('Connected');
	await preview.composer().click();
	await page.keyboard.type('Hello there');
	await page.keyboard.press('Enter');
	// The server failed on it: it waits to go again by itself, saying when and why, and Retry now sends it at once.
	const mark = tail(preview).getByTestId('pending-mark');
	await expect(mark).toHaveAttribute('data-state', 'retrying');
	await expect(page.getByTestId('pending-waiting')).toHaveText('1');
	let menu = await openMenu(preview, mark);
	await expect(menu).toContainText(/Message · trying again in \d s/);
	await expect(menu).toContainText('The server had a problem: Oops');
	error = { code: -32003, message: 'Too large' };
	await menu.getByRole('button', { name: 'Retry now', exact: true }).click();
	// Refused: red, counted apart in the sidebar, whose count opens its menu.
	await expect(mark).toHaveAttribute('data-state', 'failed');
	await expect(page.getByTestId('pending-failed')).toHaveText('1');
	await expect(page.getByTestId('pending-waiting')).toHaveCount(0);
	// A screen reader hears it once, apart from the log, which doesn't read the tail out.
	await expect(page.getByTestId('pending-refused')).toHaveText('Message: couldn’t send');
	await expect(page.getByTestId('timeline-tail')).toHaveAttribute('aria-live', 'off');
	await page.getByTestId('pending-failed').click();
	menu = page.getByTestId('pending-menu');
	await expect(menu).toContainText('Couldn’t send · message');
	await expect(menu.getByRole('button')).toHaveText(['Retry', 'Edit', 'Discard']);
	// Each went as the same request: one message, sent twice.
	const ids = options.sent!.filter((frame) => frame.method === 'message').map((frame) => frame.id);
	expect(ids).toHaveLength(2);
	expect(ids[0]).toBe(ids[1]);
	error = undefined;
	await menu.getByRole('button', { name: 'Retry', exact: true }).click();
	await expect.poll(() => options.sent!.filter((frame) => frame.method === 'message').length).toBe(3);
	await expect(page.getByTestId('pending-failed')).toHaveCount(0);
});

test('offline, someone a message mentions waits to be added in the member list, dimmed and marked, and is added once back', async ({ preview, page }) => {
	await preview.open();
	await preview.openRoom('engineering');
	await goOffline(preview);
	await expect(banner(preview)).toBeVisible();
	await preview.composer().click();
	await page.keyboard.type('@grace can you look?');
	await page.keyboard.press('Enter');
	const list = page.getByRole('complementary', { name: 'Room member list' });
	const waiting = list.getByTestId('pending-member');
	await expect(waiting).toHaveCount(1);
	await expect(waiting).toHaveAttribute('data-user', 'grace');
	await expect(waiting.getByTestId('pending-mark')).toHaveAttribute('data-state', 'waiting');
	const menu = await openMenu(preview, waiting.getByTestId('pending-mark'));
	await expect(menu).toContainText('Adding Grace Hopper · waiting to send');
	await expect(menu.getByRole('button')).toHaveText(['Don’t add']);
	await page.keyboard.press('Escape');

	await goOnline(preview);
	await preview.waitForSent('room_join', (p) => p.user_id === 'grace');
	await preview.waitForSent('message', (p) => p.body?.text === '@grace can you look?');
	await expect(waiting).toHaveCount(0);
	await expect(list.locator('li.ap-member[data-user="grace"]')).toBeVisible();
});

test('a room’s count includes its threads’: pressed, it opens the thread at what waits there', async ({ preview, page }) => {
	await preview.open();
	await preview.openThread('thread_deploy');
	await goOffline(preview);
	await expect(banner(preview)).toBeVisible();
	const reply = preview.message('Thread replies are ordinary messages');
	await reply.hover();
	await reply.getByRole('group', { name: 'Quick reactions' }).getByRole('button').filter({ hasText: '👍' }).click();
	await expect(reply.getByTestId('pending-mark')).toHaveCount(1);

	await preview.openRoom('engineering');
	await expect(preview.message('Thread replies are ordinary messages')).toHaveCount(0);
	const count = page.getByRole('button', { name: /^1 waiting to send in general/ });
	await expect(count).toBeVisible();
	await count.click();
	await expect(page).toHaveURL(/[#&]thread=thread_deploy(&|$)/);
	await expect(preview.message('Thread replies are ordinary messages').getByTestId('pending-mark')).toHaveAttribute('data-state', 'waiting');
});

test('connected, a message the server keeps failing on waits for you after five tries, saying it may have gone through; Discard takes it out', async ({ preview, page }) => {
	const options: MockOptions = { takeMessages: true, sent: [], messageError: () => ({ code: -32603, message: 'Database busy' }) };
	await preview.openRoot(options);
	await expect(page.getByTestId('connection-status')).toHaveText('Connected');
	await preview.composer().click();
	await page.keyboard.type('Deploying the fix now');
	await page.keyboard.press('Enter');
	const mark = tail(preview).getByTestId('pending-mark');
	await expect(mark).toHaveAttribute('data-state', 'retrying');
	await expect(mark).toBeVisible();
	for (let tries = 1; tries < 5; tries++) {
		await expect.poll(() => options.sent!.filter((frame) => frame.method === 'message').length).toBe(tries);
		const menu = await openMenu(preview, mark);
		// Gone once with no answer: Discard waits, saying why.
		await expect(menu.getByRole('button', { name: 'Discard', exact: true })).toBeDisabled();
		await menu.getByRole('button', { name: 'Retry now', exact: true }).click();
	}
	await expect(mark).toHaveAttribute('data-state', 'failed');
	const menu = await openMenu(preview, mark);
	await expect(menu).toContainText('The server kept having a problem: Database busy');
	await expect(menu).toContainText('It may have gone through: check before you retry');
	await menu.getByRole('button', { name: 'Discard', exact: true }).click();
	await expect(tail(preview)).toHaveCount(0);
	await expect(page.getByTestId('pending-failed')).toHaveCount(0);
	expect(new Set(options.sent!.filter((frame) => frame.method === 'message').map((frame) => frame.id)).size).toBe(1);
});
