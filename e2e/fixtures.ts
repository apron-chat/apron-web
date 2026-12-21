import { test as base, expect, type Locator, type Page, type Route } from '@playwright/test';
import type { PreviewKnobs } from '../src/lib/preview/memory-server';
import { NARROW_MAX, NOW, VIEWPORTS } from '../scripts/qa/lib/helpers.js';
import { OFFSITE, mockServer, type MockOptions } from './mock-server';

export { expect };
export type { PreviewKnobs };

/** A frame the client sent, as the memory server recorded it. */
export type Frame = { id?: string | number; method?: string; params?: Record<string, any> };

/** Device presets for `test.use`: the QA suites' viewports, plus a 360px phone. */
export const DEVICES = {
	desktop: { viewport: VIEWPORTS.desktop },
	tablet: { viewport: VIEWPORTS.tablet },
	phone: { viewport: { width: VIEWPORTS.phone.width, height: VIEWPORTS.phone.height }, isMobile: true, hasTouch: true },
	phone360: { viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true },
	phone320: { viewport: { width: VIEWPORTS.narrow320.width, height: VIEWPORTS.narrow320.height }, isMobile: true, hasTouch: true }
} as const;

type Fixtures = {
	/** The memory server's knobs (`src/lib/preview/memory-server.ts`), set with `test.use({ knobs })`. */
	knobs: PreviewKnobs;
	preview: Preview;
};

export const test = base.extend<Fixtures>({
	knobs: [{}, { option: true }],
	preview: async ({ page, knobs }, use) => {
		const preview = new Preview(page, knobs);
		await use(preview);
		await preview.letGoOfScripts();
	}
});

/** The app on `/__preview`, and the in-memory server behind it. */
export class Preview {
	#routesScripts = false;
	/** Whether the page last opened was `/` (`openRoot`), not the preview. */
	#root = false;
	#offsite = false;

	constructor(
		readonly page: Page,
		private knobs: PreviewKnobs
	) {}

	/**
	 * Routes the app's own scripts (`/_app/immutable/`) through `handle`, which may read each before the page gets it
	 * (`route.fetch`). As the test ends, one may still be on its way (the background prefetch's, say), and the page
	 * closing takes its response away: routed on the context, apart from the page's own routes, these are let go of
	 * then (`letGoOfScripts`), rather than failing a test that has passed.
	 */
	async routeScripts(handle: (route: Route) => Promise<void>): Promise<void> {
		this.#routesScripts = true;
		await this.page.context().route('**/_app/immutable/**/*.js', handle);
	}

	/** Lets go of the scripts still on their way through `routeScripts`, once the test is over. */
	async letGoOfScripts(): Promise<void> {
		if (this.#routesScripts) await this.page.context().unrouteAll({ behavior: 'ignoreErrors' });
	}

	/**
	 * Opens the preview (with `fragment`, e.g. `#room=engineering`) at the QA suites' fixed clock, with the
	 * knobs set, and waits until a timeline has messages.
	 */
	async open(fragment = ''): Promise<void> {
		const base = process.env.E2E_URL;
		if (!base) throw new Error('E2E_URL is unset: run through `npm run e2e` (global-setup serves the build).');
		await this.page.clock.setFixedTime(NOW);
		// Nothing leaves this machine (the preview has no backend; a link preview or image would be a leak).
		// Once: routed again, it would come before a test's own offsite routes set up since.
		if (!this.#offsite) await this.page.route(OFFSITE, (route) => route.abort());
		this.#offsite = true;
		await this.page.addInitScript((knobs) => {
			(window as unknown as { __APRON_PREVIEW__: unknown }).__APRON_PREVIEW__ = knobs;
		}, this.knobs);
		this.#root = false;
		await this.page.goto(`${base}/__preview${fragment}`);
		await expect(this.page.getByTestId('message-list').locator('article[data-message-id]').first()).toBeVisible();
	}

	/**
	 * Leaves for a blank page. A viewer or sheet just closed may still be going back in history (`history.back()`, which
	 * nothing awaits), and that navigation can cut this one short: once it has landed, this goes again.
	 */
	async #blank(): Promise<void> {
		for (let attempt = 1; ; attempt++) {
			try {
				await this.page.goto('about:blank');
				if (this.page.url() === 'about:blank') return;
				if (attempt >= 4) throw new Error(`Still at ${this.page.url()} after going to about:blank`);
			} catch (error) {
				if (attempt >= 4 || !/ERR_ABORTED|interrupted by another navigation/.test(String(error))) throw error;
			}
			await this.page.waitForLoadState();
		}
	}

	/**
	 * Loads the page opened last (the preview, or `/` with its scripted server, as set up) again, afresh, at `fragment`,
	 * as a new visit to that address would: unlike `goto` to an address that differs only in its fragment, which stays
	 * in the page. What this device keeps (drafts, history) stays, as it would; the preview's server starts over.
	 */
	async reload(fragment = ''): Promise<void> {
		await this.#blank();
		if (!this.#root) return this.open(fragment);
		await this.page.goto(`${process.env.E2E_URL}/${fragment}`);
		await expect(this.page.getByTestId('connection-status')).toHaveText('Connected');
	}

	/**
	 * Leaves the page for a blank one with nothing kept on this device (storage, history, the service worker's cache),
	 * and the network back: a test's next case, without the cost of a new page, which then opens as it would
	 * (`open`, `openRoot`, or `fresh`). What the test set up on the page itself (routes, scripts, its clock) stays.
	 */
	async forget(): Promise<void> {
		await this.page.context().setOffline(false);
		await this.#blank();
		const cdp = await this.page.context().newCDPSession(this.page);
		await cdp.send('Storage.clearDataForOrigin', { origin: new URL(process.env.E2E_URL!).origin, storageTypes: 'all' });
		await cdp.detach();
	}

	/**
	 * Opens the page opened last again as a first visit would (`forget`, then `reload`). With `knobs`, the preview's
	 * server takes those from now on, as `test.use({ knobs })` would have.
	 */
	async fresh(fragment = '', knobs?: PreviewKnobs): Promise<void> {
		if (knobs) this.knobs = knobs;
		await this.forget();
		await this.reload(fragment);
	}

	/**
	 * Opens the app's own route, `/` (with `fragment`), against `mockServer` (a scripted backend offering guests,
	 * passkeys, email and tokens), and waits until it is connected as a guest.
	 */
	async openRoot(options: MockOptions = {}, fragment = ''): Promise<void> {
		const base = process.env.E2E_URL;
		if (!base) throw new Error('E2E_URL is unset: run through `npm run e2e` (global-setup serves the build).');
		await this.page.clock.setFixedTime(NOW);
		await mockServer(this.page, options);
		this.#root = true;
		await this.page.goto(`${base}/${fragment}`);
		await expect(this.page.getByTestId('connection-status')).toHaveText('Connected');
	}

	/**
	 * Waits until the app's service worker has cached its files and controls this page, as it does for anyone whose
	 * page has settled: what the page loads on demand (a dialog, a menu) then comes from that cache with no network, and
	 * a reload opens with none. Wait for it before going offline. `serviceWorker.ready` alone isn't enough: it settles
	 * as the worker starts activating, before it takes over this page, and until then the page's own fetches go to the
	 * network. A first visit's worker is still caching for a moment after the page shows (longer on a busy machine),
	 * and going offline meanwhile fails its install, leaving nothing cached.
	 */
	async cachedForOffline(): Promise<void> {
		await this.page.evaluate(() => new Promise<void>((resolve) => {
			const worker = navigator.serviceWorker;
			if (worker.controller) return resolve();
			worker.addEventListener('controllerchange', () => resolve(), { once: true });
		}));
	}

	/** Under 720px the app shows one pane at a time. */
	get narrow(): boolean {
		return (this.page.viewportSize()?.width ?? 1280) < NARROW_MAX;
	}

	composer(): Locator {
		return this.page.getByRole('textbox', { name: 'Message', exact: true });
	}

	/**
	 * Waits until the composer's picker offers `name` first, which Tab or Enter then takes, as the viewer sees it before
	 * pressing one. The picker is on-demand code (`autocompletePicker`): until it shows, those keys are the field's
	 * (Tab moves on, Enter sends), as nothing on screen says otherwise.
	 */
	async suggests(name: string | RegExp): Promise<void> {
		await expect(this.page.getByTestId('mention-picker').getByRole('option').first()).toHaveText(name);
	}

	/** The open pane's heading (the room's title; a thread's is `Room › Thread`). The first: messages have headings too. */
	heading(): Locator {
		return this.page.getByRole('main', { name: 'Conversation' }).getByRole('heading', { level: 1 }).first();
	}

	/** Every frame the client has sent so far. */
	frames(): Promise<Frame[]> {
		return this.page.evaluate(() => (window as unknown as { __apronPreview: { frames: Frame[] } }).__apronPreview.frames);
	}

	/** The `params` of each request of this method sent so far. */
	async sent(method: string): Promise<Record<string, any>[]> {
		return (await this.frames()).filter((f) => f.method === method).map((f) => f.params ?? {});
	}

	/** Waits for the client to send a request of this method that matches, and returns its params. */
	async waitForSent(method: string, match: (params: Record<string, any>) => boolean = () => true): Promise<Record<string, any>> {
		let found: Record<string, any> | undefined;
		await expect
			.poll(async () => {
				found = (await this.sent(method)).find(match);
				return Boolean(found);
			}, { message: `the client never sent a matching ${method}` })
			.toBe(true);
		return found!;
	}

	/** Someone else changes a room's or thread's description, delivered live. */
	describe(room: string, description: string): Promise<void> {
		return this.page.evaluate(([room, description]) => (window as any).__apronPreview.describe(room, description), [room, description] as const);
	}

	/** Someone else posts a message, delivered live. Returns its `message_id`. */
	post(room: string, from: string, body: string | Record<string, unknown>, fields: Record<string, unknown> = {}): Promise<string> {
		return this.page.evaluate(
			([room, from, body, fields]) => (window as any).__apronPreview.post(room, from, body, fields) as string,
			[room, from, body, fields] as const
		);
	}

	/** Someone else moves a thread to another room (§4.2.4), delivered live. */
	moveThread(thread: string, to: string): Promise<void> {
		return this.page.evaluate(([thread, to]) => (window as any).__apronPreview.moveThread(thread, to), [thread, to] as const);
	}

	/** Its sender saves a message again with a new body (§4.4), delivered live. */
	edit(messageId: string, body: string | Record<string, unknown>): Promise<void> {
		return this.page.evaluate(([id, body]) => (window as any).__apronPreview.edit(id, body), [messageId, body] as const);
	}

	/**
	 * Someone posts a message with a live `terminal` or `append` embed (§4.8.3), as if their `PUT` just began (the
	 * memory server's `startLive`). Returns its `embed_id`, for `liveWrite` and `liveEnd`.
	 */
	startLive(room: string, from: string, kind: 'terminal' | 'append', fields: { title?: string; body?: Record<string, unknown> } = {}): Promise<string> {
		return this.page.evaluate(([room, from, kind, fields]) => (window as any).__apronPreview.startLive(room, from, kind, fields) as string, [room, from, kind, fields] as const);
	}

	/** Writes to a live text, as its `PUT` body would. */
	liveWrite(embedId: string, data: string): Promise<void> {
		return this.page.evaluate(([embedId, data]) => (window as any).__apronPreview.liveWrite(embedId, data), [embedId, data] as const);
	}

	/** What a live text's writer sent so far, edits and all (the memory server's `liveWritten`). */
	liveWritten(embedId: string): Promise<string> {
		return this.page.evaluate((embedId) => (window as any).__apronPreview.liveWritten(embedId) as string, embedId);
	}

	/** How many times the client has read (`GET`) a live text's url. */
	liveReads(embedId: string): Promise<number> {
		return this.page.evaluate((embedId) => (window as any).__apronPreview.liveReads(embedId) as number, embedId);
	}

	/** Ends a live text: the snapshot that finishes it follows. */
	liveEnd(embedId: string): Promise<void> {
		return this.page.evaluate((embedId) => (window as any).__apronPreview.liveEnd(embedId), embedId);
	}

	/**
	 * Answers the requests adding others that the `holdJoins` knob held (the memory server's `releaseJoins`), once one
	 * is held: with a round trip played (`rttMs`), the request may still be on its way, and so would the answer be.
	 */
	async releaseJoins(): Promise<void> {
		await expect.poll(() => this.page.evaluate(() => (window as any).__apronPreview.heldJoinCount as number), { message: 'no request adding others was held' }).toBeGreaterThan(0);
		await this.page.evaluate(() => (window as any).__apronPreview.releaseJoins());
	}

	/** Someone else sets their complete reaction set on a message (§4.7), delivered live. */
	reactAs(from: string, messageId: string, emojis: string[]): Promise<void> {
		return this.page.evaluate(([from, messageId, emojis]) => (window as any).__apronPreview.reactAs(from, messageId, emojis), [from, messageId, emojis] as const);
	}

	/**
	 * Someone else's shown status changes, as if now (§4.5.2): with capability `status`, `offline` brings a new `seen`,
	 * now or `recorded` (epoch milliseconds, as a server that records it coarsely might send).
	 */
	setPresence(userId: string, status: string, recorded?: number): Promise<void> {
		return this.page.evaluate(
			([userId, status, recorded]) => (window as any).__apronPreview.setPresence(userId, status, recorded === undefined ? undefined : String(recorded)),
			[userId, status, recorded] as const
		);
	}

	/** Shows the open room's member list, where it is folded away (a narrow screen, or closed). */
	async showMembers(): Promise<Locator> {
		const list = this.page.getByTestId('room-member-list');
		if (!(await list.isVisible())) await this.press(this.page.getByRole('button', { name: /member list/i }).first());
		await expect(list).toBeVisible();
		await expect(list.locator('li').first()).toBeVisible();
		return list;
	}

	/** Opens a member's profile card from the member list: a click on their row. */
	async memberProfile(list: Locator, userId: string): Promise<void> {
		await list.locator(`button[data-user-id="${userId}"]`).click();
	}

	/** A finger held on `locator`'s middle past a long press, then lifted. */
	async hold(locator: Locator): Promise<void> {
		const box = (await locator.boundingBox())!;
		const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
		const cdp = await this.page.context().newCDPSession(this.page);
		await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
		await this.page.waitForTimeout(700);
		await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
		await cdp.detach();
	}

	/** Taps on a touch device, clicks otherwise. */
	async press(locator: Locator): Promise<void> {
		if (await this.page.evaluate(() => matchMedia('(pointer: coarse)').matches)) await locator.tap();
		else await locator.click();
	}

	/** On a narrow viewport, goes back to the rooms pane unless it is showing. */
	async roomsPane(): Promise<void> {
		if (!this.narrow) return;
		const rooms = this.page.getByTestId('room-list');
		if (await rooms.isVisible()) return;
		await this.press(this.page.getByRole('button', { name: 'Back to rooms', exact: true }));
		await expect(rooms).toBeVisible();
	}

	/**
	 * Opens the connect screen as people reach it: the server pane's Connect to another server…, from the rooms list's head (on a
	 * narrow viewport, from the rooms pane). Only on `/` (`openRoot`): the preview has no connect screen. It opens at
	 * choosing the server; with `signIn`, Continue goes on to signing in to the connected one, which shows how it shows itself.
	 */
	async openConnect(options: { signIn?: boolean } = {}): Promise<void> {
		await this.roomsPane();
		await this.press(this.page.getByRole('button', { name: /^Server: / }));
		await this.press(this.page.getByTestId('server-pane').getByRole('button', { name: 'Connect to another server…', exact: true }));
		const form = this.page.getByRole('form', { name: 'Sign in' });
		await expect(form).toBeVisible();
		if (!options.signIn) return;
		await form.getByRole('button', { name: 'Continue', exact: true }).click();
		await expect(this.page.getByTestId('connect-server')).toBeVisible();
	}

	/**
	 * Opens a room from the sidebar, by its row's `data-room`, as interop finds it. The open room is already open:
	 * picking it would fold its threads (on a phone, staying in the list), so on a phone the list's › goes back to it.
	 */
	async openRoom(id: string): Promise<void> {
		await this.roomsPane();
		const row = this.page.locator(`[data-testid="room-list"] button[data-room="${id}"]`);
		if ((await row.getAttribute('aria-current')) === 'page') {
			if (this.narrow) await this.press(this.page.getByRole('complementary', { name: 'Rooms' }).getByRole('button', { name: /^Back to / }));
			await expect(this.page.getByTestId('room-list')).toBeVisible({ visible: !this.narrow });
			return;
		}
		await this.press(row);
		await expect(this.page).toHaveURL(new RegExp(`[#&]room=${id}(&|$)`));
	}

	/** Opens one of a room's threads from the sidebar. */
	async openThread(id: string): Promise<void> {
		await this.roomsPane();
		await this.press(this.page.locator(`[data-testid="thread-list"] button[data-thread="${id}"]`));
		await expect(this.page).toHaveURL(new RegExp(`[#&]thread=${id}(&|$)`));
	}

	/** The message with this text in the open timeline. */
	message(text: string | RegExp): Locator {
		return this.page.getByTestId('message-list').locator('article[data-message-id]').filter({ hasText: text });
	}
}
