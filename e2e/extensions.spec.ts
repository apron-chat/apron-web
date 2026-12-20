import { DEVICES, expect, test, type Preview } from './fixtures';
import type { MockOptions } from './mock-server';

/**
 * The server's own look and the extensions EXTENSIONS.md defines, in the browser: the server's title and avatar
 * beside its address (§3.1, §1), `ext:permissions` and `ext:settings` in their current shapes, custom emoji
 * (`ext:emoji`) in text, reactions and the pickers, reaction keys and U+FE0F (§4.7), and text direction (§3.5.2).
 */

// 2×2 PNGs: red is the animated image, blue its still copy, green an avatar.
const RED = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEElEQVR4nGP4z8AARAwQCgAf7gP9i18U1AAAAABJRU5ErkJggg==';
const BLUE = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAD0lEQVR4nGNgYPgPRmAKABf2A/1+6zfzAAAAAElFTkSuQmCC';
const GREEN = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAD0lEQVR4nGNgWMAAQhAKABGOAoEf3CQEAAAAAElFTkSuQmCC';

const CATALOG = {
	':partyparrot:': { url: RED, static_url: BLUE, category: 'Parrots', tags: ['celebrate'] },
	':wide:': { url: RED, width: 64, height: 32, alt: 'A wide one' },
	':secret:': { url: RED, hidden: true }
};
const EMOJI = { capabilities: ['ext:emoji'], server: { ext: { emoji: { catalog_url: `data:application/json,${encodeURIComponent(JSON.stringify(CATALOG))}` } } } };
const WELCOME = '1710000000001';

test.use(DEVICES.desktop);

/** A message's toolbar button, shown on hover. */
async function action(preview: Preview, id: string, name: string): Promise<void> {
	const message = preview.page.locator(`article[data-message-id="${id}"]`);
	const button = message.getByRole('button', { name, exact: true });
	await expect(async () => {
		await message.hover();
		await expect(button).toBeVisible({ timeout: 1000 });
	}).toPass();
	await button.click();
}

/** Picks a message (shift-click) and asks to move it to a new thread from the selection bar. */
async function pickAndMoveToNewThread(preview: Preview, id: string): Promise<void> {
	await preview.page.locator(`article[data-message-id="${id}"]`).click({ modifiers: ['Shift'] });
	const bar = preview.page.getByTestId('selection-bar');
	await expect(bar).toContainText('1 message selected');
	await bar.getByRole('button', { name: 'Move to thread ▾', exact: true }).click();
	await preview.page.getByTestId('new-thread').click();
}

test.describe('the server frame: title, description and avatar (§3.1), and the address (§1)', () => {
	test('shows the title and avatar, always with the address, and keeps one recent entry per address; without a title, names the server by its host', async ({ preview, page }) => {
		const options: MockOptions = { server: { title: 'Mock Chat', description: 'Where **tests** talk.', avatar: GREEN } };
		await test.step('shows the title and avatar, always with the address, and keeps one recent entry per address', async () => {
			// Saved before addresses were normalized: two entries for this server, and another server with the same title.
			await page.addInitScript(() => {
				if (sessionStorage.getItem('seeded')) return;
				sessionStorage.setItem('seeded', '1');
				localStorage.setItem('apron.recentServers', JSON.stringify([
					{ url: 'WSS://Server.Apron.Chat:443', label: 'server.apron.chat' },
					{ url: 'wss://server.apron.chat/', title: 'Old title' },
					{ url: 'wss://evil.example/', title: 'Mock Chat' }
				]));
			});
			await preview.openRoot(options);
			await expect(page.locator('.ap-shell-sidehead-name')).toHaveText('Mock Chat');
			await expect(page.locator('.ap-shell-sidehead-host')).toHaveText('server.apron.chat');
			await expect(page.locator('.ap-shell-sidehead-server')).toHaveAttribute('title', 'wss://server.apron.chat/');
			await expect(page.locator('img.ap-shell-sidehead-avatar')).toHaveAttribute('src', GREEN);

			await preview.openConnect({ signIn: true });
			const server = page.getByTestId('connect-server');
			await expect(server).toContainText('Mock Chat');
			await expect(server.locator('.ap-connect-address')).toHaveText('wss://server.apron.chat/');
			await expect(server.locator('img')).toHaveAttribute('src', GREEN);
			await expect(page.locator('.ap-connect-server-desc strong')).toHaveText('tests');
			// Recent, once choosing a server again (signing in to this one, the card shows it, so Recent leaves it out):
			// this server once, by its address, with the title it sent last; the copycat with its own address.
			const recent = page.getByRole('group', { name: 'Recent servers' }).locator('.ap-connect-recent-item');
			await expect(recent).toHaveCount(1);
			await page.getByRole('button', { name: 'Change', exact: true }).click();
			await expect(recent).toHaveCount(2);
			await expect(recent.nth(0)).toContainText('Mock Chat');
			await expect(recent.nth(0).locator('.ap-connect-address')).toHaveText('wss://server.apron.chat/');
			await expect(recent.nth(1)).toContainText('Mock Chat');
			await expect(recent.nth(1).locator('.ap-connect-address')).toHaveText('wss://evil.example/');
		});

		await test.step('without a title, names the server by its host', async () => {
			delete options.server;
			await preview.fresh();
			await expect(page.locator('.ap-shell-sidehead-name')).toHaveText('server.apron.chat');
			// Its host once, beside its initials.
			await expect(page.locator('.ap-shell-sidehead-host')).toHaveCount(0);
			await expect(page.locator('.ap-shell-sidehead-initials')).toHaveText('S');
			await preview.openConnect({ signIn: true });
			await expect(page.getByTestId('connect-server')).toContainText('server.apron.chat');
			await expect(page.getByTestId('connect-server').locator('.ap-connect-address')).toHaveText('wss://server.apron.chat/');
		});
	});
});

test.describe('ext:permissions and ext:settings', () => {
	// A server with a way to sign in besides Guest (its sign-in page), so the bar offers Sign in.
	test.use({ knobs: { seed: 'rich', permissions: { write: false }, server: { auth: ['guest', 'external'] } } });

	test('a guest who may not write reads, signs in, copies, and reads rooms not joined; other permissions and settings offer what they allow', async ({ preview, page, context }) => {
		// Several cases in one page, each from a fresh start: longer than one case is given.
		test.slow();
		await context.grantPermissions(['clipboard-read', 'clipboard-write']);
		await preview.open();

		await test.step('reads, with sign-in offered in place of the composer, and no reactions or joins', async () => {
			const bar = page.locator('.ap-composer-readonly');
			await expect(bar).toContainText('You’re reading as a guest. Sign in to post.');
			await expect(bar.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
			await expect(preview.composer()).toHaveCount(0);
			const welcome = page.locator(`article[data-message-id="${WELCOME}"]`);
			await welcome.hover();
			await expect(welcome.getByRole('button', { name: 'React', exact: true })).toHaveCount(0);
			await expect(page.getByRole('button', { name: 'Add member', exact: true })).toHaveCount(0);
			// Other Rooms, open from the start, opens a room to read rather than joining it, so it says no Join.
			await expect(page.getByTestId('room-directory')).toContainText('Design reviews');
			await expect(page.getByTestId('room-directory').getByRole('button', { name: /^Join/ })).toHaveCount(0);
			for (const topic of await page.getByTestId('room-directory').locator('.ap-room-topic').allTextContents()) expect(topic).not.toMatch(/Join|Open/);
		});

		await test.step('selects messages to copy to the clipboard, with nothing to move them to, and leaves select mode once copied', async () => {
			await page.locator(`article[data-message-id="${WELCOME}"]`).click({ modifiers: ['Shift'] });
			const bar = page.getByTestId('selection-bar');
			await expect(bar).toContainText('1 message selected');
			await expect(bar.getByRole('button')).toHaveText(['Cancel', 'Copy to clipboard']);
			await bar.getByRole('button', { name: 'Copy to clipboard', exact: true }).click();
			// Copied, select mode ends.
			await expect(bar).toHaveCount(0);
			expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(/^> \*\*.+\*\* · \w+day, \w{3} \d+, \d{4} at /);
		});

		await test.step('reads the messages of a room it hasn’t joined, opened by its link', async () => {
			await preview.post('design', 'ada', 'The new palette is up for review.');
			await page.evaluate(() => { location.hash = '#room=design'; });
			await expect(preview.message('The new palette is up for review.')).toBeVisible();
			expect((await preview.sent('room_join')).filter((p) => p.room_id === 'design')).toEqual([]);
			// Its row under Other Rooms shows it open, as a joined room's would.
			await expect(page.getByTestId('room-directory').locator('button[data-join="design"]')).toHaveAttribute('aria-current', 'page');
		});

		await test.step('explores the threads of a room it hasn’t joined, listed right under its row, and reads one without joining', async () => {
			const thread = page.getByTestId('room-directory').locator('button[data-other-thread="thread_palette"]');
			await expect(thread).toContainText('Palette critique');
			// Right under the room: none of its threads are yours, so there are no others to set them apart from.
			await expect(page.getByTestId('room-directory').getByTestId('other-threads')).toHaveCount(0);
			await thread.click();
			await expect(preview.message('Too much teal on the dashboards.')).toBeVisible();
			await expect(thread).toHaveAttribute('aria-current', 'page');
			expect(await preview.sent('room_join')).toEqual([]);
		});

		await test.step('a guest who may not write, on a server with no other way in: says to sign in, but offers no Sign in that would lead nowhere', async () => {
			await preview.fresh('', { permissions: { write: false } });
			const bar = page.locator('.ap-composer-readonly');
			await expect(bar).toContainText('You’re reading as a guest. Sign in to post.');
			await expect(bar.getByRole('button', { name: 'Sign in', exact: true })).toHaveCount(0);
		});

		await test.step('an account that may not write: reads, and isn’t offered a sign-in it already has', async () => {
			await preview.fresh('', { account: true, permissions: { write: false } });
			const bar = page.locator('.ap-composer-readonly');
			await expect(bar).toContainText('doesn’t let you post');
			await expect(bar.getByRole('button', { name: 'Sign in', exact: true })).toHaveCount(0);
		});

		await test.step('without add_members: adds people only to a private room you are in, and moves only your own messages', async () => {
			await preview.fresh('#room=private_1710000000060', { permissions: {} });
			await preview.showMembers();
			await expect(page.getByRole('button', { name: 'Add member', exact: true })).toBeVisible();
			await preview.openRoom('engineering');
			await preview.showMembers();
			await expect(page.getByRole('button', { name: 'Add member', exact: true })).toHaveCount(0);
			await preview.openRoom('general');
			await pickAndMoveToNewThread(preview, WELCOME);
			await expect(page.getByText('You can only move your own messages, so none were moved')).toBeVisible();
		});

		await test.step('with add_members and move_any: adds people in any room, and moves anyone’s messages', async () => {
			await preview.fresh('#room=engineering', { permissions: { add_members: true, move_any: true } });
			await preview.showMembers();
			await expect(page.getByRole('button', { name: 'Add member', exact: true })).toBeVisible();
			await preview.openRoom('general');
			await pickAndMoveToNewThread(preview, WELCOME);
			await expect(page.getByRole('dialog', { name: 'Move to a new thread', exact: true })).toBeVisible();
		});

		await test.step('without the extension: offers what PROTOCOL.md allows: writing, adding people in any room, and moving only your own', async () => {
			// you.ext.permissions means nothing where the server doesn't advertise ext:permissions.
			await preview.fresh('#room=private_1710000000060', { withoutCapabilities: ['ext:permissions'], permissions: { write: false, add_members: false, move_any: true } });
			await preview.showMembers();
			await expect(page.getByRole('button', { name: 'Add member', exact: true })).toBeVisible();
			await preview.openRoom('engineering');
			await expect(preview.composer()).toBeVisible();
			await preview.showMembers();
			await expect(page.getByRole('button', { name: 'Add member', exact: true })).toBeVisible();
			await preview.openRoom('general');
			await pickAndMoveToNewThread(preview, WELCOME);
			await expect(page.getByText('You can only move your own messages, so none were moved')).toBeVisible();
			await expect(page.getByRole('dialog', { name: 'Move to a new thread', exact: true })).toHaveCount(0);
		});

		await test.step('without the extension, on a server that refuses: shows why an add was denied, and keeps offering it', async () => {
			await preview.fresh('#room=engineering', { withoutCapabilities: ['ext:permissions'], denyAdding: true });
			await preview.showMembers();
			await page.getByRole('button', { name: 'Add member', exact: true }).click();
			const dialog = page.getByRole('dialog', { name: 'Add people to engineering' });
			await dialog.getByRole('combobox', { name: 'Add', exact: true }).fill('grace');
			await page.keyboard.press('Enter');
			await dialog.getByRole('button', { name: /^Add Grace/ }).click();
			await expect(dialog.getByRole('alert')).toContainText('Only moderators add people here');
			await page.keyboard.press('Escape');
			await expect(page.getByRole('button', { name: 'Add member', exact: true })).toBeVisible();
			await expect(page.getByRole('complementary', { name: 'Room member list' }).locator('li.ap-member[data-user="grace"]')).toHaveCount(0);
		});

		await test.step('permissions of the wrong type, the old list: take every default: you write, and add people only to private rooms', async () => {
			await preview.fresh('#room=engineering', { permissions: ['write', 'add_members'] as never });
			await expect(preview.composer()).toBeVisible();
			await preview.showMembers();
			await expect(page.getByRole('button', { name: 'Add member', exact: true })).toHaveCount(0);
		});

		await test.step('settings that no longer exist: mean nothing: a guest still writes, and add_members comes from permissions', async () => {
			await preview.fresh('#room=engineering', { server: { ext: { settings: { guest_posting: false, add_members: false, read_cursors: false } } } });
			await expect(preview.composer()).toBeVisible();
			await preview.showMembers();
			await expect(page.getByRole('button', { name: 'Add member', exact: true })).toBeVisible();
		});
	});
});

test.describe('custom emoji (ext:emoji) and reaction keys (§4.7)', () => {
	test.use({ knobs: EMOJI });

	// The picker reacts first: it checks that your reactions are exactly the one picked.
	test('render in text, are offered in the picker and the composer\'s :shortcode list, and show in reactions, each reaction toggled as written', async ({ preview, page }) => {
		await preview.open();

		await test.step('render in text as their images, scanned left to right, never in code', async () => {
			await preview.post('general', 'ada', 'Shipped :partyparrot: at 12:30:wide: and `:partyparrot:`, but :nope:');
			const message = preview.message('Shipped');
			const parrot = message.locator('.ap-msg-text img.ap-cemoji[alt=":partyparrot:"]');
			await expect(parrot).toHaveCount(1);
			// The browser suite prefers reduced motion: the still copy shows.
			await expect(parrot).toHaveAttribute('src', BLUE);
			const wide = message.locator('img.ap-cemoji[alt="A wide one"]');
			await expect(wide).toHaveAttribute('style', 'aspect-ratio: 64 / 32');
			await expect(wide).toHaveAttribute('title', 'A wide one');
			await expect(message.locator('.ap-msg-text')).toContainText('12:30');
			await expect(message.locator('code')).toHaveText(':partyparrot:');
			await expect(message.locator('.ap-msg-text')).toContainText(':nope:');
			// The image is taller than nothing, and no taller than its line.
			const box = await parrot.boundingBox();
			expect(box!.height).toBeGreaterThan(10);
			expect(box!.height).toBeLessThan(40);
			await expect(page.locator('img.ap-cemoji[alt=":secret:"]')).toHaveCount(0);
		});

		await test.step('are offered in the picker, without hidden ones, and a pick reacts with the key', async () => {
			await action(preview, WELCOME, 'React');
			const picker = page.getByRole('dialog', { name: 'Emoji picker', exact: true });
			await expect(picker).toHaveAttribute('data-state', 'ready');
			const search = picker.locator('em-emoji-picker input[type="search"]');
			await search.fill('secret');
			await expect(picker.getByRole('button', { name: ':secret:', exact: true })).toHaveCount(0);
			await search.fill('celebrate');
			await picker.getByRole('button', { name: ':partyparrot:', exact: true }).first().click();
			await preview.waitForSent('reactions', (p) => p.message_id === WELCOME && p.emojis.length === 1 && p.emojis[0] === ':partyparrot:');
			await expect(page.locator(`article[data-message-id="${WELCOME}"] [data-testid="reaction-chip"][data-emoji=":partyparrot:"] img`)).toBeVisible();
		});

		await test.step('show in reactions as images or placeholders, entries differing only in U+FE0F as one, each toggled as written', async () => {
			await preview.reactAs('grace', WELCOME, [':partyparrot:', ':unknown:', '❤']);
			await preview.reactAs('linus', WELCOME, ['❤️']);
			const welcome = page.locator(`article[data-message-id="${WELCOME}"]`);
			const chips = welcome.getByTestId('reaction-chip');
			await expect(chips).toHaveCount(3);
			const heart = welcome.locator('[data-testid="reaction-chip"][data-emoji="❤️"]');
			await expect(heart).toContainText('2');
			const parrot = welcome.locator('[data-testid="reaction-chip"][data-emoji=":partyparrot:"]');
			await expect(parrot.locator('img.ap-cemoji')).toHaveAttribute('src', BLUE);
			await expect(parrot).toHaveAttribute('title', /reacted with :partyparrot:$/);
			const unknown = welcome.locator('[data-testid="reaction-chip"][data-emoji=":unknown:"]');
			await expect(unknown.locator('.ap-rchip-placeholder')).toBeVisible();
			await expect(unknown).toHaveAttribute('title', /reacted with :unknown:$/);
			// Tapping the placeholder reacts with that same key; the heart with its fully-qualified form.
			await unknown.click();
			await preview.waitForSent('reactions', (p) => p.message_id === WELCOME && p.emojis.includes(':unknown:'));
			await heart.click();
			await preview.waitForSent('reactions', (p) => p.message_id === WELCOME && p.emojis.includes('❤️'));
			await expect(heart).toContainText('3');
		});

		await test.step('are offered first by the composer\'s :shortcode list, which inserts the key', async () => {
			await preview.composer().click();
			await page.keyboard.type(':part');
			const list = page.getByRole('listbox', { name: 'Emoji suggestions' });
			await expect(list.getByRole('option').first()).toContainText(':partyparrot:');
			await expect(list.getByRole('option').first().locator('img.ap-cemoji')).toBeVisible();
			await page.keyboard.press('Tab');
			await expect(preview.composer()).toContainText(':partyparrot:');
		});
	});
});

test.describe('without ext:emoji', () => {
	test('a key in a reaction is a placeholder, and in text stays text; a text reaction (ext:text_reactions) shows as its text', async ({ preview, page }) => {
		await test.step('a key in a reaction is a placeholder, and in text stays text', async () => {
			await preview.open();
			await preview.post('general', 'ada', 'Shipped :partyparrot:');
			await expect(preview.message('Shipped :partyparrot:').locator('img')).toHaveCount(0);
			await preview.reactAs('grace', WELCOME, [':partyparrot:']);
			const chip = page.locator(`article[data-message-id="${WELCOME}"] [data-testid="reaction-chip"][data-emoji=":partyparrot:"]`);
			await expect(chip.locator('.ap-rchip-placeholder')).toBeVisible();
		});

		await test.step('a text reaction shows as its text without the brackets, and a tap reacts with the whole key', async () => {
			await preview.reactAs('grace', WELCOME, ['[Accept]']);
			const chip = page.locator(`article[data-message-id="${WELCOME}"] [data-testid="reaction-chip"][data-emoji="[Accept]"]`);
			await expect(chip.locator('.ap-rchip-text')).toHaveText('Accept');
			await expect(chip.locator('.ap-rchip-placeholder')).toHaveCount(0);
			await chip.click();
			await preview.waitForSent('reactions', (p) => p.message_id === WELCOME && p.emojis.includes('[Accept]'));
			await expect(chip).toContainText('2');
		});
	});
});

/**
 * Every bidi embedding or override (U+202A–U+202E) the page shows, as text or in an attribute, outside the editors:
 * what users write is shown without them (§3.5.2), and an editor holds it as written.
 */
function overridesShown(page: Preview['page']): Promise<string[]> {
	return page.evaluate(() => {
		const bidi = /[‪-‮]/;
		const found: string[] = [];
		if (bidi.test(document.title)) found.push(`<title> ${document.title}`);
		for (const element of document.body.querySelectorAll('*')) {
			if (element.closest('textarea, input, [contenteditable="true"]')) continue;
			for (const attribute of element.attributes) if (bidi.test(attribute.value)) found.push(`${element.tagName}[${attribute.name}] ${attribute.value}`);
			for (const node of element.childNodes) if (node.nodeType === Node.TEXT_NODE && bidi.test(node.nodeValue ?? '')) found.push(`${element.tagName}.${element.className} ${node.nodeValue}`);
		}
		return found;
	});
}

const RLO = '‮';

test.describe('text direction (§3.5.2)', () => {
	test.use({
		knobs: {
			server: { title: `Mock${RLO} Chat`, description: `Where${RLO} we talk.` },
			people: { ada: { name: `Ada${RLO} Lovelace`, roles: [`ad${RLO}min`], ext: { bio: `Writes${RLO} programs` } } },
			rooms: { engineering: { title: `engi${RLO}neering`, description: `About${RLO} builds` }, thread_deploy: { title: `Deploy${RLO} checklist`, description: `Before${RLO} a deploy` } }
		}
	});

	test('drops bidi overrides from what users write and shows none anywhere, isolating names, and keeps every character on the wire', async ({ preview, page }) => {
		await preview.open();

		await test.step('drops bidi overrides from what users write, and isolates names from the words around them', async () => {
			await preview.post('general', 'ada', 'See evil‮gnp.exe', { from: { user_id: 'mallory', name: 'Mal‮lory' } });
			const message = preview.message('See evilgnp.exe');
			await expect(message).toBeVisible();
			const sender = message.locator('.ap-msg-sender');
			await expect(sender).toHaveText('Mallory');
			expect(await message.innerText()).not.toMatch(/[‪-‮]/);
			expect(await sender.evaluate((element) => getComputedStyle(element).unicodeBidi)).toBe('plaintext');
			expect(await message.locator('.ap-msg-text p').evaluate((element) => getComputedStyle(element).unicodeBidi)).toBe('plaintext');
		});

		await test.step('shows none anywhere: names, roles, bios, titles, descriptions, messages, replies, embeds and the server', async () => {
			const posted = await preview.post('general', 'ada', {
				text: `Shipped${RLO} it`, format: 'markdown',
				embeds: [{ kind: 'link', url: 'https://example.com/', og: { title: `Release${RLO} notes`, description: `What${RLO} changed`, site_name: `Exa${RLO}mple` } }]
			});
			await preview.post('general', 'grace', `Nice${RLO} work`, { reply_to: { message_id: posted } });
			await preview.reactAs('ada', WELCOME, ['👍']);
			await expect(page.locator(`article[data-message-id="${posted}"]`)).toContainText('Release notes');
			await expect(page.locator('.ap-reply-text').filter({ hasText: 'Shipped it' })).toBeVisible();
			await expect(page.locator('.ap-shell-sidehead-name')).toHaveText('Mock Chat');
			await preview.showMembers();
			await expect(page.getByTestId('room-member-list')).toContainText('Ada Lovelace');
			expect(await overridesShown(page)).toEqual([]);

			// Ada's profile card: her name, role and bio.
			await page.getByTestId('message-list').getByRole('button', { name: 'Ada Lovelace', exact: true }).first().click();
			const card = page.getByTestId('profile-card');
			await expect(card.getByTestId('profile-bio')).toHaveText('Writes programs');
			await expect(card).toContainText('admin');
			expect(await overridesShown(page)).toEqual([]);
			await page.keyboard.press('Escape');

			// A room's title and description, in the sidebar, the header and the page title; a thread's.
			await preview.openRoom('engineering');
			await expect(preview.heading()).toHaveText('engineering');
			expect(await overridesShown(page)).toEqual([]);
			await preview.openRoom('general');
			await preview.openThread('thread_deploy');
			await expect(preview.heading()).toContainText('Deploy checklist');
			expect(await overridesShown(page)).toEqual([]);
		});

		await test.step('keeps every character on the wire: an edit sends back what was written, a room edit its title', async () => {
			await preview.openRoom('engineering');
			// Your own message, sent as typed, then edited: the override stays in what is sent.
			await preview.composer().click();
			await page.keyboard.insertText(`mine ${RLO}abc`);
			await page.getByRole('button', { name: 'Send message', exact: true }).click();
			const sent = await preview.waitForSent('message', (p) => typeof p.body?.text === 'string' && p.body.text.startsWith('mine'));
			expect(sent.body.text).toBe(`mine ${RLO}abc`);
			const mine = preview.message('mine abc');
			await expect(mine).toBeVisible();
			await expect(async () => {
				await mine.hover();
				await expect(mine.getByRole('button', { name: 'Edit message', exact: true })).toBeVisible({ timeout: 1000 });
			}).toPass();
			await mine.getByRole('button', { name: 'Edit message', exact: true }).click();
			const editor = page.getByRole('textbox', { name: 'Edit message', exact: true });
			await expect(editor).toBeVisible();
			await editor.press('ControlOrMeta+End');
			await page.keyboard.insertText(' more');
			await page.getByRole('button', { name: 'Save changes', exact: true }).click();
			const edit = await preview.waitForSent('message', (p) => p.message_id !== undefined && typeof p.body?.text === 'string' && p.body.text.endsWith('more'));
			expect(edit.body.text).toBe(`mine ${RLO}abc more`);
			await expect(preview.message('mine abc more')).toBeVisible();

			// The room's description changed alone: its title goes back as written.
			await page.getByTestId('room-actions').click();
			await page.getByTestId('edit-room').click();
			// The editor starts from the title as written.
			await expect(page.getByRole('textbox', { name: 'Room title', exact: true })).toHaveValue(`engi${RLO}neering`);
			await page.getByTestId('description-sheet').getByRole('textbox', { name: /description/i }).fill('About builds, and releases');
			await page.getByRole('button', { name: 'Save', exact: true }).click();
			const saved = await preview.waitForSent('room_set', (p) => p.room_id === 'engineering');
			expect(saved.description).toBe('About builds, and releases');
			expect(saved.title ?? `engi${RLO}neering`).toBe(`engi${RLO}neering`);
			expect(await overridesShown(page)).toEqual([]);
		});
	});

	test('shows none in the server\'s title and description where it is picked', async ({ preview, page }) => {
		await preview.openRoot({ server: { title: `Mock${RLO} Chat`, description: `Where${RLO} **we** talk.` } });
		await expect(page.locator('.ap-shell-sidehead-name')).toHaveText('Mock Chat');
		await preview.openConnect({ signIn: true });
		await expect(page.getByTestId('connect-server')).toContainText('Mock Chat');
		await expect(page.locator('.ap-connect-server-desc')).toHaveText('Where we talk.');
		expect(await overridesShown(page)).toEqual([]);
	});
});

/**
 * Waits for the command reference to close and the composer to have its caret back, before a key goes to it. The
 * dialog's role leaves the page as the browser hides it (and focuses the field) at once, but the page puts the caret
 * back a task later, as it hears it close (`Commands.close`) and takes the dialog away: a key pressed in between has no
 * caret in the field, if a click in the reference took the selection there.
 */
async function referenceClosed(page: Preview['page']): Promise<void> {
	await expect(page.locator('dialog.ap-cmdref')).toHaveCount(0);
}

test.describe('commands (ext:command_list)', () => {
	const COMMANDS = [
		{ name: 'help', group: 'all', description: 'List the commands that you can use' },
		{ name: 'emoji add', group: 'role', description: 'Add a custom emoji', hint: ':<name>:', uses: ['body.embeds'], requires: ['body.embeds'] },
		{ name: 'emoji remove', group: 'role', description: 'Remove a custom emoji', hint: ':<name>:' },
		{ name: 'embed-terminal', group: 'all', description: 'Stream a terminal into this room', hint: '[<title>]', uses: ['room_id', 'reply_to'], requires: ['room_id'] },
		{ name: 'approve', group: 'member', description: 'Approve the request that you reply to', uses: ['room_id', 'reply_to'], requires: ['reply_to'] },
		{ name: 'ban', group: 'admin', description: 'Ban a user from the server', hint: '@user' },
		{ name: 'server', group: 'admin', description: 'Show this server’s title, description, and avatar' },
		{ name: 'server avatar', group: 'admin', description: 'Set this server’s avatar from one attached image, or clear it', uses: ['body.embeds'] },
		{ name: 'server title', group: 'admin', description: 'Set this server’s title, or clear it', hint: '[<text>]' }
	];

	test.describe('listed', () => {
		test.use({ knobs: { capabilities: ['ext:command_list'], commands: COMMANDS, account: true } });

		test('are offered with apron-web’s own, replaced by the server’s of the same name, and asked for as a guest’s first command starts; without the extension, none', async ({ preview, page }) => {
			// Several cases in one page, each from a fresh start: longer than one case is given.
			test.slow();
			await test.step('listed: offered with apron-web’s own as a command is typed, forms after their first word, and all of them in the reference', async () => {
				await preview.open();
				const field = page.getByTestId('message-input');
				const picker = page.getByRole('listbox', { name: 'Command suggestions', exact: true });
				const reference = page.getByRole('dialog', { name: 'Commands', exact: true });

				await test.step('the list is asked for on connecting, and offered as a command is typed', async () => {
					// Signed in to an account with nothing kept on this device: the list is asked for on connecting, once. A
					// command that requires a reply isn't offered outside one.
					await preview.waitForSent('ext:command_list');
					await field.click();
					await page.keyboard.type('/');
					await expect(picker.getByRole('option')).toHaveText([
						/^\/help\s*List the commands/, /^\/emoji\s*add · remove\s*$/, /^\/embed-terminal\s*\[<title>\]\s*Stream/, /^\/ban\s*@user/, /^\/server\s*avatar · title/,
						/^\/nick\s*<name>/, /^\/join\s/, /^\/leave\s/, /^\/topic\s/, /^\/kick\s/, /^\/invite\s/, /^\/live\s/, /^Browse all commands/
					]);
					await page.keyboard.type('emo');
					await page.keyboard.press('Tab');
					await expect(field).toHaveText('/emoji ');
					await expect(picker.getByRole('option')).toHaveText([/^\/emoji add\s*:<name>:\s*Add a custom emoji/, /^\/emoji remove\s*:<name>:\s*Remove/, /^Browse all commands/]);
					await page.keyboard.type('r');
					await page.keyboard.press('Enter');
					await expect(field).toHaveText('/emoji remove ');
					await expect(picker).toHaveCount(0);
				});

				await test.step('the card stays as the command is filled out: its forms, then the one named, while its arguments are typed', async () => {
					const card = page.getByTestId('command-card');
					await page.keyboard.press('ControlOrMeta+a');
					await page.keyboard.press('Backspace');
					await page.keyboard.type('/server ');
					await expect(picker.getByRole('option')).toHaveText([/^\/server\s*Show this server/, /^\/server avatar\s*Set this server’s avatar/, /^\/server title\s*\[<text>\]\s*Set this server’s title/, /^Browse all commands/]);
					await page.keyboard.type('avatar');
					await expect(picker.getByRole('option')).toHaveText([/^\/server avatar/, /^Browse all commands/]);
					// Its arguments typed: its entry alone stays shown, no longer a list.
					await page.keyboard.type(' ');
					await expect(picker).toHaveCount(0);
					await expect(card.locator('dt')).toHaveText('/server avatar');
					await page.keyboard.press('ControlOrMeta+a');
					await page.keyboard.press('Backspace');
					await page.keyboard.type('/server title My server');
					await expect(card.locator('dt')).toHaveText('/server title [<text>]');
					await expect(card.locator('dd')).toHaveText(['Set this server’s title, or clear it']);
					// Enter sends it, as ever, and the card goes with the draft.
					await page.keyboard.press('ControlOrMeta+a');
					await page.keyboard.press('Backspace');
					await page.keyboard.type('/embed-terminal Build');
					await expect(card.locator('dt')).toHaveText('/embed-terminal [<title>]');
					await expect(card.locator('dd').last()).toHaveText('In this room');
					await expect(field).toHaveAttribute('aria-describedby', /-card$/);
					await page.keyboard.press('Enter');
					// It requires the room: it goes with the one it's typed in.
					await preview.waitForSent('command', (params) => params.body?.text === '/embed-terminal Build' && params.room_id === 'general');
					await expect(field).toHaveText('');
					await expect(card).toHaveCount(0);
				});

				await test.step('/help opens every command, by who may use each, and asks for the list again', async () => {
					await page.keyboard.press('ControlOrMeta+a');
					await page.keyboard.press('Backspace');
					await page.keyboard.type('/help');
					await page.keyboard.press('Enter');
					await expect(reference).toBeVisible();
					await expect(reference.getByRole('heading', { level: 3 })).toHaveText(['Everyone', 'Members', 'Roles', 'Admins', 'Built into the client']);
					// Each command its /name and hint as code, its description and what using it takes; each form an entry of its own.
					await expect(reference.locator('dt').first()).toHaveText('/help');
					await expect(reference.locator('section', { hasText: 'Roles' }).locator('dt')).toHaveText(['/emoji add :<name>:', '/emoji remove :<name>:']);
					await expect(reference.locator('dl > div', { hasText: '/approve' }).locator('dd')).toHaveText(['Approve the request that you reply to', 'Required: reply In this room']);
					// The room it acts on is said apart from what it requires: apron-web names it.
					await expect(reference.locator('dl > div', { hasText: '/embed-terminal' }).locator('dd')).toHaveText(['Stream a terminal into this room', 'In this room']);
					await expect(reference.locator('dl > div', { hasText: '/emoji add' }).locator('dd')).toHaveText(['Add a custom emoji', 'Required: attachment']);
					await expect(reference.getByRole('listbox')).toHaveCount(0);
					await expect.poll(async () => (await preview.sent('ext:command_list')).length).toBe(2);
					expect((await preview.sent('command')).filter((params) => params.body?.text === '/help')).toEqual([]);
					await expect(field).toHaveText('');
					await page.keyboard.press('Escape');
					await referenceClosed(page);
					await expect(field).toBeFocused();
				});

				await test.step('Browse all commands opens it too, leaving the draft as it is', async () => {
					await page.keyboard.type('/emo');
					await picker.getByRole('option', { name: 'Browse all commands' }).click();
					await expect(reference).toBeVisible();
					await expect(reference.getByRole('heading', { level: 3 }).first()).toHaveText('Everyone');
					await reference.getByRole('button', { name: 'Close' }).click();
					await referenceClosed(page);
					await expect(field).toHaveText('/emo');
				});

				await test.step('pressing a command closes it and puts `/name ` in the composer, in place of the command typed', async () => {
					// The caret moving reads the command again: its list shows.
					await page.keyboard.press('End');
					await picker.getByRole('option', { name: 'Browse all commands' }).click();
					await expect(reference).toBeVisible();
					await reference.getByRole('button', { name: 'Use /emoji add :<name>:' }).click();
					await expect(reference).toHaveCount(0);
					await expect(field).toHaveText('/emoji add ');
					await expect(field).toBeFocused();
					// From the keyboard too, a built-in one: Tab reaches it, Enter uses it.
					await page.keyboard.press('ControlOrMeta+a');
					await page.keyboard.press('Backspace');
					await page.keyboard.type('/help');
					await page.keyboard.press('Enter');
					await expect(reference).toBeVisible();
					await reference.getByRole('button', { name: 'Use /nick <name>' }).focus();
					await page.keyboard.press('Enter');
					await expect(reference).toHaveCount(0);
					await expect(field).toHaveText('/nick ');
				});
			});

			await test.step('with one of apron-web’s own names, the server’s command takes its place: listed in its group, apron-web’s crossed out, and sent to the server', async () => {
				await preview.fresh('', { capabilities: ['ext:command_list'], commands: [...COMMANDS, { name: 'kick', group: 'admin', description: 'Remove a user, with a reason', hint: '@user [<reason>]', uses: ['room_id', 'body.mentions'], requires: ['body.mentions'] }], account: true });
				const field = page.getByTestId('message-input');
				await preview.waitForSent('ext:command_list');
				await field.click();
				await page.keyboard.type('/kic');
				await expect(page.getByRole('listbox', { name: 'Command suggestions', exact: true }).getByRole('option')).toHaveText([/^\/kick\s*@user \[<reason>\]\s*Remove a user, with a reason/, /^Browse all commands/]);
				await page.keyboard.press('ControlOrMeta+a');
				await page.keyboard.press('Backspace');
				await page.keyboard.type('/help');
				await page.keyboard.press('Enter');
				const reference = page.getByRole('dialog', { name: 'Commands', exact: true });
				await expect(reference.locator('section', { hasText: 'Admins' }).locator('dt')).toContainText(['/kick @user [<reason>]']);
				const own = reference.locator('section', { hasText: 'Built into the client' }).locator('dl > div', { hasText: '/kick' });
				await expect(own.locator('dt s')).toHaveText('/kick @user');
				await expect(own.locator('dd').last()).toHaveText('Replaced by the server’s /kick');
				await expect(own.getByRole('button')).toHaveCount(0);
				await page.keyboard.press('Escape');
				await referenceClosed(page);
				await page.keyboard.type('/kick @bob');
				await page.keyboard.press('Enter');
				await preview.waitForSent('command', (params) => params.body?.text === '/kick @bob');
				expect(await preview.sent('room_leave')).toEqual([]);
			});

			await test.step('to a guest, they are asked for as the first command starts, not on connecting, and stay through a dropped connection', async () => {
				await preview.fresh('', { capabilities: ['ext:command_list'], commands: COMMANDS });
				const field = page.getByTestId('message-input');
				await field.click();

				await test.step('are asked for as the first command starts, not on connecting', async () => {
					expect(await preview.sent('ext:command_list')).toEqual([]);
					await page.keyboard.type('/em');
					await expect(page.getByRole('listbox', { name: 'Command suggestions', exact: true }).getByRole('option')).toHaveText([/^\/emoji\s/, /^\/embed-terminal\s/, /^Browse all commands/]);
					expect(await preview.sent('ext:command_list')).toHaveLength(1);
					await page.keyboard.press('ControlOrMeta+a');
					await page.keyboard.press('Backspace');
				});

				await test.step('stay through a dropped connection, the card and all, and aren’t asked for again', async () => {
					await page.keyboard.type('/ban x');
					const card = page.getByTestId('command-card');
					await expect(card).toContainText('Ban a user from the server');
					expect(await preview.sent('ext:command_list')).toHaveLength(1);
					// The server holds back its answers and drops every connection: the way back is held before signing in.
					await page.evaluate(() => {
						type Server = { sockets: Set<{ close(): void }>; receive: (socket: unknown, frame: unknown) => void; held?: unknown[][]; release?: () => void };
						const server = (window as unknown as { __apronPreview: Server }).__apronPreview;
						const receive = Object.getPrototypeOf(server).receive.bind(server);
						const held: unknown[][] = (server.held = []);
						server.receive = (socket, frame) => void held.push([socket, frame]);
						server.release = () => {
							server.receive = receive;
							for (const [socket, frame] of held.splice(0)) receive(socket, frame);
						};
						for (const socket of [...server.sockets]) socket.close();
					});
					await expect.poll(() => page.evaluate(() => (window as unknown as { __apronPreview: { held: unknown[] } }).__apronPreview.held.length)).toBeGreaterThan(0);
					await expect(card).toContainText('Ban a user from the server');
					await expect(field).toHaveAttribute('aria-describedby', /-card$/);
					await page.evaluate(() => (window as unknown as { __apronPreview: { release: () => void } }).__apronPreview.release());
					// Signed in again, as the same guest.
					await expect.poll(async () => (await preview.sent('auth')).length).toBe(2);
					await page.keyboard.type('y');
					await expect(card).toContainText('Ban a user from the server');
					expect(await preview.sent('ext:command_list')).toHaveLength(1);
				});
			});

			await test.step('without the extension, none are offered or asked for', async () => {
				await preview.fresh('', {});
				await page.getByTestId('message-input').click();
				await page.keyboard.type('/he');
				await expect(page.getByTestId('message-input')).toHaveText('/he');
				await expect(page.getByRole('listbox', { name: 'Command suggestions', exact: true })).toHaveCount(0);
				expect(await preview.sent('ext:command_list')).toEqual([]);
			});
		});
	});



	test.describe('that can’t be listed', () => {
		// No service worker: the code it caches would reach the page past the route that holds it.
		test.use({ serviceWorkers: 'block', knobs: { capabilities: ['ext:command_list'], commands: null } });

		test('Browse all commands says the server’s couldn’t be loaded, and /help goes to the server', async ({ preview, page }) => {
			// The commands' code, held until `/` is typed: the list shows as it arrives, not only at the next key.
			const held: (() => Promise<void>)[] = [];
			let holding = true;
			await preview.routeScripts(async (route) => {
				const response = await route.fetch();
				const body = await response.text();
				const go = () => route.fulfill({ response, body });
				if (holding && body.includes('The server’s commands couldn’t be loaded.')) held.push(go);
				else await go();
			});
			await preview.open();
			const field = page.getByTestId('message-input');
			await field.click();

			await test.step('says in the reference, from Browse all commands, that the server’s couldn’t be loaded, over apron-web’s own', async () => {
				await page.keyboard.type('/');
				await expect(field).toHaveText('/');
				// Held (or not yet asked for, on a busy machine): either way it comes after the `/`.
				const browse = page.getByRole('listbox', { name: 'Command suggestions', exact: true }).getByRole('option', { name: /Browse all commands/ });
				await expect(browse).toHaveCount(0);
				holding = false;
				await Promise.all(held.map((go) => go()));
				await expect(browse).toBeVisible();
				await browse.click();
				const reference = page.getByRole('dialog', { name: 'Commands', exact: true });
				await expect(reference).toContainText('The server’s commands couldn’t be loaded.');
				await expect(reference.locator('section h3, section h2')).toHaveText(['Built into the client']);
				await page.keyboard.press('Escape');
				await referenceClosed(page);
			});

			await test.step('sends /help to the server while no list of its commands is known', async () => {
				await page.keyboard.press('ControlOrMeta+a');
				await page.keyboard.press('Backspace');
				await page.keyboard.type('/help');
				await page.keyboard.press('Enter');
				await preview.waitForSent('command', (params) => params.body?.text === '/help');
				await expect(page.getByRole('dialog', { name: 'Commands', exact: true })).toHaveCount(0);
			});
		});
	});
});


test.describe('suggested reactions (ext:suggest_reactions)', () => {
	test.use({ knobs: { people: { linus: { name: 'Publicist Bot', roles: ['bot'] } } } });

	const QUESTION = '@preview_guest Your post was proposed for publishing via #news by @ada. React with 👍 to accept, 👎 to decline, 🥷 to post the content anonymously.';
	const SUGGEST = { emojis: ['👍', '👎', '🥷'], scope: 'mentioned', labels: { '👍': 'Publish', '👎': 'Don’t publish', '🥷': 'Publish without my name' } };

	test('are offered as faded 0-count chips to those the scope covers, and a tap reacts with one', async ({ preview, page }) => {
		await preview.open();
		const post = await preview.post('general', 'grace', 'The launch notes are up: https://example.com/notes');
		const question = await preview.post('general', 'linus', { text: QUESTION, format: 'markdown', mentions: ['preview_guest'] }, { reply_to: { message_id: post }, ext: { suggest_reactions: SUGGEST } });
		const other = await preview.post('general', 'linus', { text: '@grace Your post was proposed too.', format: 'markdown', mentions: ['grace'] }, { ext: { suggest_reactions: SUGGEST } });
		const chips = page.locator(`article[data-message-id="${question}"] [data-testid="reaction-chip"]`);

		await test.step('in the sender’s order, faded, at 0, each with its label', async () => {
			await expect(chips).toHaveCount(3);
			expect(await chips.evaluateAll((all) => all.map((chip) => chip.getAttribute('data-emoji')))).toEqual(['👍', '👎', '🥷']);
			await expect(chips.nth(2)).toHaveClass(/ap-rchip-suggested/);
			await expect(chips.nth(2)).toHaveText('🥷0');
			await expect(chips.nth(2)).toHaveAttribute('title', 'Publish without my name · React with 🥷');
			// Not offered to those a "mentioned" scope leaves out.
			await expect(page.locator(`article[data-message-id="${other}"] [data-testid="reaction-chip"]`)).toHaveCount(0);
		});

		await test.step('someone else’s reaction makes a chip real, in its place', async () => {
			await preview.reactAs('ada', question, ['👍']);
			await expect(chips.nth(0)).not.toHaveClass(/ap-rchip-suggested/);
			await expect(chips.nth(0)).toHaveText('👍1');
			await expect(chips.nth(1)).toHaveClass(/ap-rchip-suggested/);
		});

		await test.step('a tap reacts with the suggestion', async () => {
			await chips.nth(2).click();
			await preview.waitForSent('reactions', (p) => p.message_id === question && p.emojis.length === 1 && p.emojis[0] === '🥷');
			await expect(chips.nth(2)).toHaveText('🥷1');
			await expect(chips.nth(2)).toHaveAttribute('aria-pressed', 'true');
			await expect(chips.nth(2)).not.toHaveClass(/ap-rchip-suggested/);
		});
	});
});
