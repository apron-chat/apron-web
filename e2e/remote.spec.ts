import { DEVICES, expect, test } from './fixtures';

/**
 * Trusted federation (`ext:remote`, EXT.md §14): other servers' users as "Name (host)", from `ext.remote.server`, and
 * rooms and threads as "Shared host · with" the hosts of their record's `remote.links`, or "Shared remote · hosted by" its
 * `remote.server`; links left out of the member list; a remote user's text read relative to their server.
 */

test.use(DEVICES.desktop);
test.use({
	knobs: {
		capabilities: ['status', 'ext:remote'],
		people: {
			// A user of a.example; and one of an IRC network that a.example relays here (`via`): shown as from IRC.
			grace: { ext: { remote: { server: 'wss://a.example/ws', user_id: 'grace' } } },
			linus: { ext: { remote: { server: 'ircs://irc.libera.chat:6697', via: 'wss://a.example/ws', user_id: 'linus' } } },
			// The link b.example's mirror writes through: a member of general, which the member list leaves out.
			margaret: { ext: { remote: { server: 'wss://b.example/ws' } } }
		},
		rooms: {
			// Shared from here with b.example's mirror and an IRC channel; its thread carries its room's links.
			general: { ext: { remote: { links: ['wss://b.example/ws', 'ircs://irc.libera.chat:6697'] } } },
			thread_deploy: { ext: { remote: { links: ['wss://b.example/ws', 'ircs://irc.libera.chat:6697'] } } },
			// A mirror of a.example's room: hosted there.
			engineering: { ext: { remote: { server: 'wss://a.example/ws', room_id: 'eng' } } }
		}
	}
});

test('remote users show as Name (host), and rooms and threads as shared with their links or hosted by their server', async ({ preview, page }) => {
	await preview.open();

	await test.step('a remote user: the name the remote server gave, then where they are from, not the link that relayed them', async () => {
		const header = (text: string) => preview.message(text).first().locator('.ap-msg-handle');
		await expect(header('Try markdown')).toHaveText('(a.example)');
		await expect(header('Blockquotes support')).toHaveText('(irc.libera.chat)');
		await expect(preview.message('Welcome to Apron!').first().locator('.ap-msg-handle')).toHaveCount(0);
	});

	await test.step('a remote user’s text reads as their server wrote it: mentions by body.mentions, rooms and links theirs', async () => {
		// Grace's server, a.example, writes this server's ada as @ada@<this host>; mentions lists her as ada here.
		await preview.post('general', 'grace', { text: 'Thanks @ada@chat.example, and @grace. See #general and apron:?room=eng', mentions: ['ada'] });
		const message = preview.message('Thanks').first().locator('.ap-msg-text');
		await expect(message.locator('.ap-mention[data-user-id="ada"]')).toHaveText('@Ada Lovelace');
		// @grace is a.example's grace@a.example, whom mentions doesn't list; #general is a.example's room.
		await expect(message).toContainText(', and @grace. See #general and');
		await expect(message.locator('[data-room-id], [data-user-id]')).toHaveCount(1);
		// A link without server is to a.example, as another server's.
		await expect(message.locator('a.ap-linkchip-elsewhere')).toHaveAttribute('href', 'https://link.apron.chat/#server=wss://a.example/ws&room=eng');
	});

	await test.step('the rooms list: a globe on each shared or hosted room and thread, naming the servers', async () => {
		const rooms = page.getByTestId('room-list');
		await expect(rooms.locator('button[data-room="general"] .ap-shared')).toHaveAttribute('aria-label', 'Shared host · with b.example, irc.libera.chat');
		await expect(rooms.locator('button[data-room="engineering"] .ap-shared')).toHaveAttribute('aria-label', 'Shared remote · hosted by a.example');
		await expect(rooms.locator('button[data-thread="thread_deploy"] .ap-shared')).toHaveAttribute('aria-label', 'Shared host · with b.example, irc.libera.chat');
		// A thread whose record carries no links isn't shared, whatever its room is.
		await expect(rooms.locator('button[data-thread="thread_cert"]')).toBeVisible();
		await expect(rooms.locator('button[data-thread="thread_cert"] .ap-shared')).toHaveCount(0);
	});

	await test.step('the header says so where the description goes', async () => {
		await expect(page.getByTestId('room-description')).toContainText('Shared host · with b.example, irc.libera.chat');
		await preview.openRoom('engineering');
		await expect(page.getByTestId('room-description')).toHaveText('Shared remote · hosted by a.example');
	});

	await test.step('the member list: remote users under Remote, with a globe for their presence; no links', async () => {
		const list = await preview.showMembers();
		const remote = list.locator('li.ap-member[data-user="linus"]');
		await expect(remote.locator('.ap-member-name')).toContainText('Linus(irc.libera.chat)');
		await expect(remote.locator('.ap-remote-badge')).toHaveAttribute('aria-label', 'From irc.libera.chat');
		await expect(list.getByRole('button', { name: /^Remote/ })).toBeVisible();
		await preview.openRoom('general');
		await expect(list.locator('li.ap-member[data-user="grace"]')).toBeVisible();
		await expect(list.locator('li.ap-member[data-user="margaret"]')).toHaveCount(0);
		await expect(list.getByRole('button', { name: /^Shared/ })).toHaveCount(0);
	});

	await test.step('a thread header: after its count of replies', async () => {
		await preview.openThread('thread_deploy');
		await expect(page.locator('.ap-roomhead-sub').first()).toHaveText(/^\d+ repl(y|ies) · Shared host · with b\.example, irc\.libera\.chat$/);
	});
});
