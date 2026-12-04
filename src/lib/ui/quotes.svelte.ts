/**
 * A reply's quoted message, wherever it is: loaded here, kept on this device from before what its room has loaded
 * (`HistoryKeeper.keptMessages`), or further back on the server, where following the quote loads back to it
 * (`Backfill`). What the quote says meanwhile (`state`): being looked for, not loaded yet and findable, or
 * unavailable once what is loaded reaches back past where it would be. A quote a page or so back loads by itself.
 *
 * What it remembers (what each device lookup found, what loading found absent, what loaded by itself) is per server and
 * account: another's never answers for it.
 */
import type { HistoryKeeper } from '$lib/history/history-keeper';
import type { RoomSnapshot } from '$lib/protocol/client';
import type { MessageRecord } from '$lib/protocol/types';
import { BACKFILL_PAGE, estimateBack, reachesBefore, type Backfill, type BackfillAsk, type BackfillEnd } from './backfill.svelte';

/** A quote not found here: being looked for, findable by loading back, or (undefined) unavailable. */
export type QuoteState = 'loading' | 'findable' | undefined;

/** What it reads of the page, as it changes. */
export interface QuotesHost {
	readonly server: string | undefined;
	/** The signed-in account: whose kept history is read. */
	readonly you: string | undefined;
	/** The keeper of this session's history, while it keeps one: none for a guest, or with keeping off. */
	readonly keeper: Pick<HistoryKeeper, 'keptMessages'> | undefined;
	readonly backfill: Pick<Backfill, 'loading' | 'busy'>;
	room(id: string): RoomSnapshot | undefined;
	/** A message loaded here, in any room: newer than anything kept, so it comes first. */
	loaded(id: string): MessageRecord | undefined;
	/**
	 * Loads back to a message (`Backfill.run`), keeping the reader's place in the open pane as what it loads lands, and
	 * leaving undrawn what lies between (the page's history gap): the page's one way to, as for a link.
	 */
	loadBack(ask: BackfillAsk): Promise<BackfillEnd>;
}

export class Quotes {
	readonly #host: QuotesHost;
	/**
	 * What each device lookup found, by keeping, scope and `message_id` (`#keptKey`): the kept record, or null where none is kept.
	 * Absent: not looked for yet, or being looked for. Replaced whole as each read lands, so what reads it updates (a
	 * plain map: `svelte/reactivity`'s SvelteMap would load with the app). Only rows whose quote isn't loaded read it.
	 */
	#found = $state.raw(new Map<string, MessageRecord | null>());
	/** Loaded back to where they would be and not there: unavailable. Keyed as `#found`. */
	#absent = $state.raw(new Set<string>());
	/** Asked for since the last device read began, for the next one; and being read. */
	#wanted = new Set<string>();
	readonly #reading = new Set<string>();
	/** Loaded by themselves, being a page or so back: each once. Keyed as `#absent`. */
	readonly #auto = new Set<string>();
	/**
	 * Moves on each time keeping comes back (turned off, or signed out, and on again), so nothing found before is
	 * handed out from a history that may have been deleted meanwhile (`#keptKey`). Not state: it changes as rows draw.
	 */
	#epoch = 0;
	#keeping = false;

	constructor(host: QuotesHost) {
		this.#host = host;
	}

	/** What it remembers of `id`, per server and account. */
	#key(id: string): string {
		return `${this.#host.server ?? ''}\n${this.#host.you ?? ''}\n${id}`;
	}

	/** What a device lookup found of `id` is kept under, while one may be made: per keeping, server and account. */
	#keptKey(id: string): string | undefined {
		const { keeper, server, you } = this.#host;
		if (!keeper || server === undefined || you === undefined) {
			this.#keeping = false;
			return undefined;
		}
		if (!this.#keeping) {
			this.#keeping = true;
			this.#epoch++;
		}
		return `${this.#epoch}\n${this.#key(id)}`;
	}

	/**
	 * The quoted message `id`: loaded here, else as this device keeps it. Not found yet, it is looked for on the device,
	 * after the caller is done (safe to ask while drawing, and all asked for at once are read in one go).
	 */
	resolve(id: string): MessageRecord | undefined {
		const loaded = this.#host.loaded(id);
		if (loaded) return loaded;
		const key = this.#keptKey(id);
		if (key === undefined) return undefined;
		const found = this.#found.get(key);
		if (found !== undefined) return found ?? undefined;
		if (!this.#reading.has(key)) {
			if (!this.#wanted.size) queueMicrotask(() => void this.#read());
			this.#wanted.add(key);
		}
		return undefined;
	}

	/** Whether `id` is being looked for on this device: the composer's reply bar says Loading… meanwhile. */
	lookingUp(id: string): boolean {
		const key = this.#keptKey(id);
		return key !== undefined && !this.#found.has(key);
	}

	/**
	 * What the quote of `id` in `reply` says while `resolve` doesn't find it: `loading` while it is looked for (on this
	 * device, or loading back) or its room isn't loaded yet; `findable` while loading back may find it (`rooms`);
	 * undefined, unavailable, once that is loaded back past where it would be. One a page or so back loads by itself,
	 * without the job bar, after this is drawn.
	 */
	state(reply: MessageRecord, id: string): QuoteState {
		if (this.lookingUp(id) || this.#host.backfill.loading(id)) return 'loading';
		const room = this.#host.room(reply.room_id);
		if (room && !room.loaded && !room.recoveryError) return 'loading';
		const key = this.#key(id);
		if (this.#absent.has(key)) return undefined;
		const rooms = this.rooms(reply.room_id, id);
		if (!rooms.length) return undefined;
		const near = estimateBack(this.#host.room(rooms[0]), id);
		if (near !== undefined && near <= BACKFILL_PAGE && !this.#auto.has(key) && !this.#host.backfill.busy) {
			this.#auto.add(key);
			queueMicrotask(() => void this.find(reply, id, { quiet: true }));
		}
		return 'findable';
	}

	/**
	 * Where loading back may find message `id`, quoted by a reply in `roomId`: that room, then the room a thread is in
	 * (a thread's first reply quotes the message it was started from), each while its history reaches back past what
	 * it has loaded to before the message (a `message_id` is the `log_id` it was created at, §2).
	 */
	rooms(roomId: string, id: string): string[] {
		const parent = this.#host.room(roomId)?.parentRoomId;
		return (parent === undefined ? [roomId] : [roomId, parent]).filter((each) => {
			const room = this.#host.room(each);
			return Boolean(room?.loaded && reachesBefore(room, id));
		});
	}

	/**
	 * Loads back to the quoted message `id` in the rooms it may be in (`rooms`), under the job bar, keeping the
	 * reader's place in the pane, and into it (`show`) to go to: whether it was found. Loaded back to where it would be
	 * and not there, the quote says it's unavailable from then on. Stopped once `still` doesn't hold (the reader went
	 * elsewhere). `quiet`: only found, without the bar, into what this device keeps where it keeps it.
	 */
	async find(reply: MessageRecord, id: string, options: { still?: () => boolean; quiet?: boolean } = {}): Promise<boolean> {
		const key = this.#key(id);
		const rooms = this.rooms(reply.room_id, id);
		const ended = await this.#host.loadBack({ rooms, message: id, show: !options.quiet, ...(options.still ? { still: options.still } : {}), ...(options.quiet ? { quiet: true } : {}) });
		if (ended.end === 'absent') this.#absent = new Set([...this.#absent, key]);
		if (ended.end !== 'found') return false;
		// Kept since it was looked for on this device: what loading found it as, else looked for there again.
		const kept = this.#keptKey(id);
		if (kept !== undefined && (ended.record || this.#found.has(kept))) {
			const next = new Map(this.#found);
			if (ended.record) next.set(kept, ended.record);
			else next.delete(kept);
			this.#found = next;
		}
		return true;
	}

	/** Reads what was asked for from this device, in one go. */
	async #read(): Promise<void> {
		const keys = [...this.#wanted];
		this.#wanted = new Set();
		const { keeper, server, you } = this.#host;
		if (!keeper || server === undefined || you === undefined) return;
		const prefix = `${this.#epoch}\n${server}\n${you}\n`;
		// Asked for under another account, or before keeping came back: left for it to ask again.
		const mine = keys.filter((key) => key.startsWith(prefix));
		if (!mine.length) return;
		for (const key of mine) this.#reading.add(key);
		const found = await keeper.keptMessages(server, you, mine.map((key) => key.slice(prefix.length)));
		const next = new Map(this.#found);
		for (const key of mine) {
			this.#reading.delete(key);
			next.set(key, found.get(key.slice(prefix.length)) ?? null);
		}
		this.#found = next;
	}
}
