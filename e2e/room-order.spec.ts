import type { BrowserContext, Page } from '@playwright/test';
import { DEVICES, expect, test, type Preview } from './fixtures';

/** The carried room's copy (`CARRIED_ID`, `$lib/ui/room-drag`). */
const CARRIED_ID = 'ap-room-carried';

/** The sidebar's top-level rooms in an order of your own: dragged by their rows, or moved with Alt+↑/↓. */

const rows = (page: Page) => page.getByTestId('room-list').locator('button[data-room]');
const row = (page: Page, room: string) => page.getByTestId('room-list').locator(`button[data-room="${room}"]`);
const order = (page: Page) => rows(page).evaluateAll((buttons) => buttons.map((button) => (button as HTMLElement).dataset.room));
/** Every room's threads fold away while one is carried: how a drag shows from outside. */
const threadLists = (page: Page) => page.getByRole('complementary', { name: 'Rooms' }).getByTestId('thread-list');
/** A thread of general in the preview's seed, by its title. */
const deployThread = (page: Page) => threadLists(page).getByText('Deploy checklist', { exact: true });
/** Lets any input the browser has queued (a click after a tap) run. */
const nextFrame = (page: Page) => page.evaluate(() => new Promise((done) => requestAnimationFrame(() => done(null))));

/**
 * Waits until rooms can be dragged: the drag code comes with the on-demand chunk, which the page fetches 2 s after it
 * settles and once it's idle (up to 5 s more), past the default expect timeout (Sidebar's `reorderable`).
 */
async function draggable(page: Page): Promise<void> {
	const rooms = page.getByRole('complementary', { name: 'Rooms' });
	await expect(rooms.locator('.ap-roomlist[data-reorderable]').first()).toBeAttached({ timeout: 10_000 });
	await expect(rooms.locator('.ap-roomlist:not([data-reorderable])')).toHaveCount(0);
}

/**
 * Opens general and waits for its sidebar to settle: its threads you haven't joined are listed after the page shows,
 * moving the rooms below them, so where a row is is read only once they're there.
 */
async function openGeneral(preview: Preview): Promise<void> {
	await preview.open('#room=general');
	await settled(preview.page);
}

/** Waits until general's sidebar holds still (`openGeneral`), as after rooms have moved. */
async function settled(page: Page): Promise<void> {
	await expect(page.getByTestId('other-threads')).toBeAttached();
	// And the rows they bring have grown into place: the rooms hold still from one look to the next.
	const rooms = page.getByRole('complementary', { name: 'Rooms' });
	await draggable(page);
	let last = '';
	await expect.poll(async () => {
		const now = JSON.stringify(await rooms.evaluate((side) => [...side.querySelectorAll('button[data-room]')].map((row) => Math.round(row.getBoundingClientRect().top))));
		const still = now === last;
		last = now;
		return still;
	}, { intervals: [150] }).toBe(true);
}

async function middle(page: Page, room: string): Promise<{ x: number; y: number; top: number }> {
	const box = (await row(page, room).boundingBox())!;
	return { x: box.x + box.width / 2, y: box.y + box.height / 2, top: box.y };
}

/**
 * Lifts engineering, just below general's threads, held in the middle of the sidebar (scrolled there if it scrolls) and
 * let go where it was: the threads fold away above it as it lifts, and come back as it's dropped. General is open (`openGeneral`).
 */
async function liftBelowThreads(page: Page): Promise<void> {
	await settled(page);
	await row(page, 'engineering').evaluate((button) => button.scrollIntoView({ block: 'center' }));
	const from = await middle(page, 'engineering');
	const held = page.locator(`#${CARRIED_ID} button[data-room]`);
	await page.mouse.move(from.x, from.y);
	await page.mouse.down();
	await page.mouse.move(from.x, from.y - 10, { steps: 3 });
	await expect(threadLists(page)).toHaveCount(0);
	// Upwards: it's the list's last room, which it keeps over.
	await page.mouse.move(from.x, from.y - 12);
	// It stays under the pointer as general's threads fold away above it, and so does its place.
	const underPointer = async () => Math.abs((await held.boundingBox())!.y - (from.top - 12)) <= 2;
	await expect.poll(underPointer).toBe(true);
	await page.waitForTimeout(300);
	expect(await underPointer()).toBe(true);
	await page.mouse.up();
	await expect(threadLists(page)).toHaveCount(1);
	expect(await order(page)).toEqual(['general', 'engineering']);
	// And where it was let go as they come back.
	await expect.poll(async () => Math.abs((await middle(page, 'engineering')).top - from.top) <= 2).toBe(true);
}

test.describe('room order, with a mouse', () => {
	test.use(DEVICES.desktop);

	test('a room dragged or carried away from the list lands where it’s let go, or at the end it’s nearest; one lifted and let go where it was, or pressed without a left-button drag, stays where it was; Alt+↑ and Alt+↓ move it, and a click opens it', async ({ preview, page }) => {
		await openGeneral(preview);
		// Each drag moves general below engineering; Alt+↑ (a step below) puts it back for the next.
		const putBack = async () => {
			await row(page, 'general').focus();
			await page.keyboard.press('Alt+ArrowUp');
			await expect.poll(() => order(page)).toEqual(['general', 'engineering']);
		};
		await test.step('a room dragged by any part of its row lands where it’s let go, every room’s threads folded away while it’s carried', async () => {
			expect(await order(page)).toEqual(['general', 'engineering']);
			await expect(threadLists(page)).toHaveCount(1);
			// From the row's very edge, not its name.
			const edge = (await row(page, 'engineering').boundingBox())!;
			await page.mouse.move(edge.x + 4, edge.y + 4);
			await page.mouse.down();
			await page.mouse.move(edge.x + 4, edge.y - 10, { steps: 4 });
			await expect(threadLists(page)).toHaveCount(0);
			const to = await middle(page, 'general');
			await page.mouse.move(to.x, to.top + 4, { steps: 10 });
			// General makes way for it before it's let go.
			await expect.poll(() => order(page)).toEqual(['engineering', 'general']);
			await page.mouse.up();
			await expect.poll(() => order(page)).toEqual(['engineering', 'general']);
			// The threads come back, and the open room stays open: a drag isn't a pick.
			await expect(threadLists(page)).toHaveCount(1);
			await expect(preview.heading()).toHaveText('general');
		});
		await putBack();
		await test.step('a room carried away from the list stays in its column, landing at the end it’s nearest, the keyboard back on it', async () => {
			await settled(page);
			await row(page, 'general').focus();
			const from = await middle(page, 'general');
			const rowHeight = (await row(page, 'general').boundingBox())!.height;
			await page.mouse.move(from.x, from.y);
			await page.mouse.down();
			await page.mouse.move(from.x, from.y + 12, { steps: 3 });
			// Its copy is just its row, the threads it had left behind.
			await expect(page.locator(`#${CARRIED_ID}`)).toBeAttached();
			expect(Math.abs((await page.locator(`#${CARRIED_ID}`).boundingBox())!.height - rowHeight)).toBeLessThanOrEqual(0.5);
			// Far off to the right of the sidebar and below the list: the room keeps to the list's column and its end.
			await page.mouse.move(700, 600, { steps: 10 });
			await expect.poll(async () => {
				const list = (await page.getByTestId('room-list').boundingBox())!;
				const carried = (await page.locator(`#${CARRIED_ID}`).boundingBox())!;
				return Math.abs(carried.x - list.x) <= 1 && carried.y + carried.height <= list.y + list.height + 1;
			}).toBe(true);
			await expect.poll(() => order(page)).toEqual(['engineering', 'general']);
			await page.mouse.up();
			await expect.poll(() => order(page)).toEqual(['engineering', 'general']);
			await expect(threadLists(page)).toHaveCount(1);
			await expect(row(page, 'general')).toBeFocused();
		});
		await putBack();
		await test.step('a room just below the open room’s threads stays under the pointer as they fold away, and where it’s let go as they come back', async () => {
			await liftBelowThreads(page);
		});
		await test.step('a room below the open room’s threads, lifted and let go where it was, stays where it was', async () => {
			const privateRooms = page.getByTestId('private-list').locator('button[data-room]');
			const before = await privateRooms.evaluateAll((buttons) => buttons.map((button) => (button as HTMLElement).dataset.room));
			const first = (await privateRooms.first().boundingBox())!;
			await page.mouse.move(first.x + first.width / 2, first.y + first.height / 2);
			await page.mouse.down();
			// The threads above it fold away as it lifts, moving the rows under a pointer that stays put.
			await page.mouse.move(first.x + first.width / 2, first.y + first.height / 2 + 12, { steps: 3 });
			await expect(threadLists(page)).toHaveCount(0);
			await page.waitForTimeout(300);
			await page.mouse.up();
			await expect(threadLists(page)).toHaveCount(1);
			expect(await privateRooms.evaluateAll((buttons) => buttons.map((button) => (button as HTMLElement).dataset.room))).toEqual(before);
		});
		await test.step('pressing a thread and moving doesn’t carry its room', async () => {
			const thread = (await deployThread(page).boundingBox())!;
			await page.mouse.move(thread.x + thread.width / 2, thread.y + thread.height / 2);
			await page.mouse.down();
			await page.mouse.move(thread.x + thread.width / 2, thread.y + 60, { steps: 6 });
			await expect(threadLists(page)).toHaveCount(1);
			await page.mouse.up();
			expect(await order(page)).toEqual(['general', 'engineering']);
		});
		await test.step('Alt+↑ and Alt+↓ move the focused room, the keyboard staying on it', async () => {
			await expect(row(page, 'general')).toHaveAttribute('aria-keyshortcuts', 'Alt+ArrowUp Alt+ArrowDown');
			await row(page, 'general').focus();
			await page.keyboard.press('Alt+ArrowDown');
			await expect.poll(() => order(page)).toEqual(['engineering', 'general']);
			await expect(row(page, 'general')).toBeFocused();
			await page.keyboard.press('Alt+ArrowUp');
			await expect.poll(() => order(page)).toEqual(['general', 'engineering']);
			await expect(row(page, 'general')).toBeFocused();
		});
		await test.step('a press that isn’t a left-button drag never lifts a room: Ctrl+click, or one whose release went unseen', async () => {
			const from = await middle(page, 'engineering');
			// Ctrl+click, a Mac's right click, whose menu would take the release.
			await page.keyboard.down('Control');
			await page.mouse.move(from.x, from.y);
			await page.mouse.down();
			await page.keyboard.up('Control');
			await page.mouse.move(from.x, from.y - 30, { steps: 4 });
			await nextFrame(page);
			await expect(threadLists(page)).toHaveCount(1);
			await page.mouse.up();
			// A press let go somewhere the page didn't see: the next move has no button held.
			await page.mouse.move(from.x, from.y);
			await page.mouse.down();
			await page.evaluate(([x, y]) => dispatchEvent(new MouseEvent('mousemove', { clientX: x, clientY: y, buttons: 0 })), [from.x, from.y - 30]);
			await page.evaluate(([x, y]) => dispatchEvent(new MouseEvent('mousemove', { clientX: x, clientY: y, buttons: 1 })), [from.x, from.y - 40]);
			await nextFrame(page);
			await expect(threadLists(page)).toHaveCount(1);
			await page.mouse.up();
			expect(await order(page)).toEqual(['general', 'engineering']);
		});
		// Its release on engineering is a click, which opens it: general again, for a click to open another.
		await row(page, 'general').click();
		await expect(preview.heading()).toHaveText('general');
		await test.step('a click still opens a room', async () => {
			await row(page, 'engineering').click();
			await expect(preview.heading()).toHaveText('engineering');
		});
	});
});

test.describe('room order, in a short window', { tag: '@full' }, () => {
	// The sidebar's rooms scroll here, and a drag near its edge scrolls them, by where the pointer is.
	test.use({ viewport: { width: 1280, height: 180 } });

	test('a room lifted and let go where it was stays where it was, and one carried to the sidebar’s edge stays over its list and lands at its end', async ({ preview, page }) => {
		await openGeneral(preview);
		await test.step('a room lifted and let go where it was stays where it was, nothing scrolling under the pointer', async () => {
			const from = await middle(page, 'general');
			await page.mouse.move(from.x, from.y);
			await page.mouse.down();
			// Lifted towards the middle of the sidebar, away from its top and bottom, where a pointer would scroll it.
			await page.mouse.move(from.x, from.y - 12, { steps: 3 });
			await expect(threadLists(page)).toHaveCount(0);
			await page.waitForTimeout(300);
			await page.mouse.up();
			await expect(threadLists(page)).toHaveCount(1);
			expect(await order(page)).toEqual(['general', 'engineering']);
		});
		// While the sidebar scrolls under it, the gap the others leave can lag behind the room; where it lands doesn't.
		await test.step('a room carried to the edge of the scrolling sidebar stays over its list, and lands at its end', async () => {
			const scroller = await page.getByTestId('room-list').evaluate((list) => {
				let node: HTMLElement | null = list;
				while (node && !/(auto|scroll)/.test(getComputedStyle(node).overflowY)) node = node.parentElement;
				return node!.getBoundingClientRect().toJSON() as DOMRect;
			});
			const from = await middle(page, 'general');
			await page.mouse.move(from.x, from.y);
			await page.mouse.down();
			await page.mouse.move(from.x, from.y + 12, { steps: 3 });
			// Held at the sidebar's bottom edge, which scrolls it, for a while.
			for (let i = 0; i < 12; i++) {
				await page.mouse.move(from.x + (i % 2), scroller.bottom - 4);
				await page.waitForTimeout(100);
			}
			await expect.poll(async () => {
				const carried = (await page.locator(`#${CARRIED_ID}`).boundingBox())!;
				const list = (await page.getByTestId('room-list').boundingBox())!;
				const middleY = carried.y + carried.height / 2;
				return middleY >= list.y && middleY <= list.y + list.height;
			}).toBe(true);
			await page.mouse.up();
			await expect.poll(() => order(page)).toEqual(['engineering', 'general']);
		});
	});
});

test.describe('room order, in a window with the sidebar scrolled past the open room’s threads', { tag: '@full' }, () => {
	test.use({ viewport: { width: 1280, height: 260 } });

	test('a room just below them stays under the pointer as they fold away, and where it’s let go as they come back', async ({ preview, page }) => {
		await openGeneral(preview);
		await liftBelowThreads(page);
	});
});

test.describe('room order, in a window too short for the list', { tag: '@full' }, () => {
	// The list doesn't fit, so the sidebar scrolls while a room is carried; the room still lands where it's seen.
	test.use({ viewport: { width: 1280, height: 140 } });

	test('a room carried to the edge of the scrolling sidebar lands at the end it’s seen at', async ({ preview, page }) => {
		await openGeneral(preview);
		await row(page, 'general').scrollIntoViewIfNeeded();
		const scroller = await page.getByTestId('room-list').evaluate((list) => {
			let node: HTMLElement | null = list;
			while (node && !/(auto|scroll)/.test(getComputedStyle(node).overflowY)) node = node.parentElement;
			return node!.getBoundingClientRect().toJSON() as DOMRect;
		});
		const from = await middle(page, 'general');
		await page.mouse.move(from.x, from.y);
		await page.mouse.down();
		await page.mouse.move(from.x, from.y + 12, { steps: 3 });
		for (let i = 0; i < 12; i++) {
			await page.mouse.move(from.x + (i % 2), scroller.bottom - 2);
			await page.waitForTimeout(100);
		}
		await page.mouse.up();
		await expect.poll(() => order(page)).toEqual(['engineering', 'general']);
	});
});

test.describe('room order, with the window resized mid-drag', { tag: '@full' }, () => {
	test.use(DEVICES.desktop);

	test('the sidebar settles where it is rather than jumping each frame', async ({ preview, page }) => {
		await openGeneral(preview);
		const from = await middle(page, 'general');
		await page.mouse.move(from.x, from.y);
		await page.mouse.down();
		await page.mouse.move(from.x, from.y + 12, { steps: 3 });
		await expect(threadLists(page)).toHaveCount(0);
		await page.setViewportSize({ width: 1280, height: 140 });
		// Held in the sidebar's middle, away from its edges, where nothing should scroll.
		const side = (await page.getByRole('complementary', { name: 'Rooms' }).boundingBox())!;
		await page.mouse.move(from.x, side.y + side.height / 2, { steps: 3 });
		await page.waitForTimeout(200);
		const scrolls = await page.getByTestId('room-list').evaluate((list) => new Promise<number[]>((done) => {
			let node: HTMLElement | null = list;
			while (node && !/(auto|scroll|hidden)/.test(getComputedStyle(node).overflowY)) node = node.parentElement;
			const seen: number[] = [];
			const each = () => (seen.push(node!.scrollTop), seen.length < 8 ? requestAnimationFrame(each) : done(seen));
			requestAnimationFrame(each);
		}));
		expect(new Set(scrolls).size).toBe(1);
		await page.mouse.up();
	});
});

test.describe('room order, in a short window with motion allowed', { tag: '@full' }, () => {
	// The room slides into its place after it's let go: nothing more scrolls under it meanwhile.
	test.use({ viewport: { width: 1280, height: 140 }, contextOptions: { reducedMotion: 'no-preference' } });

	test('the sidebar stops scrolling as soon as a room carried to its edge is let go', async ({ preview, page }) => {
		await openGeneral(preview);
		await row(page, 'general').scrollIntoViewIfNeeded();
		const scroller = await page.getByTestId('room-list').evaluate((list) => {
			let node: HTMLElement | null = list;
			while (node && !/(auto|scroll)/.test(getComputedStyle(node).overflowY)) node = node.parentElement;
			return node!.getBoundingClientRect().toJSON() as DOMRect;
		});
		const from = await middle(page, 'general');
		await page.mouse.move(from.x, from.y);
		await page.mouse.down();
		await page.mouse.move(from.x, from.y + 12, { steps: 3 });
		await page.mouse.move(from.x, scroller.bottom - 2, { steps: 4 });
		// From the release, each frame while it slides into place (its copy still shown); once it's down the threads
		// come back, and the browser keeps what's in view where it was, which may scroll.
		await page.getByTestId('room-list').evaluate((list, id) => {
			let node: HTMLElement | null = list;
			while (node && !/(auto|scroll|hidden)/.test(getComputedStyle(node).overflowY)) node = node.parentElement;
			const seen: number[] = [];
			(window as unknown as { scrolls: Promise<number[]> }).scrolls = new Promise((done) => {
				addEventListener('mouseup', () => {
					const each = () => (document.getElementById(id) ? (seen.push(node!.scrollTop), requestAnimationFrame(each)) : done(seen));
					each();
				}, { capture: true, once: true });
			});
		}, CARRIED_ID);
		await page.mouse.up();
		const scrolls = await page.evaluate(() => (window as unknown as { scrolls: Promise<number[]> }).scrolls);
		expect(scrolls.length).toBeGreaterThan(0);
		expect(new Set(scrolls).size).toBe(1);
	});
});

test.describe('room order, with pointer moves out of step with frames', { tag: '@full' }, () => {
	test.use(DEVICES.desktop);

	test('a room carried away from the list lands where it’s seen, however often the pointer reports', async ({ preview, page }) => {
		await openGeneral(preview);
		const from = await middle(page, 'general');
		await page.mouse.move(from.x, from.y);
		await page.mouse.down();
		await page.mouse.move(from.x, from.y + 12, { steps: 3 });
		// Moves well off the list, more often than frames are drawn, as some browsers send them: right after each, before
		// any frame, the room is still in the list's column. Every 3ms for half a second: some hundred moves, a few to
		// each of some thirty frames.
		const strays = await page.getByTestId('room-list').evaluate((list, id) => new Promise<number>((done) => {
			let i = 0;
			let stray = 0;
			const timer = setInterval(() => {
				dispatchEvent(new MouseEvent('mousemove', { clientX: 700 + (i++ % 30), clientY: 600, buttons: 1 }));
				const carried = document.getElementById(id)!.getBoundingClientRect();
				if (Math.abs(carried.left - list.getBoundingClientRect().left) > 1) stray++;
			}, 3);
			setTimeout(() => (clearInterval(timer), done(stray)), 500);
		}), CARRIED_ID);
		expect(strays).toBe(0);
		// The list has made way for it where it's seen, at the end, before it's let go.
		await expect.poll(() => order(page)).toEqual(['engineering', 'general']);
		await page.mouse.up();
		await expect.poll(() => order(page)).toEqual(['engineering', 'general']);
	});
});

test.describe('folding a room, with motion allowed', { tag: '@full' }, () => {
	// The suite runs with reduced motion, which leaves the rooms nothing to animate: this checks they don't when they could.
	test.use({ ...DEVICES.desktop, contextOptions: { reducedMotion: 'no-preference' } });

	test('a click on the open room that drifts a little folds it, rather than lifting it, and nothing in the list animates', async ({ preview, page }) => {
		await openGeneral(preview);
		const from = await middle(page, 'general');
		await page.mouse.move(from.x, from.y);
		await page.mouse.down();
		await page.mouse.move(from.x + 5, from.y + 1, { steps: 2 });
		await page.mouse.up();
		await expect(page.getByRole('button', { name: 'Show all threads in general' })).toBeVisible();
		await expect(threadLists(page)).toHaveCount(0);
		expect(await order(page)).toEqual(['general', 'engineering']);
		// The rooms below close up at once: no animation in the list as it folds.
		const moving = await page.getByTestId('room-list').evaluate((list) => document.getAnimations().filter((animation) => {
			const target = (animation.effect as KeyframeEffect | null)?.target;
			return target instanceof Element && list.contains(target);
		}).length);
		expect(moving).toBe(0);
	});

	test('the open room, in the middle of its section, lifted and let go where it was stays where it was', async ({ preview, page }) => {
		await openGeneral(preview);
		// A third room, and general moved between the other two.
		await page.getByRole('button', { name: 'Create room', exact: true }).click();
		const dialog = page.getByRole('dialog');
		await dialog.getByRole('textbox', { name: 'Room title', exact: true }).fill('Zeta');
		await dialog.getByRole('button', { name: 'Create room', exact: true }).click();
		await expect(dialog).toBeHidden();
		await expect(rows(page)).toHaveCount(3);
		await row(page, 'general').click();
		await expect(preview.heading()).toHaveText('general');
		await row(page, 'general').focus();
		await page.keyboard.press('Alt+ArrowDown');
		await expect.poll(async () => (await order(page))[1]).toBe('general');
		await expect(threadLists(page)).toHaveCount(1);
		const before = await order(page);
		// Its own threads fold away as it lifts, and its copy shrinks to a row: it stays over its slot as it does.
		const from = await middle(page, 'general');
		await page.mouse.move(from.x, from.y);
		await page.mouse.down();
		await page.mouse.move(from.x, from.y + 10, { steps: 3 });
		await expect(threadLists(page)).toHaveCount(0);
		await page.waitForTimeout(400);
		await page.mouse.up();
		await expect(threadLists(page)).toHaveCount(1);
		expect(await order(page)).toEqual(before);
	});
});

test.describe('room order, by touch', () => {
	test.use({ ...DEVICES.tablet, hasTouch: true });

	/**
	 * Touches through the browser's own input (CDP), as a finger's: Playwright can tap, but can't hold and move one.
	 * `tap` is down for a moment, well short of the hold that lifts a room.
	 */
	async function finger(context: BrowserContext, page: Page) {
		const cdp = await context.newCDPSession(page);
		const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', x = 0, y = 0) =>
			cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
		const tap = async (x: number, y: number) => {
			await touch('touchStart', x, y);
			await page.waitForTimeout(60);
			await touch('touchEnd');
			await nextFrame(page);
		};
		return { touch, tap };
	}

	test('a swipe across the rooms doesn’t carry one, one held lifts to be dragged, and a tap opens a thread or a room', async ({ preview, page, context }) => {
		await openGeneral(preview);
		const { touch, tap } = await finger(context, page);
		await test.step('a swipe across the rooms doesn’t carry one', async () => {
			const from = await middle(page, 'engineering');
			await touch('touchStart', from.x, from.y);
			for (let i = 1; i <= 6; i++) await touch('touchMove', from.x, from.y - i * 10);
			await touch('touchEnd');
			// Held past the time a hold takes, nothing lifts: the swipe let it go.
			await page.waitForTimeout(500);
			await expect(threadLists(page)).toHaveCount(1);
			expect(await order(page)).toEqual(['general', 'engineering']);
		});
		await test.step('a room held and let go without moving stays where it was, and isn’t opened', async () => {
			const from = await middle(page, 'engineering');
			await touch('touchStart', from.x, from.y);
			await expect(threadLists(page)).toHaveCount(0);
			await touch('touchEnd');
			await expect(threadLists(page)).toHaveCount(1);
			// The browser's own click after the hold, were it let through, would open it.
			await page.waitForTimeout(300);
			await expect(preview.heading()).toHaveText('general');
			expect(await order(page)).toEqual(['general', 'engineering']);
		});
		await test.step('a room held lifts though its finger drifts a little, and can then be dragged to another place', async () => {
			const from = await middle(page, 'engineering');
			await touch('touchStart', from.x, from.y);
			// A still finger's drift, a few pixels each way, isn't a scroll. Chromium keeps moves that short from the page
			// (until one goes past its own scroll threshold, some 15px), so it's sent as Safari or Firefox would send it.
			await row(page, 'engineering').evaluate((button, [x, y]) => {
				const touch = new Touch({ identifier: 0, target: button, clientX: x, clientY: y });
				button.dispatchEvent(new TouchEvent('touchmove', { bubbles: true, cancelable: true, touches: [touch], targetTouches: [touch], changedTouches: [touch] }));
			}, [from.x + 3, from.y + 3]);
			await expect(threadLists(page)).toHaveCount(0);
			const to = await middle(page, 'general');
			for (let i = 1; i <= 12; i++) await touch('touchMove', from.x, from.y + (to.top + 4 - from.y) * (i / 12));
			await expect.poll(() => order(page)).toEqual(['engineering', 'general']);
			await touch('touchEnd');
			await expect.poll(() => order(page)).toEqual(['engineering', 'general']);
			await expect(threadLists(page)).toHaveCount(1);
			await expect(preview.heading()).toHaveText('general');
		});
		await test.step('a tap on a thread opens the thread', async () => {
			const thread = (await deployThread(page).boundingBox())!;
			await tap(thread.x + thread.width / 2, thread.y + thread.height / 2);
			await expect(preview.heading()).toHaveText('general › Deploy checklist');
		});
		// Last: it opens another room.
		await test.step('a tap opens a room', async () => {
			const room = await middle(page, 'engineering');
			await tap(room.x, room.y);
			await expect(preview.heading()).toHaveText('engineering');
		});
	});
});

test.describe('folding a room on a phone', () => {
	test.use(DEVICES.phone);

	// A tap is one pick: were it two (the drag code clicking after a tap, as the browser does), this fold would undo itself.
	test('tapping the open room folds its threads in the rooms list, which stays, its › going back to the room', async ({ preview, page }) => {
		await preview.open('#room=general');
		await preview.roomsPane();
		// The drag code that listens to the tap is there, so this checks it adds nothing to it.
		await draggable(page);
		await expect(threadLists(page)).toHaveCount(1);
		await preview.press(row(page, 'general'));
		await expect(page.getByTestId('room-list')).toBeVisible();
		await expect(page.getByRole('button', { name: 'Show all threads in general' })).toBeVisible();
		await expect(threadLists(page)).toHaveCount(0);
		await preview.press(row(page, 'general'));
		await expect(threadLists(page)).toHaveCount(1);
		await preview.press(page.getByRole('button', { name: 'Back to general' }));
		await expect(page.getByTestId('room-list')).toBeHidden();
		await expect(preview.heading()).toHaveText('general');
	});
});
