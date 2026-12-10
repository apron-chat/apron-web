import type { Page } from '@playwright/test';
import { NOW } from '../scripts/qa/lib/helpers.js';
import { OFFSITE } from './mock-server';
import { DEVICES, expect, test, type Frame } from './fixtures';

/**
 * History kept on this device (`$lib/history`): a session saved here (a token the server resumes with) keeps
 * its rooms in IndexedDB, and a reload shows what it had and asks the server only for what came since its
 * checkpoint, as a reconnect does. On `/` against a scripted server, since `/__preview` keeps nothing.
 */

test.use(DEVICES.desktop);

const DAY = 24 * 60 * 60 * 1000;
/** The longest a batch of changes waits to be written (`FLUSH_MS`, `$lib/history/history-keeper`). */
const FLUSH_MS = 2_000;
const ada = { user_id: 'ada', name: 'Ada' };
const you = { user_id: 'kept_1', name: 'Kept' };

/**
 * A server with one room of `messages`, a guest sign-in that hands out a token, and a token resume. `server` adds to
 * its `server` frame, which it sends once `ready` lets it. With `guest`, the sign-in hands out no token: a guest's
 * session, which this device keeps nothing of.
 */
async function keptServer(page: Page, messages: Array<Record<string, unknown>>, frames: Frame[], options: { server?: Record<string, unknown>; ready?: () => Promise<void>; older?: () => Promise<void>; createdAt?: string; floor?: () => string | undefined; guest?: boolean } = {}): Promise<void> {
	await page.route(OFFSITE, (route) => route.abort());
	await page.routeWebSocket(/.*/, (ws) => {
		const latest = () => String(messages.at(-1)!.log_id);
		// Where the server's history starts: its first message, or later (`floor`), once it has let go of the rest.
		const floor = () => options.floor?.() ?? String(messages[0].log_id);
		// Made with its first message, or earlier (`createdAt`): retention since took what came before that message.
		const general = () => ({ room_id: 'general', title: 'General', log_id: options.createdAt ?? String(messages[0].log_id), latest_log_id: latest(), history_log_id: floor(), members: [{ user_id: you.user_id }, { user_id: ada.user_id }] });
		ws.onMessage((data) => {
			const frame = JSON.parse(String(data));
			frames.push(frame);
			const reply = (result: unknown) => frame.id !== undefined && ws.send(JSON.stringify({ id: frame.id, result }));
			const params = frame.params ?? {};
			switch (frame.method) {
				case 'ping': return ws.send(JSON.stringify({ method: 'pong' }));
				case 'auth': return reply(options.guest ? { you } : { you, token: 'kept-token' });
				case 'room_list': return reply({ joined: [general()], users: [you, messages[0].from ?? ada] });
				case 'history': {
					const after = params.after === undefined ? -Infinity : Number(params.after);
					const before = params.before === undefined ? Infinity : Number(params.before);
					const limit = Math.min(Number(params.limit) || 200, 200);
					const all = messages.filter((message) => Number(message.log_id) >= Math.max(after, Number(floor())) && Number(message.log_id) <= before);
					const page = params.after !== undefined ? all.slice(0, limit) : all.slice(-limit);
					// An older page (`before`) waits for `older`, where given.
					if (params.before !== undefined && options.older) return void options.older().then(() => answer(page, all));
					return answer(page, all);
				}
				default:
					if (frame.id !== undefined) reply({});
			}
			function answer(page: Array<Record<string, unknown>>, all: Array<Record<string, unknown>>) {
				return reply({ messages: page, more: all.length > page.length, latest_log_id: latest(), history_log_id: floor(),
						...(page.length ? { first_log_id: page[0].log_id, last_log_id: page.at(-1)!.log_id } : {}) });
			}
		});
		const server = { apron: 11, agent: 'apron-e2e-kept', auth: ['guest', 'token'], ping: 60, capabilities: ['history', 'rooms'], ...options.server };
		void (options.ready?.() ?? Promise.resolve()).then(() => ws.send(JSON.stringify({ method: 'server', params: server })));
	});
}

/** How many history databases this device has: one per account on each server. */
function keptServers(page: Page): Promise<number> {
	return page.evaluate(async () => (await indexedDB.databases()).filter((entry) => entry.name?.startsWith('apron-history:')).length);
}

/**
 * How many messages are kept on this device once what waits to be written has been: the page's clock moves on past
 * each wait, rather than the test waiting for it in real time.
 */
async function keptAfterFlush(page: Page, count: number): Promise<void> {
	await expect.poll(async () => {
		await page.clock.fastForward(FLUSH_MS);
		return keptMessages(page);
	}, { intervals: [0] }).toBe(count);
}

/** How many messages are kept on this device, for every server and account. */
function keptMessages(page: Page): Promise<number> {
	return page.evaluate(async () => {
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

test('a reload shows what it kept, and asks only for what came since', async ({ page }) => {
	const base = process.env.E2E_URL;
	await page.clock.install();
	await page.clock.setFixedTime(NOW);
	const start = NOW.getTime() - 2 * DAY;
	const message = (n: number, text = `Message ${n}`) => ({ message_id: String(start + n * 1000), log_id: String(start + n * 1000), room_id: 'general', from: ada, body: { text } });
	const messages = Array.from({ length: 80 }, (_, n) => message(n));
	const frames: Frame[] = [];
	await keptServer(page, messages, frames);

	await page.goto(`${base}/`);
	await expect(page.getByText('Message 79', { exact: true })).toBeVisible();
	// Written within a couple of seconds, or as the tab hides: the room's checkpoint with its messages.
	await keptAfterFlush(page, 80);
	expect(await keptServers(page)).toBe(1);

	messages.push(message(80, 'While you were away'));
	frames.length = 0;
	await page.reload();
	await expect(page.getByText('While you were away')).toBeVisible();
	await expect(page.getByText('Message 79', { exact: true })).toBeVisible();
	const history = frames.filter((frame) => frame.method === 'history').map((frame) => frame.params ?? {});
	expect(history.length).toBeGreaterThan(0);
	expect(history.every((params) => params.after !== undefined)).toBe(true);
	expect(frames.find((frame) => frame.method === 'auth')?.params).toMatchObject({ scheme: 'token' });

	// Kept for 30 days unless changed; keeping nothing removes what is kept.
	await page.getByRole('button', { name: /^Open preferences/ }).click();
	const preferences = page.getByRole('dialog', { name: 'Preferences' });
	await preferences.getByRole('navigation').getByRole('button', { name: 'History' }).click();
	const retention = preferences.getByTestId('history-retention');
	await expect(retention).toHaveValue('30');
	await retention.selectOption('off');
	await expect.poll(() => keptServers(page)).toBe(0);
});

test('a reload opens at the New divider above what came since, not at the latest it then catches up to', async ({ page }) => {
	const base = process.env.E2E_URL;
	await page.clock.install();
	await page.clock.setFixedTime(NOW);
	const start = NOW.getTime() - 2 * DAY;
	const message = (n: number) => ({ message_id: String(start + n * 1000), log_id: String(start + n * 1000), room_id: 'general', from: ada, body: { text: `Message ${n}` } });
	const messages = Array.from({ length: 80 }, (_, n) => message(n));
	await keptServer(page, messages, []);

	// Read to the latest, and kept.
	await page.goto(`${base}/`);
	await expect(page.getByText('Message 79', { exact: true })).toBeInViewport();
	await keptAfterFlush(page, 80);

	// Away: 40 more. The reload shows what it kept before they arrive, but opens at the first of them once they have.
	messages.push(...Array.from({ length: 40 }, (_, n) => message(80 + n)));
	await page.reload();
	await expect(page.locator('.ap-divider-new')).toBeInViewport();
	await expect(page.getByText('Message 80', { exact: true })).toBeInViewport();
	await expect(page.getByText('Message 119', { exact: true })).not.toBeInViewport();
});

test('a link to a message that came while away opens at it once the room has caught up, not saying it isn’t there', async ({ page }) => {
	const base = process.env.E2E_URL;
	await page.clock.install();
	await page.clock.setFixedTime(NOW);
	const start = NOW.getTime() - 2 * DAY;
	const message = (n: number) => ({ message_id: String(start + n * 1000), log_id: String(start + n * 1000), room_id: 'general', from: ada, body: { text: `Message ${n}` } });
	const messages = Array.from({ length: 80 }, (_, n) => message(n));
	await keptServer(page, messages, []);
	await page.goto(`${base}/`);
	await expect(page.getByText('Message 79', { exact: true })).toBeInViewport();
	await keptAfterFlush(page, 80);

	// Away: 40 more, and a link (or a notification) to one of them opens the app.
	messages.push(...Array.from({ length: 40 }, (_, n) => message(80 + n)));
	// Opened afresh, as a link or a notification opens the app: not a change to the open page's fragment.
	await page.goto('about:blank');
	await page.goto(`${base}/#room=general&message=${message(100).message_id}`);
	await expect(page.getByText('Message 100', { exact: true })).toBeInViewport();
	await expect(page.getByText('The linked message isn’t available here.')).toHaveCount(0);
	await expect(page).toHaveURL(/#room=general$/);
});

test('a reload quotes a reply to a message from before what it restored, from what it kept, and jumps to it from there', async ({ page }) => {
	const base = process.env.E2E_URL;
	await page.clock.install();
	await page.clock.setFixedTime(NOW);
	const start = NOW.getTime() - 2 * DAY;
	const message = (n: number) => ({ message_id: String(start + n * 1000), log_id: String(start + n * 1000), room_id: 'general', from: ada, body: { text: `Message ${n}` } });
	// More than a reload restores and pages back to as the room opens, so the third stays out of reach.
	const messages = Array.from({ length: 300 }, (_, n) => message(n));
	// The newest replies to the third.
	messages[299] = { ...message(299), body: { text: 'Back to this' }, reply_to: { message_id: messages[2].message_id } } as typeof messages[number];
	const frames: Frame[] = [];
	await keptServer(page, messages, frames);
	const quoted = page.locator(`article[data-message-id="${messages[2].message_id}"]`);
	// Read back to it (a link to it pages back), so all of it is kept.
	await page.goto(`${base}/#room=general&message=${messages[2].message_id}`);
	await expect(quoted).toBeInViewport();
	await keptAfterFlush(page, 300);

	await page.goto('about:blank');
	frames.length = 0;
	await page.goto(`${base}/`);
	const reply = page.locator('article').filter({ hasText: 'Back to this' });
	await expect(reply.getByTestId('reply-reference')).toContainText('Message 2');
	await expect(page.getByText('Message unavailable')).toHaveCount(0);
	// Not loaded: the quote pages back to it, from what this device kept rather than the server.
	await expect(quoted).toHaveCount(0);
	await reply.getByTestId('reply-reference').click();
	await expect(quoted).toBeInViewport();
	await expect(quoted).toBeFocused();
	expect(frames.filter((frame) => frame.method === 'history' && frame.params?.before !== undefined)).toEqual([]);
});

test('a quote of a message a page or so back from what is loaded loads it by itself, with no bar', async ({ page }) => {
	const base = process.env.E2E_URL;
	await page.clock.install();
	await page.clock.setFixedTime(NOW);
	const start = NOW.getTime() - 2 * DAY;
	const message = (n: number) => ({ message_id: String(start + n * 1000), log_id: String(start + n * 1000), room_id: 'general', from: ada, body: { text: `Message ${n}` } });
	const messages = Array.from({ length: 300 }, (_, n) => message(n));
	messages[299] = { ...message(299), body: { text: 'Back to this' }, reply_to: { message_id: messages[2].message_id } } as typeof messages[number];
	await keptServer(page, messages, []);
	await page.goto(`${base}/`);
	await expect(page.locator('article').filter({ hasText: 'Back to this' }).getByTestId('reply-reference')).toContainText('Message 2');
	await expect(page.getByTestId('history-job')).toHaveCount(0);
});

test('a quote of a message further back finds it from the server when followed, with its progress, or says it isn’t there', async ({ page }) => {
	const base = process.env.E2E_URL;
	await page.clock.install();
	await page.clock.setFixedTime(NOW);
	const start = NOW.getTime() - 2 * DAY;
	const message = (n: number) => ({ message_id: String(start + n * 1000), log_id: String(start + n * 1000), room_id: 'general', from: ada, body: { text: `Message ${n}` } });
	const messages = Array.from({ length: 900 }, (_, n) => message(n));
	// The newest replies to the third, far older than the newest page; the one before it to a message there isn't.
	messages[899] = { ...message(899), body: { text: 'Back to this' }, reply_to: { message_id: messages[2].message_id } } as typeof messages[number];
	messages[898] = { ...message(898), body: { text: 'And to nothing' }, reply_to: { message_id: String(start + 500) } } as typeof messages[number];
	const frames: Frame[] = [];
	// Older pages wait for the test to let them go, once the room has opened.
	let held: Promise<void> | undefined;
	await keptServer(page, messages, frames, { older: () => held ?? Promise.resolve() });
	await page.goto(`${base}/`);
	const quote = page.locator('article').filter({ hasText: 'Back to this' }).getByTestId('reply-reference');
	const nothing = page.locator('article').filter({ hasText: 'And to nothing' }).getByTestId('reply-reference');
	await expect(quote).toHaveText('Message not loaded');
	await expect(nothing).toHaveText('Message not loaded');
	const quoted = page.locator(`article[data-message-id="${messages[2].message_id}"]`);
	await expect(quoted).toHaveCount(0);
	// What the room has loaded is kept on this device by now, as it is a moment after it opens: the job fills what is
	// kept from the server, and knows from the start about how far that is. (Followed sooner, it pages the room back as
	// reading back does, and guesses from what the room has loaded: see the next test.)
	await expect.poll(() => keptMessages(page)).toBeGreaterThan(0);
	let release = () => {};
	held = new Promise<void>((resolve) => (release = resolve));
	await quote.click();
	// On its way: how far it has got, of about how many, and a way to stop it.
	const job = page.getByTestId('history-job');
	await expect(job).toContainText(/Loading history from server: 0 of ~\d/);
	await expect(page.getByRole('button', { name: 'Stop loading' })).toBeVisible();
	held = undefined;
	release();
	await expect(quoted).toBeInViewport();
	await expect(quoted).toBeFocused();
	await expect(job).toHaveCount(0);
	expect(frames.some((frame) => frame.method === 'history' && frame.params?.before !== undefined)).toBe(true);
	await expect(quote).toContainText('Message 2');
	// Looked for back to where it would be, and it isn't there.
	await nothing.click();
	await expect(nothing).toHaveText('Message unavailable');
});

test('where this device keeps nothing, the bar says about how far it has to go before the first page comes', async ({ page }) => {
	const base = process.env.E2E_URL;
	await page.clock.install();
	await page.clock.setFixedTime(NOW);
	const start = NOW.getTime() - 2 * DAY;
	const message = (n: number) => ({ message_id: String(start + n * 1000), log_id: String(start + n * 1000), room_id: 'general', from: ada, body: { text: `Message ${n}` } });
	const messages = Array.from({ length: 900 }, (_, n) => message(n));
	messages[899] = { ...message(899), body: { text: 'Back to this' }, reply_to: { message_id: messages[2].message_id } } as typeof messages[number];
	// Older pages wait for the test to let them go, once the room has opened.
	let held: Promise<void> | undefined;
	await keptServer(page, messages, [], { guest: true, older: () => held ?? Promise.resolve() });
	await page.goto(`${base}/`);
	const quote = page.locator('article').filter({ hasText: 'Back to this' }).getByTestId('reply-reference');
	await expect(quote).toHaveText('Message not loaded');
	let release = () => {};
	held = new Promise<void>((resolve) => (release = resolve));
	await quote.click();
	// Paged as reading back does, the first page on its way: about how far, by the pace of what the room has loaded.
	const job = page.getByTestId('history-job');
	await expect(job).toHaveText(/^Loading history from server: 0 of ~\d[\d,]* messages$/);
	expect(await keptServers(page)).toBe(0);
	held = undefined;
	release();
	await expect(page.locator(`article[data-message-id="${messages[2].message_id}"]`)).toBeInViewport();
	await expect(job).toHaveCount(0);
});

test('a jump far back draws the message and what is around it, and leaves what lies between behind Load history gap', async ({ page }) => {
	const base = process.env.E2E_URL;
	await page.clock.install();
	await page.clock.setFixedTime(NOW);
	const start = NOW.getTime() - 2 * DAY;
	const message = (n: number) => ({ message_id: String(start + n * 1000), log_id: String(start + n * 1000), room_id: 'general', from: ada, body: { text: `Message ${n}` } });
	const messages = Array.from({ length: 900 }, (_, n) => message(n));
	messages[899] = { ...message(899), body: { text: 'Back to this' }, reply_to: { message_id: messages[2].message_id } } as typeof messages[number];
	await keptServer(page, messages, []);
	await page.goto(`${base}/`);
	const list = page.getByTestId('message-list');
	await page.locator('article').filter({ hasText: 'Back to this' }).getByTestId('reply-reference').click();
	await expect(page.locator(`article[data-message-id="${messages[2].message_id}"]`)).toBeInViewport();
	// Hundreds loaded, a few drawn: the message, what is around it, and what was shown before.
	const gap = page.getByTestId('history-gap');
	await expect(gap).toBeAttached();
	await expect(gap).toContainText(/\d+ messages not shown/);
	expect(await list.locator('article').count()).toBeLessThan(200);
	await gap.getByRole('button', { name: 'Load history gap' }).click();
	await expect(gap).toHaveCount(0);
	await expect.poll(() => list.locator('article').count()).toBeGreaterThanOrEqual(900);
});

test('filling this device’s history from the server draws nothing in the room while it goes', async ({ page }) => {
	const base = process.env.E2E_URL;
	await page.clock.install();
	await page.clock.setFixedTime(NOW);
	const start = NOW.getTime() - 2 * DAY;
	const message = (n: number) => ({ message_id: String(start + n * 1000), log_id: String(start + n * 1000), room_id: 'general', from: ada, body: { text: `Message ${n}` } });
	const messages = Array.from({ length: 1400 }, (_, n) => message(n));
	messages[1399] = { ...message(1399), body: { text: 'Back to this' }, reply_to: { message_id: messages[2].message_id } } as typeof messages[number];
	// Each older page waits for the test to let it go, once the room has opened.
	const waiting: Array<() => void> = [];
	let gated = false;
	await keptServer(page, messages, [], { older: () => (gated ? new Promise<void>((resolve) => waiting.push(resolve)) : Promise.resolve()) });
	await page.goto(`${base}/`);
	const list = page.getByTestId('message-list');
	const quote = page.locator('article').filter({ hasText: 'Back to this' }).getByTestId('reply-reference');
	await expect(quote).toHaveText('Message not loaded');
	const ids = () => list.evaluate((el) => [...el.querySelectorAll('article[data-message-id]')].map((row) => row.getAttribute('data-message-id')).join(' '));
	const drawn = await ids();
	gated = true;
	await quote.click();
	// A thousand messages filled in, five pages of 200, the room as it was all the while.
	for (let page_ = 0; page_ < 5; page_++) {
		await expect.poll(() => waiting.length).toBe(1);
		expect(await ids()).toBe(drawn);
		waiting.shift()!();
	}
	await expect(page.getByTestId('history-job')).toContainText(/Loading history from server: 1,000 of ~/);
	gated = false;
	while (waiting.length) waiting.shift()!();
	await expect(page.locator(`article[data-message-id="${messages[2].message_id}"]`)).toBeInViewport();
});

test('a load of older history stops when cancelled, keeping what it loaded', async ({ page }) => {
	const base = process.env.E2E_URL;
	await page.clock.install();
	await page.clock.setFixedTime(NOW);
	const start = NOW.getTime() - 2 * DAY;
	const message = (n: number) => ({ message_id: String(start + n * 1000), log_id: String(start + n * 1000), room_id: 'general', from: ada, body: { text: `Message ${n}` } });
	const messages = Array.from({ length: 900 }, (_, n) => message(n));
	messages[899] = { ...message(899), body: { text: 'Back to this' }, reply_to: { message_id: messages[2].message_id } } as typeof messages[number];
	const frames: Frame[] = [];
	let held: Promise<void> | undefined;
	await keptServer(page, messages, frames, { older: () => held ?? Promise.resolve() });
	await page.goto(`${base}/`);
	const quote = page.locator('article').filter({ hasText: 'Back to this' }).getByTestId('reply-reference');
	await expect(quote).toHaveText('Message not loaded');
	held = new Promise<void>(() => {});
	await quote.click();
	await expect(page.getByTestId('history-job')).toBeVisible();
	await page.getByRole('button', { name: 'Stop loading' }).click();
	await expect(page.getByTestId('history-job')).toHaveCount(0);
	await expect(quote).toHaveText('Message not loaded');
});

test('a quote of a message older than the retention isn’t loaded, and the bar says so, with a way to change it', async ({ page }) => {
	const base = process.env.E2E_URL;
	await page.clock.install();
	await page.clock.setFixedTime(NOW);
	const start = NOW.getTime() - 2 * DAY;
	const message = (n: number) => ({ message_id: String(start + n * 1000), log_id: String(start + n * 1000), room_id: 'general', from: ada, body: { text: `Message ${n}` } });
	// Kept for 30 days unless changed: the first is from 40 days ago.
	const old = { ...message(0), message_id: String(NOW.getTime() - 40 * DAY), log_id: String(NOW.getTime() - 40 * DAY), body: { text: 'Long ago' } };
	const messages = [old, ...Array.from({ length: 600 }, (_, n) => message(n + 1))];
	messages[600] = { ...message(600), body: { text: 'Back to this' }, reply_to: { message_id: old.message_id } } as typeof messages[number];
	const frames: Frame[] = [];
	await keptServer(page, messages, frames);
	await page.goto(`${base}/`);
	const quote = page.locator('article').filter({ hasText: 'Back to this' }).getByTestId('reply-reference');
	await expect(quote).toHaveText('Message not loaded');
	const asked = frames.length;
	await quote.click();
	await expect(page.getByTestId('history-job')).toHaveText('That’s older than your history retention (30 days), so it isn’t loaded.');
	// Nothing asked of the server for it.
	expect(frames.slice(asked).filter((frame) => frame.method === 'history')).toEqual([]);
	await page.getByRole('button', { name: 'Change retention' }).click();
	await expect(page.getByTestId('history-job')).toHaveCount(0);
	await expect(page.getByRole('dialog', { name: /Preferences/ })).toBeVisible();
});

test('the top of a room whose history retention cut short says where history ends: here, this device’s and the server’s both', async ({ page }) => {
	const base = process.env.E2E_URL;
	await page.clock.install();
	await page.clock.setFixedTime(NOW);
	const start = NOW.getTime() - 2 * DAY;
	const message = (n: number) => ({ message_id: String(start + n * 1000), log_id: String(start + n * 1000), room_id: 'general', from: ada, body: { text: `Message ${n}` } });
	const messages = Array.from({ length: 20 }, (_, n) => message(n));
	// Made a week before its oldest message still there.
	await keptServer(page, messages, [], { createdAt: String(start - 7 * DAY) });
	await page.goto(`${base}/`);
	await expect(page.getByText('Message 19', { exact: true })).toBeVisible();
	const end = page.getByTestId('history-end');
	await expect(end).toHaveAttribute('aria-label', 'History ends here');
	// At the head of the timeline, above its first message.
	expect(await page.getByTestId('message-list').evaluate((list) => {
		const line = list.querySelector('[data-testid="history-end"]')!;
		const first = list.querySelector('article[data-message-id]')!;
		return Boolean(line.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING);
	})).toBe(true);
});

test('with history not kept on this device, the line says the server’s history ends there', async ({ page }) => {
	const base = process.env.E2E_URL;
	await page.clock.install();
	await page.clock.setFixedTime(NOW);
	const start = NOW.getTime() - 2 * DAY;
	const messages = Array.from({ length: 20 }, (_, n) => ({ message_id: String(start + n * 1000), log_id: String(start + n * 1000), room_id: 'general', from: ada, body: { text: `Message ${n}` } }));
	await page.addInitScript(() => localStorage.setItem('apron.historyRetention', 'off'));
	await keptServer(page, messages, [], { createdAt: String(start - 7 * DAY) });
	await page.goto(`${base}/`);
	await expect(page.getByText('Message 19', { exact: true })).toBeVisible();
	await expect(page.getByTestId('history-end')).toHaveAttribute('aria-label', 'Server history ends here');
});

test('a room whose history reaches its start has no such line', async ({ page }) => {
	const base = process.env.E2E_URL;
	await page.clock.install();
	await page.clock.setFixedTime(NOW);
	const start = NOW.getTime() - 2 * DAY;
	const messages = Array.from({ length: 20 }, (_, n) => ({ message_id: String(start + n * 1000), log_id: String(start + n * 1000), room_id: 'general', from: ada, body: { text: `Message ${n}` } }));
	await keptServer(page, messages, []);
	await page.goto(`${base}/`);
	await expect(page.getByText('Message 19', { exact: true })).toBeVisible();
	await expect(page.getByTestId('history-end')).toHaveCount(0);
});

test('history kept on this device outlasts the server’s: reading back reaches it, past where the server’s ends, and search finds it', async ({ page }) => {
	const base = process.env.E2E_URL;
	await page.clock.install();
	await page.clock.setFixedTime(NOW);
	const start = NOW.getTime() - 2 * DAY;
	const message = (n: number, text = `Message ${n}`) => ({ message_id: String(start + n * 1000), log_id: String(start + n * 1000), room_id: 'general', from: ada, body: { text } });
	const messages = Array.from({ length: 60 }, (_, n) => message(n, n === 5 ? 'The needle only this device has' : `Message ${n}`));
	let floor: string | undefined;
	await keptServer(page, messages, [], { floor: () => floor });
	await page.goto(`${base}/`);
	const list = page.getByTestId('message-list');
	await expect(async () => {
		await list.evaluate((el) => (el.scrollTop = 0));
		await expect(page.getByText('Message 0', { exact: true })).toBeVisible({ timeout: 500 });
	}).toPass();
	await keptAfterFlush(page, 60);

	// The server lets go of its older half; this device keeps it, to its own retention.
	floor = messages[30].log_id;
	await page.reload();
	await expect(page.getByText('Message 59', { exact: true })).toBeVisible();
	const top = page.getByTestId('history-end');
	await expect(async () => {
		await list.evaluate((el) => (el.scrollTop = 0));
		await expect(top).toBeVisible({ timeout: 500 });
	}).toPass();
	await expect(top).toHaveAttribute('aria-label', 'Local history ends here');
	await expect(page.getByText('Message 0', { exact: true })).toBeAttached();
	// Where the server's history ends: between the last message only this device has and the server's first.
	const order = await list.evaluate((el) => [...el.querySelectorAll('[data-testid="server-history-end"], article[data-message-id]')].map((node) => node.getAttribute('data-testid') ?? node.textContent!.match(/Message \d+/)?.[0] ?? ''));
	const line = order.indexOf('server-history-end');
	expect(order.slice(line - 1, line + 2)).toEqual(['Message 29', 'server-history-end', 'Message 30']);
	// Only this device has it: no reply, which the server would refuse.
	const local = page.locator('article').filter({ hasText: 'Message 29' });
	await local.hover();
	await expect(local.getByRole('button', { name: 'Reply to message' })).toHaveCount(0);
	const server = page.locator('article').filter({ hasText: 'Message 30' });
	await server.hover();
	await expect(server.getByRole('button', { name: 'Reply to message' })).toHaveCount(1);

	// Search reaches it too.
	await page.keyboard.press('ControlOrMeta+Alt+/');
	const search = page.getByRole('dialog', { name: 'Search Local History' });
	await search.getByRole('combobox').fill('needle only this device');
	await expect(search.getByTestId('search-results').getByRole('option')).toHaveCount(1);
});

test('reading back loads the page before well ahead of the top, not once the reader is there', async ({ page }) => {
	const base = process.env.E2E_URL;
	await page.clock.install();
	await page.clock.setFixedTime(NOW);
	const start = NOW.getTime() - 2 * DAY;
	const message = (n: number) => ({ message_id: String(start + n * 1000), log_id: String(start + n * 1000), room_id: 'general', from: ada, body: { text: `Message ${n}` } });
	const messages = Array.from({ length: 600 }, (_, n) => message(n));
	const frames: Frame[] = [];
	await keptServer(page, messages, frames);
	await page.goto(`${base}/`);
	await expect(page.getByText('Message 599', { exact: true })).toBeVisible();
	const list = page.getByTestId('message-list');
	const older = () => frames.filter((frame) => frame.method === 'history' && frame.params?.before !== undefined).length;
	const asked = older();
	// A screen and a half from the top: far from it still, but within two screens.
	await list.evaluate((node) => node.scrollTo({ top: node.clientHeight * 1.5 }));
	await expect.poll(older).toBeGreaterThan(asked);
	// What landed above keeps the reader where they were, further from the top now.
	await expect.poll(() => list.evaluate((node) => node.scrollTop > node.clientHeight * 2)).toBe(true);
});

test('reading on back while the page before is on its way, the reader stays where they read to once it lands', async ({ page }) => {
	const base = process.env.E2E_URL;
	await page.clock.install();
	await page.clock.setFixedTime(NOW);
	const start = NOW.getTime() - 2 * DAY;
	const message = (n: number) => ({ message_id: String(start + n * 1000), log_id: String(start + n * 1000), room_id: 'general', from: ada, body: { text: `Message ${n}` } });
	const messages = Array.from({ length: 600 }, (_, n) => message(n));
	const frames: Frame[] = [];
	let release = () => {};
	// Held once the room has opened (its first page asks with `before` too).
	let held: Promise<void> | undefined;
	await keptServer(page, messages, frames, { older: () => held ?? Promise.resolve() });
	await page.goto(`${base}/`);
	await expect(page.getByText('Message 599', { exact: true })).toBeVisible();
	// The room opens with two pages, 500 to 599: both drawn before reading back. Read back sooner, the second page could
	// still be on its way, and land above the reader as they scroll, with the reader kept where they were.
	await expect(page.getByText('Message 500', { exact: true })).toBeAttached();
	const list = page.getByTestId('message-list');
	const older = () => frames.filter((frame) => frame.method === 'history' && frame.params?.before !== undefined).length;
	const asked = older();
	held = new Promise<void>((resolve) => (release = resolve));
	await list.evaluate((node) => node.scrollTo({ top: node.clientHeight * 1.5 }));
	await expect.poll(older).toBe(asked + 1);
	// On up, a screen, while it waits: the message now at the top is where the reader is.
	const reading = await list.evaluate(async (node) => {
		node.scrollTo({ top: node.scrollTop - node.clientHeight });
		await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
		const box = node.getBoundingClientRect();
		const row = [...node.querySelectorAll<HTMLElement>('article[data-message-id]')].find((each) => each.getBoundingClientRect().top >= box.top);
		return { id: row!.dataset.messageId!, at: row!.getBoundingClientRect().top - box.top };
	});
	const rows = await list.locator('article').count();
	release();
	await expect.poll(() => list.locator('article').count()).toBeGreaterThan(rows);
	const row = list.locator(`article[data-message-id="${reading.id}"]`);
	await expect.poll(() => row.evaluate((node) => Math.round(node.getBoundingClientRect().top - node.closest('[data-testid="message-list"]')!.getBoundingClientRect().top))).toBe(Math.round(reading.at));
});

test('a reload draws the avatars it kept from the media origin the server named, before the server answers', async ({ page }) => {
	const base = process.env.E2E_URL;
	await page.clock.install();
	await page.clock.setFixedTime(NOW);
	const start = NOW.getTime() - DAY;
	const avatar = 'https://media.example/ada.png';
	const sender = { ...ada, avatar };
	const messages = Array.from({ length: 5 }, (_, n) => ({ message_id: String(start + n * 1000), log_id: String(start + n * 1000), room_id: 'general', from: sender, body: { text: `Message ${n}` } }));
	let answer = () => {};
	let held = Promise.resolve();
	await keptServer(page, messages, [], {
		// The media origin is named by the server alone (`ext:media`), not this app's or the server's own.
		server: { capabilities: ['history', 'rooms', 'ext:media'], ext: { media: { origins: ['https://media.example'] } } },
		ready: () => held
	});
	const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');
	await page.route(avatar, (route) => route.fulfill({ contentType: 'image/png', body: png }));
	const face = page.getByTestId('message-list').locator(`img[src="${avatar}"]`).first();

	await page.goto(`${base}/`);
	await expect(page.getByText('Message 4', { exact: true })).toBeVisible();
	await expect(face).toBeVisible();
	await keptAfterFlush(page, 5);

	// Reloaded while the server is slow to answer: the kept view shows, its avatars with it, not initials until the
	// server's frame says where they may load from.
	held = new Promise((resolve) => (answer = resolve));
	await page.reload();
	await expect(page.getByText('Message 4', { exact: true })).toBeVisible();
	await expect(face).toBeVisible();
	// Then the server's own frame takes over: what came since shows, and the avatars stay.
	messages.push({ ...messages[4], message_id: String(start + 5000), log_id: String(start + 5000), body: { text: 'While you were away' } });
	answer();
	await expect(page.getByText('While you were away')).toBeVisible();
	await expect(face).toBeVisible();
});

test('Sign out keeps history for the account by default, and History clears one account or all', async ({ page }) => {
	const base = process.env.E2E_URL;
	await page.clock.setFixedTime(NOW);
	const start = NOW.getTime() - 2 * DAY;
	const messages = Array.from({ length: 20 }, (_, n) => ({ message_id: String(start + n * 1000), log_id: String(start + n * 1000), room_id: 'general', from: ada, body: { text: `Message ${n}` } }));
	await keptServer(page, messages, []);
	await page.goto(`${base}/`);
	await expect(page.getByText('Message 19', { exact: true })).toBeVisible();
	await expect.poll(() => keptMessages(page), { timeout: 10_000 }).toBe(20);

	await page.getByRole('button', { name: /^Open preferences/ }).click();
	const preferences = page.getByRole('dialog', { name: 'Preferences' });
	const history = () => preferences.getByRole('navigation').getByRole('button', { name: 'History' }).click();
	const profile = () => preferences.getByRole('navigation').getByRole('button', { name: 'Profile' }).click();
	await history();
	// The only account kept is this one: one button, with the space it takes.
	await expect(preferences.getByTestId('clear-history-current')).toHaveText(/^Clear current user \(.+ MB\)$/);
	await expect(preferences.getByTestId('clear-history-all')).toHaveCount(0);

	// Another account's history beside it, as signing in as someone else here leaves it.
	await page.evaluate(async () => {
		const mine = (await indexedDB.databases()).find((entry) => entry.name?.startsWith('apron-history:'))!.name!;
		await new Promise((resolve) => { const request = indexedDB.open(mine.replace(/:[^:]*$/, ':someone_else')); request.onsuccess = () => { request.result.close(); resolve(undefined); }; });
	});
	const names = () => page.evaluate(async () => (await indexedDB.databases()).map((entry) => entry.name ?? '').filter((name) => name.startsWith('apron-history:')).map((name) => name.split(':').at(-1)).sort());
	await profile();
	await history();
	await expect(preferences.getByTestId('clear-history-current')).toHaveText('Clear current user');
	await expect(preferences.getByTestId('clear-history-all')).toHaveText(/^Clear all users \(2 accounts using .+\)$/);

	// Clearing this account's leaves the other's.
	page.once('dialog', (dialog) => void dialog.accept());
	await preferences.getByTestId('clear-history-current').click();
	await expect.poll(names).not.toContain('kept_1');
	expect(await names()).toContain('someone_else');

	page.once('dialog', (dialog) => void dialog.accept());
	await preferences.getByTestId('clear-history-all').click();
	await expect.poll(names).not.toContain('someone_else');
});

test('search finds a message only this device still has, and opens it where it is', async ({ page }) => {
	const base = process.env.E2E_URL;
	await page.clock.install();
	await page.clock.setFixedTime(NOW);
	const start = NOW.getTime() - 2 * DAY;
	const message = (n: number, text = `Message ${n}`) => ({ message_id: String(start + n * 1000), log_id: String(start + n * 1000), room_id: 'general', from: ada, body: { text } });
	const messages = Array.from({ length: 150 }, (_, n) => message(n, n === 3 ? 'The needle in the haystack' : `Message ${n}`));
	const frames: Frame[] = [];
	await keptServer(page, messages, frames);

	await page.goto(`${base}/`);
	await expect(page.getByText('Message 149', { exact: true })).toBeVisible();
	// Scrolled back to the start, so all of it is kept.
	const list = page.getByTestId('message-list');
	await expect(async () => {
		await list.evaluate((el) => (el.scrollTop = 0));
		await expect(page.getByText('Message 0', { exact: true })).toBeVisible({ timeout: 500 });
	}).toPass();
	await keptAfterFlush(page, 150);

	// A reload holds only the newest of it: the needle is on this device alone.
	await page.reload();
	await expect(page.getByText('Message 149', { exact: true })).toBeVisible();
	await expect(page.getByText('The needle in the haystack')).toHaveCount(0);
	frames.length = 0;
	await page.keyboard.press('ControlOrMeta+Alt+/');
	const search = page.getByRole('dialog', { name: 'Search Local History' });
	await search.getByRole('combobox').fill('NEEDLE in  the hay');
	const results = search.getByTestId('search-results');
	await expect(results.getByRole('option')).toHaveCount(1);
	await expect(results.getByRole('option')).toContainText('General');
	await expect(results.locator('mark')).toHaveText(['needle in the hay']);
	await expect(search.getByRole('status')).toHaveText('1 message found.');
	await page.keyboard.press('Enter');
	await expect(search).toHaveCount(0);
	await expect(page.locator(`article[data-message-id="${start + 3000}"]`)).toBeInViewport();
	// Paged back from this device, not the server.
	expect(frames.filter((frame) => frame.method === 'history' && frame.params?.before !== undefined)).toEqual([]);
});
