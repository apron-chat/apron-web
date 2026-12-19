import { NOW } from '../scripts/qa/lib/helpers.js';
import { DEVICES, expect, test, type Preview } from './fixtures';

/**
 * Coming back from a dropped connection (behavior.md, "A short drop of the connection"): the page stays as it was,
 * says nothing for the way back's first moments, nor while a hidden tab waits, and only your own dot shows it.
 * The tab's visibility is played here, since a test's page is never hidden. So is time: the page runs on a fake
 * clock, stopped from just before the drop, so that each moment of the way back is checked where it falls.
 */

/** How long a way back says nothing (`RECONNECT_QUIET_MS`, `$lib/ui/session.svelte`). */
const QUIET_MS = 1_500;
/** How long a way back goes before it has stalled (`RECONNECT_STALL_MS`, `$lib/ui/session.svelte`). */
const STALL_MS = 10_000;
/** How long the timeline's pill waits before it shows, once there is something to show (`SHOW_AFTER_MS`, `$lib/ui/settle-flag`). */
const PILL_AFTER_MS = 400;
/** How long the connection is in doubt before the room header's line runs (`CONNECTION_LINE_AFTER_MS`, `$lib/ui/session.svelte`). */
const LINE_AFTER_MS = 1_000;
/** How long the page is hidden before coming back checks its socket (`PROBE_AFTER_HIDDEN_MS`, `$lib/protocol/client-internals`). */
const PROBE_AFTER_HIDDEN_MS = 10_000;

// A guest: the memory server signs in only guests, so a saved account's token would find no way back in.
test.use({ ...DEVICES.desktop, knobs: { capabilities: ['status'] } });

test.beforeEach(async ({ page }) => {
	await page.clock.install();
	await page.addInitScript(() => {
		let hidden = false;
		Object.defineProperty(Document.prototype, 'visibilityState', { configurable: true, get: () => (hidden ? 'hidden' : 'visible') });
		Object.defineProperty(Document.prototype, 'hidden', { configurable: true, get: () => hidden });
		(window as unknown as { setHidden: (next: boolean) => void }).setHidden = (next) => {
			hidden = next;
			document.dispatchEvent(new Event('visibilitychange'));
		};
	});
});

/** Hides or shows the tab. */
function setHidden(preview: Preview, hidden: boolean): Promise<void> {
	return preview.page.evaluate((next) => (window as unknown as { setHidden: (next: boolean) => void }).setHidden(next), hidden);
}

/**
 * Stops the page's clock where it is: from here its timers run only as `page.clock.runFor` moves it on. The date
 * stays fixed at the preview's `NOW` (`preview.open`), so stopping there moves nothing on.
 */
async function stopClock(preview: Preview): Promise<void> {
	await preview.page.clock.pauseAt(NOW);
	await preview.page.clock.setFixedTime(NOW);
}

/** The memory server drops every connection, as a network or a sleeping laptop does. */
function drop(preview: Preview): Promise<void> {
	return preview.page.evaluate(() => {
		const server = (window as unknown as { __apronPreview: { sockets: Set<{ close(): void }> } }).__apronPreview;
		for (const socket of [...server.sockets]) socket.close();
	});
}

/**
 * Holds back the memory server's answers, as a slow network does: a new connection opens and hears the server, but
 * isn't signed in, and so is still reconnecting, until `release`.
 */
function hold(preview: Preview): Promise<void> {
	return preview.page.evaluate(() => {
		type Server = { receive: (socket: unknown, frame: unknown) => void; release?: () => void };
		const server = (window as unknown as { __apronPreview: Server }).__apronPreview;
		const receive = Object.getPrototypeOf(server).receive.bind(server);
		const held: Array<[unknown, unknown]> = [];
		server.receive = (socket, frame) => void held.push([socket, frame]);
		server.release = () => {
			server.receive = receive;
			for (const [socket, frame] of held.splice(0)) receive(socket, frame);
		};
	});
}

function release(preview: Preview): Promise<void> {
	return preview.page.evaluate(() => (window as unknown as { __apronPreview: { release: () => void } }).__apronPreview.release());
}

/** Your own dot in the profile bar, by its status: `online` or `unknown` (the dashed ring). */
function ownDot(preview: Preview, status: string) {
	return preview.page.locator(`.ap-shell-side .ap-presence-${status}`).first();
}

/** Opens the preview signed in with a status, so the profile bar has a dot to show. */
async function openWithStatus(preview: Preview): Promise<void> {
	await preview.open('#room=general');
	await preview.page.evaluate(() => {
		(window as unknown as { __apronPreview: { people: Record<string, { status?: string }> } }).__apronPreview.people.preview_guest.status = 'online';
	});
	// The next sign-in carries it.
	await drop(preview);
	await expect(ownDot(preview, 'online')).toBeVisible();
}

/** The thin line running along the foot of the room header. */
function headerLine(preview: Preview) {
	return preview.page.getByTestId('room-updating');
}

/** What a quiet reconnect must not take away or put up: the session's controls, and any banner or pill. */
async function expectUndisturbed(preview: Preview): Promise<void> {
	const { page } = preview;
	await expect(page.locator('.ap-shell-banner, .ap-connection-pill')).toHaveCount(0);
	await expect(page.locator('.ap-tlstatus')).toHaveCount(0);
	await expect(page.locator('.ap-memberlist-sectionhead').first()).toBeVisible();
	await expect(page.getByRole('button', { name: 'Create room' })).toBeVisible();
	await expect(preview.composer()).not.toHaveAttribute('contenteditable', 'false');
	// Nothing said to a screen reader either: neither a stale "Connected" nor "Reconnecting…"; nor in the account bar.
	await expect(page.getByTestId('connection-status')).toHaveText('');
	await expect(page.locator('.ap-profile-sub-away')).toHaveCount(0);
}

test('a connection dropped while the tab is hidden says nothing there, and once it is shown, only the header\u2019s line', async ({ preview, page }) => {
	await openWithStatus(preview);
	await stopClock(preview);
	await hold(preview);
	await setHidden(preview, true);
	await drop(preview);
	// Away, however long: only your own dot says it.
	await expect(ownDot(preview, 'unknown')).toBeVisible();
	await page.clock.runFor(60_000);
	await expectUndisturbed(preview);
	await expect(headerLine(preview)).toHaveCount(0);

	// Shown again, while the way back is slow: nothing for a second, then only the header's line runs (on a phone,
	// nothing else would say anything is under way), through its first moments up to their last.
	await setHidden(preview, false);
	await expectUndisturbed(preview);
	await page.clock.runFor(LINE_AFTER_MS - 1);
	await expect(headerLine(preview)).toHaveCount(0);
	await page.clock.runFor(1);
	await expect(headerLine(preview)).toBeVisible();
	await page.clock.runFor(QUIET_MS - LINE_AFTER_MS - 1);
	await expectUndisturbed(preview);
	await expect(headerLine(preview)).toBeVisible();
	await expect(ownDot(preview, 'unknown')).toBeVisible();
	await page.clock.resume();
	await release(preview);
	await expect(ownDot(preview, 'online')).toBeVisible();
	// Back: said as "Connected" only where the way down was said, which its last instant of quiet may just have.
	await expect(page.getByTestId('connection-status')).toHaveText(/^(Connected)?$/);
	await expect(preview.message('Welcome to Apron!')).toBeVisible();
	await expect(headerLine(preview)).toHaveCount(0);
});

test('coming back to the tab after a while runs the header\u2019s line while its socket is checked, nothing if it answers at once, and the stall pill 10 s after coming back', async ({ preview, page }) => {
	await openWithStatus(preview);
	await stopClock(preview);
	/** Hidden for long enough that coming back checks the socket: the date moves on too, which the page counts it by. */
	let away = 0;
	const hideAWhile = async () => {
		await setHidden(preview, true);
		await page.clock.runFor(PROBE_AFTER_HIDDEN_MS);
		away += PROBE_AFTER_HIDDEN_MS;
		await page.clock.setFixedTime(NOW.getTime() + away);
	};
	// Away long enough to check the socket on the way back; it answers at once: nothing shows.
	await hideAWhile();
	await setHidden(preview, false);
	await page.clock.runFor(LINE_AFTER_MS * 2);
	await expect(headerLine(preview)).toHaveCount(0);

	// Away again, and this time the check hears nothing back (a socket the phone's network left): the line, after a
	// second, and nothing more yet.
	await hideAWhile();
	await hold(preview);
	await setHidden(preview, false);
	// From here the date moves on with the clock, a little at a time: the stall counts by it.
	let shown = 0;
	const runOn = async (ms: number) => {
		for (let left = ms; left > 0; ) {
			const step = Math.min(100, left);
			shown += step;
			left -= step;
			await page.clock.setFixedTime(NOW.getTime() + away + shown);
			await page.clock.runFor(step);
		}
	};
	await runOn(LINE_AFTER_MS - 1);
	await expect(headerLine(preview)).toHaveCount(0);
	await runOn(1);
	await expect(headerLine(preview)).toBeVisible();
	await expect(page.locator('.ap-shell-banner, .ap-connection-pill, .ap-tlstatus')).toHaveCount(0);
	// Still nothing back, nor from the connection opened beside it: the stall counts from coming back, not from the
	// reconnect that the check gave way to, and its pill takes over from the line.
	await runOn(STALL_MS - LINE_AFTER_MS - 1);
	await expect(page.locator('.ap-connection-pill')).toHaveCount(0);
	await expect(headerLine(preview)).toBeVisible();
	await runOn(1);
	await expect(page.locator('.ap-connection-pill').getByRole('button', { name: 'Try Again' })).toBeVisible();
	await expect(headerLine(preview)).toHaveCount(0);
	// The answer comes: the line goes.
	await page.clock.resume();
	await release(preview);
	await expect(headerLine(preview)).toHaveCount(0);
	await expect(page.getByTestId('connection-status')).toHaveText(/^(Connected)?$/);
	await expect(page.locator('.ap-shell-banner, .ap-connection-pill')).toHaveCount(0);
});

test('a short drop while the tab shows keeps the page as it was, and what is typed meanwhile', async ({ preview, page }) => {
	await openWithStatus(preview);
	await preview.composer().click();
	await page.keyboard.type('Back in');
	await stopClock(preview);
	await hold(preview);
	await drop(preview);
	await expect(ownDot(preview, 'unknown')).toBeVisible();
	await expectUndisturbed(preview);
	// Typing goes on through it; what is sent meanwhile waits above the composer for the connection (offline.spec.ts).
	await page.keyboard.type(' a bit');
	await expect(page.getByTestId('send-button')).toBeEnabled();
	await page.clock.runFor(QUIET_MS - 1);
	await expectUndisturbed(preview);
	// Only the header's line says something is under way, once it has taken a second.
	await expect(headerLine(preview)).toBeVisible();
	await page.clock.resume();
	await release(preview);
	await expect(ownDot(preview, 'online')).toBeVisible();
	await expect(page.getByTestId('send-button')).toBeEnabled();
	await expect(preview.composer()).toHaveText('Back in a bit');
	// A way down that said nothing says nothing coming back either (unless its quiet had just run out).
	await expect(page.getByTestId('connection-status')).toHaveText(/^(Connected)?$/);
});

test('a way back that takes longer says so after its first moments, then goes quiet again', async ({ preview, page }) => {
	await openWithStatus(preview);
	await stopClock(preview);
	await hold(preview);
	await drop(preview);
	await expect(ownDot(preview, 'unknown')).toBeVisible();
	await expect(page.locator('.ap-tlstatus')).toHaveCount(0);
	// Nothing up to the quiet moment's last instant.
	await page.clock.runFor(QUIET_MS - 1);
	await expectUndisturbed(preview);
	// Then it is said, in the account bar only: nothing can be checked for yet, so the timeline's foot says nothing.
	await page.clock.runFor(1);
	await expect(page.getByTestId('connection-status')).toHaveText('Reconnecting…');
	await expect(page.locator('.ap-profile-sub-away')).toHaveText('Reconnecting…');
	// On offline's ground, as long as it says so.
	await expect(page.locator('.ap-profile-away')).toHaveCount(1);
	await page.clock.runFor(PILL_AFTER_MS);
	await expect(page.locator('.ap-tlstatus')).toHaveCount(0);
	await expect(page.locator('.ap-shell-banner, .ap-connection-pill')).toHaveCount(0);
	await page.clock.resume();
	await release(preview);
	await expect(page.locator('.ap-tlstatus')).toHaveCount(0);
	await expect(ownDot(preview, 'online')).toBeVisible();
	await expect(page.locator('.ap-profile-away')).toHaveCount(0);
});

test('a way back that stalls keeps the composer, the keyboard in it, and what is typed meanwhile', async ({ preview, page }) => {
	await openWithStatus(preview);
	await preview.composer().click();
	await page.keyboard.type('Writing at');
	await stopClock(preview);
	await hold(preview);
	await drop(preview);
	// Well past the quiet moments and the stall, which each try meanwhile counts afresh: the way back says so.
	await page.clock.runFor(STALL_MS * 1.5);
	await expect(page.getByTestId('connection-status')).toHaveText('Still trying to reconnect…');
	// Once, on the room's header with Try Again; the account bar keeps to its one word, and the timeline's foot to none.
	await expect(page.locator('.ap-connection-pill').getByRole('button', { name: 'Try Again' })).toBeVisible();
	await expect(page.locator('.ap-profile-sub-away')).toHaveText('Reconnecting…');
	await expect(page.locator('.ap-tlstatus')).toHaveCount(0);
	// The pill says it now, so the header's line has stopped.
	await expect(headerLine(preview)).toHaveCount(0);
	// Nothing else changes with it, as offline: the controls stay, and the member list shows everyone offline.
	await expect(page.getByRole('button', { name: 'Create room' })).toBeVisible();
	await expect(page.locator('.ap-memberlist-sectionhead')).toHaveText([/^Offline/]);
	// The field takes typing all the while, the keyboard never leaving it; what is sent waits for the connection.
	await expect(preview.composer()).not.toHaveAttribute('contenteditable', 'false');
	await expect(preview.composer()).toBeFocused();
	await page.keyboard.type(' length');
	await expect(preview.composer()).toHaveText('Writing at length');
	await expect(page.getByTestId('send-button')).toBeEnabled();
	await page.clock.resume();
	await release(preview);
	await expect(page.getByTestId('connection-status')).toHaveText('Connected');
	await expect(page.getByTestId('send-button')).toBeEnabled();
	await expect(preview.composer()).toBeFocused();
	await page.keyboard.type('.');
	await expect(preview.composer()).toHaveText('Writing at length.');
});

test.describe('a way back whose open room takes a while to catch up', () => {
	/** How late the memory server answers each history request, so the open room's catching up outlasts the pill's wait. */
	const HISTORY_DELAY_MS = 2_000;
	test.use({ knobs: { capabilities: ['status'], historyDelayMs: HISTORY_DELAY_MS } });

	test('hands the header\u2019s line over to "Checking for new messages…" with no moment of neither', async ({ preview, page }) => {
		await openWithStatus(preview);
		await page.clock.runFor(HISTORY_DELAY_MS * 4);
		await stopClock(preview);
		// The date moves on with the clock, a little at a time: how long the line has shown counts by it.
		let at = 0;
		const runOn = async (ms: number) => {
			for (let left = ms; left > 0; ) {
				const step = Math.min(50, left);
				at += step;
				left -= step;
				await page.clock.setFixedTime(NOW.getTime() + at);
				await page.clock.runFor(step);
			}
		};
		await hold(preview);
		await drop(preview);
		await runOn(QUIET_MS);
		await expect(headerLine(preview)).toBeVisible();
		// Back: the open room catches up. Each step, the line or the pill says so, until the pill does.
		await release(preview);
		const pill = page.getByText('Checking for new messages…');
		for (let ran = 0; ; ran += 50) {
			const [line, checking] = await Promise.all([headerLine(preview).count(), pill.count()]);
			expect(line + checking, `after ${ran} ms`).toBeGreaterThan(0);
			if (checking) break;
			if (ran > HISTORY_DELAY_MS) throw new Error('the pill never showed');
			await runOn(50);
		}
		await expect(headerLine(preview)).toHaveCount(0);
		await runOn(HISTORY_DELAY_MS * 2);
		await expect(pill).toHaveCount(0);
		await expect(headerLine(preview)).toHaveCount(0);
	});
});

test.describe('on a phone, where the account bar is out of sight', () => {
	/** How long the connection is in doubt before the room header says it in words (`CONNECTION_WORDS_AFTER_MS`, `$lib/ui/session.svelte`). */
	const WORDS_AFTER_MS = 5_000;
	test.use({ ...DEVICES.phone });

	test('the room header says "Reconnecting…" once the doubt has lasted, and again once the stall pill is put away', async ({ preview, page }) => {
		await preview.open('#room=general');
		await expect(preview.message('Welcome to Apron!')).toBeVisible();
		await stopClock(preview);
		const words = page.getByTestId('room-connection-words');
		// Away long enough to check the socket coming back, which hears nothing.
		await setHidden(preview, true);
		await page.clock.runFor(PROBE_AFTER_HIDDEN_MS);
		const away = PROBE_AFTER_HIDDEN_MS;
		await page.clock.setFixedTime(NOW.getTime() + away);
		await hold(preview);
		await setHidden(preview, false);
		let shown = 0;
		const runOn = async (ms: number) => {
			for (let left = ms; left > 0; ) {
				const step = Math.min(100, left);
				shown += step;
				left -= step;
				await page.clock.setFixedTime(NOW.getTime() + away + shown);
				await page.clock.runFor(step);
			}
		};
		await runOn(LINE_AFTER_MS);
		await expect(headerLine(preview)).toBeVisible();
		await runOn(WORDS_AFTER_MS - LINE_AFTER_MS - 1);
		await expect(words).toHaveCount(0);
		await runOn(1);
		// In place of the topic, beside the line: the check has given way to a reconnect by now, or is about to.
		await expect(words).toBeVisible();
		await expect(words).toHaveText(/^(Connecting|Reconnecting)…$/);
		await runOn(1_000);
		await expect(words).toHaveText('Reconnecting…');
		await expect(headerLine(preview)).toBeVisible();
		// Stalled: the pill says it, with Try Again, and the header says nothing more.
		await runOn(STALL_MS - WORDS_AFTER_MS - 1_000);
		await expect(page.locator('.ap-connection-pill').getByRole('button', { name: 'Try Again' })).toBeVisible();
		await expect(words).toHaveCount(0);
		await expect(headerLine(preview)).toHaveCount(0);
		// Put away: the header says it again, its words at once and the line after its second.
		await page.getByTestId('connection-dismiss').click();
		await expect(page.locator('.ap-connection-pill')).toHaveCount(0);
		await expect(words).toHaveText('Reconnecting…');
		await runOn(LINE_AFTER_MS);
		await expect(headerLine(preview)).toBeVisible();
		await expect(page.getByTestId('connection-status')).toHaveText('Still trying to reconnect…');
		// Back: all of it goes, and it says so, having said it was down.
		await page.clock.resume();
		await release(preview);
		await expect(words).toHaveCount(0);
		await expect(headerLine(preview)).toHaveCount(0);
		await expect(page.getByTestId('connection-status')).toHaveText('Connected');
	});
});
