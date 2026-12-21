import { DEVICES, expect, test } from './fixtures';

test.use(DEVICES.desktop);

/**
 * Moving a thread to another room (§4.2.4) from its header's ⋯ menu, and moving picked messages to any room or
 * thread with the selection bar's Move to…: both pick from the room picker (search's rooms, narrowed to where a move
 * may go), the messages' starting at the threads of the pane's room.
 */
test.describe('moving a thread', () => {
	test('Move thread to… lists the public rooms but its own, moves it, and the pane goes with it', async ({ preview, page }) => {
		await preview.open('#room=general&thread=thread_deploy');
		await expect(preview.heading()).toHaveText('general › Deploy checklist');
		// Posted in engineering after the thread started, before it moves there.
		await preview.post('engineering', 'linus', 'Before the move');
		await page.getByTestId('room-actions').click();
		await page.getByTestId('move-thread').click();
		const picker = page.getByRole('dialog', { name: 'Move thread to' });
		const results = picker.getByTestId('room-picker');
		// Public top-level rooms only: not general (its own), not a thread, not a private room.
		await expect(results.getByRole('option')).toHaveText([/engineering/]);
		await picker.getByRole('combobox').fill('engi');
		await page.keyboard.press('Enter');
		await expect(picker).toBeHidden();

		const sent = await preview.waitForSent('room_set', (params) => params.parent_room_id !== undefined);
		expect(sent).toEqual({ room_id: 'thread_deploy', parent_room_id: 'engineering' });
		// The pane follows the thread into its new room, with no word of it gone.
		await expect(preview.heading()).toHaveText('engineering › Deploy checklist');
		await expect(page).toHaveURL(/[#&]room=engineering&thread=thread_deploy(&|$)/);
		await expect(page.getByText('This thread is no longer available on the server.')).toHaveCount(0);
		await expect(preview.message('Thread replies are ordinary messages in a child room.')).toBeVisible();
		await expect(page.locator('[data-testid="thread-list"] button[data-thread="thread_deploy"]')).toBeVisible();

		// Its card is in engineering's feed where the move is logged, the latest thing there, and left general's.
		const card = page.getByTestId('message-list').locator('[data-testid="thread-card"][data-thread="thread_deploy"]');
		await preview.openRoom('engineering');
		await expect(card).toBeVisible();
		await expect(page.getByTestId('message-list').locator('article[data-message-id], [data-testid="thread-card"]').last()).toHaveAttribute('data-thread', 'thread_deploy');
		await preview.openRoom('general');
		await expect(page.getByTestId('message-list').locator('[data-testid="thread-card"]').first()).toBeVisible();
		await expect(card).toHaveCount(0);
		await expect(page.locator('[data-testid="thread-list"] button[data-thread="thread_deploy"]')).toHaveCount(0);
	});

	test('moved by someone else while open, it stays as it was under its new room; a link or Back to its old place opens it where it is now', async ({ preview, page }) => {
		const card = page.locator('[data-testid="thread-list"] button[data-thread="thread_deploy"]');
		await preview.open('#room=general');
		await preview.openThread('thread_deploy');
		await expect(preview.heading()).toHaveText('general › Deploy checklist');
		const message = preview.message('Thread replies are ordinary messages in a child room.');

		await test.step('what is being written and what is picked stay', async () => {
			await message.click({ modifiers: ['Shift'] });
			await expect(page.getByTestId('selection-bar')).toContainText('1 message selected');
			await preview.moveThread('thread_deploy', 'engineering');
			await expect(preview.heading()).toHaveText('engineering › Deploy checklist');
			await expect(page).toHaveURL(/#room=engineering&thread=thread_deploy$/);
			await expect(page.getByTestId('selection-bar')).toContainText('1 message selected');
			await page.keyboard.press('Escape');
			await preview.composer().click();
			await page.keyboard.type('Half a thought');
			await preview.moveThread('thread_deploy', 'general');
			await expect(preview.heading()).toHaveText('general › Deploy checklist');
			await expect(preview.composer()).toHaveText('Half a thought');
			await expect(preview.composer()).toBeFocused();
			await expect(page.getByText('This thread is no longer available on the server.')).toHaveCount(0);
		});

		await test.step('Back to it under the room it was in', async () => {
			await preview.openRoom('engineering');
			await preview.moveThread('thread_deploy', 'engineering');
			await expect(card).toBeVisible();
			await page.goBack();
			await expect(preview.heading()).toHaveText('engineering › Deploy checklist');
			await expect(page).toHaveURL(/#room=engineering&thread=thread_deploy$/);
			await expect(message).toBeVisible();
		});

		await test.step('Back from it to its own old place', async () => {
			await preview.moveThread('thread_deploy', 'general');
			await expect(preview.heading()).toHaveText('general › Deploy checklist');
			await preview.openRoom('engineering');
			await preview.moveThread('thread_deploy', 'engineering');
			await card.click();
			await expect(preview.heading()).toHaveText('engineering › Deploy checklist');
			await page.goBack();
			await expect(preview.heading()).toHaveText('engineering');
			await page.goBack();
			await expect(preview.heading()).toHaveText('engineering › Deploy checklist');
		});

		await test.step('a link naming the room it was in', async () => {
			await preview.openRoom('general');
			await page.evaluate(() => (location.hash = 'room=general&thread=thread_deploy'));
			await expect(preview.heading()).toHaveText('engineering › Deploy checklist');
			await expect(page).toHaveURL(/#room=engineering&thread=thread_deploy$/);
			// Settled there: it doesn't go back and forth.
			await page.evaluate(() => new Promise((done) => setTimeout(done, 300)));
			await expect(preview.heading()).toHaveText('engineering › Deploy checklist');
			await expect(message).toBeVisible();
		});

		await test.step('and one to a thread not joined, which only the server knows moved', async () => {
			await preview.openRoom('general');
			await page.evaluate(() => (location.hash = 'room=engineering&thread=thread_offsite'));
			await expect(preview.heading()).toHaveText('general › Offsite planning');
			await expect(page.getByRole('alert')).toHaveCount(0);
		});
	});

	test('with the connection lost while the picker is open, says it can be moved once it is back', async ({ preview, page }) => {
		await preview.open('#room=general&thread=thread_deploy');
		await page.getByTestId('room-actions').click();
		await page.getByTestId('move-thread').click();
		const picker = page.getByRole('dialog', { name: 'Move thread to' });
		await expect(picker.getByRole('option', { name: /engineering/ })).toBeVisible();
		await page.context().setOffline(true);
		await page.evaluate(() => (window as any).__apronPreview.sockets.forEach((socket: { close(): void }) => socket.close()));
		await expect(page.getByTestId('connection-status')).toHaveText('Offline – Showing local history');
		await picker.getByRole('option', { name: /engineering/ }).click();
		await expect(page.getByRole('alert').filter({ hasText: 'Move once you’re back online' })).toBeVisible();
		expect(await preview.sent('room_set')).toEqual([]);
		await expect(preview.heading()).toHaveText('general › Deploy checklist');
	});

	test.describe('without move_rooms', () => {
		test.use({ knobs: { permissions: { add_members: true, move_rooms: false } } });

		test('isn’t offered', async ({ preview, page }) => {
			await preview.open('#room=general&thread=thread_deploy');
			await page.getByTestId('room-actions').click();
			await expect(page.getByTestId('edit-room')).toBeVisible();
			await expect(page.getByTestId('move-thread')).toHaveCount(0);
		});
	});

	test.describe('on a server without ext:permissions, which refuses', () => {
		test.use({ knobs: { withoutCapabilities: ['ext:permissions'], permissions: { move_rooms: false } } });

		test('is offered, and says the server refused, the thread staying where it was', async ({ preview, page }) => {
			await preview.open('#room=general&thread=thread_deploy');
			await page.getByTestId('room-actions').click();
			await page.getByTestId('move-thread').click();
			const picker = page.getByRole('dialog', { name: 'Move thread to' });
			await picker.getByRole('option', { name: /engineering/ }).click();
			await expect(page.getByRole('alert').filter({ hasText: 'Move refused: Only moderators move threads' })).toBeVisible();
			await expect(preview.heading()).toHaveText('general › Deploy checklist');
		});
	});
});

test.describe('moving messages with Move to…', () => {
	test('starts at the room’s threads, those you haven’t joined too, and moves them into one; Backspace finds every room', async ({ preview, page }) => {
		await preview.open('#room=general');
		const message = preview.message('Open a thread, react to a message, or send something below.');
		const id = await message.getAttribute('data-message-id');
		await message.click({ modifiers: ['Shift'] });
		const bar = page.getByTestId('selection-bar');
		await expect(bar).toContainText('1 message selected');
		await bar.getByRole('button', { name: 'Move to…', exact: true }).click();

		const picker = page.getByRole('dialog', { name: 'Move messages to' });
		const field = picker.getByRole('combobox');
		const options = picker.getByTestId('room-picker').getByRole('option');
		await expect(field).toHaveValue('room:#general ');
		// The room's threads, joined first, then those the server lists; not the room itself, which they're in.
		await expect(options).toHaveCount(5);
		await expect(options.nth(4)).toHaveAccessibleName('Offsite planning');
		for (const [i, name] of ['Expired cert on the runner', 'Deploy checklist'].entries()) await expect(options.nth(i)).toHaveAccessibleName(name);
		await expect(picker.getByRole('option', { name: 'Logo feedback', exact: true })).toBeVisible();

		// Backspace finds every room and thread that isn't private, but the one they're in.
		await page.keyboard.press('Backspace');
		await expect(field).toHaveValue('');
		await expect(picker.getByRole('option', { name: 'engineering', exact: true })).toBeVisible();
		await expect(picker.getByRole('option', { name: 'general', exact: true })).toHaveCount(0);
		await expect(picker.getByRole('option', { name: 'Launch plans', exact: true })).toHaveCount(0);
		await expect(options.filter({ hasText: 'Grace Hopper' })).toHaveCount(0);
		// → on a room goes to its threads, and room: suggests a room to go to.
		await field.fill('engineering');
		await expect(options.first()).toHaveAccessibleName('engineering');
		await page.keyboard.press('ArrowRight');
		await expect(field).toHaveValue('room:#engineering ');
		await field.fill('room:gen');
		await expect(page.getByTestId('room-picker-suggestions').getByRole('option')).toHaveText([/general/]);
		await page.keyboard.press('Enter');
		await expect(field).toHaveValue('room:#general ');

		await picker.getByRole('option', { name: 'Deploy checklist', exact: true }).click();
		await expect(picker).toBeHidden();
		const moved = await preview.waitForSent('message', (params) => params.message_id === id);
		expect(moved.room_id).toBe('thread_deploy');
		await expect(bar).toBeHidden();
		await expect(message).toHaveCount(0);
	});

	test('from a thread, offers its room first, back to which the messages move with no one added', async ({ preview, page }) => {
		await preview.open('#room=general&thread=thread_deploy');
		const message = preview.message('Thread replies are ordinary messages in a child room.');
		const id = await message.getAttribute('data-message-id');
		await message.click({ modifiers: ['Shift'] });
		const bar = page.getByTestId('selection-bar');
		await bar.getByRole('button', { name: 'Move to…', exact: true }).click();
		const picker = page.getByRole('dialog', { name: 'Move messages to' });
		const options = picker.getByTestId('room-picker').getByRole('option');
		await expect(options.first()).toHaveAccessibleName('Back to general');
		await expect(options.first()).toContainText('Back to the room');
		// Not the thread they're in.
		await expect(picker.getByRole('option', { name: 'Expired cert on the runner', exact: true })).toBeVisible();
		await expect(picker.getByRole('option', { name: 'Deploy checklist', exact: true })).toHaveCount(0);

		// Escape empties the field first, as in search, then puts the picker away, keeping what's picked.
		await page.keyboard.press('Escape');
		await expect(picker.getByRole('combobox')).toHaveValue('');
		await page.keyboard.press('Escape');
		await expect(picker).toBeHidden();
		await expect(bar).toContainText('1 message selected');
		await bar.getByRole('button', { name: 'Move to…', exact: true }).click();
		// Enter takes the first: back to the room.
		await expect(options.first()).toHaveAccessibleName('Back to general');
		await page.keyboard.press('Enter');
		const moved = await preview.waitForSent('message', (params) => params.message_id === id);
		expect(moved.room_id).toBe('general');
		await expect(bar).toBeHidden();
		expect(await preview.sent('room_join')).toEqual([]);
	});
});

test.describe('on a phone', () => {
	test.use(DEVICES.phone);

	test('a thread moved while the rooms list is open leaves the list open', async ({ preview, page }) => {
		await preview.open('#room=general&thread=thread_deploy');
		await preview.roomsPane();
		await preview.moveThread('thread_deploy', 'engineering');
		await expect(page).toHaveURL(/#room=engineering&thread=thread_deploy$/);
		await expect(page.getByTestId('thread-list').first()).toBeInViewport();
		await expect(page.locator('[data-testid="thread-list"] button[data-thread="thread_deploy"]')).toBeInViewport();
	});
});
