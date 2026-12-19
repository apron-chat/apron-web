import { DEVICES, expect, test, type Preview } from './fixtures';
import { NOW } from '../scripts/qa/lib/helpers.js';
import { UPLOADS, type MockOptions } from './mock-server';

/**
 * Offline (behavior.md, "**Offline**"): with no network, the page keeps what it has to read and search, says it's offline
 * rather than reconnecting, shows what you send where it will be, waiting with a mark, and says when it's back. The browser's network
 * is played with Playwright's offline mode; the memory server's sockets, which live in the page, are dropped as the
 * network going would drop them, and the client waits for the network before connecting again.
 */

test.use({ ...DEVICES.desktop, serviceWorkers: 'allow', knobs: { capabilities: ['status'] } });

/**
 * The network goes: the browser says it's offline, and the connection drops with it. The app's files are here by then,
 * as for anyone whose page has settled (`cachedForOffline`): what it opens on demand, a pending mark's menu or a dialog,
 * opens offline.
 */
async function goOffline(preview: Preview): Promise<void> {
	await preview.cachedForOffline();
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
	await expect(tail(preview).first().getByTestId('pending-mark')).toHaveAccessibleName('Message: queued');
	// After the latest message, under your name, with no time.
	const lastRow = page.getByTestId('message-list').locator('article.ap-msg').last();
	await expect(lastRow).toContainText('Second while away');
	await expect(tail(preview).locator('time')).toHaveCount(0);
	// What goes by itself isn't counted in the sidebar: only what needs you is.
	await expect(page.getByTestId('pending-failed')).toHaveCount(0);
	await expect(preview.composer()).toHaveText('');

	// Its mark's menu: Edit takes it back into the message box; sent again, it goes after the other.
	const menu = await openMenu(preview, tail(preview).first().getByTestId('pending-mark'));
	await expect(menu).toContainText('MessageQueued');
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
	await menu.getByRole('button', { name: 'Discard queued action', exact: true }).click();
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
	await expect(row.getByTestId('pending-mark')).toHaveAccessibleName('Reaction: queued');

	// An edit: its new text in place, dimmed, with its mark.
	const mine = preview.message('Mine to edit');
	await mine.hover();
	await mine.getByRole('button', { name: 'Edit message', exact: true }).click();
	await expect(page.getByRole('textbox', { name: 'Edit message', exact: true })).toBeFocused();
	await page.keyboard.type(', edited away');
	await page.keyboard.press('Enter');
	const edited = preview.message('Mine to edit, edited away');
	await expect(edited).toHaveClass(/ap-msg-unconfirmed/);
	await expect(edited.getByTestId('pending-mark')).toHaveAccessibleName('Edit: queued');

	// A delete: a tombstone, dimmed, with its mark; Discard queued action takes it back, and doing it again puts it back.
	page.on('dialog', (dialog) => void dialog.accept());
	await toDelete.hover();
	await toDelete.getByRole('button', { name: 'More actions', exact: true }).click();
	await page.getByRole('button', { name: 'Delete message', exact: true }).click();
	const tomb = page.locator(`article[data-message-id="${deleteId}"]`);
	await expect(tomb.locator('.ap-msg-tomb')).toHaveText('Message deleted');
	let menu = await openMenu(preview, tomb.getByTestId('pending-mark'));
	await expect(menu).toContainText('DeleteQueued');
	await menu.getByRole('button', { name: 'Discard queued action', exact: true }).click();
	await expect(tomb).toContainText('Mine to delete');
	await tomb.hover();
	await tomb.getByRole('button', { name: 'More actions', exact: true }).click();
	await page.getByRole('button', { name: 'Delete message', exact: true }).click();
	await expect(tomb.locator('.ap-msg-tomb')).toHaveText('Message deleted');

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
	await expect(marks.first()).toHaveAccessibleName('Reaction: queued');
	await expect(marks.last()).toHaveAccessibleName('Edit: queued');
	// Side by side on the text line, oldest first, the text wrapping short of them.
	const [first, second] = [(await marks.first().boundingBox())!, (await marks.last().boundingBox())!];
	expect(first.x + first.width).toBeLessThanOrEqual(second.x + 0.5);
	expect(Math.abs(first.y - second.y)).toBeLessThan(1);
	const text = (await shown.locator('.ap-msg-text').boundingBox())!;
	expect(second.x + second.width).toBeLessThanOrEqual(text.x + text.width + 0.5);
	// Each its own: the edit's offers Edit again.
	const menu = await openMenu(preview, marks.last());
	await expect(menu).toContainText('EditQueued');
	await menu.getByRole('button', { name: 'Discard queued action', exact: true }).click();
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

test('offline, a reaction queued in a thread read without joining goes once back, joining it first as it would have online', async ({ preview, page }) => {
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
	// Joined first, as a post there is, so the reaction comes back and stays.
	const sent = (await preview.frames()).filter((f) => f.method === 'room_join' || f.method === 'reactions').map((f) => f.method);
	expect(sent).toEqual(['room_join', 'reactions']);
	await expect(page.getByTestId('join-room')).toHaveCount(0);
	await expect(reply.getByTestId('reaction-chip')).toHaveCount(1);
});

test('offline, a reaction queued in a thread you were in goes once back without joining it again, if you left it meanwhile', async ({ preview, page }) => {
	await preview.open();
	await preview.openThread('thread_deploy');
	await goOffline(preview);
	await expect(banner(preview)).toBeVisible();
	const reply = preview.message('Thread replies are ordinary messages');
	await reply.hover();
	await reply.getByRole('group', { name: 'Quick reactions' }).getByRole('button').filter({ hasText: '👍' }).click();
	await expect(reply.getByTestId('pending-mark')).toHaveCount(1);
	// Left meanwhile, as from another device: listed again as one to join.
	await page.evaluate(() => (window as any).__apronPreview.rooms.get('thread_deploy').members.delete('preview_guest'));

	await goOnline(preview);
	await preview.waitForSent('reactions', (p) => p.emojis?.includes('👍'));
	await expect(reply.getByTestId('pending-mark')).toHaveCount(0);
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
	await expect(preview.message('Kept message 4')).toBeVisible();
	await expect(preview.message('Kept message 0')).toBeVisible();
	// Said once past its first moments: so its way back is said too.
	await expect(page.getByTestId('connection-status')).toHaveText('Reconnecting…');
	// The header's line says it's on its way; nothing can be checked for yet, so the timeline's foot says nothing.
	await expect(page.getByTestId('room-updating')).toBeVisible();
	await expect(page.getByText('Checking for new messages…')).toHaveCount(0);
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

test('a reload with no network shows what this device kept: the room’s history, and its people by name', async ({ preview, page }) => {
	const from = { user_id: 'bob', name: 'Bob' };
	const history = Array.from({ length: 5 }, (_, n) => ({ message_id: String(10 + n), log_id: String(10 + n), room_id: 'general', from, body: { text: `Kept message ${n}` } }));
	await preview.openRoot({ token: 'account-token', you: { user_id: 'grace', name: 'Grace' }, history });
	await expect(preview.message('Kept message 4')).toBeVisible();
	await expect.poll(() => keptMessages(preview), { timeout: 10_000 }).toBe(5);
	// The app's files cached by its service worker, which opens it with no network.
	await preview.cachedForOffline();

	// With no network, connecting waits for it: what was kept shows meanwhile, not "Not available offline".
	await page.context().setOffline(true);
	await page.reload();
	await expect(banner(preview)).toBeVisible();
	await expect(preview.message('Kept message 0')).toContainText('Bob');
	await expect(preview.message('Kept message 4')).toBeVisible();
	await expect(page.locator('.ap-empty-offline')).toHaveCount(0);
});

test('a message gone once, its answer lost with the connection, goes again once its room has caught up, so it shows throughout, once', async ({ preview, page }) => {
	const from = { user_id: 'bob', name: 'Bob' };
	const history: NonNullable<MockOptions['history']> = [{ message_id: '10', log_id: '10', room_id: 'general', from, body: { text: 'Before' } }];
	let answers = false;
	let held: (() => void)[] | undefined;
	const options: MockOptions = {
		token: 'account-token', you: { user_id: 'grace', name: 'Grace' }, takeMessages: true, sent: [], history,
		holdMessages: (answer) => answers && answer(),
		holdHistory: (answer) => (held ? held.push(answer) : answer())
	};
	await preview.openRoot(options);
	const sends = () => options.sent!.filter((frame) => frame.method === 'message').length;
	await preview.composer().click();
	await page.keyboard.type('Went once');
	await page.keyboard.press('Enter');
	await expect.poll(sends).toBe(1);

	// The server did it, but its broadcast and its answer go with the connection. Its answer to the same request
	// again has no broadcast (§1.2): what it did comes with the room's catch-up, held here.
	history.push({ message_id: '11', log_id: '11', room_id: 'general', from: { user_id: 'grace', name: 'Grace' }, body: { text: 'Went once' } });
	answers = true;
	held = [];
	options.drop!();
	await expect.poll(() => held!.length, { timeout: 15_000 }).toBe(1);
	// Not sent again meanwhile, so its answer can't take it away before the room has it.
	await page.waitForTimeout(500);
	expect(sends()).toBe(1);
	await expect(page.getByTestId('message-list').getByText('Went once')).toHaveCount(1);

	const catchUp = held;
	held = undefined;
	for (const answer of catchUp) answer();
	await expect.poll(sends).toBe(2);
	await expect(preview.message('Went once')).toBeVisible();
	await expect(tail(preview)).toHaveCount(0);
	await expect(page.getByTestId('message-list').getByText('Went once')).toHaveCount(1);
});

test('an avatar that doesn’t load, as offline with nothing cached, shows initials rather than a broken image', async ({ preview, page }) => {
	// Off this machine, so it never loads here (`mockServer` refuses every such request).
	const from = { user_id: 'carol', name: 'Carol', avatar: 'https://media.example/carol.png' };
	const history = [{ message_id: '10', log_id: '10', room_id: 'general', from, body: { text: 'Hi from Carol' } }];
	await preview.openRoot({ history, server: { capabilities: ['history', 'rooms', 'status', 'ext:media'], ext: { media: { origins: ['https://media.example'] } } } });
	const message = preview.message('Hi from Carol');
	await expect(message.getByText('C', { exact: true })).toBeVisible();
	await expect(message.locator('img')).toHaveCount(0);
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
	// The server failed on it: it waits to go again by itself, saying when, with the server's words, and Retry now sends it at once.
	const mark = tail(preview).getByTestId('pending-mark');
	await expect(mark).toHaveAttribute('data-state', 'retrying');
	await expect(page.getByTestId('pending-failed')).toHaveCount(0);
	let menu = await openMenu(preview, mark);
	await expect(menu).toContainText('MessageRetrying');
	await expect(menu).toContainText('Error: Oops');
	error = { code: -32003, message: 'Too large' };
	await menu.getByRole('button', { name: 'Retry now', exact: true }).click();
	// Refused: red, counted in the sidebar, whose count opens its menu.
	await expect(mark).toHaveAttribute('data-state', 'failed');
	await expect(page.getByTestId('pending-failed')).toHaveText('1');
	// A screen reader hears it, apart from the log, which read the row out once, as it was added.
	await expect(page.getByTestId('pending-refused')).toHaveText('Message: failed');
	await expect(tail(preview)).toHaveCount(1);
	await page.getByTestId('pending-failed').click();
	menu = page.getByTestId('pending-menu');
	await expect(menu).toContainText('MessageFailed');
	await expect(menu.locator('.ap-pendmenu-actions button')).toHaveText(['Retry', 'Edit']);
	await expect(menu.getByRole('button', { name: 'Discard queued action', exact: true })).toBeVisible();
	// Each went as the same request: one message, sent twice.
	const ids = options.sent!.filter((frame) => frame.method === 'message').map((frame) => frame.id);
	expect(ids).toHaveLength(2);
	expect(ids[0]).toBe(ids[1]);
	error = undefined;
	await menu.getByRole('button', { name: 'Retry', exact: true }).click();
	await expect.poll(() => options.sent!.filter((frame) => frame.method === 'message').length).toBe(3);
	await expect(page.getByTestId('pending-failed')).toHaveCount(0);
});

test('offline, a message that would add whom it mentions stays in the message box, saying so', async ({ preview, page }) => {
	await preview.open();
	await preview.openRoom('engineering');
	await goOffline(preview);
	await expect(banner(preview)).toBeVisible();
	await preview.composer().click();
	await page.keyboard.type('@grace can you look?');
	await page.keyboard.press('Enter');
	await expect(page.getByText('Add people once you’re back online')).toBeVisible();
	await expect(preview.composer()).toContainText('can you look?');
	await expect(tail(preview)).toHaveCount(0);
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
		// Gone once with no answer, the server may have it: not to edit, but it can be discarded between tries.
		await expect(menu.locator('.ap-pendmenu-actions button')).toHaveText(['Retry now']);
		await expect(menu.getByRole('button', { name: 'Discard queued action', exact: true })).toBeVisible();
		await menu.getByRole('button', { name: 'Retry now', exact: true }).click();
	}
	await expect(mark).toHaveAttribute('data-state', 'failed');
	const menu = await openMenu(preview, mark);
	await expect(menu).toContainText('Database busy');
	await expect(menu).toContainText('May have gone through');
	await menu.getByRole('button', { name: 'Discard queued action', exact: true }).click();
	await expect(tail(preview)).toHaveCount(0);
	await expect(page.getByTestId('pending-failed')).toHaveCount(0);
	expect(new Set(options.sent!.filter((frame) => frame.method === 'message').map((frame) => frame.id)).size).toBe(1);
});

test('connected, a try still out shows a spinner where Discard would be; between tries Discard takes it out and it goes no more', async ({ preview, page }) => {
	let held: (() => void) | undefined;
	const options: MockOptions = { takeMessages: true, sent: [], messageError: () => ({ code: -32603, message: 'Database busy' }) };
	// The page's timers, to run its wait on below rather than wait it out.
	await page.clock.install();
	await preview.openRoot(options);
	await expect(page.getByTestId('connection-status')).toHaveText('Connected');
	options.holdMessages = (answer) => (held = answer);
	await preview.composer().click();
	await page.keyboard.type('Deploying the fix now');
	await page.keyboard.press('Enter');
	await expect.poll(() => held !== undefined).toBe(true);
	const mark = tail(preview).getByTestId('pending-mark');
	let menu = await openMenu(preview, mark);
	await expect(menu).toContainText('MessageSending');
	await expect(menu.locator('.ap-pendmenu-busy')).toBeVisible();
	await expect(menu.getByRole('button', { name: 'Discard queued action', exact: true })).toHaveCount(0);
	await page.keyboard.press('Escape');
	held!();
	await expect(mark).toHaveAttribute('data-state', 'retrying');
	menu = await openMenu(preview, mark);
	await expect(menu.locator('.ap-pendmenu-busy')).toHaveCount(0);
	await menu.getByRole('button', { name: 'Discard queued action', exact: true }).click();
	await expect(tail(preview)).toHaveCount(0);
	// Its wait is over with it: nothing goes again once it would have (INTERNAL_AGAIN_MS), and a frame sent then has landed.
	await page.clock.runFor(5_500);
	await page.waitForTimeout(500);
	expect(options.sent!.filter((frame) => frame.method === 'message')).toHaveLength(1);
});

/** A picture, 1×1, as a PNG. */
const PIXEL = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

/** Pastes a picture on the timeline, as a paste of a copied image would: it's attached to the draft. */
async function pastePicture(preview: Preview): Promise<void> {
	await preview.page.evaluate((png) => {
		const data = new DataTransfer();
		data.items.add(new File([Uint8Array.from(atob(png), (c) => c.charCodeAt(0))], 'pixel.png', { type: 'image/png' }));
		document.querySelector('[data-testid="message-list"]')!.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, composed: true, cancelable: true }));
	}, PIXEL);
	await expect(preview.page.getByTestId('staged-files')).toBeVisible();
}

/** The files this device keeps for queued messages, by key. */
function keptFiles(preview: Preview): Promise<string[]> {
	return preview.page.evaluate(() => new Promise<string[]>((resolve) => {
		const request = indexedDB.open('apron-outbox');
		request.onupgradeneeded = () => request.result.createObjectStore('files');
		request.onsuccess = () => {
			const keys = request.result.transaction('files').objectStore('files').getAllKeys();
			keys.onsuccess = () => {
				resolve(keys.result.map(String));
				request.result.close();
			};
		};
		request.onerror = () => resolve([]);
	}));
}

test.describe('a round trip away', () => {
	test.use({ knobs: { capabilities: ['status'], rttMs: 800 } });

	test('connected, a message shows as you send it, dimmed with a sending mark from the first, and lands in that same row solid, unmoved, on a new day too', async ({ preview, page }) => {
		await preview.open('#room=general');
		await preview.composer().click();
		const height = () => page.getByTestId('message-list').evaluate((list) => list.scrollHeight);
		// The first under your name, then one that follows it without (as tall without its time as with), then one too long
		// after to follow it, under your name again, then one the next day, after that day's divider: each as the timeline
		// draws it once there.
		const later: Record<string, number> = { 'Much later': 6 * 60_000, 'The next day': 24 * 3_600_000 };
		for (const text of ['On its way', 'And another', 'Much later', 'The next day']) {
			if (later[text]) await page.clock.setFixedTime(NOW.getTime() + later[text]);
			await page.keyboard.type(text);
			await page.keyboard.press('Enter');
			const row = page.getByTestId('message-list').locator('article', { hasText: text });
			// Dimmed and marked as it first shows, not after a while: nothing is put on a timer.
			const first = await row.evaluate((element) => ({ color: getComputedStyle(element.querySelector('.ap-msg-text')!).color, mark: getComputedStyle(element.querySelector('.ap-marks')!).opacity }));
			expect(first.mark).toBe('1');
			await expect(row.getByTestId('pending-mark')).toHaveAttribute('data-state', 'sending');
			await expect(row.getByTestId('pending-mark')).toHaveAccessibleName('Message: sending');
			const drawn = await row.elementHandle();
			const before = await row.boundingBox();
			const tall = await height();
			await expect(row).toHaveAttribute('data-message-id', /.+/);
			await expect(row.getByTestId('pending-mark')).toHaveCount(0);
			// Solid once sent: no longer the colour it showed in.
			expect(await row.locator('.ap-msg-text').evaluate((element) => getComputedStyle(element).color)).not.toBe(first.color);
			// The row it was drawn in, not one drawn again: where it was, as tall.
			expect(await drawn!.evaluate((element) => element.isConnected && element.hasAttribute('data-message-id'))).toBe(true);
			expect(await row.boundingBox()).toEqual(before);
			// Nothing above it moved either: the first of the day came with its day's divider.
			expect(await height()).toBe(tall);
		}
		await expect(page.getByTestId('message-list').locator('article', { hasText: 'And another' })).toHaveClass(/ap-msg-grouped/);
		await expect(page.getByTestId('message-list').locator('article', { hasText: 'Much later' })).not.toHaveClass(/ap-msg-grouped/);
		await expect(page.getByTestId('message-list').locator('article', { hasText: 'The next day' })).not.toHaveClass(/ap-msg-grouped/);
		// The day before's messages under one divider, the new day's under its own, just before it.
		await expect(page.getByTestId('message-list').getByText('Today', { exact: true })).toHaveCount(1);
		await expect(page.getByTestId('message-list').getByText('Yesterday', { exact: true })).toHaveCount(1);
	});
});

test('a message sent one day and answered the next, after the next day’s messages, waits under the last day, the timeline drawn all the while', async ({ preview, page }) => {
	const errors: string[] = [];
	page.on('pageerror', (error) => errors.push(error.message));
	await preview.open('#room=general');
	// Today's divider, from one sent now.
	await preview.composer().click();
	await page.keyboard.type('Before');
	await page.keyboard.press('Enter');
	await expect(preview.message('Before')).toBeVisible();
	// The server holds its answer to the next, as one slow to answer, or a queue left overnight, would.
	await page.evaluate(() => {
		type Server = { receive: (socket: unknown, frame: { method?: string }) => void; release?: () => void };
		const server = (window as unknown as { __apronPreview: Server }).__apronPreview;
		const receive = Object.getPrototypeOf(server).receive.bind(server);
		const held: Array<[unknown, { method?: string }]> = [];
		server.receive = (socket, frame) => (frame.method === 'message' ? void held.push([socket, frame]) : receive(socket, frame));
		server.release = () => {
			server.receive = receive;
			for (const [socket, frame] of held.splice(0)) receive(socket, frame);
		};
	});
	await page.keyboard.type('Sent overnight');
	await page.keyboard.press('Enter');
	await expect(tail(preview)).toHaveCount(1);
	// The next morning, someone else posts: the room has a day after the unsent one's.
	const morning = NOW.getTime() + 24 * 3_600_000;
	await page.clock.setFixedTime(morning);
	// Dated as it's posted (the demo's own are numbered from long ago); the one held, once answered, after it.
	const id = String(morning - 1_000);
	await preview.post('general', 'ada', 'Next morning', { message_id: id, log_id: id });
	await expect(preview.message('Next morning')).toBeVisible();
	// The unsent one under the last day, as it will land, with no divider of its own; nothing thrown drawing it.
	await expect(tail(preview)).toHaveCount(1);
	await expect(page.getByTestId('message-list').getByText('Yesterday', { exact: true })).toHaveCount(1);
	await expect(page.getByTestId('message-list').getByText('Today', { exact: true })).toHaveCount(1);
	await page.evaluate(() => (window as unknown as { __apronPreview: { release: () => void } }).__apronPreview.release());
	await expect(preview.message('Sent overnight')).toBeVisible();
	await expect(tail(preview)).toHaveCount(0);
	expect(errors).toEqual([]);
});

test.describe('files', () => {
	test.use({ knobs: { capabilities: ['status', 'embed:upload'] } });

	test('offline, a pasted picture waits with its message, shown from this device, and goes with it once back', async ({ preview, page }) => {
		await preview.open('#room=general');
		await goOffline(preview);
		await pastePicture(preview);
		await preview.composer().click();
		await page.keyboard.type('A picture while away');
		await page.keyboard.press('Enter');
		await expect(page.getByTestId('staged-files')).toHaveCount(0);
		await expect(tail(preview)).toHaveCount(1);
		await expect(tail(preview).locator('.ap-msg-text')).toHaveText('A picture while away');
		await expect(tail(preview).locator('img.ap-embed-media')).toHaveAttribute('src', /^blob:/);
		await expect(tail(preview).getByTestId('pending-mark')).toHaveAttribute('data-state', 'waiting');

		await goOnline(preview);
		await expect(tail(preview)).toHaveCount(0);
		// Posted, then written: the server's copy shows in its place.
		await expect(preview.message('A picture while away').locator('img.ap-embed-media')).toHaveAttribute('src', /^data:image\//);
		await expect(preview.message('A picture while away').getByTestId('pending-mark')).toHaveCount(0);
		await expect(page.getByTestId('message-list').getByText('A picture while away')).toHaveCount(1);
	});

	test('connected, a pasted picture goes through the queue too, shown from this device until the server has it', async ({ preview, page }) => {
		await preview.open('#room=general');
		await pastePicture(preview);
		await preview.composer().click();
		await page.keyboard.type('A picture now');
		await page.keyboard.press('Enter');
		await expect(preview.message('A picture now').locator('img.ap-embed-media')).toHaveAttribute('src', /^data:image\//);
		await expect(tail(preview)).toHaveCount(0);
		await expect(page.getByTestId('message-list').getByText('A picture now')).toHaveCount(1);
	});
});

test('signed in, a picture queued offline outlasts a reload with no network, and goes once back, written once', async ({ preview, page }) => {
	const options: MockOptions = { takeMessages: true, sent: [], token: 'account-token', you: { user_id: 'grace', name: 'Grace' }, server: { capabilities: ['history', 'rooms', 'status', 'embed:upload'] } };
	await preview.openRoot(options);
	const writes: Array<{ url: string; bytes: number }> = [];
	await page.route(`${UPLOADS}/**`, (route) => {
		const request = route.request();
		const cors = { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'PUT', 'access-control-allow-headers': 'content-type' };
		if (request.method() === 'PUT') writes.push({ url: request.url(), bytes: request.postDataBuffer()?.length ?? 0 });
		return route.fulfill({ status: request.method() === 'PUT' ? 201 : 204, headers: cors });
	});
	// The app's files cached by its service worker, which opens it with no network.
	await preview.cachedForOffline();
	await page.context().setOffline(true);
	options.drop!();
	await expect(page.getByTestId('connection-status')).toHaveText('Offline – Showing local history');
	await pastePicture(preview);
	await preview.composer().click();
	await page.keyboard.type('Kept picture');
	await page.keyboard.press('Enter');
	await expect(tail(preview).locator('img.ap-embed-media')).toHaveAttribute('src', /^blob:/);
	const queued = () => page.evaluate(() => Object.entries(localStorage).filter(([key]) => key.startsWith('apron.draft:')).flatMap(([, value]) => (JSON.parse(value) as { queued?: { id: string; files?: { key: string }[] }[] }).queued ?? []));
	await expect.poll(async () => (await queued()).flatMap((action) => action.files ?? []).length).toBe(1);
	const [{ id, files }] = await queued();
	await expect.poll(() => keptFiles(preview)).toEqual([files![0].key]);

	// Opened again with no network: the message, and its picture, read back from this device.
	await page.reload();
	await expect(page.getByTestId('connection-status')).toHaveText('Offline – Showing local history');
	await expect(tail(preview).locator('.ap-msg-text')).toHaveText('Kept picture');
	await expect(tail(preview).locator('img.ap-embed-media')).toHaveAttribute('src', /^blob:/);

	await page.context().setOffline(false);
	// Posted once, as the request it was queued as, with its upload; the file written once; then off the device.
	const messages = () => options.sent!.filter((frame) => frame.method === 'message');
	await expect.poll(() => messages().map((frame) => [frame.id, frame.params?.body?.text])).toEqual([[id, 'Kept picture']]);
	expect(messages()[0].params?.body?.embeds).toEqual([expect.objectContaining({ kind: 'upload' })]);
	await expect.poll(() => writes.map((write) => write.url)).toEqual([`${UPLOADS}/m1/0`]);
	expect(writes[0].bytes).toBeGreaterThan(0);
	await expect.poll(queued).toEqual([]);
	await expect.poll(() => keptFiles(preview)).toEqual([]);
});

test('signed in, a picture posted but not yet written shows from this device in its message, after a reload with no network too', async ({ preview, page }) => {
	const options: MockOptions = { takeMessages: true, echoMessages: true, sent: [], token: 'account-token', you: { user_id: 'grace', name: 'Grace' }, server: { capabilities: ['history', 'rooms', 'status', 'embed:upload'] } };
	await preview.openRoot(options);
	// Each write once (§4.8.3): the first never finishes, as on a connection gone mid-way; a second to the same is spent.
	let writable = false;
	const tried = new Set<string>();
	const writes: string[] = [];
	await page.route(`${UPLOADS}/**`, (route) => {
		const request = route.request();
		const cors = { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'PUT', 'access-control-allow-headers': 'content-type' };
		if (request.method() !== 'PUT') return route.fulfill({ status: 204, headers: cors });
		if (tried.has(request.url())) return route.fulfill({ status: 404, headers: cors });
		tried.add(request.url());
		if (!writable) return;
		writes.push(request.url());
		return route.fulfill({ status: 201, headers: cors });
	});
	await preview.cachedForOffline();
	await pastePicture(preview);
	await preview.composer().click();
	await page.keyboard.type('Half sent');
	await page.keyboard.press('Enter');
	// Posted, its write not through: the message is the server's, its picture this device's until written, with its mark.
	const row = page.getByTestId('message-list').locator('article[data-message-id]', { hasText: 'Half sent' });
	await expect(row.getByTestId('pending-mark')).toHaveAttribute('data-state', 'sending');
	await expect.poll(() => tried.size).toBe(1);
	await expect(row.locator('img.ap-embed-media')).toHaveAttribute('src', /^blob:/);
	await expect.poll(() => keptMessages(preview), { timeout: 10_000 }).toBe(1);

	await page.context().setOffline(true);
	options.drop!();
	await page.reload();
	await expect(page.getByTestId('connection-status')).toHaveText('Offline – Showing local history');
	await expect(row.locator('img.ap-embed-media')).toHaveAttribute('src', /^blob:/);

	writable = true;
	await page.context().setOffline(false);
	// Posted once; its spent write not tried again, but the picture attached again and written once, then off the device.
	await expect.poll(() => writes.length).toBe(1);
	expect(tried.size).toBe(2);
	expect(options.history).toHaveLength(1);
	await expect(row.getByTestId('pending-mark')).toHaveCount(0);
	await expect.poll(() => keptFiles(preview)).toEqual([]);
});
