import { DEVICES, expect, test } from './fixtures';

test.use(DEVICES.desktop);

/**
 * Moving a thread to another room (§4.2.4) from its header's ⋯ menu, and moving picked messages to any room or
 * thread with Other room…: both pick from the room picker (search's rooms, narrowed to where a move may go).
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

test.describe('moving messages to another room', () => {
	test('Other room… picks any room or thread that isn’t private, and the messages move there', async ({ preview, page }) => {
		await preview.open('#room=general');
		const message = preview.message('Open a thread, react to a message, or send something below.');
		const id = await message.getAttribute('data-message-id');
		await message.click({ modifiers: ['Shift'] });
		const bar = page.getByTestId('selection-bar');
		await expect(bar).toContainText('1 message selected');
		await bar.getByRole('button', { name: 'Move to thread ▾', exact: true }).click();
		await bar.getByRole('option', { name: 'Other room…', exact: true }).click();

		const picker = page.getByRole('dialog', { name: 'Move messages to' });
		const options = picker.getByTestId('room-picker').getByRole('option');
		// Rooms and threads you can see, but not the one it's in, and nothing private.
		await expect(options.filter({ hasText: 'engineering' })).toHaveCount(1);
		await expect(options.filter({ hasText: 'Deploy checklist' })).toHaveCount(1);
		await expect(options.filter({ hasText: /^general$/ })).toHaveCount(0);
		await expect(options.filter({ hasText: 'Launch plans' })).toHaveCount(0);
		await expect(options.filter({ hasText: 'Grace Hopper' })).toHaveCount(0);
		await picker.getByRole('combobox').fill('engineering');
		await options.filter({ hasText: 'engineering' }).click();
		await expect(picker).toBeHidden();

		const moved = await preview.waitForSent('message', (params) => params.message_id === id);
		expect(moved.room_id).toBe('engineering');
		await expect(bar).toBeHidden();
		await expect(message).toHaveCount(0);
		await preview.openRoom('engineering');
		await expect(preview.message('Open a thread, react to a message, or send something below.')).toBeVisible();
		// Into a room, no one is added to it.
		expect(await preview.sent('room_join')).toEqual([]);
	});
});
