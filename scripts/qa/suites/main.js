// The app's main states, on desktop, tablet and phone, light and dark: the shell, timeline, threads, dialogs,
// popovers, composer and message actions. Also holds the perf probes `qa perf` and `qa ab --perf` run.
import {
	VIEWPORTS,
	button,
	composer,
	hoverMessage,
	lastMessage,
	memberList,
	openRoom,
	press,
	pressButton,
	react,
	roomList,
	roomsPane,
	scrollTimeline,
	send,
	timeline,
	typeInComposer,
	wait
} from '../lib/helpers.js';

/** How far down from the timeline's top hover-messages steps, scrolled to its start: within it on the probes' desktop. */
const HOVER_REACH = 520;
/** scroll-timeline's wheel steps of 120px, up from the timeline's end: short of its start, so no step is clamped. */
const SCROLL_STEPS = 12;
/** How far up from the timeline's foot scroll-timeline's pointer rests. */
const SCROLL_POINTER_RISE = 200;

/** A busy account, for the `-busy` perf probes: 40 more rooms, and a long history in general. */
const BUSY = { manyRooms: 40, filler: { general: 1500 } };

/** switch-room-repeat-busy's round trips: measured, after one that loads both rooms. */
const SWITCH_ROUNDS = 5;

/**
 * `rounds` round trips from general to room 20 and back, letting each room settle for 500 ms before leaving it,
 * in fake-clock steps of `step` ms (`measure`'s own when not given).
 */
const switchRooms = async (p, wait, rounds, step) => {
	for (let i = 0; i < rounds; i++)
		for (const room of ['room 20', 'general']) {
			await roomList(p).getByText(room, { exact: true }).first().click();
			await wait(500, step);
		}
};

const own = async (p) => {
	await send(p, 'A message of my own, to select and edit.');
	return lastMessage(p);
};

/** Scrolls the open dialog's scrolling part to its end. */
const scrollDialogToEnd = (p) =>
	p
		.locator('dialog[open], [role=dialog]')
		.first()
		.evaluate((d) => {
			const s = [d, ...d.querySelectorAll('*')].find((e) => e.scrollHeight > e.clientHeight + 4 && getComputedStyle(e).overflowY !== 'visible');
			if (s) s.scrollTop = s.scrollHeight;
		});

export default {
	description: 'Main UI states across desktop, tablet and phone, light and dark.',
	viewports: { desktop: VIEWPORTS.desktop, tablet: VIEWPORTS.tablet, phone: VIEWPORTS.phone },
	themes: ['light', 'dark'],
	scenes: [
		{ name: 'room' },
		{ name: 'room-top', steps: (p) => scrollTimeline(p, 'top') },
		{ name: 'room-mid', viewports: ['desktop'], steps: (p) => scrollTimeline(p, 'middle') },
		{ name: 'thread', steps: (p) => openRoom(p, 'Deploy checklist') },
		{
			name: 'members-hidden',
			viewports: ['desktop'],
			steps: async (p) => {
				await pressButton(p, 'Hide member list');
				await wait(p, 400);
			}
		},
		{
			name: 'members-overlay',
			viewports: ['tablet', 'phone'],
			steps: async (p) => {
				await press(p.getByRole('button', { name: /member list/i }).first());
				await wait(p, 400);
			}
		},
		{
			name: 'sidebar-collapsed',
			viewports: ['desktop', 'tablet'],
			steps: async (p) => {
				await pressButton(p, 'Collapse sidebar');
				await wait(p, 400);
			}
		},
		{
			name: 'rooms-pane',
			viewports: ['phone'],
			steps: async (p) => {
				await pressButton(p, 'Back to rooms');
				await wait(p, 400);
			}
		},
		{
			name: 'preferences',
			steps: async (p) => {
				await roomsPane(p);
				await pressButton(p, /^Open preferences/);
				await wait(p, 400);
			}
		},
		{
			name: 'preferences-scrolled',
			viewports: ['desktop'],
			steps: async (p) => {
				await pressButton(p, /^Open preferences/);
				await wait(p, 300);
				await scrollDialogToEnd(p);
				await wait(p, 200);
			}
		},
		{
			name: 'new-room',
			viewports: ['desktop', 'phone'],
			steps: async (p) => {
				await roomsPane(p);
				await pressButton(p, 'Create room');
				await wait(p, 400);
			}
		},
		{
			name: 'new-thread',
			viewports: ['desktop'],
			steps: async (p) => {
				await pressButton(p, 'New thread in general');
				await wait(p, 400);
			}
		},
		{
			name: 'room-actions',
			viewports: ['desktop', 'phone'],
			steps: async (p) => {
				await pressButton(p, 'Room actions');
				await wait(p, 300);
			}
		},
		{
			name: 'profile-edit',
			viewports: ['desktop'],
			steps: async (p) => {
				await press(p.getByRole('button', { name: /^Your profile/ }));
				await wait(p, 400);
			}
		},
		{
			name: 'connection',
			viewports: ['desktop'],
			steps: async (p) => {
				await press(p.getByRole('button', { name: /^Your profile/ }));
				await wait(p, 300);
				await pressButton(p, 'Connect to a server…');
				await wait(p, 500);
			}
		},
		{
			name: 'composer-text',
			steps: async (p) => {
				await typeInComposer(p, 'Drafting a longer message that should wrap onto a second line in the composer, to see how it grows.');
				await wait(p, 200);
			}
		},
		{
			name: 'composer-mention',
			viewports: ['desktop', 'phone'],
			steps: async (p) => {
				await typeInComposer(p, 'hi @a');
				await wait(p, 400);
			}
		},
		{
			name: 'composer-room',
			viewports: ['desktop'],
			steps: async (p) => {
				await typeInComposer(p, 'see #e');
				await wait(p, 400);
			}
		},
		{
			name: 'composer-emoji-ac',
			viewports: ['desktop'],
			steps: async (p) => {
				await typeInComposer(p, 'nice :sm');
				await wait(p, 1500);
			}
		},
		{
			name: 'emoji-picker',
			viewports: ['desktop', 'phone'],
			steps: async (p) => {
				await press(p.getByTestId('emoji-button'));
				await wait(p, 2000);
			}
		},
		{
			name: 'message-hover',
			viewports: ['desktop'],
			steps: async (p) => {
				await hoverMessage(p, 3);
				await wait(p, 200);
			}
		},
		{
			name: 'message-more',
			viewports: ['desktop'],
			steps: async (p) => {
				const m = await own(p);
				await m.hover();
				await press(m.getByRole('button', { name: 'More actions' }));
				await wait(p, 300);
			}
		},
		{
			name: 'react-picker',
			viewports: ['desktop'],
			steps: async (p) => {
				const m = await hoverMessage(p, 3);
				await press(m.getByRole('button', { name: 'React' }));
				await wait(p, 2000);
			}
		},
		{
			name: 'reactions',
			viewports: ['desktop', 'phone'],
			steps: async (p) => {
				await send(p, 'Reactions below');
				await react(p, lastMessage(p), 'thumbs');
				await p.mouse.move(5, 5);
				await wait(p, 300);
			}
		},
		{
			name: 'reply',
			viewports: ['desktop', 'phone'],
			steps: async (p) => {
				const m = await hoverMessage(p, 3);
				await press(m.getByRole('button', { name: 'Reply to message' }), { force: true });
				await wait(p, 300);
			}
		},
		{
			name: 'replied',
			viewports: ['desktop'],
			steps: async (p) => {
				const m = await hoverMessage(p, 3);
				await press(m.getByRole('button', { name: 'Reply to message' }));
				await p.keyboard.type('Replying to that.');
				await p.keyboard.press('Enter');
				await wait(p, 400);
				await p.mouse.move(5, 5);
			}
		},
		{
			name: 'select',
			viewports: ['desktop'],
			steps: async (p) => {
				await own(p);
				await send(p, 'And another one.');
				const m = lastMessage(p);
				await m.hover();
				await press(m.getByRole('button', { name: 'More actions' }));
				await press(p.getByTestId('select-message'));
				await wait(p, 300);
			}
		},
		{
			name: 'edit',
			viewports: ['desktop'],
			steps: async (p) => {
				const m = await own(p);
				await m.hover();
				const edit = m.getByRole('button', { name: /edit/i });
				if (await edit.count()) await press(edit.first());
				else {
					await press(m.getByRole('button', { name: 'More actions' }));
					await press(p.getByRole('button', { name: /edit/i }).first());
				}
				await wait(p, 300);
			}
		},
		{
			name: 'profile-card',
			viewports: ['desktop', 'phone'],
			steps: async (p) => {
				await press(timeline(p).getByTitle('Show profile').first());
				await wait(p, 400);
			}
		},
		{
			name: 'member-profile',
			viewports: ['desktop'],
			steps: async (p) => {
				await press(memberList(p).getByRole('button', { name: /Ada/ }).first());
				await wait(p, 400);
			}
		},
		{
			name: 'add-member',
			viewports: ['desktop'],
			steps: async (p) => {
				await pressButton(p, 'Add member');
				await wait(p, 300);
			}
		},
		{
			name: 'media-viewer',
			viewports: ['desktop', 'phone'],
			steps: async (p) => {
				const img = timeline(p).locator('img').last();
				await img.scrollIntoViewIfNeeded();
				await press(img);
				await wait(p, 600);
			}
		},
		{ name: 'engineering', viewports: ['desktop'], steps: (p) => openRoom(p, 'engineering') },
		{
			name: 'other-thread',
			viewports: ['desktop'],
			steps: async (p) => {
				await press(p.getByTitle('Read Offsite planning without joining').first());
				await wait(p, 500);
			}
		},
		{
			name: 'typed-reload',
			viewports: ['desktop'],
			steps: async (p) => {
				await typeInComposer(p, '/');
				await wait(p, 300);
			}
		}
	],

	// Perf probes (desktop unless a viewport is given): each runs on a freshly loaded page; `qa perf`
	// measures frames and layout/style/script time from `action` until `settle` ms after it. The `-busy`
	// ones load an account at scale (`BUSY`), where costs that grow with rooms or history show.
	interactions: [
		{ name: 'load-busy', knobs: BUSY },
		// The load on a phone, where the rooms list and member list are out of sight as a room opens: what startup
		// draws there, which the desktop loads can't see (panels drawn after the first screen, the pane filled newest first).
		{ name: 'load-phone', viewport: { width: VIEWPORTS.phone.width, height: VIEWPORTS.phone.height } },
		{ name: 'load-phone-busy', viewport: { width: VIEWPORTS.phone.width, height: VIEWPORTS.phone.height }, knobs: BUSY },
		// growth: false, as for every probe that replaces one view with another: see `metricsOf` in lib/budget.js.
		{ name: 'switch-room-busy', knobs: BUSY, settle: 1000, growth: false, action: (p) => roomList(p).getByText('room 20', { exact: true }).first().click() },
		{
			// Back and forth between two rooms, once a first round trip has loaded both: what a round trip leaves behind.
			// Its nodeGrowth and listenerGrowth are a leak's signal, since a view still held once it closes adds to them on
			// every round; its heapGrowthKB is mostly V8 optimizing the code (about 100 KB a round over these five, 16 a
			// round after them), which the fake clock makes the same each run. The first round counts nothing, so it takes
			// long steps.
			name: 'switch-room-repeat-busy',
			knobs: BUSY,
			cost: 6,
			settle: 1000,
			setup: (p, { wait }) => switchRooms(p, wait, 1, 500),
			action: (p, { wait }) => switchRooms(p, wait, SWITCH_ROUNDS)
		},
		{
			name: 'send-message-busy',
			knobs: BUSY,
			settle: 1000,
			setup: (p) => composer(p).click(),
			action: async (p) => {
				for (const text of ['Shipping it', 'Second thought', 'Done']) {
					await p.keyboard.type(text);
					await p.keyboard.press('Enter');
				}
			}
		},
		{ name: 'sidebar-collapse', action: (p) => button(p, 'Collapse sidebar').click() },
		{ name: 'member-list-hide', action: (p) => button(p, 'Hide member list').click() },
		{ name: 'member-list-overlay-open', viewport: VIEWPORTS.tablet, action: (p) => p.getByRole('button', { name: /member list/i }).first().click() },
		{ name: 'open-thread', settle: 1000, growth: false, action: (p) => roomList(p).getByText('Deploy checklist', { exact: true }).first().click() },
		{ name: 'open-preferences', settle: 800, action: (p) => button(p, /^Open preferences/).click() },
		{
			// Up the timeline from its end by wheel, the pointer resting over it as the messages pass under it. Measured from
			// the timeline's own edges, not the window's, so what sits above it (the header, a description's first lines)
			// doesn't change what passes under the pointer: it rests a fixed way up from the timeline's foot, where the
			// scroll starts, and the scroll stops short of the top, whose clamp would make the last steps depend on how
			// tall the timeline is.
			name: 'scroll-timeline',
			settle: 500,
			setup: async (p) => {
				const box = await timeline(p).boundingBox();
				if (!box) throw new Error('scroll-timeline: no timeline');
				await p.mouse.move(box.x + box.width / 2, box.y + box.height - SCROLL_POINTER_RISE);
			},
			action: async (p) => {
				for (let i = 0; i < SCROLL_STEPS; i++) {
					await p.mouse.wheel(0, -120);
					await p.waitForTimeout(16);
				}
				if ((await timeline(p).evaluate((el) => el.scrollTop)) <= 0) throw new Error('scroll-timeline: reached the top, so its last steps depend on the timeline\'s height: take fewer steps');
			}
		},
		{
			// Typing in a long draft that names a role no one in the room holds (the line over the composer names its
			// holders): what checks the roles mustn't render the draft on each key.
			name: 'type-composer-role',
			settle: 400,
			setup: async (p) => {
				await roomList(p).getByText('engineering', { exact: true }).first().click();
				await composer(p).click();
				await p.keyboard.insertText(`@&moderator ${'Here is the plan, with **bold** and `code` and a [link](https://example.com). '.repeat(40)}`);
			},
			action: (p) => p.keyboard.type('can you review the migration plan today please', { delay: 20 })
		},
		{ name: 'type-composer', settle: 400, setup: (p) => composer(p).click(), action: (p) => p.keyboard.type('The quick brown fox jumps over @a', { delay: 20 }) },
		{
			// Typing at the end of a draft of 30 lines, each its own block as Chrome writes them: what each key does mustn't
			// grow with the lines before the caret more than reading them back takes.
			name: 'type-composer-lines',
			settle: 400,
			setup: async (p) => {
				await composer(p).click();
				for (let line = 0; line < 30; line++) {
					if (line) await p.keyboard.press('Shift+Enter');
					await p.keyboard.insertText('A long paragraph of the reply, which took a while to write.');
				}
			},
			action: (p) => p.keyboard.type('and the end of it', { delay: 20 })
		},
		{
			name: 'hover-messages',
			settle: 300,
			action: async (p) => {
				await timeline(p).evaluate((el) => (el.scrollTop = 0));
				await p.waitForTimeout(200);
				const box = await timeline(p).boundingBox();
				if (!box) throw new Error('hover-messages: no timeline');
				if (box.height < HOVER_REACH) throw new Error(`hover-messages: the timeline is ${box.height}px tall, short of the ${HOVER_REACH}px it steps down`);
				// Down the messages' gutter (avatars, hover times), whose sizes are fixed: not through their text or their
				// toolbars, whose widths follow the system font, so a line there would cross different links and buttons on
				// one machine than on another (a toolbar's words reach x 640 with DejaVu Sans, CI's, and not with Inter).
				// Measured from the timeline's own top, scrolled to its start, not the window's: what sits above it (the
				// header, a description's first lines) doesn't move where the steps land against the messages and the gaps
				// between them.
				for (let y = 8; y < HOVER_REACH; y += 16) {
					await p.mouse.move(box.x + 52, box.y + y);
					await p.waitForTimeout(16);
				}
			}
		},
		{
			// Across one message's toolbar, button by button and back, each found where it is: what hover-messages,
			// down the gutter, leaves out.
			name: 'hover-toolbar',
			settle: 300,
			setup: async (p) => {
				await lastMessage(p).hover({ position: { x: 40, y: 12 } });
				await lastMessage(p).getByRole('toolbar', { name: 'Message actions' }).waitFor();
			},
			action: async (p) => {
				const buttons = await lastMessage(p).getByRole('toolbar', { name: 'Message actions' }).getByRole('button').all();
				const centers = [];
				for (const button of buttons) {
					const box = await button.boundingBox();
					if (box) centers.push({ x: box.x + box.width / 2, y: box.y + box.height / 2 });
				}
				for (const { x, y } of [...centers, ...centers.slice().reverse()]) {
					await p.mouse.move(x, y);
					await p.waitForTimeout(16);
				}
			}
		},
		{
			// The ⋯ menu: every action as a row of icon and words, opened and put away with Escape.
			name: 'message-menu',
			settle: 300,
			setup: async (p) => {
				await lastMessage(p).hover({ position: { x: 40, y: 12 } });
				await lastMessage(p).getByRole('button', { name: 'More actions' }).waitFor();
			},
			action: async (p) => {
				await lastMessage(p).getByRole('button', { name: 'More actions' }).click();
				await lastMessage(p).getByRole('toolbar', { name: 'Message actions', exact: true }).and(p.locator('[aria-orientation="vertical"]')).waitFor();
				await p.keyboard.press('Escape');
			}
		}
	]
};
