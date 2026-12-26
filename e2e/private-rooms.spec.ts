import { DEVICES, expect, test } from './fixtures';

/**
 * Private conversations (§4.2.4): Message on a profile card, the + beside Private, and a room someone else added you
 * to. Starting one takes an account, so the memory server signs the viewer in to one (`account`), except where a
 * guest's view is the point.
 */

test.use(DEVICES.desktop);

test.describe('signed in to an account', () => {
	test.use({ knobs: { account: true } });

	test('starts private rooms from a profile, a member’s menu or the + beside Private; a guest is listed its private rooms but can’t start one', async ({ preview, page }) => {
		// Several cases in one page: longer than one case is given.
		test.slow();
		await test.step('Message on a profile card, or Direct message in a member\'s menu, starts a private room with them, which opens under Private; mentioning someone who isn’t in it sends without adding them unless ticked; a private room someone else added you to says so until put away', async () => {
			await preview.open();

			await test.step('Message on a profile card starts a private room with them, which opens under Private', async () => {
				await page.getByTestId('message-list').getByRole('button', { name: 'Linus', exact: true }).first().click();
				const card = page.getByTestId('profile-card');
				await card.getByRole('button', { name: 'Message', exact: true }).click();

				// Created private, then Linus added once its record said so, then opened.
				const created = await preview.waitForSent('room_set', (p) => p.private === true && p.parent_room_id === undefined);
				expect(created.title).toBeUndefined();
				await preview.waitForSent('room_join', (p) => p.user_id === 'linus');
				await expect(card).toBeHidden();
				await expect(preview.heading()).toHaveText(/^Linus/);
				// The tab says whom it's with.
				await expect(page).toHaveTitle(/^Linus · /);
				await expect(page.getByTestId('private-list').locator('button[aria-current="page"]')).toHaveAccessibleName('Linus');
				await expect(page.getByTestId('room-list').getByText('Linus')).toHaveCount(0);
				await expect(page.getByTestId('private-intro')).toContainText('@linus');
				// Started here, so no banner says you were added.
				await expect(page.getByTestId('added-banner')).toHaveCount(0);

				// Message again opens the same room rather than starting another.
				await preview.openRoom('general');
				await page.getByTestId('message-list').getByRole('button', { name: 'Linus', exact: true }).first().click();
				await page.getByTestId('profile-card').getByRole('button', { name: 'Message', exact: true }).click();
				await expect(preview.heading()).toHaveText(/^Linus/);
				expect((await preview.sent('room_set')).filter((p) => p.private === true)).toHaveLength(1);
			});

			// In the room with Linus, as the step before left it.
			await test.step('mentioning someone who isn’t in a private room leaves its box unticked: it sends without adding them, unless ticked', async () => {
				const hint = page.getByTestId('mention-outside-hint');
				const tick = hint.getByTestId('mention-outside-add');
				await preview.composer().click();
				await page.keyboard.type('@gr');
				await preview.suggests(/Grace Hopper/);
				await page.keyboard.press('Tab');
				await page.keyboard.type('fyi');
				await expect(hint).toContainText('Grace Hopper');
				await expect(tick).not.toBeChecked();
				await page.keyboard.press('Enter');
				await preview.waitForSent('message', (p) => p.body?.mentions?.includes('grace'));
				expect((await preview.sent('room_join')).map((p) => p.user_id)).toEqual(['linus']);

				await page.keyboard.type('@gr');
				await preview.suggests(/Grace Hopper/);
				await page.keyboard.press('Tab');
				await page.keyboard.type('join us');
				await tick.check();
				await preview.composer().click();
				await page.keyboard.press('Enter');
				await preview.waitForSent('room_join', (p) => p.user_id === 'grace');
				await preview.waitForSent('message', (p) => p.body?.text?.includes('join us'));
			});

			// With Margaret: the room with Linus is already there, and would only open again.
			await test.step('Direct message in a member\'s menu starts a private room with them, as Message on their card does', async () => {
				await preview.openRoom('general');
				const list = await preview.showMembers();
				await list.locator('li.ap-member[data-user="margaret"]').click({ button: 'right' });
				const menu = page.getByRole('menu', { name: 'Margaret Hamilton' });
				await menu.getByRole('menuitem', { name: 'Direct message' }).click();
				await preview.waitForSent('room_join', (p) => p.user_id === 'margaret');
				await expect(preview.heading()).toHaveText(/^Margaret Hamilton/);
				await expect(page.getByTestId('private-list').locator('button[aria-current="page"]')).toHaveAccessibleName('Margaret Hamilton');
				// A click on their row opens their card, as the menu's Profile does.
				await preview.openRoom('general');
				await list.locator('li.ap-member[data-user="margaret"]').click();
				await expect(page.getByRole('menu')).toHaveCount(0);
				await expect(page.getByTestId('profile-card')).toBeVisible();
			});

			await test.step('a private room someone else added you to says so under its header, until put away or you post in it', async () => {
				const roomId = await page.evaluate(() => (window as any).__apronPreview.addYouToPrivate('margaret') as string);
				const row = page.getByTestId('private-list').locator(`button[data-room="${roomId}"]`);
				await expect(row).toHaveAccessibleName('Margaret Hamilton');
				await row.click();
				const banner = page.getByTestId('added-banner');
				await banner.getByRole('button', { name: 'Dismiss' }).click();
				await expect(banner).toHaveCount(0);
				await preview.openRoom('general');
				await row.click();
				await expect(preview.heading()).toHaveText(/^Margaret Hamilton/);
				await expect(page.getByTestId('added-banner')).toHaveCount(0);

				// Added to another, where Linus asks something: replying puts it away too.
				const another = await page.evaluate(() => (window as any).__apronPreview.addYouToPrivate('linus', 'Launch prep') as string);
				await page.getByTestId('private-list').locator(`button[data-room="${another}"]`).click();
				await expect(banner).toBeVisible();
				await preview.post(another, 'linus', 'Can you take the release notes?');
				await expect(preview.message('Can you take the release notes?')).toBeVisible();
				await expect(banner).toBeVisible();
				await preview.composer().click();
				await page.keyboard.type('on it');
				await page.keyboard.press('Enter');
				await expect(banner).toHaveCount(0);
			});
		});

		await test.step('the + beside Private starts a named room with the people picked, one at a time', async () => {
			await preview.fresh();
			await page.getByRole('button', { name: 'New private conversation', exact: true }).click();
			const dialog = page.getByRole('dialog', { name: 'New private conversation' });
			// The server's limit, counted: the two seeded private rooms of five.
			await expect(dialog).toContainText('2 of 5');
			const field = dialog.getByRole('combobox', { name: 'To' });
			await field.fill('lin');
			await field.press('Enter');
			await field.fill('marg');
			await field.press('Enter');
			await expect(dialog.getByRole('button', { name: /^Remove / })).toHaveCount(2);
			// Backspace in the empty field takes the last back.
			await field.press('Backspace');
			await expect(dialog.getByRole('button', { name: /^Remove / })).toHaveCount(1);
			await field.fill('marg');
			await field.press('Enter');
			await dialog.getByRole('textbox', { name: 'Name' }).fill('Release crew');
			await dialog.getByRole('button', { name: 'Start conversation' }).click();

			await preview.waitForSent('room_set', (p) => p.private === true && p.title === 'Release crew');
			await expect(dialog).toBeHidden();
			await expect(preview.heading()).toHaveText(/^Release crew/);
			const joins = (await preview.sent('room_join')).map((p) => p.user_id);
			expect(joins).toEqual(['linus', 'margaret']);
			await expect(page.getByTestId('private-list').locator('button[aria-current="page"]')).toHaveAccessibleName('Release crew');
		});

		await test.step('a private room everyone else has left keeps their name, and says it ends when you leave', async () => {
			await preview.fresh('', { account: true });
			await preview.leave('private_1710000000050', 'grace');
			const row = page.getByTestId('private-list').locator('button[data-room="private_1710000000050"]');
			await expect(row).toHaveAccessibleName('Grace Hopper (left)');
			await row.click();
			await expect(preview.heading()).toHaveText(/^Grace Hopper \(left\)/);
			let asked = '';
			page.once('dialog', (dialog) => { asked = dialog.message(); void dialog.dismiss(); });
			await page.locator('header.ap-roomhead button[aria-haspopup]').last().click();
			await page.getByRole('menuitem', { name: 'Leave room' }).click();
			await expect.poll(() => asked).toBe('Leave Grace Hopper (left)? No one else is in it, so it ends when you leave.');
		});

		await test.step('a private room the server lists only you in, though it counts someone else too, never says you are alone in it', async () => {
			await preview.fresh('', { account: true, unlisted: ['grace'] });
			const row = page.getByTestId('private-list').locator('button[data-room="private_1710000000050"]');
			await expect(row).toHaveAccessibleName('Private room');
			await row.click();
			await expect(preview.heading()).toHaveText(/^Private room/);
			await expect(page.getByRole('main')).not.toContainText('only you');
			let asked = '';
			page.once('dialog', (dialog) => { asked = dialog.message(); void dialog.dismiss(); });
			await page.locator('header.ap-roomhead button[aria-haspopup]').last().click();
			await page.getByRole('menuitem', { name: 'Leave room' }).click();
			await expect.poll(() => asked).toBe('Leave Private room? It’s private: only someone in it can add you back.');
		});

		await test.step('as a guest, lists the private rooms you are in, but offers no way to start one', async () => {
			await preview.fresh('', {});
			const list = page.getByTestId('private-list');
			await expect(list.locator('button[data-room]')).toHaveCount(2);
			for (const name of ['Grace Hopper', 'Launch plans']) await expect(list.getByRole('button', { name, exact: true })).toBeVisible();
			await expect(page.getByRole('button', { name: 'New private conversation' })).toHaveCount(0);
			await page.getByTestId('message-list').getByRole('button', { name: 'Linus', exact: true }).first().click();
			await expect(page.getByTestId('profile-card').getByRole('button', { name: 'Message', exact: true })).toHaveCount(0);
		});
	});
});

