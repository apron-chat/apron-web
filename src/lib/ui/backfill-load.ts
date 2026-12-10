/**
 * How a job of `Backfill` loads (`backfill.svelte.ts` says what it does): its own chunk, fetched as the first job
 * starts, rather than loaded with the app.
 */
import type { FetchedPage, RoomSnapshot } from '$lib/protocol/client';
import { decrement } from '$lib/protocol/client-internals';
import { compareLogIds } from '$lib/protocol/reducer';
import type { MessageRecord } from '$lib/protocol/types';
import type { Coverage } from '$lib/history/history-keeper';
import { beforeCutoff, timeLikeLog } from '$lib/history/history-db';
import { BACKFILL_PAGE, FAILED, Pace, reachesBefore, type BackfillAsk, type BackfillEnd, type BackfillHost, type BackfillJob } from './backfill.svelte';

/** The most a job without the bar loads: it was guessed to be a page or so, and a wrong guess goes no further unseen. */
const QUIET_MAX = 2 * BACKFILL_PAGE;

export async function loadBack(host: BackfillHost, ask: BackfillAsk, run: { quiet: boolean }, going: () => boolean, report: (job: BackfillJob) => void): Promise<BackfillEnd> {
	if (ask.message === undefined) return loadEntries(host, ask, run, going, report);
	const target = ask.message;
	const keeper = host.keeper;
	const cutoff = keeper?.retentionCutoff();
	// From before the retention (a `message_id` is when it was made, §2): it wouldn't be kept, so it isn't loaded.
	if (keeper && beforeCutoff(target, cutoff)) return { end: 'retention' };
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
		const start = keeper?.keptFloor(roomId);
		const pace = new Pace(host.room(roomId), start?.from);
		let found: MessageRecord | undefined;
		// Kept here: filled into what this device keeps, from the server, nothing redrawn.
		const toward = (floor: Coverage) => {
			if (found || !reaches(floor, target) || !on()) return false;
			progress(pace.left(floor.from, target, loaded));
			return true;
		};
		const floor = start && await fillKept(host, roomId, start, cutoff, toward, (page, next) => {
			loaded += page.messages.length;
			pace.went(next.from, page.messages.length);
			found = page.messages.find((message) => message.message_id === target);
		});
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
		// Shown in the room, or (not kept, or another tab took over keeping) looked for there: the client pages back to
		// it, from the device where it was just filled, which is quick, else from the server as reading back does.
		const kept = Boolean(found);
		// From the server, it says about how far it has to go as it asks for the first page, as where it is kept, rather
		// than only once that page has come: by the pace of what the room has loaded.
		let told = kept;
		await pageClient(host, roomId, (room) => {
			if (room.timeline.events[target] || !reachesBefore(room, target) || !on()) return false;
			// Once shown (a quiet one turned visible says it then) and asking a server.
			if (!told && !run.quiet && host.client) {
				told = true;
				progress(pace.left(room.olderBefore, target, loaded));
			}
			return true;
		}, (count) => {
			if (kept) return;
			loaded += count;
			progress(pace.left(host.room(roomId)?.olderBefore, target, loaded));
		});
		if (host.room(roomId)?.timeline.events[target]) return { end: 'found', room: roomId, ...(found ? { record: found } : {}) };
		if (!on()) return { end: 'cancelled' };
		if (kept) return { end: 'failed', error: FAILED };
	}
	return going() ? { end: 'absent' } : { end: 'cancelled' };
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
	const on = () => {
		if (loaded >= goal || !going()) return false;
		if (!run.quiet) report({ state: 'loading', loaded, estimate: goal });
		return true;
	};
	for (const roomId of ask.rooms) {
		if (!on()) break;
		const start = keeper?.keptFloor(roomId);
		const floor = start && await fillKept(host, roomId, start, cutoff, on, (page) => (loaded += page.messages.length));
		if (floor) {
			if (!floor.older) exhausted.push(roomId);
			else if (atCutoff(floor, cutoff)) retention.push(roomId);
			continue;
		}
		// Not kept here: the client pages it.
		await pageClient(host, roomId, on, (count) => (loaded += count));
		if (!host.room(roomId)?.olderAvailable) exhausted.push(roomId);
	}
	return going() ? { end: 'loaded', exhausted, retention } : { end: 'cancelled' };
}

/**
 * Fills what this device keeps of `roomId` from the server, down from `floor` (`keptFloor`), a page at a time while
 * `go` says to and the server has older, never past the retention's `cutoff`, telling `paged` of each. Where what is
 * kept reaches then; undefined once a page couldn't be kept (another tab took over keeping): the client pages instead.
 */
async function fillKept(host: BackfillHost, roomId: string, floor: Coverage, cutoff: number | undefined, go: (floor: Coverage) => boolean, paged: (page: FetchedPage, floor: Coverage) => void): Promise<Coverage | undefined> {
	while (floor.older && floor.from !== undefined && !atCutoff(floor, cutoff) && go(floor)) {
		const client = host.client;
		if (!client) break;
		const fetched = await client.fetchOlder(roomId, decrement(floor.from), BACKFILL_PAGE);
		// Not below the retention: what reaches past it is left, and nothing older is asked for.
		const page = fetched.first !== undefined && beforeCutoff(fetched.first, cutoff) ? retained(fetched, cutoff!) : fetched;
		const next = await host.keeper?.addOlder(roomId, page);
		if (!next) return undefined;
		paged(page, next);
		floor = next;
	}
	return floor;
}

/** Pages `roomId` back in the client while it has older and `go` says to, telling `paged` how many each page brought. */
async function pageClient(host: BackfillHost, roomId: string, go: (room: RoomSnapshot) => boolean, paged: (count: number) => void): Promise<void> {
	for (let room = host.room(roomId); room?.olderAvailable && go(room); room = host.room(roomId)) {
		const client = host.client;
		if (!client) return;
		// A page on its way already (reading back): it may be the one, and asking again meanwhile would do nothing.
		if (room.loadingOlder) {
			await new Promise((resolve) => setTimeout(resolve, 50));
			continue;
		}
		const before = room.timeline.order.length;
		await client.loadOlder(roomId, BACKFILL_PAGE);
		paged(Math.max(0, (host.room(roomId)?.timeline.order.length ?? before) - before));
	}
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
