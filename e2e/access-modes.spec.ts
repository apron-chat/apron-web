import type { Page } from '@playwright/test';
import { NOW } from '../scripts/qa/lib/helpers.js';
import { DEVICES, Preview, expect, test } from './fixtures';
import { ADMIN_TOKEN, CLOSED, INTRO, INVITE_TOKEN, LOBBY_DESCRIPTION, MockLobby, USED_INVITE, WAITING_SESSION } from './mock-lobby';

/**
 * Access modes, with nothing beyond the core protocol: a server with a lobby, where guests and the accounts they make
 * see only the Public Lobby until an admin runs `/welcome`; and one that takes no guests, a lobby that closed or a
 * private server, which look the same to who isn't signed in. Against `MockLobby`, whose one state serves every page
 * of a test. Each test is one visit, in steps, on the page it loaded.
 */

const SERVER = 'wss://server.apron.chat/';

/** Opens the app on `/` against `lobby`, resuming a kept session `token` if given. */
async function visit(page: Page, lobby: MockLobby, token?: string): Promise<Preview> {
	await page.clock.setFixedTime(NOW);
	await lobby.serve(page);
	if (token) await page.addInitScript(([key, value]) => localStorage.setItem(key, value), [`apron.session:${SERVER}`, token] as const);
	await page.goto(`${process.env.E2E_URL}/`);
	return new Preview(page, {});
}

const connected = (page: Page) => expect(page.getByTestId('connection-status')).toHaveText('Connected');
const signInForm = (page: Page) => page.getByRole('form', { name: 'Sign in' });
/** The ways in the sign-in screen offers. */
const ways = (page: Page) => signInForm(page).getByRole('radiogroup', { name: 'Sign in with' }).getByRole('radio');
/** The badge of `role` on the message that reads `text`, as `viewer` sees it. */
const badge = (viewer: Preview, text: string, role: string) => viewer.message(text).locator('.ap-role', { hasText: role });

test.use(DEVICES.desktop);

test('a lobby: a guest sees only it, shows as one to those there, signs up as the same person under a new user, and is let into the rest by an admin’s /welcome, without a reload', async ({ page, browser }) => {
	// Several cases in one visit, on two pages: longer than one case is given.
	test.slow();
	const lobby = new MockLobby();
	// The browser's passkey sheet, answered: the scripted server verifies nothing.
	await page.addInitScript(() => {
		const bytes = () => new Uint8Array([1, 2, 3]).buffer;
		navigator.credentials.create = async () => ({
			id: 'AQID', rawId: bytes(), type: 'public-key',
			response: { clientDataJSON: bytes(), attestationObject: bytes(), getTransports: () => ['internal'] },
			getClientExtensionResults: () => ({})
		}) as unknown as Credential;
	});
	// An admin already in the lobby, in a browser of their own: one browser connects to a server from one window at a time (Web Locks).
	const theirs = await browser.newContext();
	const admin = await visit(await theirs.newPage(), lobby, ADMIN_TOKEN);
	await connected(admin.page);
	await admin.openRoom('lobby');
	const members = await admin.showMembers();
	const guest = await visit(page, lobby);
	const room = (id: string) => page.getByTestId('room-list').locator(`button[data-room="${id}"]`);

	await test.step('a guest sees the lobby alone, with what to do in its description', async () => {
		await connected(page);
		await expect(guest.heading()).toHaveText('Public Lobby');
		await expect(page.getByTestId('pane-description')).toHaveText(LOBBY_DESCRIPTION);
		await expect(guest.message(INTRO.text)).toBeVisible();
		await expect(page.getByTestId('room-list').locator('button[data-room]')).toHaveCount(1);
		await expect(page.getByTestId('room-directory')).toHaveCount(0);
	});

	await test.step('a guest shows as one, by the role the server gives guests, whatever name they took: to them, and at once to those already there', async () => {
		// Its join is a record, without roles; the user notification after it carries them.
		await expect(members.locator('li.ap-member[data-user="guest_1"] .ap-role', { hasText: 'guest' })).toBeVisible();
		await guest.composer().fill('Hi, I’m Maya');
		await guest.composer().press('Enter');
		for (const viewer of [guest, admin]) {
			await expect(badge(viewer, 'Hi, I’m Maya', 'guest')).toBeVisible();
			await expect(badge(viewer, INTRO.text, 'guest')).toBeVisible();
		}
	});

	await test.step('signed up with a passkey from Profile, what they posted as a guest shows as the account’s, to them and to others', async () => {
		await page.getByRole('button', { name: /^Open preferences/ }).click();
		await page.getByRole('dialog', { name: 'Preferences' }).getByRole('button', { name: 'Sign in', exact: true }).click();
		await ways(page).filter({ hasText: 'Passkey' }).click();
		await signInForm(page).getByRole('radiogroup', { name: 'Passkey', exact: true }).getByRole('radio', { name: /^Create account/ }).click();
		await page.getByTestId('connect-name-input').fill('Maya Lin');
		await page.getByTestId('passkey-register').click();
		await expect(signInForm(page)).toHaveCount(0);
		await expect(page.getByRole('button', { name: /^Open preferences/ })).toContainText('Maya Lin');
		for (const viewer of [guest, admin]) {
			await expect(viewer.message('Hi, I’m Maya')).toContainText('Maya Lin');
			await expect(badge(viewer, 'Hi, I’m Maya', 'guest')).toHaveCount(0);
			await expect(badge(viewer, 'Hi, I’m Maya', 'waiting')).toBeVisible();
		}
		const list = await admin.showMembers();
		await expect(list.locator('button[data-user-id="wanda"]')).toBeVisible();
		await expect(list.locator('button[data-user-id="guest_1"]')).toHaveCount(0);
		// An account now, but not let in yet.
		await expect(room('general')).toHaveCount(0);
	});

	await test.step('mentioned in another room, the waiting account isn’t offered to add, as the server adds it nowhere until it’s welcomed, and its chip is greyed', async () => {
		await admin.openRoom('general');
		await admin.composer().click();
		await admin.page.keyboard.type('@May');
		await admin.suggests(/Maya Lin/);
		await admin.page.keyboard.press('Tab');
		await expect(admin.composer().locator('.ap-mention[data-user-id="wanda"]')).toHaveClass(/ap-mention-quiet/);
		await expect(admin.page.getByTestId('mention-outside-hint')).toHaveCount(0);
		await admin.page.keyboard.press('ControlOrMeta+a');
		await admin.page.keyboard.press('Backspace');
		await admin.openRoom('lobby');
	});

	await test.step('nor does New private room offer it, which would start a room it can’t be added to', async () => {
		await admin.page.getByRole('button', { name: 'New private room', exact: true }).click();
		const dialog = admin.page.getByRole('dialog', { name: 'New private room' });
		const listed = dialog.getByTestId('private-people').getByRole('option');
		// Guests are hidden to start with, as in Add people; shown, the waiting account still isn't.
		await expect(listed.filter({ hasText: '@guest_9' })).toHaveCount(0);
		await dialog.getByRole('checkbox', { name: 'Hide guests' }).uncheck();
		await expect(listed.filter({ hasText: '@guest_9' })).toHaveCount(1);
		await expect(listed.filter({ hasText: '@wanda' })).toHaveCount(0);
		await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
		await expect(dialog).toHaveCount(0);
	});

	await test.step('nor do its profile card’s Message and its row’s Direct message, as they do a guest’s', async () => {
		const list = await admin.showMembers();
		const card = admin.page.getByTestId('profile-card');
		const offered = async (userId: string) => {
			await admin.memberProfile(list, userId);
			await expect(card).toBeVisible();
			const message = await card.getByRole('button', { name: 'Message', exact: true }).count();
			await admin.page.keyboard.press('Escape');
			await expect(card).toHaveCount(0);
			await list.locator(`li.ap-member[data-user="${userId}"]`).click({ button: 'right' });
			const menu = admin.page.getByRole('menu');
			const direct = await menu.getByRole('menuitem', { name: 'Direct message' }).count();
			if (await menu.count()) await admin.page.keyboard.press('Escape');
			await expect(menu).toHaveCount(0);
			return { message, direct };
		};
		expect(await offered('guest_9'), 'the guest’s').toEqual({ message: 1, direct: 1 });
		expect(await offered('wanda'), 'the waiting account’s').toEqual({ message: 0, direct: 0 });
	});

	await test.step('an admin’s /welcome in reply to an introduction carries the reply, which names whom to welcome', async () => {
		const intro = admin.message(INTRO.text);
		await intro.hover();
		await intro.getByRole('button', { name: 'Reply to message', exact: true }).click();
		await admin.page.keyboard.type('/welcome');
		await admin.page.keyboard.press('Enter');
		await expect.poll(() => lobby.requests('command')).toMatchObject([{ room_id: 'lobby', body: { text: '/welcome' }, reply_to: { message_id: INTRO.id } }]);
	});

	await test.step('/welcome with a user picked names them in mentions, and they join General and see the rooms there are to join, on the same connection', async () => {
		await admin.composer().click();
		await admin.page.keyboard.type('/welcome @May');
		await admin.suggests(/Maya Lin/);
		await admin.page.keyboard.press('Tab');
		await admin.page.keyboard.press('Enter');
		await expect.poll(() => lobby.requests('command')).toHaveLength(2);
		const sent = lobby.requests('command')[1];
		expect(sent).toMatchObject({ room_id: 'lobby', body: { text: expect.stringMatching(/^\/welcome @wanda\s*$/), mentions: ['wanda'] } });
		expect(sent.reply_to).toBeUndefined();
		await expect(page.getByTestId('message-list')).toContainText('Ada welcomed you in.');
		await expect(room('general')).toBeVisible();
		// Welcomed, the account's roles are cleared, and so is its badge on what it posted, for everyone.
		for (const viewer of [guest, admin]) await expect(badge(viewer, 'Hi, I’m Maya', 'waiting')).toHaveCount(0);
		// Not joined, and nothing told the client of it: it lists the rooms again.
		await expect(page.getByTestId('room-directory').locator('button[data-join="projects"]')).toBeVisible();
		expect(lobby.opened, 'connections opened, one for each page').toBe(2);
	});
	await theirs.close();
});

test('a server that takes no guests, a closed lobby or a private one: only signing in, by the user’s choice alone, before and after it signs a guest out; an invite link lets them in, and one used up says why', async ({ page }) => {
	// Several cases in one visit: longer than one case is given.
	test.slow();
	const lobby = new MockLobby(false);
	const preview = await visit(page, lobby);
	const signedOut = page.getByRole('note').filter({ hasText: 'You’re signed out, so nothing can be sent here.' });
	const signInBar = signedOut.getByRole('button', { name: 'Sign in', exact: true });
	const guestSignIns = () => lobby.requests('auth').filter((params) => params.scheme === 'guest').length;

	await test.step('a newcomer gets the sign-in screen, with no account to make, and nothing of the server behind it', async () => {
		await expect(ways(page)).toHaveText(['Passkey', 'Token']);
		await expect(signInForm(page).getByRole('radiogroup', { name: 'Passkey', exact: true })).toHaveCount(0);
		await expect(page.getByTestId('message-list')).toHaveCount(0);
		await expect(page.getByTestId('room-list')).toHaveCount(0);
		expect([...lobby.requests('auth'), ...lobby.requests('room_list')], 'asked of the server before signing in').toEqual([]);
	});

	await test.step('an invite link used up says why, on the sign-in screen it opened behind', async () => {
		// In the same page: only the fragment changes.
		await page.goto(`${process.env.E2E_URL}/#server=${encodeURIComponent(SERVER)}&token=${USED_INVITE.token}`);
		await page.getByRole('dialog').getByRole('button', { name: 'Sign in', exact: true }).click();
		await expect(signInForm(page)).toContainText(USED_INVITE.reason);
		await expect(ways(page)).toHaveText(['Passkey', 'Token']);
	});

	await test.step('once the lobby opens, the screen offers Guest, and joins as one only when it’s chosen', async () => {
		lobby.setOpen(true);
		await expect(ways(page)).toHaveText(['Guest', 'Passkey', 'Token']);
		await ways(page).filter({ hasText: 'Guest' }).click();
		await page.getByTestId('connect').click();
		await connected(page);
		await expect(preview.message(INTRO.text)).toBeVisible();
		// Counted at once: the pill goes by itself in a few seconds.
		expect(await page.getByTestId('back-online').count(), '"Back online", to someone who never was').toBe(0);
		expect(guestSignIns(), 'guest sign-ins, the chosen one alone').toBe(1);
	});

	await test.step('denied as the lobby closes, the guest is signed out: why, and Sign in in place of the composer', async () => {
		lobby.setOpen(false);
		await expect(signedOut).toBeVisible();
		await expect(page.getByTestId('connection-status')).toContainText(CLOSED);
		await expect(preview.composer()).toHaveCount(0);
		await expect(page.getByText('Checking for new messages…')).toHaveCount(0);
	});

	/** Presses Sign in, reads the ways in, and leaves the screen again: still signed out, with no composer to queue in. */
	const lookAtWays = async (offered: string[]) => {
		await signInBar.click();
		await expect(ways(page)).toHaveText(offered);
		await page.getByRole('button', { name: 'Close', exact: true }).click();
		await expect(signInForm(page)).toHaveCount(0);
		await expect(signedOut).toBeVisible();
		await expect(preview.composer()).toHaveCount(0);
	};

	await test.step('Sign in opens the screen again, with the ways left; closed, they are still signed out', async () => {
		await lookAtWays(['Passkey', 'Token']);
		await expect(page.getByTestId('connection-pill')).toHaveText('Signed out');
	});

	await test.step('the lobby opening again signs no one in: Sign in does, and offers Guest', async () => {
		lobby.setOpen(true);
		await lookAtWays(['Guest', 'Passkey', 'Token']);
		expect(await page.getByTestId('back-online').count()).toBe(0);
		expect(guestSignIns(), 'guest sign-ins, none since').toBe(1);
	});

	await test.step('an invite link asks first, then signs in as a member, told to add a way back in', async () => {
		// In the same page: only the fragment changes.
		await page.goto(`${process.env.E2E_URL}/#server=${encodeURIComponent(SERVER)}&token=${INVITE_TOKEN}`);
		await page.getByRole('dialog').getByRole('button', { name: 'Sign in', exact: true }).click();
		await connected(page);
		await expect(page.getByTestId('room-list').locator('button[data-room="general"]')).toBeVisible();
		await expect(signedOut).toHaveCount(0);
		await expect(preview.composer()).toBeVisible();
		await expect(page.getByRole('button', { name: /^Open preferences/ })).toContainText(/add a sign-in/i);
	});
});

test('a kept session the server refuses, as after it restarts closed to an account still waiting in its lobby: the sign-in screen says why, on the page that had it and on a new one', async ({ page, browser }) => {
	const lobby = new MockLobby();
	await visit(page, lobby, WAITING_SESSION.token);
	await connected(page);
	await expect(page.getByTestId('room-list').locator('button[data-room="lobby"]')).toBeVisible();

	await test.step('the page that had it', async () => {
		lobby.restart(false);
		await expect(signInForm(page)).toContainText(WAITING_SESSION.refused);
		await expect(ways(page)).toHaveText(['Passkey', 'Token']);
	});

	await test.step('a new page, whose screen opens by itself', async () => {
		const theirs = await browser.newContext();
		const fresh = await theirs.newPage();
		await visit(fresh, lobby, WAITING_SESSION.token);
		await expect(signInForm(fresh)).toContainText(WAITING_SESSION.refused);
		await theirs.close();
	});
});
