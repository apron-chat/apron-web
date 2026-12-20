import { DEVICES, expect, test, type Preview } from './fixtures';
import { mockServer, type MockOptions } from './mock-server';
import { NOW } from '../scripts/qa/lib/helpers.js';

/** Deep links and the browser's Back and Forward (`src/lib/ui/address.ts`, the page's history entries). */

async function at(preview: Preview, heading: string, url: RegExp): Promise<void> {
	await expect(preview.heading()).toHaveText(heading);
	await expect(preview.page).toHaveURL(url);
}

test.describe('deep links', () => {
	test.use(DEVICES.desktop);

	test('open the room, thread, message or user they name, then the address names the room alone; a place pasted into the open tab goes there without reloading', async ({ preview, page }) => {
		await test.step('a room link opens that room, and a thread link the thread under its room', async () => {
			await preview.open('#room=engineering');
			await at(preview, 'engineering', /#room=engineering$/);
			await expect(preview.message('Engineering room preview')).toBeVisible();
			await preview.open('#room=general&thread=thread_deploy');
			await at(preview, 'general › Deploy checklist', /#room=general&thread=thread_deploy$/);
			await expect(preview.message('Thread replies are ordinary messages')).toBeVisible();
		});

		await test.step('a place pasted into the open tab goes there without reloading, a room’s closing its open thread', async () => {
			await page.evaluate(() => ((window as unknown as { stayed: boolean }).stayed = true));
			await page.evaluate(() => (location.hash = 'room=engineering'));
			await at(preview, 'engineering', /#room=engineering$/);
			await page.evaluate(() => (location.hash = 'room=general&thread=thread_deploy'));
			await at(preview, 'general › Deploy checklist', /#room=general&thread=thread_deploy$/);
			await page.evaluate(() => (location.hash = 'room=general'));
			await at(preview, 'general', /#room=general$/);
			expect(await page.evaluate(() => (window as unknown as { stayed?: boolean }).stayed)).toBe(true);
		});

		await test.step('a message link and a user link show both, then the address names the room alone, so a reload doesn’t go back to them', async () => {
			await preview.reload('#room=general&message=1710000000001&user=linus');
			await expect(page.getByTestId('profile-card')).toContainText('Linus');
			await expect(preview.message('Welcome to Apron!')).toBeInViewport();
			await expect(page).toHaveURL(/#room=general$/);
		});

		await test.step('a link to a message that is not there says so', async () => {
			await preview.reload('#room=general&message=1710000000099');
			await expect(page.getByText('The linked message isn’t available here.')).toBeVisible();
			await at(preview, 'general', /#room=general$/);
		});
	});

	test('a reload whose server is slow to list the rooms opens the room once they are, saying nothing of it', async ({ preview, page }) => {
		// Only the time after the rooms are listed counts against the link, not connecting and signing in.
		await page.clock.install({ time: NOW });
		let listed: (() => void) | undefined;
		await mockServer(page, { holdRoomList: (send) => (listed = send) });
		await page.goto(`${process.env.E2E_URL}/#room=general`);
		await expect.poll(() => listed).toBeDefined();
		await page.clock.runFor(31_000);
		listed!();
		await expect(preview.heading()).toHaveText('General');
		await expect(page).toHaveURL(/#room=general$/);
		await page.clock.runFor(31_000);
		await expect(page.getByText('The linked room isn’t available here.')).toHaveCount(0);
	});
});

test.describe('deep links on a phone', () => {
	test.use(DEVICES.phone);

	test('a link pasted into the open tab over the rooms list shows where it goes, as picking a room does', async ({ preview, page }) => {
		await preview.open();
		await preview.roomsPane();
		await page.evaluate(() => (location.hash = 'room=engineering'));
		await at(preview, 'engineering', /#room=engineering$/);
		await expect(page.getByTestId('room-list')).toBeHidden();
		await expect(preview.message('Engineering room preview')).toBeVisible();
		// A message in the room already open, too.
		await preview.roomsPane();
		await page.evaluate(() => (location.hash = 'room=engineering&message=1710000000007'));
		await expect(page.getByTestId('room-list')).toBeHidden();
		await expect(preview.message('Engineering room preview')).toBeInViewport();
	});
});

test.describe('a window opened for a push notification', () => {
	test.use(DEVICES.desktop);

	/** General's history: 60 messages from Ada, the pushed one far above the latest. */
	const history = Array.from({ length: 60 }, (_, index) => {
		const id = String(1001 + index);
		return { log_id: id, message_id: id, room_id: 'general', from: { user_id: 'ada', name: 'Ada' }, body: { text: `Message number ${index + 1}` } };
	});

	test('opens at the pushed message, or at the room’s latest when it is gone, and leaves nothing of the push in the address; a click in a tab already open goes to it too', async ({ preview, page }) => {
		const mock: MockOptions = { history };
		await preview.openRoot(mock, '#push_room=general&push_message=1003');

		await test.step('opens at the pushed message, and leaves nothing of the push in the address', async () => {
			await expect(preview.heading()).toHaveText('General');
			await expect(page.locator('article[data-message-id="1003"]')).toBeInViewport();
			await expect(page.locator('article[data-message-id="1060"]')).not.toBeInViewport();
			// Nor the message it opened at: a reload opens the room as any visit does, not at that message again.
			await expect(page).toHaveURL(/#room=general$/);
		});

		await test.step('opens at the room’s latest, saying nothing, when the pushed message is gone', async () => {
			await preview.reload('#push_room=general&push_message=1099');
			await expect(preview.heading()).toHaveText('General');
			await expect(page.locator('article[data-message-id="1060"]')).toBeInViewport();
			await expect(page.getByText('The linked message isn’t available here.')).toHaveCount(0);
			await expect(page).not.toHaveURL(/push_/);
		});

		await test.step('a click in a tab already at the room’s latest keeps it following the messages that come after', async () => {
			await expect(page.locator('article[data-message-id="1060"]')).toBeInViewport();
			// The service worker hands the click to this tab (`PUSH_CLICK`), for the message it is already showing.
			await page.evaluate(() => navigator.serviceWorker.dispatchEvent(new MessageEvent('message', { data: { type: 'apron:push-click', target: { push: true, roomId: 'general', messageId: '1060' } } })));
			await expect(page.locator('article[data-message-id="1060"]')).toBeFocused();
			mock.deliver?.({ method: 'message', params: { log_id: '1061', message_id: '1061', room_id: 'general', from: { user_id: 'ada', name: 'Ada' }, body: { text: 'Message number 61' } } });
			await expect(page.locator('article[data-message-id="1061"]')).toBeInViewport({ ratio: 1 });
			await expect(page.getByTestId('jump-button')).toHaveCount(0);
		});

		await test.step('a click for an app already open, taken as a change to its address, opens the pushed message', async () => {
			// A frozen app (a phone's, in the background) can't answer the service worker in time, so it opens the
			// address for the push; an app with one window, as an installed one on a phone, may only change its fragment.
			await expect(page.locator('article[data-message-id="1061"]')).toBeInViewport();
			await page.evaluate(() => (location.hash = 'push_room=general&push_message=1003'));
			await expect(page.locator('article[data-message-id="1003"]')).toBeInViewport();
			await expect(page).not.toHaveURL(/push_/);
		});
	});
});

test.describe('Back and Forward', () => {
	test.use(DEVICES.desktop);

	test('move between the rooms and threads visited, in order, showing the tab title as it is now', async ({ preview, page, context }) => {
		await test.step('move between the rooms and threads visited, in order', async () => {
			await preview.open();
			await at(preview, 'general', /#room=general$/);
			await preview.openThread('thread_deploy');
			await at(preview, 'general › Deploy checklist', /#room=general&thread=thread_deploy$/);
			await preview.openRoom('engineering');
			await at(preview, 'engineering', /#room=engineering$/);

			await page.goBack();
			await at(preview, 'general › Deploy checklist', /#room=general&thread=thread_deploy$/);
			await page.goBack();
			await at(preview, 'general', /#room=general$/);
			await page.goForward();
			await at(preview, 'general › Deploy checklist', /#room=general&thread=thread_deploy$/);
			await page.goForward();
			await at(preview, 'engineering', /#room=engineering$/);
		});

		await test.step('show the tab title as it is now, not as it was when the entry was last shown', async () => {
			// The title the browser shows on the tab, which Chrome keeps with each history entry; `document.title` was right all along.
			const cdp = await context.newCDPSession(page);
			const tabTitle = async () => (await cdp.send('Target.getTargetInfo')).targetInfo.title;
			await preview.openRoom('general');
			await preview.post('engineering', 'ada', 'While you were in general');
			await expect(page).toHaveTitle('(1) general · apron-preview.invalid · Apron');
			await preview.openRoom('engineering');
			await expect(page).toHaveTitle('engineering · apron-preview.invalid · Apron');

			await page.goBack();
			await at(preview, 'general', /#room=general$/);
			await expect.poll(tabTitle).toBe('general · apron-preview.invalid · Apron');
			await page.goForward();
			await at(preview, 'engineering', /#room=engineering$/);
			await expect.poll(tabTitle).toBe('engineering · apron-preview.invalid · Apron');

			// A thread leads, before its room.
			await preview.openRoom('general');
			await preview.openThread('thread_deploy');
			await expect(page).toHaveTitle('Deploy checklist · general · apron-preview.invalid · Apron');
		});
	});
});

test.describe('leaving a thread', () => {
	test.use(DEVICES.desktop);

	test('asks first, from its row and from its header; Back returns to one left since, to read without joining it', async ({ preview, page }) => {
		await test.step('a thread others are in: the question says you can join it again, and Back returns to it, read without joining', async () => {
			await preview.open();
			await preview.openThread('thread_deploy');
			await preview.openRoom('general');
			// The row's Leave shows on hover, and asks first: dismissing keeps you in it. Others are in the thread, so the
			// question says you can join it again.
			const row = page.locator('[data-testid="thread-list"] button[data-thread="thread_deploy"]');
			let asked = '';
			page.once('dialog', (shown) => { asked = shown.message(); void shown.dismiss(); });
			await row.hover();
			await page.getByRole('button', { name: 'Leave Deploy checklist', exact: true }).click();
			await expect.poll(() => asked).toBe('Leave Deploy checklist? You can join it again from Other Threads under its room.');
			expect(await preview.sent('room_leave')).toEqual([]);
			page.once('dialog', (shown) => void shown.accept());
			await row.hover();
			await page.getByRole('button', { name: 'Leave Deploy checklist', exact: true }).click();
			await preview.waitForSent('room_leave', (p) => p.room_id === 'thread_deploy');
			// Only the accepted click left: the dismissed one sent nothing, however late.
			expect(await preview.sent('room_leave')).toHaveLength(1);
			await expect(page.locator('[data-testid="thread-list"] button[data-thread="thread_deploy"]')).toHaveCount(0);

			await page.goBack();
			await at(preview, 'general › Deploy checklist', /#room=general&thread=thread_deploy$/);
			await expect(preview.message('Thread replies are ordinary messages')).toBeVisible();
			await expect(page.getByTestId('join-room')).toBeVisible();
			expect((await preview.sent('room_join')).filter((p) => p.room_id === 'thread_deploy')).toEqual([]);
		});

		await test.step('a thread you are the last one in: just the question, from its row and from its header', async () => {
			await preview.openRoom('general');
			const left = (await preview.sent('room_leave')).length;
			await page.getByRole('button', { name: 'New thread in general', exact: true }).click();
			const dialog = page.getByRole('dialog');
			await dialog.getByRole('textbox', { name: 'Thread title', exact: true }).fill('Just me');
			await dialog.getByRole('button', { name: 'Start thread', exact: true }).click();
			await preview.waitForSent('room_set', (p) => p.title === 'Just me');
			await expect(preview.heading()).toHaveText('general › Just me');

			// From its row: dismissing keeps you in it.
			const row = page.locator('[data-testid="thread-list"] button[data-thread^="thread_preview_"]');
			let asked = '';
			page.once('dialog', (shown) => { asked = shown.message(); void shown.dismiss(); });
			await row.hover();
			await page.getByRole('button', { name: 'Leave Just me', exact: true }).click();
			await expect.poll(() => asked).toBe('Leave Just me?');
			expect(await preview.sent('room_leave')).toHaveLength(left);

			// From its header: just the question, with no promise of joining again.
			await page.getByTestId('room-actions').click();
			page.once('dialog', (shown) => { asked = shown.message(); void shown.accept(); });
			await page.getByTestId('leave-room').click();
			await expect.poll(() => asked).toBe('Leave Just me?');
			await preview.waitForSent('room_leave', (p) => typeof p.room_id === 'string' && p.room_id.startsWith('thread_preview_'));
			// Only the header's: the row's dismissed one sent nothing, however late.
			expect(await preview.sent('room_leave')).toHaveLength(left + 1);
		});
	});
});

test.describe('the rooms list on a phone', () => {
	test.use(DEVICES.phone);

	test('is a history entry of its own, leaves a sliver of the room in reach that returns to it, keeps the room’s new messages unread, and a swipe toward the left returns to the room', async ({ preview, page, context }) => {
		await preview.open('#room=engineering');
		// Back first: its stack holds only this visit.
		await test.step('is a history entry of its own: Back returns to the room, a pick takes its place', async () => {
			await expect(page.getByTestId('room-list')).toBeHidden();
			await preview.roomsPane();
			await page.goBack();
			await expect(page.getByTestId('room-list')).toBeHidden();
			await at(preview, 'engineering', /#room=engineering$/);

			// Picking a room from the list replaces the list's entry: Back then goes to the room before, not the list.
			await preview.openRoom('general');
			await at(preview, 'general', /#room=general$/);
			await page.goBack();
			await at(preview, 'engineering', /#room=engineering$/);
			await expect(page.getByTestId('room-list')).toBeHidden();
		});

		await test.step('leaves a sliver of the room in reach at its edge, faded and inert, which returns to it', async () => {
			await preview.roomsPane();
			const list = (await page.getByTestId('room-list').boundingBox())!;
			const viewport = page.viewportSize()!;
			const main = page.getByRole('main', { name: 'Conversation', includeHidden: true });
			// The conversation keeps its width behind the list, only its start in view, and out of the keyboard's and screen readers' way.
			expect(list.x + list.width).toBeLessThan(viewport.width - 30);
			await expect(main).toHaveAttribute('inert', '');
			expect((await main.boundingBox())!.width).toBe(viewport.width);
			await preview.press(page.locator('.ap-shell-peek'));
			await expect(page.getByTestId('room-list')).toBeHidden();
			await expect(main).not.toHaveAttribute('inert');
			await at(preview, 'engineering', /#room=engineering$/);
		});

		await test.step('a message arriving in the room behind it stays unread until the room shows again', async () => {
			await preview.roomsPane();
			await preview.post('engineering', 'ada', 'While the list is open');
			await expect(page).toHaveTitle('(1) engineering · apron-preview.invalid · Apron');
			await preview.press(page.locator('.ap-shell-peek'));
			await expect(page).toHaveTitle('engineering · apron-preview.invalid · Apron');
		});

		await test.step('a swipe across it toward the left returns to the room, but not a swipe down it or a hold before moving', async () => {
			await preview.roomsPane();
			const cdp = await context.newCDPSession(page);
			const swipe = async (from: { x: number; y: number }, by: { x: number; y: number }, holdMs = 0) => {
				await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [from] });
				if (holdMs) await page.waitForTimeout(holdMs);
				for (let i = 1; i <= 6; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: from.x + (by.x * i) / 6, y: from.y + (by.y * i) / 6 }] });
				await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
			};
			const list = page.getByTestId('room-list');
			const box = (await list.boundingBox())!;
			const from = { x: box.x + box.width * 0.7, y: box.y + box.height + 120 };
			await swipe(from, { x: 0, y: -120 });
			await swipe(from, { x: -150, y: 0 }, 450);
			await page.waitForTimeout(200);
			await expect(list).toBeVisible();
			await swipe(from, { x: -150, y: 10 });
			await expect(list).toBeHidden();
			await at(preview, 'engineering', /#room=engineering$/);
		});
	});
});

test.describe('Preferences in the address', () => {
	test.use(DEVICES.desktop);

	const section = (preview: Preview, name: string) =>
		preview.page.getByRole('dialog', { name: 'Preferences' }).getByRole('button', { name, exact: true });

	test('a link to a section opens it; each section opened is an entry Back and Forward step through, and closing returns to the room', async ({ preview, page }) => {
		await test.step('a link to a section opens it, and closing leaves the room in the address', async () => {
			await preview.open('#room=engineering&preferences=history');
			await expect(section(preview, 'History')).toHaveAttribute('aria-current', 'page');
			await expect(page.getByRole('dialog', { name: 'Preferences' }).getByTestId('history-retention')).toBeVisible();
			await page.getByRole('button', { name: 'Close preferences' }).click();
			await expect(page.getByRole('dialog', { name: 'Preferences' })).toHaveCount(0);
			await at(preview, 'engineering', /#room=engineering$/);
		});

		await test.step('each section opened is an entry Back and Forward step through, and closing returns to the room', async () => {
			await preview.openRoom('general');
			await page.getByRole('button', { name: /^Open preferences/ }).click();
			await expect(page).toHaveURL(/#room=general&preferences=profile$/);
			await section(preview, 'Notifications').click();
			await expect(page).toHaveURL(/#room=general&preferences=notifications$/);
			await section(preview, 'Media').click();
			await expect(page).toHaveURL(/#room=general&preferences=media$/);
			await page.goBack();
			await expect(page).toHaveURL(/#room=general&preferences=notifications$/);
			await expect(section(preview, 'Notifications')).toHaveAttribute('aria-current', 'page');
			await page.goForward();
			await expect(section(preview, 'Media')).toHaveAttribute('aria-current', 'page');
			await page.keyboard.press('Escape');
			await expect(page.getByRole('dialog', { name: 'Preferences' })).toHaveCount(0);
			await at(preview, 'general', /#room=general$/);
			// Closing went Back past them: Forward reopens the last section, Back closes it again.
			await page.goForward();
			await expect(section(preview, 'Profile')).toHaveAttribute('aria-current', 'page');
			await page.goBack();
			await expect(page.getByRole('dialog', { name: 'Preferences' })).toHaveCount(0);
			await at(preview, 'general', /#room=general$/);
		});
	});
});

test.describe('a link to another server', () => {
	test.use(DEVICES.desktop);

	const link = 'https://link.apron.chat/#server=wss://scene.apron.chat/piper&room=eng';
	const history = [{ log_id: '1001', message_id: '1001', room_id: 'general', from: { user_id: 'ada', name: 'Ada' }, body: { text: `Over here: ${link}` } }];

	test('names the server by its host and path, and opens in a new tab, leaving this one where it was', async ({ preview, page }) => {
		await preview.openRoot({ history });
		await expect(preview.heading()).toHaveText('General');
		const chip = page.locator('article[data-message-id="1001"] a.ap-linkchip-elsewhere');
		await expect(chip).toHaveText('scene.apron.chat/piper · Room');
		await expect(chip).toHaveAttribute('title', 'A room on scene.apron.chat/piper, another server: opens in a new tab');
		const url = page.url();
		const [popup] = await Promise.all([page.context().waitForEvent('page'), chip.click()]);
		await expect(popup).toHaveURL(/#server=wss:\/\/scene\.apron\.chat\/piper&room=eng$/);
		expect(new URL(popup.url()).origin).toBe(new URL(url).origin);
		await popup.close();
		await expect(page).toHaveURL(url);
		await expect(preview.heading()).toHaveText('General');
		await expect(page.getByRole('dialog')).toHaveCount(0);
	});
});

test.describe('the tab title on a server without rooms', () => {
	test.use(DEVICES.desktop);

	test('names only the server while it shows one room, and the room once there are more', async ({ preview, page }) => {
		const options: MockOptions = { server: { capabilities: ['history', 'status'] } };
		await preview.openRoot(options);
		await expect(page.getByRole('button', { name: 'Default room' })).toBeVisible();
		await expect(page).toHaveTitle('server.apron.chat · Apron');

		// A message names the room: still the only one.
		const from = { user_id: 'ada', name: 'Ada' };
		options.deliver!({ method: 'message', params: { message_id: '101', log_id: '101', room_id: 'lobby', from, body: { text: 'In the lobby' } } });
		await expect(page.getByRole('button', { name: 'lobby', exact: true })).toBeVisible();
		await expect(page).toHaveTitle('server.apron.chat · Apron');

		// One in another room makes two: the room tells the tabs apart again.
		options.deliver!({ method: 'message', params: { message_id: '102', log_id: '102', room_id: 'side', from, body: { text: 'On the side' } } });
		await expect(page.getByRole('button', { name: 'side', exact: true })).toBeVisible();
		await expect(page).toHaveTitle(/^(\(1\) )?#lobby · server\.apron\.chat · Apron$/);
	});
});
