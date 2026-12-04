/**
 * How a job of `Backfill` loads (`backfill.svelte.ts` says what it does): its own chunk, fetched as the first job
 * starts, rather than loaded with the app.
 */
import type { FetchedPage } from '$lib/protocol/client';
import { decrement } from '$lib/protocol/client-internals';
import { compareLogIds } from '$lib/protocol/reducer';
import type { MessageRecord } from '$lib/protocol/types';
import type { Coverage } from '$lib/history/history-keeper';
import { timeLikeLog } from '$lib/history/history-db';
import { BACKFILL_PAGE, Pace, type BackfillAsk, type BackfillEnd, type BackfillHost, type BackfillJob } from './backfill.svelte';

/** The most a job without the bar loads: it was guessed to be a page or so, and a wrong guess goes no further unseen. */
const QUIET_MAX = 2 * BACKFILL_PAGE;

export async function loadBack(host: BackfillHost, ask: BackfillAsk, run: { quiet: boolean }, going: () => boolean, report: (job: BackfillJob) => void): Promise<BackfillEnd> {
	if (ask.message === undefined) return loadEntries(host, ask, run, going, report);
	const target = ask.message;
	const keeper = host.keeper;
	const cutoff = keeper?.retentionCutoff();
	// From before the retention (a `message_id` is when it was made, §2): it wouldn't be kept, so it isn't loaded.
	if (keeper && cutoff !== undefined && timeLikeLog(target) && Number(target) < cutoff) return { end: 'retention' };
	let loaded = 0;
	// Going on: asked for still, and a quiet one not past its limit.
	const on = () => going() && !(run.quiet && loaded >= QUIET_MAX);
	const progress = (estimate: number | undefined) => {
		if (run.quiet || !going()) return;
		report({ state: 'loading', loaded, ...(estimate !== undefined ? { estimate: Math.max(estimate, loaded) } : {}) });
	};
	for (const roomId of ask.rooms) {
		if (!going()) return { end: 'cancelled' };
		// Loaded there already: nothing to load.
		if (host.room(roomId)?.timeline.events[target]) return { end: 'found', room: roomId };
		let floor = keeper?.keptFloor(roomId);
		const pace = new Pace(host.room(roomId), floor?.from);
		let found: MessageRecord | undefined;
		// Kept here: filled into what this device keeps, from the server, nothing redrawn.
		while (floor && !found && reaches(floor, target) && on()) {
			progress(pace.left(floor.from, target, loaded));
			const client = host.client;
			if (!client) return { end: 'cancelled' };
			const fetched: FetchedPage = await client.fetchOlder(roomId, decrement(floor.from!), BACKFILL_PAGE);
			// Not below the retention: what reaches past it is left, and nothing older is asked for.
			const page = cutoff !== undefined && fetched.first !== undefined && timeLikeLog(fetched.first) && Number(fetched.first) < cutoff ? retained(fetched, cutoff) : fetched;
			const next = await keeper?.addOlder(roomId, page);
			// Couldn't be kept (another tab took over writing): the client pages it instead, below.
			if (!next) {
				floor = undefined;
				break;
			}
			loaded += page.messages.length;
			pace.went(next.from, page.messages.length);
			found = page.messages.find((message) => message.message_id === target);
			floor = next;
		}
		// Stopped short of it (cancelled, or a quiet one at its limit): not to be taken for its absence.
		if (!going() || (!found && floor && reaches(floor, target))) return { end: 'cancelled' };
		// What was kept already reaches past where it would be: it is here if it is kept.
		if (floor && !found) {
			const record = await host.kept(target);
			if (record?.room_id === roomId) found = record;
		}
		if (!going()) return { end: 'cancelled' };
		// Kept back past where it would be, or to the start, and not there: not in this room.
		if (floor && !found) continue;
		if (found && !ask.show) return { end: 'found', room: roomId, record: found };
		// Shown in the room, or (not kept) looked for there: the client pages back to it, from the device where it
		// was just filled, which is quick, else from the server as reading back does.
		const kept = Boolean(found);
		const shown = await pageClient(host, roomId, target, on, (count) => {
			if (kept) return;
			loaded += count;
			progress(pace.left(host.room(roomId)?.olderBefore, target, loaded));
		});
		if (shown) return { end: 'found', room: roomId, ...(found ? { record: found } : {}) };
		if (!on()) return { end: 'cancelled' };
		if (kept) return { end: 'failed' };
	}
	return going() ? { end: 'absent' } : { end: 'cancelled' };
}

/** Pages `roomId` back in the client until `message` is there, or loaded back past where it would be; whether it is. */
async function pageClient(host: BackfillHost, roomId: string, message: string, going: () => boolean, paged: (count: number) => void): Promise<boolean> {
	const there = () => Boolean(host.room(roomId)?.timeline.events[message]);
	while (!there() && going()) {
		const room = host.room(roomId);
		const client = host.client;
		if (!client || !room?.olderAvailable || (room.olderBefore !== undefined && compareLogIds(room.olderBefore, message) <= 0)) break;
		// A page on its way already (reading back): it may be the one, and asking again meanwhile would do nothing.
		if (room.loadingOlder) {
			await new Promise((resolve) => setTimeout(resolve, 50));
			continue;
		}
		const before = room.timeline.order.length;
		await client.loadOlder(roomId, BACKFILL_PAGE);
		paged(Math.max(0, (host.room(roomId)?.timeline.order.length ?? before) - before));
	}
	return there();
}

/** Paging back can still reach the record logged at `logId` (a message's creation): more is older, from after it. */
function reaches(floor: Coverage, logId: string): boolean {
	return floor.older && (floor.from === undefined || compareLogIds(floor.from, logId) > 0);
}

/**
 * A page with what lies before the retention's `cutoff` left out: kept from the cutoff. The server still has older
 * (reading back pages it from there, as past any retention), so `more` holds: the loaders stop at the cutoff
 * themselves (`atCutoff`).
 */
function retained(page: FetchedPage, cutoff: number): FetchedPage {
	const kept = (record: { log_id: string }) => Number(record.log_id) >= cutoff;
	return { messages: page.messages.filter(kept), reactions: page.reactions.filter(kept), memberships: page.memberships.filter(kept), first: String(cutoff), more: true };
}

/** What is kept of a room reaches down to the retention's `cutoff`: nothing older is filled in. */
function atCutoff(floor: Coverage, cutoff: number | undefined): boolean {
	return cutoff !== undefined && floor.from !== undefined && timeLikeLog(floor.from) && Number(floor.from) <= cutoff;
}

/**
 * `entries` more of `rooms`' history, in order, as far as each goes: into what this device keeps, where it keeps the
 * room (no redraw, and search finds it there), else into the client as reading back does. Which rooms have nothing
 * older, and which are kept back to the retention, so get nothing older from this.
 */
async function loadEntries(host: BackfillHost, ask: BackfillAsk, run: { quiet: boolean }, going: () => boolean, report: (job: BackfillJob) => void): Promise<BackfillEnd> {
	const keeper = host.keeper;
	const cutoff = keeper?.retentionCutoff();
	const goal = ask.entries ?? BACKFILL_PAGE;
	const exhausted: string[] = [];
	const retention: string[] = [];
	let loaded = 0;
	const progress = () => {
		if (!run.quiet && going()) report({ state: 'loading', loaded, estimate: goal });
	};
	for (const roomId of ask.rooms) {
		if (loaded >= goal || !going()) break;
		let floor = keeper?.keptFloor(roomId);
		while (floor?.older && floor.from !== undefined && !atCutoff(floor, cutoff) && loaded < goal && going()) {
			progress();
			const client = host.client;
			if (!client) return { end: 'cancelled' };
			const fetched = await client.fetchOlder(roomId, decrement(floor.from), BACKFILL_PAGE);
			const page = cutoff !== undefined && fetched.first !== undefined && timeLikeLog(fetched.first) && Number(fetched.first) < cutoff ? retained(fetched, cutoff) : fetched;
			const next = await keeper?.addOlder(roomId, page);
			if (!next) {
				floor = undefined;
				break;
			}
			loaded += page.messages.length;
			floor = next;
		}
		if (floor) {
			if (!floor.older) exhausted.push(roomId);
			else if (atCutoff(floor, cutoff)) retention.push(roomId);
			continue;
		}
		// Not kept here: the client pages it.
		while (host.room(roomId)?.olderAvailable && loaded < goal && going()) {
			progress();
			const room = host.room(roomId)!;
			if (room.loadingOlder) {
				await new Promise((resolve) => setTimeout(resolve, 50));
				continue;
			}
			const before = room.timeline.order.length;
			await host.client?.loadOlder(roomId, BACKFILL_PAGE);
			loaded += Math.max(0, (host.room(roomId)?.timeline.order.length ?? before) - before);
		}
		if (!host.room(roomId)?.olderAvailable) exhausted.push(roomId);
	}
	return going() ? { end: 'loaded', exhausted, retention } : { end: 'cancelled' };
}
