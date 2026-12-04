/**
 * The history gap: messages loaded into the open pane and left undrawn (`collapseGap` in `timeline.ts`), those between
 * a message a far jump loaded back to and what was shown before it. Drawing them all would cost more than it is
 * worth until the reader asks for them (Load history gap), which draws them a chunk a frame.
 */
import type { RoomSnapshot } from '$lib/protocol/client';
import type { HistoryGap } from './timeline';

/** Messages drawn after a far jump's message, before the gap: enough to read on from it. */
export const GAP_CONTEXT = 30;
/** A gap of fewer messages than this is drawn after all: not worth a line of its own. */
export const GAP_MIN = 200;
/** Messages the gap draws each frame once asked (`reveal`). */
export const GAP_CHUNK = 100;

/** What it reads of the page, as it changes. */
export interface HistoryGapsHost {
	/** The open pane: a room, or a thread. */
	readonly pane: RoomSnapshot | undefined;
	room(id: string): RoomSnapshot | undefined;
	/** Runs `work`, keeping the reader's place as what it changes lands (`TimelineViewport.holdPlace`). */
	holdPlace<T>(work: () => Promise<T>): Promise<T>;
}

export class HistoryGaps {
	#gap = $state.raw<(HistoryGap & { pane: string }) | undefined>();
	#host: HistoryGapsHost;

	constructor(host: HistoryGapsHost) {
		this.#host = host;
	}

	/** The gap in pane `paneId`, if it has one, for `collapseGap`. */
	in(paneId: string | undefined): HistoryGap | undefined {
		const gap = this.#gap;
		return gap && gap.pane === paneId ? gap : undefined;
	}

	/**
	 * Runs `work`, which loads older history into the open pane back to message `id`, keeping the reader's place as it
	 * lands, and draws none of it meanwhile: what loads goes behind a gap below what was shown. Found, the gap narrows
	 * to what lies between the message (and a little after it) and what was shown. Not found, what loaded is drawn.
	 */
	readonly loadFar = async <T>(id: string, work: () => Promise<T>): Promise<T> => {
		const pane = this.#host.pane;
		const above = pane?.timeline.order[0];
		if (pane && above !== undefined && !pane.timeline.events[id] && !this.#gap) this.#gap = { pane: pane.id, above };
		try {
			return await this.#host.holdPlace(work);
		} finally {
			if (pane) this.#settle(pane.id, id);
		}
	};

	/**
	 * Load history gap: draws what the gap held, a chunk a frame from its top, keeping the reader's place. Stops once
	 * its pane isn't open: the rest stays behind the gap there.
	 */
	readonly reveal = (): void => {
		const step = () => {
			const gap = this.#gap;
			if (!gap || this.#host.pane?.id !== gap.pane) return;
			const order = this.#host.room(gap.pane)?.timeline.order ?? [];
			const next = (gap.below === undefined ? -1 : order.indexOf(gap.below)) + GAP_CHUNK;
			const end = order.indexOf(gap.above);
			void this.#host.holdPlace(async () => {
				this.#gap = end < 0 || next >= end - 1 ? undefined : { ...gap, below: order[next] };
			}).then(() => {
				if (this.#gap) requestAnimationFrame(step);
			});
		};
		step();
	};

	#settle(pane: string, id: string): void {
		const gap = this.#gap;
		if (!gap || gap.pane !== pane || gap.below !== undefined) return;
		const order = this.#host.room(pane)?.timeline.order ?? [];
		const at = order.indexOf(id);
		const end = order.indexOf(gap.above);
		if (at < 0 || end < 0) return this.reveal();
		const below = at + GAP_CONTEXT;
		this.#gap = end - below < GAP_MIN ? undefined : { ...gap, below: order[below] };
	}
}
