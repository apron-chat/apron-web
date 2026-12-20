import { DEVICES, expect, test, type Preview } from './fixtures';

/**
 * The design system's layout rules (§D3 of the test strategy), as geometry in real layout rather than CSS strings:
 * role badges are never sliced, a name gives way only down to `--ap-name-min`, a message header stays one line,
 * nothing scrolls sideways on a phone, and under 960px the member list overlays the conversation. The `rich`
 * seed gives the general room people with long names and four roles each.
 */

test.use({ knobs: { seed: 'rich' } });

/** The viewports, in groups a window can be resized across: a context's touch and mobile settings stay as it opened. */
const VIEWPORTS = [['desktop', 'tablet'], ['phone', 'phone360', 'phone320']] as const;

/** Every broken rule in the open timeline and member list, as readable lines (none: `[]`). Runs in the page. */
function layoutViolations(): string[] {
	const out: string[] = [];
	const px = (n: number) => Math.round(n * 10) / 10;
	const TOLERANCE = 0.5;
	const visible = (el: Element) => {
		const style = getComputedStyle(el);
		const rect = el.getBoundingClientRect();
		return style.visibility !== 'hidden' && style.display !== 'none' && Number(style.opacity) > 0 && rect.width > 0 && rect.height > 0;
	};
	const label = (el: Element) => {
		const article = el.closest('article[data-message-id]');
		const member = el.closest('li');
		const who = el.closest('article, li')?.querySelector('.ap-msg-sender, .ap-member-text')?.textContent?.trim();
		return article ? `message ${article.getAttribute('data-message-id')} (${who})` : member ? `member (${who})` : el.className;
	};

	// The page never scrolls sideways, nor does the timeline.
	const doc = document.documentElement;
	if (doc.scrollWidth > innerWidth + TOLERANCE) out.push(`page scrolls sideways: ${doc.scrollWidth} > ${innerWidth}`);
	const timeline = document.querySelector('[data-testid=message-list]');
	if (timeline && timeline.scrollWidth > timeline.clientWidth + TOLERANCE) out.push(`timeline scrolls sideways: ${timeline.scrollWidth} > ${timeline.clientWidth}`);

	for (const row of document.querySelectorAll('.ap-roles')) {
		if (!visible(row) || !row.closest('[data-testid=message-list], [data-testid=room-member-list]')) continue;
		const rowRect = row.getBoundingClientRect();
		// The row clips (overflow: hidden): a showing badge that sticks out of it is sliced. (Not the row's scrollWidth:
		// stacked badges sit out of the flow behind the last one, invisible, and count towards it.)
		for (const badge of row.querySelectorAll('.ap-role')) {
			if (!visible(badge)) continue;
			const r = badge.getBoundingClientRect();
			const text = badge.textContent?.trim();
			if (r.left < rowRect.left - TOLERANCE || r.right > rowRect.right + TOLERANCE || r.top < rowRect.top - TOLERANCE || r.bottom > rowRect.bottom + TOLERANCE)
				out.push(`${label(badge)}: badge "${text}" sliced: [${px(r.left)}, ${px(r.right)}] outside its row [${px(rowRect.left)}, ${px(rowRect.right)}]`);
			const container = badge.closest('article, li');
			const c = container?.getBoundingClientRect();
			if (c && (r.right > c.right + TOLERANCE || r.left < c.left - TOLERANCE)) out.push(`${label(badge)}: badge "${text}" sticks out of its ${container!.tagName.toLowerCase()}`);
		}
	}

	for (const head of document.querySelectorAll('[data-testid=message-list] .ap-msg-head')) {
		if (!visible(head)) continue;
		const sender = head.querySelector('.ap-msg-sender');
		const meta = head.querySelector('.ap-msg-meta');
		const h = head.getBoundingClientRect();
		// One line: as tall as its tallest part's line, and every part on it.
		const line = Math.max(...[...head.children].filter(visible).map((child) => parseFloat(getComputedStyle(child).lineHeight) || child.getBoundingClientRect().height));
		if (h.height > line * 1.5) out.push(`${label(head)}: header is ${px(h.height)}px tall, more than one ${px(line)}px line`);
		if (head.scrollWidth > head.clientWidth + TOLERANCE) out.push(`${label(head)}: header overflows, ${head.scrollWidth} > ${head.clientWidth}`);
		if (meta && visible(meta)) {
			const m = meta.getBoundingClientRect();
			if (m.right > h.right + TOLERANCE) out.push(`${label(head)}: the time is pushed out of the header`);
			if (meta.scrollWidth > meta.clientWidth + TOLERANCE) out.push(`${label(head)}: the time is cut short`);
		}
		// The name gives way first, but while any badge shows, not below --ap-name-min (or all of a shorter name).
		const badges = [...head.querySelectorAll('.ap-role')].filter(visible);
		if (sender && badges.length) {
			const em = parseFloat(getComputedStyle(sender).fontSize);
			const least = Math.min(parseFloat(getComputedStyle(head).getPropertyValue('--ap-name-min')) * em, sender.scrollWidth, h.width);
			const width = sender.getBoundingClientRect().width;
			if (width < least - 1) out.push(`${label(head)}: name squeezed to ${px(width)}px while badges show; least is ${px(least)}px`);
		}
	}

	const members = document.querySelector('[data-testid=room-member-list]');
	if (members && visible(members)) {
		for (const scroller of members.querySelectorAll('*')) {
			const style = getComputedStyle(scroller);
			if ((style.overflowX === 'auto' || style.overflowX === 'scroll') && scroller.scrollWidth > scroller.clientWidth + TOLERANCE)
				out.push(`member list scrolls sideways: ${scroller.className} ${scroller.scrollWidth} > ${scroller.clientWidth}`);
		}
	}
	return out;
}

/** Waits until fonts are in and RoleBadges has measured, then checks the rules. */
async function expectNoViolations(preview: Preview, where: string): Promise<void> {
	await preview.page.evaluate(() => document.fonts.ready.then(() => undefined));
	await expect.poll(() => preview.page.evaluate(layoutViolations), { message: `layout rules broken ${where}` }).toEqual([]);
}

async function showMembers(preview: Preview): Promise<void> {
	const { page } = preview;
	const list = page.getByTestId('room-member-list');
	if (!(await list.isVisible())) await preview.press(page.getByRole('button', { name: /member list/i }).first());
	await expect(list).toBeVisible();
	await expect(list.locator('li').first()).toBeVisible();
}

/**
 * Shuts the member list where it overlays the conversation, as a window that narrow opens with it. Again until it
 * stays shut: just after a resize the list may still be changing from a column to an overlay, and a look then can
 * find it hidden a moment before it shows.
 */
async function hideMembers(preview: Preview): Promise<void> {
	const { page } = preview;
	const list = page.getByTestId('room-member-list');
	await expect(async () => {
		if (await list.isVisible()) await preview.press(page.getByRole('button', { name: 'Hide member list', exact: true }));
		await expect(list).toBeHidden({ timeout: 1_000 });
	}).toPass();
}

/** Resizes the window to a device's viewport, its member list shut as a window that narrow opens with it. */
async function resizeTo(preview: Preview, device: keyof typeof DEVICES): Promise<void> {
	const { viewport } = DEVICES[device];
	await preview.page.setViewportSize(viewport);
	// The page has taken the new width before the list is looked at.
	await expect.poll(() => preview.page.evaluate(() => innerWidth)).toBe(viewport.width);
	await hideMembers(preview);
}

// One theme: the light theme overrides only colors (tokens.css), and apron.css has no theme-specific rules, so
// the geometry is the same in both.
for (const viewports of VIEWPORTS) {
	test.describe(viewports.join(', '), () => {
		test.use(DEVICES[viewports[0]]);

		test('long names and four roles keep every message header whole, and the member list fits them', async ({ preview }) => {
			await preview.open();
			for (const viewport of viewports) {
				await test.step(viewport, async () => {
					if (viewport !== viewports[0]) await resizeTo(preview, viewport);
					await expect(preview.message('Long names and four roles')).toBeVisible();
					// Scrolled to each long-named message in turn, so each one is laid out on screen.
					for (const text of ['Long names and four roles', 'with an even longer name', 'no spaces to break at', 'the handle tells us apart']) {
						await preview.message(text).scrollIntoViewIfNeeded();
						await expectNoViolations(preview, `at ${text} (${viewport})`);
					}
					await showMembers(preview);
					await expect(preview.page.getByTestId('room-member-list').getByText('Wilhelmina Featherstonehaugh-Cholmondeley')).toBeVisible();
					await expectNoViolations(preview, `with the member list open (${viewport})`);
				});
			}
		});
	});
}

/**
 * Opens the member list, shut as the window opened: it overlays the conversation, inside the screen, rather than
 * squeezing it.
 */
async function overlays(preview: Preview): Promise<void> {
	const { page } = preview;
	const main = page.getByRole('main', { name: 'Conversation' });
	const before = (await main.boundingBox())!;
	await showMembers(preview);
	const list = page.getByTestId('room-member-list');
	const width = page.viewportSize()!.width;
	// Once it has slid in.
	await expect.poll(async () => Math.round((await list.boundingBox())!.x + (await list.boundingBox())!.width), { message: 'the list ends at the right edge' }).toBe(width);
	const box = (await list.boundingBox())!;
	const after = (await main.boundingBox())!;
	expect(after.width, 'the conversation keeps its width').toBeCloseTo(before.width, 0);
	expect(box.x, 'the list leaves the conversation showing at its left').toBeGreaterThan(after.x);
}

/** A box's start and end along the line: from the left, or from the right under rtl. */
function along(dir: 'ltr' | 'rtl', width: number, box: { x: number; width: number }): { start: number; end: number } {
	return dir === 'ltr' ? { start: box.x, end: box.x + box.width } : { start: width - box.x - box.width, end: width - box.x };
}

test.describe('the member list on a phone', () => {
	test.use(DEVICES.phone);

	test('overlays the conversation, inside the screen, and the room\'s ⋯ menu opens over it, under its button, left to right and right to left', async ({ preview, page }) => {
		await preview.open();
		await test.step('phone: overlays the conversation, inside the screen, rather than squeezing it', () => overlays(preview));
		await test.step('phone320: the same', async () => {
			await resizeTo(preview, 'phone320');
			await overlays(preview);
		});
		for (const dir of ['ltr', 'rtl'] as const) {
			await test.step(`the room's ⋯ menu opens over it, under its button (${dir})`, async () => {
				if (dir === 'rtl') await page.evaluate(() => document.documentElement.setAttribute('dir', 'rtl'));
				await showMembers(preview);
				const button = page.getByRole('button', { name: 'Room actions', exact: true });
				await preview.press(button);
				const menu = page.getByRole('menu', { name: 'Room actions' });
				await expect(menu).toBeVisible();
				// Each item is what's drawn at its middle, not the member list it overlaps.
				const covered = await menu.evaluate((el) => [...el.querySelectorAll<HTMLElement>('.ap-menu-item')].filter((item) => {
					const r = item.getBoundingClientRect();
					return !item.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
				}).map((item) => item.textContent));
				expect(covered, 'menu items under something else').toEqual([]);
				const at = (await button.boundingBox())!;
				const box = (await menu.boundingBox())!;
				expect(box.y, 'below its button').toBeGreaterThanOrEqual(at.y + at.height);
				expect(box.x).toBeGreaterThanOrEqual(0);
				expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width);
				await page.keyboard.press('Escape');
				await expect(menu).toBeHidden();
			});
		}
	});
});

test.describe('the member list on a tablet', () => {
	test.use(DEVICES.tablet);

	test('overlays the conversation from the window\'s inline end, below its toggle, either way, and takes a column of its own beside it from 960px', async ({ preview, page }) => {
		await preview.open();
		await test.step('overlays the conversation, inside the screen, rather than squeezing it', () => overlays(preview));
		for (const dir of ['ltr', 'rtl'] as const) {
			await test.step(`overlays from the window's inline end, below its toggle (${dir})`, async () => {
				await hideMembers(preview);
				if (dir === 'rtl') await page.evaluate(() => document.documentElement.setAttribute('dir', 'rtl'));
				const width = page.viewportSize()!.width;
				// The panel itself: shut, it is hidden from everyone, so not found by role unless asked.
				const list = page.getByRole('complementary', { name: 'Room member list', exact: true, includeHidden: true });
				const rect = () => list.evaluate((el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right }; });
				// Shut, it waits past that edge, and the page doesn't scroll sideways for it.
				const shut = await rect();
				if (dir === 'ltr') expect(shut.left).toBeGreaterThanOrEqual(width);
				else expect(shut.right).toBeLessThanOrEqual(0);
				expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);

				const toggle = page.getByRole('button', { name: /member list/i }).first();
				const button = (await toggle.boundingBox())!;
				await showMembers(preview);
				await expect.poll(async () => Math.round(dir === 'ltr' ? (await rect()).right : (await rect()).left), { message: 'it ends at the inline end' }).toBe(dir === 'ltr' ? width : 0);
				const open = await rect();
				expect(open.right - open.left).toBeLessThan(width);
				// Below the button that opened it, at the same end of the room's header.
				const middle = button.x + button.width / 2;
				expect(middle).toBeGreaterThan(open.left);
				expect(middle).toBeLessThan(open.right);
				expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
			});
		}
		await test.step('at 960px and wider: takes a column of its own beside the conversation', async () => {
			await page.evaluate(() => document.documentElement.setAttribute('dir', 'ltr'));
			await page.setViewportSize({ width: 960, height: 800 });
			await showMembers(preview);
			const main = (await page.getByRole('main', { name: 'Conversation' }).boundingBox())!;
			const list = (await page.getByTestId('room-member-list').boundingBox())!;
			expect(list.x, 'the list starts where the conversation ends').toBeGreaterThanOrEqual(main.x + main.width - 1);
			expect(list.x + list.width).toBeLessThanOrEqual(960 + 0.5);
		});
	});
});

/**
 * On a desktop, left to right and right to left: each panel's toggle and border handle sit at its inner edge, the
 * edge facing the conversation, and shut, the toggles at the room header's ends; a drag toward the conversation widens
 * a panel; a message header and the member list keep their order along the line. Under `dir="rtl"` the panels and
 * their inner edges mirror, so each case measures along the line, from its start (the left, or the right under rtl).
 */
test.describe('the panels on a desktop', () => {
	// With presence, so the member list has sections (Online, Offline) to fold.
	test.use({ ...DEVICES.desktop, knobs: { seed: 'rich', capabilities: ['status'] } });

	test('keep their toggles and handles at their inner edges, widen when dragged toward the conversation, and keep a message header and the member list in order, either way', async ({ preview, page }) => {
		await preview.open();
		// The description's first lines take the top of the pane, leaving the first header measured part scrolled out at the
		// top, where hovering it shifts the timeline: put away, so the header sits whole in view.
		await page.getByRole('button', { name: 'Hide description' }).click();
		const width = page.viewportSize()!.width;
		const button = (name: string) => page.getByRole('button', { name, exact: true });
		const side = page.locator('.ap-shell-side');
		const list = page.getByRole('complementary', { name: 'Room member list', exact: true });

		for (const dir of ['ltr', 'rtl'] as const) {
			const at = async (locator: ReturnType<typeof page.locator>) => along(dir, width, (await locator.boundingBox())!);
			if (dir === 'rtl') await page.evaluate(() => document.documentElement.setAttribute('dir', 'rtl'));

			await test.step(`the toggles sit inside their panels' inner edges, and at the room header's ends once shut (${dir})`, async () => {
				await showMembers(preview);
				const rooms = await at(side);
				const server = await at(page.locator('.ap-shell-sidehead-server'));
				const hideRooms = await at(button('Hide rooms'));
				expect(hideRooms.end, 'the rooms toggle inside the list, at its inner edge').toBeLessThanOrEqual(rooms.end);
				expect(server.end, 'the server stops before the toggle').toBeLessThanOrEqual(hideRooms.start);
				const members = await at(list);
				const heading = await at(list.getByRole('heading', { name: 'Members', exact: true }));
				const hideMembersToggle = await at(button('Hide member list'));
				expect(hideMembersToggle.start, 'the member list toggle inside the list, at its inner edge').toBeGreaterThanOrEqual(members.start);
				expect(hideMembersToggle.end, 'Members follows the toggle').toBeLessThanOrEqual(heading.start);

				await preview.press(button('Hide rooms'));
				await preview.press(button('Hide member list'));
				await expect(list).toBeHidden();
				const showRooms = await at(button('Show rooms'));
				const showMembersToggle = await at(button('Show member list'));
				// The header's own contents keep clear of both, which take its ends.
				const header = await page.locator('.ap-roomhead > *').evaluateAll((children) =>
					children.map((child) => child.getBoundingClientRect()).filter((rect) => rect.width > 0).map((rect) => ({ x: rect.x, width: rect.width })));
				expect(header.length).toBeGreaterThan(0);
				for (const box of header.map((box) => along(dir, width, box))) {
					expect(box.start).toBeGreaterThanOrEqual(showRooms.end);
					expect(box.end).toBeLessThanOrEqual(showMembersToggle.start);
				}
				// Shown again, as the window opened.
				await preview.press(button('Show rooms'));
				await expect(button('Hide rooms')).toBeVisible();
			});

			await test.step(`a drag of a panel's border handle, or an arrow key on it, toward the conversation widens it, and away narrows it (${dir})`, async () => {
				await showMembers(preview);
				/** Toward the conversation, along the screen's x axis, from a panel at the line's start (rooms) or end (members). */
				const inward = (panel: 'rooms' | 'members') => ((panel === 'rooms') === (dir === 'ltr') ? 1 : -1);
				/** Drags a handle from its middle by `dx` px along the screen's x axis, in steps as a hand would. */
				const dragBy = async (handle: ReturnType<typeof button>, dx: number) => {
					const box = (await handle.boundingBox())!;
					const x = box.x + box.width / 2;
					const y = box.y + box.height / 2;
					await page.mouse.move(x, y);
					await page.mouse.down();
					await page.mouse.move(x + dx, y, { steps: 6 });
					await page.mouse.up();
				};
				const widthOf = async (locator: typeof side) => (await locator.boundingBox())!.width;
				for (const [panel, locator, handle] of [['rooms', side, button('Collapse sidebar')], ['members', list, button('Collapse member list')]] as const) {
					const before = await widthOf(locator);
					await dragBy(handle, 60 * inward(panel));
					await expect.poll(() => widthOf(locator), { message: `${panel}: dragged toward the conversation, wider` }).toBeCloseTo(before + 60, 0);
					await dragBy(handle, -60 * inward(panel));
					await expect.poll(() => widthOf(locator), { message: `${panel}: dragged away from it, narrower` }).toBeCloseTo(before, 0);
					// From the keyboard too: the arrow pointing toward the conversation widens it, the other narrows it back.
					const [toward, away] = inward(panel) === 1 ? ['ArrowRight', 'ArrowLeft'] : ['ArrowLeft', 'ArrowRight'];
					await handle.focus();
					await page.keyboard.press(toward);
					await expect.poll(() => widthOf(locator), { message: `${panel}: ${toward} widens` }).toBeGreaterThan(before);
					await page.keyboard.press(away);
					await expect.poll(() => widthOf(locator), { message: `${panel}: ${away} narrows` }).toBeCloseTo(before, 0);
				}
			});

			await test.step(`a message header keeps its name before its time, the time reads as written, and the toolbar sits at the message's end (${dir})`, async () => {
				await page.evaluate(() => document.fonts.ready.then(() => undefined));
				// The first header with just a name and a time (no badges or handle between them).
				const head = await page.evaluate(() => {
					for (const head of document.querySelectorAll('[data-testid=message-list] .ap-msg-head')) {
						const name = head.querySelector('.ap-msg-sender');
						const time = head.querySelector('.ap-msg-meta time');
						if (head.children.length !== 2 || !name || !time?.firstChild || !name.getBoundingClientRect().width) continue;
						const text = time.textContent ?? '';
						/** Where a character of the time is drawn, from the left. */
						const at = (index: number) => {
							const range = document.createRange();
							range.setStart(time.firstChild!, index);
							range.setEnd(time.firstChild!, index + 1);
							return range.getBoundingClientRect().left;
						};
						const box = (el: Element) => ({ x: el.getBoundingClientRect().left, width: el.getBoundingClientRect().width });
						return { id: head.closest('article')!.getAttribute('data-message-id')!, text, name: box(name), time: box(time), digit: at(text.search(/\d/)), letter: at(text.search(/[AP]M/)) };
					}
					return undefined;
				});
				expect(head, 'a header with a name and a time').toBeDefined();
				expect(head!.text).toMatch(/^\d{1,2}:\d{2}\s?[AP]M$/);
				expect(along(dir, width, head!.time).start, 'the time after the name, along the line').toBeGreaterThan(along(dir, width, head!.name).end);
				// "3:42 PM" reads as the locale writes it in either direction, not "PM 3:42".
				expect(head!.digit, 'the hour before the AM/PM').toBeLessThan(head!.letter);

				// Hovered, its toolbar floats over the message's end.
				const article = page.locator(`article[data-message-id="${head!.id}"]`);
				await article.hover();
				const actions = article.locator('.ap-msg-actions');
				await expect(actions).toBeVisible();
				const a = along(dir, width, (await actions.boundingBox())!);
				const m = along(dir, width, (await article.boundingBox())!);
				expect(m.end - a.end, 'nearer the message’s end than its start').toBeLessThan(a.start - m.start);
				expect(a.end).toBeLessThanOrEqual(m.end);
			});

			await test.step(`the member list keeps "(you)" after your name, and a folded section's … at its heading's end (${dir})`, async () => {
				await showMembers(preview);
				const members = page.getByTestId('room-member-list');
				const you = members.locator('.ap-member-name small', { hasText: '(you)' });
				await expect(you).toBeVisible();
				const name = along(dir, width, (await you.locator('xpath=preceding-sibling::*[contains(@class, "ap-member-text")]').boundingBox())!);
				expect(along(dir, width, (await you.boundingBox())!).start, '"(you)" after the name').toBeGreaterThan(name.end);

				// Folded, the heading's … sits at its inline end, past its words.
				const sectionHead = members.locator('.ap-memberlist-sectionhead').first();
				const toggle = sectionHead.locator('.ap-sect-toggle');
				await preview.press(toggle);
				await expect(toggle).toHaveAttribute('aria-expanded', 'false');
				const pill = sectionHead.locator('.ap-foldpill');
				expect(along(dir, width, (await pill.boundingBox())!).start).toBeGreaterThan(along(dir, width, (await toggle.boundingBox())!).end);
				await preview.press(pill);
				await expect(toggle).toHaveAttribute('aria-expanded', 'true');
				await expect(toggle).toBeFocused();
			});
		}
	});
});
