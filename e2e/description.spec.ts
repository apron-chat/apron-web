import { DEVICES, expect, test, type Preview } from './fixtures';

/**
 * A room's description: its first lines under the header, the whole over the conversation (DescriptionSheet), read and
 * edited there. Put away with its ×, it stays away when someone edits it, and the header's Description is drawn in the
 * description's blue until it's read (`descriptionUpdated` in `src/lib/ui/storage.ts`). Your own edit isn't news to you.
 */

const pinned = (preview: Preview) => preview.page.getByTestId('pane-description');
/** A description longer than its first lines under the header show: Read all opens the whole. */
const LONG = ['Say hello.', '', ...Array.from({ length: 12 }, (_, n) => `- Rule ${n + 1}`)].join('\n');
const readAll = (preview: Preview) => preview.page.getByRole('button', { name: 'Read all', exact: true });
const button = (preview: Preview) => preview.page.getByTestId('show-description');
const UPDATED = /ap-roomhead-description-updated/;


/** Its first lines, shown, put away with their ×: read, so Description isn't marked. */
async function hide(preview: Preview): Promise<void> {
	await expect(pinned(preview)).toBeVisible();
	await preview.page.getByRole('button', { name: 'Hide description' }).click();
	await expect(pinned(preview)).toHaveCount(0);
	await expect(button(preview)).not.toHaveClass(UPDATED);
}

/**
 * Put away, it stays away when someone edits it, Description marked until it is read, and read again unmarked; it shows
 * whole from the room’s name or its one-line topic, and shuts on Escape, Back, the name again or a click on the room below.
 */
async function putAwayAndRead(preview: Preview, device: 'desktop' | 'phone'): Promise<void> {
	const { page } = preview;
	await hide(preview);
	const sheet = page.getByTestId('description-sheet');

	await test.step('stays away when someone edits it, Description marked until it is read, and read again unmarked', async () => {
		await test.step('someone edits it: still away, and Description is marked and says why', async () => {
			await preview.describe('general', 'Say hello, and read the **rules**.');
			await expect(button(preview)).toHaveClass(UPDATED);
			await expect(button(preview)).toHaveAccessibleName('Show the room description, updated since you hid it');
			await expect(pinned(preview)).toHaveCount(0);
		});

		await test.step('Description shows the whole of it, as it now reads, over the conversation; still put away', async () => {
			await button(preview).click();
			await expect(sheet.getByTestId('sheet-description').locator('strong')).toHaveText('rules');
			await expect(pinned(preview)).toHaveCount(0);
		});

		await test.step('shut again, it is recorded as read: no longer marked', async () => {
			await page.getByRole('button', { name: 'Close description', exact: true }).click();
			await expect(sheet).toHaveCount(0);
			await expect(button(preview)).toBeVisible();
			await expect(button(preview)).not.toHaveClass(UPDATED);
		});
	});

	await test.step('shows whole from a click on the room’s name or its one-line topic, and shuts on Escape, Back, the name again or a click on the room below', async () => {
		await page.getByTestId('room-description').click();
		await expect(sheet).toBeVisible();
		await page.keyboard.press('Escape');
		await expect(sheet).toHaveCount(0);
		await page.locator('.ap-roomhead-name').click();
		await expect(sheet).toBeVisible();
		await page.goBack();
		await expect(sheet).toHaveCount(0);
		await expect(page.getByTestId('message-list')).toBeVisible();
		// The name that opened it shuts it again.
		await page.locator('.ap-roomhead-name').click();
		await expect(sheet).toBeVisible();
		await page.locator('.ap-roomhead-name').click();
		await expect(sheet).toHaveCount(0);
		if (device === 'desktop') {
			await button(preview).click();
			await expect(sheet).toBeVisible();
			const pane = (await page.locator('main.ap-shell-main').boundingBox())!;
			await page.mouse.click(pane.x + pane.width / 2, pane.y + pane.height - 20);
			await expect(sheet).toHaveCount(0);
		}
	});
}

test.describe('a room’s description on a desktop', () => {
	test.use(DEVICES.desktop);

	test('put away, stays away until read; read whole over the conversation, edited there, and folded back into its first lines; the keyboard kept where it was', async ({ preview, page }) => {
		// Several cases in one page, each from a fresh start: longer than one case is given.
		test.slow();
		await page.addInitScript(() => {
			const seen: string[] = ((window as unknown as { seenErrors: string[] }).seenErrors = []);
			window.addEventListener('error', (event) => seen.push(event.message));
		});
		await preview.open();
		const sheet = page.getByTestId('description-sheet');

		await test.step('put away, it stays away when someone edits it, Description marked until it is read; it shows whole from the room’s name or its topic, and shuts on Escape, Back, the name or a click on the room below', async () => {
			await putAwayAndRead(preview, 'desktop');
		});

		await test.step('put away and edited by you with /topic, it stays away unmarked, and someone else’s edit after that still marks it', async () => {
			await preview.fresh();
			await hide(preview);
			await preview.composer().click();
			await page.keyboard.type('/topic Our own words');
			await page.keyboard.press('Enter');
			await preview.waitForSent('room_set', (params) => params.description === 'Our own words');
			// Put away, the description shows as one line under the title: the edit has come back once it reads there.
			await expect(page.getByTestId('room-description')).toHaveText('Our own words');
			await expect(button(preview)).not.toHaveClass(UPDATED);
			await expect(pinned(preview)).toHaveCount(0);

			await preview.describe('general', 'Their words');
			await expect(button(preview)).toHaveClass(UPDATED);
		});

		await preview.fresh();

		await test.step('Read all shows the whole; Edit turns it into its editor in the same place, Save sends it, and once read the first lines retire', async () => {
			await preview.describe('general', LONG);
			await readAll(preview).click();
			await expect(sheet.getByTestId('sheet-description').locator('li')).toHaveCount(12);
			// Under the sheet, the conversation is out of reach until it shuts.
			await expect(page.getByTestId('message-list')).toHaveJSProperty('inert', true);

			await page.getByRole('button', { name: 'Edit room', exact: true }).click();
			const field = sheet.getByRole('textbox', { name: 'Room description', exact: true });
			await expect(field).toBeFocused();
			const title = page.getByRole('textbox', { name: 'Room title', exact: true });
			await expect(title).toHaveValue('general');
			await expect(page.locator('.ap-roomhead-draft')).toHaveCount(0);
			await page.keyboard.press('ControlOrMeta+End');
			await page.keyboard.type(' Then read the rules.');
			await expect(page.locator('.ap-roomhead-draft')).toHaveText('Unsaved draft');
			await page.getByRole('button', { name: 'Save', exact: true }).click();
			const saved = await preview.waitForSent('room_set', (p) => p.room_id === 'general');
			// The title, unchanged, is not sent: room_set merges (§4.2.4), so it stays as written.
			expect(saved).not.toHaveProperty('title');
			expect(saved.description).toMatch(/Rule 12 Then read the rules\.$/);
			// Saved, it reads again, as saved.
			await expect(sheet.getByTestId('sheet-description')).toContainText('Then read the rules.');
			await expect(title).toHaveCount(0);
			await page.keyboard.press('Escape');
			await expect(sheet).toHaveCount(0);
			await expect(page.getByTestId('message-list')).toHaveJSProperty('inert', false);
			// Read whole, its first lines have done their work: the header's line and Description stand in for them.
			await expect(pinned(preview)).toHaveCount(0);
			await expect(button(preview)).toBeVisible();
			await expect(button(preview)).not.toHaveClass(UPDATED);
		});

		await test.step('Escape steps back from editing to reading, asking before a draft goes; Save asks before replacing someone else’s edit', async () => {
			await page.getByTestId('room-actions').click();
			await page.getByTestId('edit-room').click();
			await expect(sheet.getByTestId('description-input')).toBeFocused();
			await page.keyboard.press('ControlOrMeta+End');
			await page.keyboard.type(' Mine.');
			const asked: string[] = [];
			page.on('dialog', (dialog) => {
				asked.push(dialog.message());
				void (asked.length === 1 ? dialog.dismiss() : dialog.accept());
			});
			await page.keyboard.press('Escape');
			await expect(sheet.getByTestId('description-input')).toBeVisible();
			expect(asked).toEqual(['Discard your changes to this room?']);

			await preview.describe('general', 'Theirs.');
			await page.getByRole('button', { name: 'Save', exact: true }).click();
			// The first step's save went as a room_set too: this one is told by its words.
			const saved = await preview.waitForSent('room_set', (p) => p.room_id === 'general' && / Mine\.$/.test(p.description ?? ''));
			expect(asked[1]).toBe('Someone changed this room since you started editing it. Replace their changes with yours?');
			expect(saved.description).toMatch(/ Mine\.$/);
		});

		await preview.fresh();

		await test.step('offers no Read all and opens nothing from a click; its pencil edits it, and shut, its first lines stay', async () => {
			await preview.describe('general', 'Say hello, and keep it kind.');
			await expect(pinned(preview)).toHaveText('Say hello, and keep it kind.');
			await expect(readAll(preview)).toHaveCount(0);
			await pinned(preview).click();
			await expect(sheet).toHaveCount(0);

			const pencil = page.getByRole('button', { name: 'Edit description', exact: true });
			await pencil.click();
			await expect(sheet.getByTestId('description-input')).toBeFocused();
			// Escape steps back to reading it, where Show less would fold it into the same lines: none.
			await page.keyboard.press('Escape');
			await expect(sheet.getByTestId('sheet-description')).toHaveText('Say hello, and keep it kind.');
			await expect(sheet.getByRole('button', { name: 'Show less' })).toHaveCount(0);
			// Shut, its first lines showed it all: they stay, and the keyboard goes back to the pencil.
			await page.keyboard.press('Escape');
			await expect(sheet).toHaveCount(0);
			await expect(pinned(preview)).toBeVisible();
			await expect(pencil).toBeFocused();
			await expect(button(preview)).toHaveCount(0);
		});

		await test.step('put away, Description shows it whole, where Show less brings its first lines back', async () => {
			await hide(preview);
			// Changed while put away: what Show less brings back is the text as it is now.
			await preview.describe('general', 'Say hello, and be kind.');
			await button(preview).click();
			await sheet.getByRole('button', { name: 'Show less' }).click();
			await expect(sheet).toHaveCount(0);
			await expect(pinned(preview)).toHaveText('Say hello, and be kind.');
			await expect(readAll(preview)).toHaveCount(0);
		});

		await test.step('put away and cut off, Show less pressed brings its first lines back with the keyboard on their Read all', async () => {
			await hide(preview);
			await preview.describe('general', LONG);
			await button(preview).focus();
			await page.keyboard.press('Enter');
			await sheet.getByRole('button', { name: 'Show less' }).focus();
			await page.keyboard.press('Enter');
			await expect(sheet).toHaveCount(0);
			await expect(readAll(preview)).toBeFocused();
		});

		await test.step('opening another room shuts it without counting that room’s description as read', async () => {
			await preview.fresh();
			await preview.describe('engineering', 'Builds, deploys and the on-call rotation.');
			await preview.describe('general', LONG);
			await page.getByTestId('pane-description').click();
			await expect(page.getByTestId('description-sheet')).toBeVisible();
			await preview.openRoom('engineering');
			await expect(page.getByTestId('description-sheet')).toHaveCount(0);
			// Its first lines show, unread, and general's, shut without reading, stay as they were.
			await expect(pinned(preview)).toHaveText('Builds, deploys and the on-call rotation.');
			await preview.openRoom('general');
			await expect(pinned(preview)).toBeVisible();
		});

		await test.step('read whole, it folds back into its first lines with Show less at its foot, there again once read and on the next visit', async () => {
			await preview.fresh();
			await preview.describe('general', LONG);
			await pinned(preview).click();
			await expect(sheet).toBeVisible();
			await sheet.getByRole('button', { name: 'Show less' }).click();
			await expect(sheet).toHaveCount(0);
			await expect(pinned(preview)).toBeVisible();
			// Shut with × instead, the first lines retire; Description opens it, and Show less brings them back.
			await pinned(preview).click();
			await page.getByRole('button', { name: 'Close description' }).click();
			await expect(pinned(preview)).toHaveCount(0);
			await button(preview).click();
			await sheet.getByRole('button', { name: 'Show less' }).click();
			await expect(pinned(preview)).toBeVisible();
			await preview.reload();
			await expect(pinned(preview)).toBeVisible();
		});

		await test.step('read whole, it wears the focus ring opened from the keyboard, not from the pointer', async () => {
			await preview.fresh();
			await preview.describe('general', LONG);
			const body = page.getByTestId('description-sheet').locator('.ap-descsheet-body');
			const ringed = () => body.evaluate((el) => el === document.activeElement && getComputedStyle(el).outlineStyle !== 'none');
			await pinned(preview).click();
			await expect(body).toBeFocused();
			expect(await ringed()).toBe(false);
			// Shut, read: Description opens it from here.
			await page.keyboard.press('Escape');
			// Tabbed to, as the keyboard comes to it.
			await button(preview).focus();
			await page.keyboard.press('Tab');
			await page.keyboard.press('Shift+Tab');
			await expect(button(preview)).toBeFocused();
			await page.keyboard.press('Enter');
			await expect(body).toBeFocused();
			expect(await ringed()).toBe(true);
		});

		await test.step('read whole and shut from the keyboard, it gives the keyboard back to what opens it again; shut by the pointer, it leaves focus be', async () => {
			await preview.fresh();
			await preview.describe('general', LONG);
			const more = readAll(preview);
			const open = async (from: typeof more) => {
				await from.focus();
				await page.keyboard.press('Enter');
				await expect(sheet).toBeVisible();
			};
			// Show less pressed: folded back, to the first lines' Read all.
			await open(more);
			await sheet.getByRole('button', { name: 'Show less' }).focus();
			await page.keyboard.press('Enter');
			await expect(more).toBeFocused();
			// Escape: read, the first lines retire, so to Description.
			await open(more);
			await page.keyboard.press('Escape');
			await expect(button(preview)).toBeFocused();
			// × pressed: to Description again.
			await open(button(preview));
			await page.getByRole('button', { name: 'Close description' }).focus();
			await page.keyboard.press('Enter');
			await expect(button(preview)).toBeFocused();
			// A click on the room below: focus stays where it was.
			await button(preview).click();
			const pane = (await page.locator('main.ap-shell-main').boundingBox())!;
			await page.mouse.click(pane.x + pane.width / 2, pane.y + pane.height - 20);
			await expect(sheet).toHaveCount(0);
			await expect(button(preview)).not.toBeFocused();
		});

		await test.step('its first lines, at the lengths where they just get cut: measuring the cut changes no size, so it sets off no ResizeObserver loop', async () => {
			await preview.fresh();
			for (const lines of [5, 6, 7, 8, 9]) {
				await preview.describe('general', Array.from({ length: lines }, (_, n) => `Line ${n + 1} of the description`).join('\n\n'));
				await expect(pinned(preview)).toContainText(`Line ${lines} of`);
				await page.waitForTimeout(150);
			}
			expect(await page.evaluate(() => (window as unknown as { seenErrors: string[] }).seenErrors)).toEqual([]);
		});
	});
});

test.describe('a room’s description on a phone', () => {
	test.use(DEVICES.phone);

	test('put away, stays away until read; read whole as tall as it reads; Show less exactly where Read all was; Back asks before an edit goes', async ({ preview, page }) => {
		// Several cases in one page, each from a fresh start: longer than one case is given.
		test.slow();
		await preview.open();
		const sheet = page.getByTestId('description-sheet');

		await test.step('put away, it stays away when someone edits it, Description marked until it is read; it shows whole from the room’s name or its topic, and shuts on Escape, Back or the name', async () => {
			await putAwayAndRead(preview, 'phone');
		});

		await test.step('read on a phone, it is as tall as it reads, the room dimmed below it, where a tap shuts it; its header holds only its own buttons', async () => {
			await preview.fresh();
			await hide(preview);
			await preview.describe('general', 'Say hello, and keep it kind.');
			await page.locator('.ap-roomhead-name').click();
			await expect(sheet).toBeVisible();
			const [box, pane] = [await sheet.boundingBox(), await page.locator('main.ap-shell-main').boundingBox()];
			expect(box!.height).toBeLessThan(pane!.height / 3);
			await expect(page.getByRole('button', { name: /member list$/ })).toHaveCount(0);
			await page.mouse.click(pane!.x + pane!.width / 2, pane!.y + pane!.height * 0.75);
			await expect(sheet).toHaveCount(0);
			await expect(page.getByRole('button', { name: /member list$/ })).toBeVisible();
		});

		await test.step('at the lengths where its first lines just get cut, it offers Show less read whole exactly where its first lines offered Read all, and only then retires them', async () => {
			await preview.fresh();
			const words = (n: number) => Array.from({ length: n }, (_, i) => `word${i}`).join(' ');
			// Whether the first lines' text runs past its box, asked of the layout itself.
			const runsOver = () => page.locator('.ap-description-text').evaluate((el) => el.scrollHeight > el.clientHeight + 1);
			const seen = { cut: 0, whole: 0 };
			for (let n = 8; n <= 64; n += 4) {
				await preview.describe('general', words(n));
				await expect(pinned(preview)).toContainText(`word${n - 1}`);
				const cut = await runsOver();
				await expect(readAll(preview)).toHaveCount(cut ? 1 : 0);
				if (!cut) {
					seen.whole++;
					continue;
				}
				seen.cut++;
				await readAll(preview).click();
				await sheet.getByRole('button', { name: 'Show less' }).click();
				await expect(pinned(preview)).toBeVisible();
			}
			// The sweep crossed the cut: some lengths showed whole, some cut off.
			expect(seen.cut).toBeGreaterThan(0);
			expect(seen.whole).toBeGreaterThan(0);
			// Read whole and shut, cut-off first lines retire.
			await readAll(preview).click();
			await page.keyboard.press('Escape');
			await expect(sheet).toHaveCount(0);
			await expect(pinned(preview)).toHaveCount(0);
		});

		await test.step('edited, Back asks before a draft goes; told to stay, Back still shuts it next', async () => {
			await preview.fresh();
			await page.getByTestId('room-actions').click();
			await page.getByTestId('edit-room').click();
			const field = page.getByTestId('description-sheet').getByTestId('description-input');
			await expect(field).toBeFocused();
			await page.keyboard.type('Mine. ');
			let answers = [false, true];
			page.on('dialog', (dialog) => void (answers.shift() ? dialog.accept() : dialog.dismiss()));
			await page.goBack();
			await expect(field).toBeVisible();
			await page.goBack();
			await expect(page.getByTestId('description-sheet')).toHaveCount(0);
			await expect(page.getByTestId('message-list')).toBeVisible();
			expect(answers).toEqual([]);
		});
	});
});
