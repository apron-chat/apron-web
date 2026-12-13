import { DEVICES, Preview, expect, test } from './fixtures';
import { mockServer, type MockOptions } from './mock-server';

/**
 * The rooms list's head, which shows the server you're on and opens the server pane: what is known of it, New
 * server… (the way to the connect screen) and Disconnect, for a guest and an account, on a desktop and a phone
 * (§3.1, §1).
 */

// A 2×2 green PNG, the server's avatar.
const GREEN = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAD0lEQVR4nGNgWMAAQhAKABGOAoEf3CQEAAAAAElFTkSuQmCC';
const LONG = 'Northwind Operations & Site Reliability (EU + US)';

const head = (preview: Preview) => preview.page.locator('.ap-shell-sidehead');

test.describe('the rooms list’s head', () => {
	test.use(DEVICES.desktop);

	test('shows the server’s avatar and title over its host, its address the tooltip, and opens the server pane', async ({ preview }) => {
		await preview.openRoot({ server: { title: 'Mock Chat', avatar: GREEN } });
		const avatar = head(preview).locator('img.ap-shell-sidehead-avatar');
		await expect(avatar).toHaveAttribute('src', GREEN);
		expect(await avatar.boundingBox()).toMatchObject({ width: 32, height: 32 });
		await expect(head(preview).locator('.ap-shell-sidehead-name')).toHaveText('Mock Chat');
		await expect(head(preview).locator('.ap-shell-sidehead-name')).toHaveCSS('font-weight', '600');
		const host = head(preview).locator('.ap-shell-sidehead-host');
		await expect(host).toHaveText('server.apron.chat');
		// Left to right, whatever the title's direction.
		await expect(host).toHaveCSS('direction', 'ltr');
		await expect(host).toHaveCSS('unicode-bidi', 'isolate');
		await expect(head(preview).locator('.ap-shell-sidehead-server')).toHaveAttribute('title', 'wss://server.apron.chat/');
		await expect(head(preview).getByRole('button')).toHaveCount(1);
		await expect(head(preview).getByRole('button', { name: /^Server: / })).toHaveAttribute('aria-expanded', 'false');
		await expect(preview.page.getByRole('button', { name: 'Connection settings' })).toHaveCount(0);
	});

	test('without a title or avatar: the host’s initials, and the host on one line', async ({ preview }) => {
		await preview.openRoot();
		const initials = head(preview).locator('.ap-shell-sidehead-initials');
		await expect(initials).toHaveText('S');
		expect(await initials.boundingBox()).toMatchObject({ width: 32, height: 32 });
		await expect(head(preview).locator('img')).toHaveCount(0);
		await expect(head(preview).locator('.ap-shell-sidehead-name')).toHaveText('server.apron.chat');
		await expect(head(preview).locator('.ap-shell-sidehead-host')).toHaveCount(0);
	});

	test('cuts a long title short with an ellipsis, keeping the host and the head’s height', async ({ preview }) => {
		await preview.openRoot({ server: { title: LONG, avatar: GREEN } });
		const name = head(preview).locator('.ap-shell-sidehead-name');
		await expect(name).toHaveText(LONG);
		await expect(name).toHaveCSS('text-overflow', 'ellipsis');
		expect(await name.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
		await expect(head(preview).locator('.ap-shell-sidehead-host')).toBeVisible();
		expect((await head(preview).boundingBox())?.height).toBe(48);
		const side = (await preview.page.locator('.ap-shell-side').boundingBox())!;
		const box = (await name.boundingBox())!;
		expect(box.x + box.width).toBeLessThanOrEqual(side.x + side.width);
	});
});

test.describe('the server pane', () => {
	test.use(DEVICES.desktop);

	test('says what is known of the server, and Connect to another server… opens the connect screen, closing it', async ({ preview, page, context }) => {
		await context.grantPermissions(['clipboard-read', 'clipboard-write']);
		await preview.openRoot({ server: { title: 'Mock Chat', description: 'Where the **mock** team chats.' } });
		const server = head(preview).getByRole('button', { name: /^Server: / });
		await server.click();
		const pane = page.getByTestId('server-pane');
		await expect(pane).toBeFocused();
		await expect(server).toHaveAttribute('aria-expanded', 'true');
		await expect(pane.locator('.ap-servcard-name')).toHaveText('Mock Chat');
		await expect(pane.locator('.ap-servcard-description strong')).toHaveText('mock');
		await expect(pane.locator('.ap-servcard-address')).toHaveText('wss://server.apron.chat/');
		await expect(pane.locator('.ap-servcard-state')).toContainText('Connected');
		await expect(pane.locator('.ap-servcard-dot-ok')).toBeVisible();
		await expect(pane.locator('.ap-servcard-you')).toHaveText(/^Signed in as .+ \(guest\)\s*·\s*Edit profile$/);
		// The address, and a button that copies it.
		await pane.getByRole('button', { name: 'Copy the address' }).click();
		await expect(pane.getByRole('button', { name: 'Copied the address' })).toBeVisible();
		expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('wss://server.apron.chat/');
		await expect(pane.getByRole('button', { name: 'Copy the address' })).toBeVisible();
		await pane.getByRole('button', { name: 'Connect to another server…', exact: true }).click();
		const form = page.getByRole('form', { name: 'Sign in' });
		await expect(form).toBeVisible();
		await expect(pane).toHaveCount(0);
		// It opens at choosing the server: its address alone, no way of signing in until it has answered.
		await expect(page.getByTestId('server-url-input')).toHaveValue('wss://server.apron.chat/');
		await expect(page.getByTestId('connect-server')).toHaveCount(0);
		await expect(form.getByRole('radiogroup', { name: 'Sign in with' })).toHaveCount(0);
		// Continue on the connected server needs no lookup: what it said shows, with Change to go back.
		await form.getByRole('button', { name: 'Continue', exact: true }).click();
		await expect(page.getByTestId('connect-server')).toContainText('Mock Chat');
		await expect(page.getByTestId('server-url-input')).toHaveCount(0);
		await expect(form.getByRole('radiogroup', { name: 'Sign in with' }).getByRole('radio')).toHaveText(['Guest', 'Passkey', 'Email', 'Token']);
		await page.getByTestId('connect-server').getByRole('button', { name: 'Change', exact: true }).click();
		await expect(page.getByTestId('server-url-input')).toHaveValue('wss://server.apron.chat/');
		// Cancel goes back to the chat as it was.
		await form.getByRole('button', { name: 'Cancel', exact: true }).click();
		await expect(page.getByTestId('connection-status')).toHaveText('Connected');
	});

	test('Connect to another server… connects to another in a new tab, this one staying connected; this one goes on here', async ({ preview, page, context }) => {
		await preview.openRoot({ server: { title: 'Mock Chat' } });
		await preview.openConnect();
		const form = page.getByRole('form', { name: 'Sign in' });
		// This server, still in the field: Continue, here.
		await expect(form.getByTestId('continue')).toHaveText('Continue');
		await page.getByTestId('server-url-input').fill('wss://scene.apron.chat/piper');
		const connect = form.getByRole('button', { name: 'Connect, in a new tab', exact: true });
		await expect(connect).toHaveText('Connect');
		await expect(connect.locator('svg')).toBeVisible();
		const [tab] = await Promise.all([context.waitForEvent('page'), connect.click()]);
		// The new tab names only the server, and this one is back at its chat, connected.
		await expect.poll(() => tab.url()).toMatch(/#server=wss:\/\/scene\.apron\.chat\/piper$/);
		await expect(form).toBeHidden();
		await expect(page.getByTestId('connection-status')).toHaveText('Connected');
		await tab.close();
		// Back to this server in the field: Continue again, going on here.
		await preview.openConnect();
		await page.getByTestId('server-url-input').fill('wss://scene.apron.chat/piper');
		await expect(connect).toBeVisible();
		await page.getByTestId('server-url-input').fill('wss://server.apron.chat/');
		await expect(form.getByRole('button', { name: 'Continue', exact: true })).toBeVisible();
	});

	test('an unencrypted ws:// server on another device is allowed, with a warning; on this device, none', async ({ preview, page }) => {
		await preview.openRoot({ server: { title: 'Mock Chat' } });
		await preview.openConnect();
		const form = page.getByRole('form', { name: 'Sign in' });
		const warning = form.locator('.ap-form-hint.ap-tone-warn');
		await page.getByTestId('server-url-input').fill('ws://mybox.tailnet.ts.net:8080/ws');
		await expect(warning).toHaveText('Warning: "ws://" scheme is not encrypted. Make sure the network route to this server is safe by other means.');
		await expect(form.getByRole('button', { name: 'Connect, in a new tab', exact: true })).toBeEnabled();
		await page.getByTestId('server-url-input').fill('ws://localhost:8080/ws');
		await expect(warning).toHaveCount(0);
		await page.getByTestId('server-url-input').fill('wss://mybox.tailnet.ts.net/ws');
		await expect(warning).toHaveCount(0);
	});

	test('Connect to another server…: a recent server opens in a new tab too, marked so; this one goes on here', async ({ preview, page, context }) => {
		await page.addInitScript(() => {
			localStorage.setItem('apron.recentServers', JSON.stringify([{ url: 'wss://server.apron.chat/', title: 'Demo' }, { url: 'wss://work.example/', title: 'Work' }]));
		});
		await preview.openRoot();
		await preview.openConnect();
		const recent = page.getByRole('group', { name: 'Recent servers' });
		const work = recent.getByRole('button', { name: /^Work/ });
		await expect(work.getByRole('img', { name: 'Opens in a new tab' })).toBeVisible();
		const own = recent.getByRole('button', { name: /wss:\/\/server\.apron\.chat\// });
		await expect(own).toBeVisible();
		await expect(own.getByRole('img')).toHaveCount(0);
		const [tab] = await Promise.all([context.waitForEvent('page'), work.click()]);
		await expect.poll(() => tab.url()).toMatch(/#server=wss:\/\/work\.example\/$/);
		await expect(page.getByRole('form', { name: 'Sign in' })).toBeHidden();
		await expect(page.getByTestId('connection-status')).toHaveText('Connected');
		await tab.close();
		// This server, picked, goes on here.
		await preview.openConnect();
		await own.click();
		await expect(page.getByTestId('connect-server')).toBeVisible();
	});

	test('Disconnect’s connect screen connects here, in this tab', async ({ preview, page }) => {
		await preview.openRoot();
		await head(preview).getByRole('button', { name: /^Server: / }).click();
		await page.getByTestId('server-pane').getByRole('button', { name: 'Disconnect', exact: true }).click();
		await page.getByTestId('server-url-input').fill('wss://scene.apron.chat/piper');
		await expect(page.getByRole('form', { name: 'Sign in' }).getByRole('button', { name: 'Continue', exact: true })).toBeVisible();
	});

	test('opens from the keyboard and closes on Escape, Edit profile opening Preferences at Profile, where Enter in an unchanged Display name sends nothing and a changed one saves', async ({ preview, page }) => {
		const sent: Record<string, any>[] = [];
		await preview.openRoot({ token: 'account-session', sent });
		const server = head(preview).getByRole('button', { name: /^Server: / });
		const pane = page.getByTestId('server-pane');
		const preferences = page.getByRole('dialog', { name: 'Preferences' });

		await test.step('opens and closes from the keyboard, Escape giving focus back', async () => {
			await server.focus();
			await page.keyboard.press('Enter');
			await expect(pane).toBeFocused();
			await page.keyboard.press('Escape');
			await expect(pane).toHaveCount(0);
			await expect(server).toBeFocused();
		});

		await test.step('Edit profile opens Preferences at Profile', async () => {
			await server.click();
			await pane.getByRole('button', { name: 'Edit profile', exact: true }).click();
			await expect(pane).toHaveCount(0);
			await expect(preferences.getByTestId('display-name-input')).toBeVisible();
		});

		await test.step('Enter in an unchanged Display name sends nothing, and a changed one saves', async () => {
			const name = preferences.getByTestId('display-name-input');
			await name.press('Enter');
			await expect(preferences.getByRole('button', { name: 'Save', exact: true })).toHaveCount(0);
			await expect(preferences.getByText('Saved.', { exact: true })).toHaveCount(0);
			expect(sent.filter((frame) => frame.method === 'me')).toEqual([]);
			await name.fill('Ada L');
			await name.press('Enter');
			await expect(preferences.getByText('Saved.', { exact: true })).toBeVisible();
			expect(sent.filter((frame) => frame.method === 'me').map((frame) => frame.params)).toEqual([{ name: 'Ada L' }]);
		});
	});

	test('a guest gets Sign in in Profile, opening the connect screen, on a server signing in no other way here', async ({ preview, page }) => {
		// A guest's own sign-in methods (`auth`) offer nothing to add, yet the server signs up with a passkey.
		await preview.openRoot({ server: { auth: ['guest'], signup: ['guest', 'webauthn'] } });
		await page.getByRole('button', { name: /^Open preferences/ }).click();
		const preferences = page.getByRole('dialog', { name: 'Preferences' });
		await expect(preferences).toContainText('You’re a guest here. Sign in to keep your name and rooms.');
		await expect(preferences.getByRole('button', { name: /^Add / })).toHaveCount(0);
		await preferences.getByRole('button', { name: 'Sign in', exact: true }).click();
		await expect(preferences).toHaveCount(0);
		await expect(page.getByRole('form', { name: 'Sign in' })).toBeVisible();
	});

	test('Sign out in Profile shows the guest’s own name and bio, and focus moves to Sign in', async ({ preview, page }) => {
		await preview.openRoot({
			token: 'account-session',
			you: { user_id: 'lovelace', name: 'Ada', ext: { bio: 'Writes the engines.' } },
			server: { capabilities: ['history', 'rooms', 'status', 'ext:bio'] }
		});
		await page.getByRole('button', { name: /^Open preferences/ }).click();
		const preferences = page.getByRole('dialog', { name: 'Preferences' });
		const bio = preferences.getByRole('textbox', { name: 'Bio' });
		await expect(bio).toHaveValue('Writes the engines.');
		// Keep local history is checked: Sign out keeps it, asking nothing.
		await expect(preferences.getByTestId('keep-history')).toBeChecked();
		page.on('dialog', () => { throw new Error('Sign out asked, keeping history'); });
		await preferences.getByRole('button', { name: 'Sign out', exact: true }).click();
		await expect(preferences).toContainText('Signed out.');
		await expect(preferences.getByTestId('display-name-input')).toHaveValue('Guest 2');
		await expect(bio).toHaveValue('');
		await expect(preferences.getByRole('button', { name: 'Sign in', exact: true })).toBeFocused();
	});

	test('Sign out without Keep local history asks first, and declined stays signed in', async ({ preview, page }) => {
		await preview.openRoot({ token: 'account-session', you: { user_id: 'lovelace', name: 'Ada' } });
		await page.getByRole('button', { name: /^Open preferences/ }).click();
		const preferences = page.getByRole('dialog', { name: 'Preferences' });
		await preferences.getByTestId('keep-history').uncheck();
		let asked = '';
		page.once('dialog', (dialog) => { asked = dialog.message(); void dialog.dismiss(); });
		await preferences.getByRole('button', { name: 'Sign out', exact: true }).click();
		await expect.poll(() => asked).toBe('Signing out deletes local history. Continue?');
		await expect(preferences.getByRole('button', { name: 'Sign out', exact: true })).toBeVisible();
		await expect(preferences.getByTestId('display-name-input')).toHaveValue('Ada');
		await expect(preferences).not.toContainText('Signed out');
		page.once('dialog', (dialog) => void dialog.accept());
		await preferences.getByRole('button', { name: 'Sign out', exact: true }).click();
		await expect(preferences).toContainText('Signed out, and this account’s local history deleted.');
	});

	test('Disconnect closes the connection, and the connect screen is the way back', async ({ preview, page }) => {
		await preview.openRoot({ server: { title: 'Mock Chat' } });
		await head(preview).getByRole('button', { name: /^Server: / }).click();
		await page.getByTestId('server-pane').getByRole('button', { name: 'Disconnect', exact: true }).click();
		const form = page.getByRole('form', { name: 'Sign in' });
		await expect(form).toBeVisible();
		// Nothing to cancel back to: the connection is closed, and stays closed.
		await expect(form.getByRole('button', { name: 'Cancel', exact: true })).toHaveCount(0);
		await expect(page.getByTestId('server-url-input')).toHaveValue('wss://server.apron.chat/');
		// Connecting again opens it, and the chat comes back.
		await form.getByRole('button', { name: 'Continue', exact: true }).click();
		await form.getByRole('button', { name: 'Join', exact: true }).click();
		await expect(page.getByTestId('connection-status')).toHaveText('Connected');
		await expect(form).toHaveCount(0);
	});
});

test.describe('the way last used to sign in', () => {
	test.use(DEVICES.desktop);

	test('is chosen first, which is mark enough', async ({ preview, page }) => {
		await page.addInitScript(() => localStorage.setItem('apron.lastSignIn', JSON.stringify({ 'wss://server.apron.chat/': 'email' })));
		await preview.openRoot();
		await preview.openConnect({ signIn: true });
		const schemes = page.getByRole('form', { name: 'Sign in' }).getByRole('radiogroup', { name: 'Sign in with' });
		await expect(schemes.getByRole('radio', { name: 'Email', exact: true })).toBeChecked();
		await expect(page.getByRole('form', { name: 'Sign in' })).not.toContainText('last used');
		await expect(page.getByTestId('connect-email-input')).toBeVisible();
	});

	test('with a passkey: no hint about passkeys, until something goes wrong', async ({ preview, page }) => {
		await page.addInitScript(() => localStorage.setItem('apron.lastSignIn', JSON.stringify({ 'wss://server.apron.chat/': 'webauthn' })));
		await preview.openRoot();
		await preview.openConnect({ signIn: true });
		const form = page.getByRole('form', { name: 'Sign in' });
		await expect(form.getByRole('radio', { name: /^Sign in/ })).toBeChecked();
		await expect(form.locator('.ap-form-hint')).toHaveCount(0);
		// Create account still says what it does.
		await form.getByRole('radio', { name: /^Create account/ }).click();
		await expect(form.locator('.ap-form-hint')).toContainText('saves a new passkey');
	});
});

test.describe('the connect screen for a server signed in to before', () => {
	test.use(DEVICES.desktop);
	const WELCOME = 'Welcome to the demo server. Some tips for getting started:\n\n- Guests only read: create an account with a passkey to post.\n- See [the guide](https://example.com/guide) for more.\n\nPlease be kind.';
	const returning = (page: import('@playwright/test').Page) => page.addInitScript(() => localStorage.setItem('apron.lastSignIn', JSON.stringify({ 'wss://server.apron.chat/': 'email' })));

	test('folds the server’s welcome to two lines, with More; the keyboard reaching a hidden link unfolds it', async ({ preview, page }) => {
		await returning(page);
		await preview.openRoot({ server: { welcome: WELCOME } });
		await preview.openConnect({ signIn: true });
		const welcome = page.locator('.ap-welcome');
		await expect(welcome).toHaveClass(/ap-welcome-clipped/);
		expect((await welcome.locator('.ap-welcome-body').boundingBox())!.height).toBeLessThanOrEqual(36);
		await welcome.getByRole('button', { name: 'More', exact: true }).click();
		await expect(welcome).not.toHaveClass(/ap-welcome-folded/);
		await expect(welcome.getByRole('button', { name: 'More', exact: true })).toHaveCount(0);
		// Focus stays where More was, on the welcome it unfolded.
		await expect(welcome.locator('.ap-welcome-body')).toBeFocused();
		await expect(welcome.getByRole('link', { name: 'the guide' })).toBeVisible();
		// Again, from the keyboard: focus on the link under the fold unfolds the welcome.
		await page.reload();
		await preview.openConnect({ signIn: true });
		await expect(welcome).toHaveClass(/ap-welcome-folded/);
		await welcome.getByRole('link', { name: 'the guide' }).focus();
		await expect(welcome).not.toHaveClass(/ap-welcome-folded/);
	});

	test('shows a welcome that fits in two lines as it is', async ({ preview, page }) => {
		await returning(page);
		await preview.openRoot({ server: { welcome: 'Be kind.' } });
		await preview.openConnect({ signIn: true });
		await expect(page.locator('.ap-welcome')).not.toHaveClass(/ap-welcome-clipped/);
		await expect(page.locator('.ap-welcome').getByRole('button', { name: 'More', exact: true })).toHaveCount(0);
	});

	test('on a first visit, the whole welcome', async ({ preview, page }) => {
		await preview.openRoot({ server: { welcome: WELCOME } });
		await preview.openConnect({ signIn: true });
		await expect(page.locator('.ap-welcome')).not.toHaveClass(/ap-welcome-folded/);
		await expect(page.locator('.ap-welcome').getByRole('link', { name: 'the guide' })).toBeVisible();
	});
});

test.describe('the recent servers under the card', () => {
	test.use(DEVICES.desktop);

	test('leave out the server the card shows, list it while choosing, and show four at first', async ({ preview, page }) => {
		await page.addInitScript(() => {
			if (sessionStorage.getItem('seeded')) return;
			sessionStorage.setItem('seeded', '1');
			const others = ['a', 'b', 'c', 'd', 'e'].map((name) => ({ url: `wss://${name}.example/`, title: name.toUpperCase() }));
			localStorage.setItem('apron.recentServers', JSON.stringify([{ url: 'wss://server.apron.chat/', title: 'Demo', starred: true }, ...others]));
		});
		await preview.openRoot();
		await preview.openConnect({ signIn: true });
		const recent = page.getByRole('group', { name: 'Recent servers' });
		const addresses = recent.locator('.ap-connect-recent-item .ap-connect-address');
		await expect(addresses).toHaveText(['wss://a.example/', 'wss://b.example/', 'wss://c.example/', 'wss://d.example/']);
		await recent.getByRole('button', { name: 'Show 1 more', exact: true }).click();
		// Focus goes to the row it showed.
		await expect(recent.locator('.ap-connect-recent-item').nth(4)).toBeFocused();
		await expect(addresses).toHaveText(['wss://a.example/', 'wss://b.example/', 'wss://c.example/', 'wss://d.example/', 'wss://e.example/']);
		// Choosing a server again, it is one to choose.
		await page.getByRole('button', { name: 'Change', exact: true }).click();
		await expect(addresses.first()).toHaveText('wss://server.apron.chat/');
	});

	test('show a row’s star and × while it is hovered or focused, and a set star always', async ({ page }) => {
		const base = process.env.E2E_URL!;
		await page.route(/^https?:\/\/(?!127\.0\.0\.1[:/]|localhost[:/])/, (route) => route.abort());
		await page.routeWebSocket(/.*/, () => new Promise<void>(() => undefined));
		await page.addInitScript(() => {
			localStorage.setItem('apron.serverUrl', 'wss://chat.gone.example/');
			localStorage.setItem('apron.recentServers', JSON.stringify([{ url: 'wss://work.example/', title: 'Work', starred: true }, { url: 'wss://home.example/', title: 'Home' }]));
		});
		await page.goto(`${base}/`);
		await page.getByRole('button', { name: 'Change server', exact: true }).click();
		const recent = page.getByRole('group', { name: 'Recent servers' });
		await page.mouse.move(0, 0);
		await expect(recent.getByRole('button', { name: 'Star Work', exact: true })).toHaveCSS('opacity', '1');
		await expect(recent.getByRole('button', { name: 'Forget Work', exact: true })).toHaveCSS('opacity', '0');
		await expect(recent.getByRole('button', { name: 'Star Home', exact: true })).toHaveCSS('opacity', '0');
		await recent.getByRole('button', { name: /^Home/ }).hover();
		await expect(recent.getByRole('button', { name: 'Star Home', exact: true })).toHaveCSS('opacity', '1');
		await expect(recent.getByRole('button', { name: 'Forget Home', exact: true })).toHaveCSS('opacity', '1');
		await page.mouse.move(0, 0);
		await recent.getByRole('button', { name: 'Forget Work', exact: true }).focus();
		await expect(recent.getByRole('button', { name: 'Forget Work', exact: true })).toHaveCSS('opacity', '1');
	});
});

test.describe('a link to a server not used here', () => {
	test.use(DEVICES.desktop);

	const PIPER = 'wss://scene.apron.chat/piper';

	/**
	 * Opens the app on its own server, then loads it again from a link to #eng on `PIPER`, as a link opens it in a new
	 * tab: a fresh load from a blank page. Setting the fragment on the open page and reloading raced the page, which
	 * could take the link as a hash change and put its own address back before the reload, which then had no link.
	 */
	async function openLink(preview: Preview, options: Parameters<Preview['openRoot']>[0]): Promise<void> {
		await preview.openRoot(options);
		await preview.page.goto('about:blank');
		await preview.page.goto(`${process.env.E2E_URL}/#server=${encodeURIComponent(PIPER)}&room=eng`);
	}

	test('shows its address alone and contacts it only on Continue, then offers just what it offers', async ({ preview, page }) => {
		const opened: string[] = [];
		await openLink(preview, { opened, servers: { [PIPER]: { auth: ['guest'], signup: undefined, title: 'Pied Piper' } } });
		const form = page.getByRole('form', { name: 'Sign in' });
		await expect(form).toBeVisible();
		await expect(page.getByTestId('server-url-input')).toHaveValue(PIPER);
		await expect(form).toContainText('A link opened this page to #eng on this server.');
		// Nothing about signing in shows before the server has said what it offers, and it hasn't been asked.
		await expect(form.getByRole('radiogroup', { name: 'Sign in with' })).toHaveCount(0);
		await expect(page.getByTestId('connect-name-input')).toHaveCount(0);
		expect(opened).not.toContain(PIPER);
		await form.getByRole('button', { name: 'Continue', exact: true }).click();
		await expect(page.getByTestId('connect-server')).toContainText('Pied Piper');
		expect(opened).toContain(PIPER);
		// One scheme: no Sign in with row, only what a guest needs.
		await expect(form.getByRole('radiogroup', { name: 'Sign in with' })).toHaveCount(0);
		await expect(page.getByTestId('connect-name-input')).toBeVisible();
		await expect(form).toContainText('No token needed; the server picks a guest identity.');
		await page.getByTestId('connect-name-input').fill('Ada');
		await form.getByRole('button', { name: 'Join', exact: true }).click();
		await expect(form).toHaveCount(0);
		await expect(page.getByTestId('connection-status')).toHaveText('Connected');
		// How it signed in is kept for next time.
		expect(await page.evaluate(() => JSON.parse(localStorage.getItem('apron.lastSignIn') ?? '{}'))).toMatchObject({ [PIPER]: 'guest' });
	});

	test('joins a server that only reads (a served archive) on Continue, asking no name and sending none', async ({ preview, page }) => {
		const sentTo: { url: string; frame: Record<string, any> }[] = [];
		await openLink(preview, { sentTo, servers: { [PIPER]: { auth: ['guest'], signup: undefined, title: 'Pied Piper', capabilities: ['history', 'rooms', 'ext:permissions', 'ext:archive'], ext: { archive: { server: PIPER } } } } });
		const form = page.getByRole('form', { name: 'Sign in' });
		await expect(page.getByTestId('connect-name-input')).toHaveCount(0);
		await form.getByRole('button', { name: 'Continue', exact: true }).click();
		await expect(form).toHaveCount(0);
		await expect(page.getByTestId('connection-status')).toHaveText('Connected');
		// Only what went to the archive: the page stays signed in where it was meanwhile, and that server's own
		// frames (an `auth` as it reconnects after the reload) may come at any point.
		const after = sentTo.filter((sent) => sent.url === PIPER).map((sent) => sent.frame);
		expect(after.filter((frame) => frame.method === 'auth').map((frame) => frame.params.scheme)).toEqual(['guest']);
		expect(after.filter((frame) => frame.method === 'me')).toEqual([]);
	});

	test('connects nowhere while it asks, taking no other window’s server, nor on Cancel, which leaves Use here to take it', async ({ preview, page, context }) => {
		const opened: string[] = [];
		await preview.openRoot({ opened });
		const own = opened[0];
		// The link opens in a new tab, as a link to another server does: what it asks of the browser is recorded from its first script.
		await context.addInitScript(() => {
			const locks: string[] = [];
			(window as unknown as { locksAsked: string[] }).locksAsked = locks;
			const request = navigator.locks.request.bind(navigator.locks) as (...args: unknown[]) => Promise<unknown>;
			navigator.locks.request = ((...args: unknown[]) => {
				// A server's, as a window connecting to it takes it (`ServerClaim`); others (push's) aren't this test's.
				if (String(args[0]).startsWith('apron-connection:')) locks.push(String(args[0]));
				return request(...args);
			}) as LockManager['request'];
		});
		const tab = await context.newPage();
		const tabOpened: string[] = [];
		await mockServer(tab, { opened: tabOpened, servers: { [PIPER]: { auth: ['guest'], title: 'Pied Piper' } } });
		await tab.goto(`${process.env.E2E_URL}/#server=${encodeURIComponent(PIPER)}&room=eng`);
		const form = tab.getByRole('form', { name: 'Sign in' });
		await expect(form).toContainText('A link opened this page to #eng on this server.');
		// Asking: no connection, to the link's server or its own, and no server taken from the first window, which stays connected.
		expect(tabOpened).toEqual([]);
		expect(await tab.evaluate(() => (window as unknown as { locksAsked: string[] }).locksAsked)).toEqual([]);
		await expect(page.getByTestId('connection-status')).toHaveText('Connected');
		// Cancel: this tab stays on its own server, which the first window has, so it says so rather than take it.
		await form.getByRole('button', { name: 'Cancel', exact: true }).click();
		await expect(form).toHaveCount(0);
		const elsewhere = tab.getByTestId('open-elsewhere');
		await expect(elsewhere).toBeVisible();
		await expect(page.getByTestId('connection-status')).toHaveText('Connected');
		await expect(page.getByTestId('open-elsewhere')).toHaveCount(0);
		expect(tabOpened).toEqual([]);
		expect(await tab.evaluate(() => (window as unknown as { locksAsked: string[] }).locksAsked)).toEqual([]);
		// Use here takes it, as from any window that has it.
		await elsewhere.getByRole('button', { name: 'Use here' }).click();
		await expect(tab.getByTestId('connection-status')).toHaveText('Connected');
		expect(tabOpened).toEqual([own]);
		expect(await tab.evaluate(() => (window as unknown as { locksAsked: string[] }).locksAsked)).toEqual([`apron-connection:${own}`]);
		await expect(page.getByTestId('open-elsewhere')).toBeVisible();
	});

	test('says when the address isn’t an Apron server, and Cancel stays where the page was', async ({ preview, page }) => {
		await openLink(preview, { servers: { [PIPER]: { auth: [] } } });
		const form = page.getByRole('form', { name: 'Sign in' });
		await form.getByRole('button', { name: 'Continue', exact: true }).click();
		await expect(form).toContainText('This address answered, but not as an Apron server.');
		await expect(form.getByRole('button', { name: 'Try again', exact: true })).toBeVisible();
		await form.getByRole('button', { name: 'Cancel', exact: true }).click();
		await expect(form).toHaveCount(0);
		await expect(page.getByTestId('connection-status')).toHaveText('Connected');
	});
});

test.describe('on a phone', () => {
	test.use(DEVICES.phone);

	test('the head keeps the › back beside the server, and the server pane reaches the connect screen', async ({ preview, page }) => {
		await preview.openRoot({ server: { title: LONG, avatar: GREEN } });
		await preview.openRoom('general');
		await preview.roomsPane();
		const back = head(preview).getByRole('button', { name: 'Back to General', exact: true });
		await expect(back).toBeVisible();
		const name = (await head(preview).locator('.ap-shell-sidehead-name').boundingBox())!;
		const backBox = (await back.boundingBox())!;
		expect(name.x + name.width).toBeLessThanOrEqual(backBox.x);
		await expect(head(preview).locator('.ap-shell-sidehead-host')).toHaveText('server.apron.chat');
		await preview.openConnect({ signIn: true });
		await expect(page.getByTestId('connect-server')).toContainText(LONG);
	});

	test('a server that doesn’t answer says which one it is connecting to, and Change server stops it for the connect screen', async ({ page }) => {
		const base = process.env.E2E_URL!;
		const OFFSITE = /^https?:\/\/(?!127\.0\.0\.1[:/]|localhost[:/])/;
		await page.route(OFFSITE, (route) => route.abort());
		// Gone: the socket never hears back, so the page is still connecting.
		await page.routeWebSocket(/.*/, () => new Promise<void>(() => undefined));
		await page.addInitScript(() => localStorage.setItem('apron.serverUrl', 'wss://chat.gone.example/'));
		await page.goto(`${base}/`);
		await expect(page.locator('.ap-tlstatus-pill')).toHaveText('Connecting to chat.gone.example…');
		await page.getByRole('button', { name: 'Change server', exact: true }).click();
		const form = page.getByRole('form', { name: 'Sign in' });
		await expect(form).toBeVisible();
		await expect(page.getByTestId('server-url-input')).toHaveValue('wss://chat.gone.example/');
		// Connecting stopped: there's nothing to cancel back to.
		await expect(form.getByRole('button', { name: 'Cancel', exact: true })).toHaveCount(0);
	});

	test('a server that stays gone says it is still trying to reach it, and Change server stops it there too', async ({ page }) => {
		const base = process.env.E2E_URL!;
		await page.clock.install();
		await page.route(/^https?:\/\/(?!127\.0\.0\.1[:/]|localhost[:/])/, (route) => route.abort());
		// Gone: every socket is closed as it opens.
		await page.routeWebSocket(/.*/, (ws) => ws.close());
		await page.addInitScript(() => localStorage.setItem('apron.serverUrl', 'wss://chat.gone.example/'));
		await page.goto(`${base}/`);
		await expect(page.getByTestId('change-server')).toBeVisible();
		// Past the wait before a reconnect counts as stalled.
		await page.clock.runFor(11_000);
		await expect(page.getByTestId('connection-status')).toHaveText('Still trying to reach chat.gone.example…');
		await page.getByRole('button', { name: 'Change server', exact: true }).click();
		const form = page.getByRole('form', { name: 'Sign in' });
		await expect(form).toBeVisible();
		await expect(form.getByRole('button', { name: 'Cancel', exact: true })).toHaveCount(0);
	});

	test('recent servers can be starred, staying at the top, and forgotten', async ({ page }) => {
		const base = process.env.E2E_URL!;
		await page.route(/^https?:\/\/(?!127\.0\.0\.1[:/]|localhost[:/])/, (route) => route.abort());
		await page.routeWebSocket(/.*/, () => new Promise<void>(() => undefined));
		await page.addInitScript(() => {
			localStorage.setItem('apron.serverUrl', 'wss://chat.gone.example/');
			// Only the first visit's list: what the page saves after it stands on a reload.
			if (!sessionStorage.getItem('seeded')) {
				sessionStorage.setItem('seeded', '1');
				localStorage.setItem('apron.recentServers', JSON.stringify([{ url: 'wss://chat.gone.example/', title: 'Old Chat' }, { url: 'wss://work.example/', title: 'Work' }]));
			}
		});
		const openRecent = async () => {
			await page.goto(`${base}/`);
			await page.getByRole('button', { name: 'Change server', exact: true }).click();
			return page.getByRole('group', { name: 'Recent servers' });
		};
		let recent = await openRecent();
		const names = () => recent.locator('.ap-connect-recent-item .ap-room-name');
		await expect(names()).toHaveText(['Old Chat', 'Work']);
		const star = recent.getByRole('button', { name: 'Star Work', exact: true });
		await expect(star).toHaveAttribute('aria-pressed', 'false');
		await star.click();
		await expect(names()).toHaveText(['Work', 'Old Chat']);
		await expect(recent.getByRole('button', { name: 'Star Work', exact: true })).toHaveAttribute('aria-pressed', 'true');
		await recent.getByRole('button', { name: 'Forget Old Chat', exact: true }).click();
		await expect(names()).toHaveText(['Work']);
		// Kept: starred, and the gone server forgotten.
		recent = await openRecent();
		await expect(names()).toHaveText(['Work']);
		await expect(recent.getByRole('button', { name: 'Star Work', exact: true })).toHaveAttribute('aria-pressed', 'true');
	});
});

test.describe('a guest who signs in with a passkey', () => {
	test.use(DEVICES.desktop);

	test('keeps the open room live as the account, with nothing left checking for new messages', async ({ preview, page }) => {
		// The browser's passkey sheet, answered: the scripted server verifies nothing.
		await page.addInitScript(() => {
			const bytes = () => new Uint8Array([1, 2, 3]).buffer;
			navigator.credentials.get = async () => ({
				id: 'AQID', rawId: bytes(), type: 'public-key',
				response: { clientDataJSON: bytes(), authenticatorData: bytes(), signature: bytes(), userHandle: bytes() },
				getClientExtensionResults: () => ({})
			}) as unknown as Credential;
		});
		const from = { user_id: 'bob', name: 'Bob' };
		const options: MockOptions = {
			passkey: { user_id: 'grace', name: 'Grace' },
			history: [{ message_id: '5', log_id: '5', room_id: 'general', from, body: { text: 'Before signing in' } }]
		};
		await page.clock.install();
		await preview.openRoot(options);
		await expect(preview.message('Before signing in')).toBeVisible();
		// Past the longest the room waits for its threads to be listed (3 s): as someone who reads first does.
		await page.clock.fastForward(3_500);
		await preview.openConnect({ signIn: true });
		const form = page.getByRole('form', { name: 'Sign in' });
		await form.getByRole('radiogroup', { name: 'Sign in with' }).getByRole('radio', { name: 'Passkey' }).click();
		await page.getByTestId('passkey-login').click();
		await expect(form).toHaveCount(0);
		await expect(page.getByTestId('connection-status')).toHaveText('Connected');
		// The same connection, now the account's: the room shows what arrives, not a copy held from before.
		options.deliver!({ method: 'message', params: { message_id: '9', log_id: '9', room_id: 'general', from, body: { text: 'After signing in' } } });
		await expect(preview.message('After signing in')).toBeVisible();
		// The pill shows only once a check has run a while (400 ms), and stays a moment: none after either.
		await page.clock.fastForward(2_000);
		await expect(page.getByText('Checking for new messages…')).toHaveCount(0);
	});
});

test.describe('another window of this browser', () => {
	test.use(DEVICES.desktop);

	test('takes the server from this one, which offers Use here to take it back', async ({ preview, knobs }) => {
		const older = preview.page;
		const olderSockets: string[] = [];
		await preview.openRoot({ opened: olderSockets });
		const newerPage = await older.context().newPage();
		const newer = new Preview(newerPage, knobs);
		await newer.openRoot();

		// The newer window took it: the older stopped, and says why.
		const elsewhere = older.getByTestId('open-elsewhere');
		await expect(elsewhere).toBeVisible();
		await expect(elsewhere.getByRole('heading', { name: 'Apron is open in another window' })).toBeVisible();
		await expect(elsewhere).toContainText('Only one window at a time connects to server.apron.chat in this browser. Do you want to use Apron in this window?');
		await expect(older.getByTestId('connection-status')).toHaveCount(0);
		await expect(newerPage.getByTestId('connection-status')).toHaveText('Connected');
		await expect(newerPage.getByTestId('open-elsewhere')).toHaveCount(0);

		// Use here: the older connects again, and the newer steps aside in its turn.
		const before = olderSockets.length;
		await elsewhere.getByRole('button', { name: 'Use here' }).click();
		await expect(older.getByTestId('connection-status')).toHaveText('Connected');
		expect(olderSockets.length).toBe(before + 1);
		await expect(newerPage.getByTestId('open-elsewhere')).toBeVisible();
		await newerPage.close();
	});
});
