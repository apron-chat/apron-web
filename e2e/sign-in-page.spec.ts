import type { BrowserContext, Page } from '@playwright/test';
import { DEVICES, expect, test } from './fixtures';
import type { MockOptions } from './mock-server';

/**
 * Signing in on a server's page (§4.12, and the passkey page, §4.10.1): the page opens in a
 * popup, or in this tab where the browser blocks one, and sends the viewer back to `/signed-in/` with a code, which
 * the app redeems on its connection. The server's page is scripted here: it reads the request and answers at once.
 */

const SSO = 'https://sso.test/oauth/authorize';
const PASSKEY_PAGE = 'https://sso.test/passkey?action=login';

/**
 * The scripted sign-in page, on `sso.test`, for every page of the context (a popup is one): it records each request's
 * query, and sends the viewer back to its `redirect_uri` with a code and the request's `state`, or with
 * `error=access_denied` (`decline`).
 */
async function signInPage(target: BrowserContext | Page, requests: URLSearchParams[], decline = false): Promise<void> {
	await target.route('https://sso.test/**', (route) => {
		const query = new URL(route.request().url()).searchParams;
		requests.push(query);
		const back = new URL(query.get('redirect_uri')!);
		if (decline) back.searchParams.set('error', 'access_denied');
		else back.searchParams.set('code', 'code_1');
		back.searchParams.set('state', query.get('state')!);
		back.searchParams.set('iss', 'https://sso.test');
		return route.fulfill({ status: 302, headers: { location: back.toString() } });
	});
}

/**
 * The connect screen, on the server the page is on, at external sign-in: by `name`, the server's label for it (§3.2),
 * else by the server's host, as it goes without one.
 */
async function connectAt(page: Page, preview: { openConnect(options: { signIn?: boolean }): Promise<void> }, name?: string): Promise<void> {
	await preview.openConnect({ signIn: true });
	const form = page.getByRole('form', { name: 'Sign in' });
	const host = new URL((await page.getByTestId('connect-server').locator('.ap-connect-address').textContent())!).host;
	await form.getByRole('radiogroup', { name: 'Sign in with' }).getByRole('radio', { name: name ?? host, exact: true }).click();
}

/**
 * The next popup's closing. The scripted page answers at once, so a popup can send its answer back and close itself
 * while the test is still busy with the click that opened it, or a look after: its `close` is listened for as it opens.
 */
async function popupClosed(page: Page): Promise<void> {
	const popup = await page.waitForEvent('popup');
	if (!popup.isClosed()) await popup.waitForEvent('close');
}

const auths = (options: MockOptions) => options.sent!.filter((frame) => frame.method === 'auth').map((frame) => frame.params);

test.describe('external sign-in', () => {
	test.use(DEVICES.desktop);

	test('signs in on the server’s page: in a popup, by each way it lists, from Preferences, signed in already, cancelled, a window that reads as closed, or in this tab where popups are blocked', async ({ preview, page }) => {
		// Several cases in one page, each from a fresh start: longer than one case is given.
		test.slow();
		await test.step('opens the server’s page in a popup and signs in with the code it sends back', async () => {
			const requests: URLSearchParams[] = [];
			await signInPage(page.context(), requests);
			const options: MockOptions = {
				server: { auth: ['guest', 'external', 'token'], labels: { external: 'Acme SSO' } }, external: { url: `${SSO}?scope=chat`, you: { user_id: 'ada', name: 'Ada' }, token: 'st_ada' }, sent: []
			};
			await preview.openRoot(options);
			// The server's label for external sign-in (§3.2) names the choice.
			await connectAt(page, preview, 'Acme SSO');
			const closed = popupClosed(page);
			await page.getByTestId('external-start').click();
			// The popup sends its answer back, and closes itself.
			await closed;
			await expect(page.getByRole('form', { name: 'Sign in' })).toHaveCount(0);
			await expect(page.getByTestId('connection-status')).toHaveText('Connected');

			// The request: the page's own query kept, then this client's parameters (§4.12.2).
			expect(requests).toHaveLength(1);
			const origin = new URL(page.url()).origin;
			const query = Object.fromEntries(requests[0]);
			expect(query).toMatchObject({
				scope: 'chat', response_type: 'code', client_id: 'apron-web', redirect_uri: `${origin}/signed-in/`,
				code_challenge_method: 'S256', resource: 'https://server.apron.chat'
			});
			expect(query.state).toMatch(/^[A-Za-z0-9_-]{43}$/);
			// Redeemed on a connection: the code, the verifier, and what the request sent.
			const redeemed = auths(options).find((params) => params.scheme === 'external' && params.code);
			expect(redeemed).toMatchObject({ code: 'code_1', redirect_uri: `${origin}/signed-in/`, client_id: 'apron-web' });
			expect(redeemed!.code_verifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
		});

		await test.step('offers each way the server lists (ext:auth_external) as its own choice, and names the one chosen', async () => {
			await preview.forget();
			const requests: URLSearchParams[] = [];
			await signInPage(page.context(), requests);
			const options: MockOptions = {
				server: {
					auth: ['guest', 'external', 'token'], capabilities: ['history', 'rooms', 'status', 'ext:auth_external'],
					ext: { auth_external: { options: [{ id: 'ethereum', label: 'Ethereum' }, { id: 'bluesky', label: 'Bluesky' }] } }
				},
				external: { url: SSO, you: { user_id: 'ada', name: 'Ada' }, token: 'st_ada' }, sent: []
			};
			await preview.openRoot(options);
			await preview.openConnect({ signIn: true });
			const form = page.getByRole('form', { name: 'Sign in' });
			const choices = form.getByRole('radiogroup', { name: 'Sign in with' });
			// By accessible name: the stacked picker's External mark before Ethereum and Bluesky is only seen.
			const offered = ['Guest', 'Ethereum', 'Bluesky', 'Token', 'Passkey'];
			await expect(choices.getByRole('radio')).toHaveCount(offered.length);
			for (const [index, name] of offered.entries()) await expect(choices.getByRole('radio').nth(index)).toHaveAccessibleName(name);
			await choices.getByRole('radio', { name: 'Bluesky', exact: true }).click();
			await expect(form).toContainText('Continue on the server’s sign-in page, then you’ll be redirected back here.');
			const closed = popupClosed(page);
			await page.getByTestId('external-start').click();
			await closed;
			await expect(page.getByTestId('connection-status')).toHaveText('Connected');
			// The begin names the way chosen, for the server's page to start at.
			expect(auths(options).find((params) => params.scheme === 'external' && !params.code)).toMatchObject({ ext: { auth_external: { prefer: 'bluesky' } } });
		});

		await test.step('Preferences offers each way to add, and starts the server’s page at the one chosen', async () => {
			await preview.forget();
			const requests: URLSearchParams[] = [];
			await signInPage(page.context(), requests);
			const options: MockOptions = {
				server: {
					auth: ['webauthn', 'email', 'external', 'guest', 'token'], capabilities: ['history', 'rooms', 'status', 'ext:auth_external'],
					ext: { auth_external: { options: [{ id: 'passkey', label: 'Passkey' }, { id: 'ethereum', label: 'Ethereum' }, { id: 'bluesky', label: 'Bluesky' }] } }
				},
				external: { url: SSO, you: { user_id: 'ada', name: 'Ada' }, token: 'st_ada' }, sent: []
			};
			await preview.openRoot(options);
			await preview.openConnect({ signIn: true });
			await page.getByRole('form', { name: 'Sign in' }).getByRole('radiogroup', { name: 'Sign in with' }).getByRole('radio', { name: 'Ethereum', exact: true }).click();
			let closed = popupClosed(page);
			await page.getByTestId('external-start').click();
			await closed;
			await page.getByRole('button', { name: /^Open preferences/ }).click();
			const preferences = page.getByRole('dialog', { name: 'Preferences' });
			const ways = preferences.getByRole('group', { name: 'Add a way to sign in' }).getByRole('button');
			// The server's order, with its "Passkey" left out beside this client's own.
			await expect(ways).toHaveText(['Passkey', 'Email', 'Ethereum', 'Bluesky']);
			const sent = options.sent!.length;
			closed = popupClosed(page);
			await ways.filter({ hasText: 'Bluesky' }).click();
			await closed;
			await expect(preferences.getByRole('status')).toHaveText('Added Bluesky');
			const added = options.sent!.slice(sent).filter((frame) => frame.method === 'auth').map((frame) => frame.params);
			expect(added[0]).toEqual({ scheme: 'external', ext: { auth_external: { prefer: 'bluesky' } } });
			expect(added[1]).toMatchObject({ scheme: 'external', code: 'code_1' });
		});

		await test.step('signed in already, choosing it asks no name, and a cancelled one leaves the account’s name alone', async () => {
			await preview.forget();
			let decline = false;
			await page.context().route('https://sso.test/**', (route) => {
				const query = new URL(route.request().url()).searchParams;
				const back = new URL(query.get('redirect_uri')!);
				if (decline) back.searchParams.set('error', 'access_denied');
				else back.searchParams.set('code', 'code_1');
				back.searchParams.set('state', query.get('state')!);
				back.searchParams.set('iss', 'https://sso.test');
				return route.fulfill({ status: 302, headers: { location: back.toString() } });
			});
			const options: MockOptions = { server: { auth: ['guest', 'external', 'token'] }, external: { url: SSO, you: { user_id: 'ada', name: 'Ada' }, token: 'st_ada' }, sent: [] };
			await preview.openRoot(options);
			await connectAt(page, preview);
			let closed = popupClosed(page);
			await page.getByTestId('external-start').click();
			await closed;
			await expect(page.getByTestId('connection-status')).toHaveText('Connected');
			decline = true;
			await connectAt(page, preview);
			const form = page.getByRole('form', { name: 'Sign in' });
			await expect(form.getByLabel('Display name')).toHaveCount(0);
			const sent = options.sent!.length;
			closed = popupClosed(page);
			await page.getByTestId('external-start').click();
			await closed;
			await expect(form.getByRole('alert')).toHaveText('Sign-in was cancelled.');
			expect(options.sent!.slice(sent).filter((frame) => frame.method === 'me')).toEqual([]);
		});

		await test.step('says so when the viewer cancels on the server’s page', async () => {
			await preview.forget();
			const requests: URLSearchParams[] = [];
			await signInPage(page.context(), requests, true);
			const options: MockOptions = { server: { auth: ['guest', 'external', 'token'] }, external: { url: SSO, you: { user_id: 'ada', name: 'Ada' } }, sent: [] };
			await preview.openRoot(options);
			await connectAt(page, preview);
			await page.getByTestId('external-start').click();
			const form = page.getByRole('form', { name: 'Sign in' });
			await expect(form.getByRole('alert')).toHaveText('Sign-in was cancelled.');
			await expect(form.getByTestId('external-start')).toBeEnabled();
			expect(auths(options).some((params) => params.code)).toBe(false);
		});

		await test.step('keeps waiting for a window that reads as closed, and offers to start again in a new one', async () => {
			await preview.forget();
			// The first request's page answers nothing: the viewer closes its window before finishing there.
			const requests: URLSearchParams[] = [];
			await signInPage(page.context(), requests);
			// Routed after, so asked first.
			await page.context().route('https://sso.test/**', (route) => {
				if (requests.length) return route.fallback();
				requests.push(new URL(route.request().url()).searchParams);
				return route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>Sign in</title>' });
			});
			const options: MockOptions = {
				server: { auth: ['guest', 'external', 'token'], labels: { external: 'Acme SSO' } }, external: { url: `${SSO}?scope=chat`, you: { user_id: 'ada', name: 'Ada' }, token: 'st_ada' }, sent: []
			};
			await preview.openRoot(options);
			await connectAt(page, preview, 'Acme SSO');
			const popup = page.waitForEvent('popup');
			await page.getByTestId('external-start').click();
			const first = await popup;
			await first.waitForURL(/sso\.test/);
			await first.close();
			await page.bringToFront();
			// Not an error: such a window may only be cut off from this page (Bluesky's), and its answer is still taken.
			const form = page.getByRole('form', { name: 'Sign in' });
			await expect(form).toContainText('Still waiting for the sign-in window');
			const closed = popupClosed(page);
			await form.getByTestId('sign-in-again').click();
			// The submit waits again: the keyboard is on Cancel, beside it.
			await expect(form.getByRole('button', { name: 'Cancel' })).toBeFocused();
			await closed;
			await expect(form).toHaveCount(0);
			await expect(page.getByTestId('connection-status')).toHaveText('Connected');
			expect(requests).toHaveLength(2);
			expect(requests[1].get('state')).not.toBe(requests[0].get('state'));
		});

		await test.step('goes to the page in this tab where the browser blocks the popup, and signs in on the way back', async () => {
			await preview.forget();
			await page.addInitScript(() => {
				window.open = () => null;
			});
			const requests: URLSearchParams[] = [];
			const options: MockOptions = { server: { auth: ['guest', 'external', 'token'] }, external: { url: SSO, you: { user_id: 'ada', name: 'Ada' }, token: 'st_ada' }, sent: [] };
			await preview.openRoot(options);
			// After the scripted server's routes, which refuse every other site.
			await signInPage(page, requests);
			await connectAt(page, preview);
			await page.getByTestId('external-start').click();
			await expect.poll(() => requests.length).toBe(1);
			// Back on the app, without the code in its address.
			await page.waitForURL((url) => url.pathname === '/' && !url.search.includes('code'));
			await expect(page.getByTestId('connection-status')).toHaveText('Connected');
			await expect.poll(() => auths(options).some((params) => params.scheme === 'external' && params.code === 'code_1')).toBe(true);
			await expect(page.getByRole('form', { name: 'Sign in' })).toHaveCount(0);
			await preview.openConnect({ signIn: true });
			const host = new URL((await page.getByTestId('connect-server').locator('.ap-connect-address').textContent())!).host;
			// The way last used here is the one chosen.
			await expect(page.getByRole('form', { name: 'Sign in' }).getByRole('radiogroup', { name: 'Sign in with' }).getByRole('radio', { name: host, exact: true })).toBeChecked();
		});
	});
});

test.describe('a passkey on the server’s passkey page', () => {
	test.use(DEVICES.desktop);

	test('signs in on the passkey page where a passkey here can’t, finds none, or errs, remembering whether it worked; offers it where a new passkey can’t be saved', async ({ preview, page }) => {
		// Several cases in one page, each from a fresh start: longer than one case is given.
		test.slow();
		await test.step('signs in with the page’s code where this page can’t use the server’s passkeys, hinting nothing it doesn’t know', async () => {
			const requests: URLSearchParams[] = [];
			await signInPage(page.context(), requests);
			const options: MockOptions = { passkey: { user_id: 'grace', name: 'Grace' }, passkeyPage: PASSKEY_PAGE, sent: [] };
			await preview.openRoot(options);
			await connectAt(page, preview, 'Passkey');
			const closed = popupClosed(page);
			await page.getByTestId('passkey-login').click();
			await closed;
			await expect(page.getByRole('form', { name: 'Sign in' })).toHaveCount(0);
			expect(Object.fromEntries(requests[0])).toMatchObject({ action: 'login', response_type: 'code', resource: 'https://server.apron.chat' });
			// The `webauthn` finish step takes the code, with the action of its begin.
			const finish = auths(options).find((params) => params.scheme === 'webauthn' && params.step === 'finish');
			expect(finish).toMatchObject({ action: 'login', code: 'code_1', client_id: 'apron-web' });
			expect(finish!.challenge_id).toBeUndefined();
			expect(finish!.credential).toBeUndefined();
			// Nothing was tried here, and no account signed in here before: neither is hinted.
			expect(requests[0].has('rp_id_last')).toBe(false);
			expect(requests[0].has('login_hint')).toBe(false);
		});

		await test.step('when a passkey here finds none, offers the server’s page from the same button, Change and Cancel taking it back, and signs in there with hints, remembering that it worked', async () => {
			await preview.forget();
			const requests: URLSearchParams[] = [];
			await signInPage(page.context(), requests);
			// A device with no passkey for the server's RP ID: the browser's sheet closes empty (NotAllowedError),
			// as it does when the viewer dismisses it.
			await emptySheet(page);
			const options: MockOptions = { passkey: { user_id: 'grace', name: 'Grace' }, passkeyPageBeside: PASSKEY_PAGE, sent: [] };
			await preview.openRoot(options);
			await connectAt(page, preview, 'Passkey');
			const server = (await page.getByTestId('connect-server').locator('.ap-connect-address').textContent())!;
			// Ada signed in to this server here before.
			await page.evaluate((url) => localStorage.setItem('apron.lastAccount', JSON.stringify({ [new URL(url).href]: 'ada' })), server);
			let opened = 0;
			page.context().on('page', () => opened++);
			const submit = page.getByTestId('passkey-login');
			const form = page.getByRole('form', { name: 'Sign in' });
			const label = await submit.textContent();

			await test.step('Change lets the offer go', async () => {
				await submit.click();
				await expect(submit).toHaveText('Continue on sso.test ↗');
				await page.getByTestId('connect-server').getByRole('button', { name: 'Change', exact: true }).click();
				await form.getByRole('button', { name: 'Continue', exact: true }).click();
				await form.getByRole('radiogroup', { name: 'Sign in with' }).getByRole('radio', { name: 'Passkey', exact: true }).click();
				await expect(submit).toHaveText(label!);
				await expect(submit).not.toHaveClass(/ap-btn-elsewhere/);
			});

			await test.step('Cancel takes the offer back, and the next tap tries a passkey here again', async () => {
				const before = await sheets(page);
				await submit.click();
				await expect(submit).toHaveText('Continue on sso.test ↗');
				await expect(submit).toHaveAccessibleName('Continue on sso.test, on the server’s sign-in page');
				await form.getByRole('button', { name: 'Cancel', exact: true }).click();
				// Back as it was: the form stays open, with its usual button and hint.
				await expect(form).toBeVisible();
				await expect(submit).toHaveText(label!);
				await expect(submit).not.toHaveClass(/ap-btn-elsewhere/);
				await expect(form.getByText('Didn’t find your passkey?')).toHaveCount(0);
				await submit.click();
				await expect.poll(() => sheets(page)).toBe(before + 2);
				// Empty again: the page is offered again.
				await expect(submit).toHaveText('Continue on sso.test ↗');
			});

			await test.step('continues on the server’s page from the same button, without opening it until tapped, telling it the RP ID tried here and the account last signed in here, and remembers that it worked', async () => {
				// The same button now continues on the server's page; nothing opened yet.
				await expect(submit).toHaveText('Continue on sso.test ↗');
				await expect(submit).toHaveClass(/ap-btn-elsewhere/);
				await expect(form.getByRole('status')).toHaveText('Didn’t find your passkey? Try on sso.test');
				await expect(form.getByRole('alert')).toHaveCount(0);
				expect(opened).toBe(0);
				expect(requests).toEqual([]);
				const closed = popupClosed(page);
				await submit.click();
				await closed;
				await expect(form).toHaveCount(0);
				// The sheet asked for the server's host, which its options named as the RP ID.
				expect(Object.fromEntries(requests[0])).toMatchObject({ action: 'login', response_type: 'code', login_hint: 'ada', rp_id_last: new URL(server).hostname });
				const finish = auths(options).find((params) => params.scheme === 'webauthn' && params.step === 'finish');
				expect(finish).toMatchObject({ action: 'login', code: 'code_1', client_id: 'apron-web' });
				// Grace signed in this time: she is the one the page hears of next.
				await expect.poll(() => page.evaluate(() => localStorage.getItem('apron.lastAccount'))).toBe(JSON.stringify({ [new URL(server).href]: 'grace' }));
				const remembered = await page.evaluate(() => JSON.parse(localStorage.getItem('apron.passkeyOnPage') ?? '{}') as Record<string, number>);
				expect(Object.keys(remembered)).toHaveLength(1);
			});
		});

		await test.step('where the server’s page worked before, the first tap goes there, and the device isn’t asked', async () => {
			await preview.forget();
			await signInPage(page.context(), []);
			await emptySheet(page);
			await preview.openRoot({ passkey: { user_id: 'grace', name: 'Grace' }, passkeyPageBeside: PASSKEY_PAGE, sent: [] });
			await connectAt(page, preview, 'Passkey');
			const server = (await page.getByTestId('connect-server').locator('.ap-connect-address').textContent())!;
			await page.evaluate((url) => localStorage.setItem('apron.passkeyOnPage', JSON.stringify({ [new URL(url).href]: Date.now() })), server);
			const closed = popupClosed(page);
			await page.getByTestId('passkey-login').click();
			await closed;
			await expect(page.getByRole('form', { name: 'Sign in' })).toHaveCount(0);
			expect(await sheets(page)).toBe(0);
		});

		await test.step('a server without passkey sign-up still offers its page', async () => {
			await preview.forget();
			await signInPage(page.context(), []);
			await emptySheet(page);
			await preview.openRoot({ passkey: { user_id: 'grace', name: 'Grace' }, passkeyPageBeside: PASSKEY_PAGE, server: { signup: ['guest'] }, sent: [] });
			await connectAt(page, preview, 'Passkey');
			const submit = page.getByTestId('passkey-login');
			await submit.click();
			await expect(submit).toHaveText('Continue on sso.test ↗');
			await expect(page.getByRole('form', { name: 'Sign in' }).getByRole('alert')).toHaveCount(0);
		});

		await test.step('a remembered page that doesn’t work is forgotten: the next tap asks the device again', async () => {
			await preview.forget();
			// The server's page declines (access_denied).
			await signInPage(page.context(), [], true);
			await emptySheet(page);
			await preview.openRoot({ passkey: { user_id: 'grace', name: 'Grace' }, passkeyPageBeside: PASSKEY_PAGE, sent: [] });
			await connectAt(page, preview, 'Passkey');
			const server = (await page.getByTestId('connect-server').locator('.ap-connect-address').textContent())!;
			await page.evaluate((url) => localStorage.setItem('apron.passkeyOnPage', JSON.stringify({ [new URL(url).href]: Date.now() })), server);
			const submit = page.getByTestId('passkey-login');
			const closed = popupClosed(page);
			await submit.click();
			await closed;
			await expect(page.getByRole('form', { name: 'Sign in' }).getByRole('alert')).toBeVisible();
			expect(await page.evaluate(() => localStorage.getItem('apron.passkeyOnPage'))).toBe('{}');
			await submit.click();
			await expect.poll(() => sheets(page)).toBe(1);
		});

		await test.step('a new passkey that can’t be saved here is offered on the server’s page', async () => {
			await preview.forget();
			await signInPage(page.context(), []);
			await page.addInitScript(() => {
				navigator.credentials.create = async () => { throw new DOMException('The operation either timed out or was not allowed.', 'NotAllowedError'); };
			});
			await preview.openRoot({ passkey: { user_id: 'grace', name: 'Grace' }, passkeyPageBeside: PASSKEY_PAGE, sent: [] });
			await connectAt(page, preview, 'Passkey');
			const form = page.getByRole('form', { name: 'Sign in' });
			await page.getByTestId('passkey-choice-register').click();
			const submit = page.getByTestId('passkey-register');
			await submit.click();
			await expect(submit).toHaveText('Continue on sso.test ↗');
			await expect(form.getByRole('status')).toHaveText('Couldn’t save a passkey here? Try on sso.test');
			// Already on Create account: nothing nudges toward it.
			await expect(page.locator('.ap-choice-nudge')).toHaveCount(0);
		});

		await test.step('adding a passkey in Preferences that can’t be saved here offers the server’s page', async () => {
			await preview.forget();
			await signInPage(page.context(), []);
			// Signing in works here; saving another passkey doesn't.
			await page.addInitScript(() => {
				const bytes = () => new Uint8Array([1, 2, 3]).buffer;
				navigator.credentials.get = async () => ({
					id: 'AQID', rawId: bytes(), type: 'public-key',
					response: { clientDataJSON: bytes(), authenticatorData: bytes(), signature: bytes(), userHandle: bytes() },
					getClientExtensionResults: () => ({})
				}) as unknown as Credential;
				navigator.credentials.create = async () => { throw Object.assign(new Error('Something went wrong.'), { name: 'Error' }); };
			});
			await preview.openRoot({ passkey: { user_id: 'grace', name: 'Grace' }, passkeyPageBeside: PASSKEY_PAGE, sent: [] });
			await connectAt(page, preview, 'Passkey');
			await page.getByTestId('passkey-login').click();
			await expect(page.getByRole('form', { name: 'Sign in' })).toHaveCount(0);
			await page.getByRole('button', { name: /^Open preferences/ }).click();
			const preferences = page.getByRole('dialog', { name: 'Preferences' });
			await preferences.getByRole('group', { name: 'Add a way to sign in' }).getByRole('button', { name: /Passkey/ }).click();
			// Not an error: the sheet may only have been closed.
			await expect(preferences.getByRole('alert')).toHaveCount(0);
			await expect(preferences.getByRole('status')).toContainText('Passkey not saved here.');
			const closed = popupClosed(page);
			await preferences.getByRole('button', { name: 'Continue on sso.test, on the server’s sign-in page' }).click();
			await closed;
			await expect(preferences.getByRole('status')).toContainText('Passkey saved.');
		});

		await test.step('a password manager’s errors continue on the server’s page too, whatever their kind', async () => {
			await preview.forget();
			await signInPage(page.context(), []);
			// As Bitwarden's extension throws them: a plain Error, named as a DOMException would be, or not at all.
			await page.addInitScript(() => {
				let calls = 0;
				navigator.credentials.get = async () => { throw ++calls === 1 ? new Error('Something went wrong.') : Object.assign(new Error("'rp.id' cannot be used with the current origin"), { name: 'SecurityError' }); };
			});
			const options: MockOptions = { passkey: { user_id: 'grace', name: 'Grace' }, passkeyPageBeside: PASSKEY_PAGE, sent: [] };
			await preview.openRoot(options);
			await connectAt(page, preview, 'Passkey');
			const submit = page.getByTestId('passkey-login');
			const form = page.getByRole('form', { name: 'Sign in' });
			// Some other error: offered, from the same button.
			await submit.click();
			await expect(submit).toHaveText('Continue on sso.test ↗');
			await expect(form.getByRole('alert')).toHaveCount(0);
			await form.getByRole('button', { name: 'Cancel', exact: true }).click();
			// The RP ID refused: straight to the page, as when the browser refuses it.
			const closed = popupClosed(page);
			await submit.click();
			await closed;
			await expect(form).toHaveCount(0);
		});
	});

	/** A device whose sheet closes empty, as when it has no passkey for the RP ID or the viewer dismisses it; `window.sheets` counts the sheets. */
	async function emptySheet(page: Page): Promise<void> {
		await page.addInitScript(() => {
			(window as unknown as { sheets: number }).sheets = 0;
			navigator.credentials.get = async () => {
				(window as unknown as { sheets: number }).sheets++;
				throw new DOMException('The operation either timed out or was not allowed.', 'NotAllowedError');
			};
		});
	}
	const sheets = (page: Page) => page.evaluate(() => (window as unknown as { sheets: number }).sheets);

});

test.describe('the account last signed in here, for the server’s passkey page', () => {
	test.use(DEVICES.desktop);
	const last = (page: Page) => page.evaluate(() => localStorage.getItem('apron.lastAccount'));

	test('is noted for a signed-in account, not for a guest, and never while local history isn’t kept', async ({ preview, page }) => {
		await test.step('is noted for a signed-in account, not for a guest', async () => {
			await preview.openRoot({});
			await expect(page.getByTestId('connection-status')).toHaveText('Connected');
			expect(await last(page)).toBeNull();
			await preview.openRoot({ token: 'account-session', you: { user_id: 'lovelace', name: 'Ada' } });
			await expect.poll(() => last(page)).toContain('lovelace');
		});

		await test.step('is never noted while local history isn’t kept', async () => {
			await preview.forget();
			await page.addInitScript(() => { localStorage.setItem('apron.historyRetention', 'off'); });
			await preview.openRoot({ token: 'account-session', you: { user_id: 'lovelace', name: 'Ada' } });
			await expect(page.getByTestId('connection-status')).toHaveText('Connected');
			await page.waitForTimeout(200);
			expect(await last(page)).toBeNull();
		});
	});
});

