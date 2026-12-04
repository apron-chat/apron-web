/**
 * Messages the page asks for by ID that it hasn't loaded, read from the history this device keeps
 * (`HistoryKeeper.keptMessages`): the quoted message of a reply from before what its room has loaded, which
 * would otherwise read as unavailable until reading back reached it. Each is looked for once per account, the
 * IDs asked for together read in one go; what the page loads itself comes first, since it is newer.
 */
import type { HistoryKeeper } from '$lib/history/history-keeper';
import type { MessageRecord } from '$lib/protocol/types';

/** What it reads of the page, as it changes. */
export interface KeptMessagesHost {
	/** The keeper of this session's history, while it keeps one: none for a guest, or with keeping off. */
	readonly keeper: Pick<HistoryKeeper, 'keptMessages'> | undefined;
	readonly server: string | undefined;
	/** The signed-in account: whose history is read. */
	readonly you: string | undefined;
}

export class KeptMessages {
	/**
	 * By `message_id`: the kept record, or null where none is kept. Absent: not looked for yet, or being looked for.
	 * Replaced whole as each read lands, so what reads it updates (a plain map: `svelte/reactivity`'s SvelteMap would
	 * load with the app). Only rows whose quote isn't loaded read it.
	 */
	#found = $state.raw(new Map<string, MessageRecord | null>());
	/** Asked for since the last read began, for the next one. */
	#wanted = new Set<string>();
	/** Being looked for. */
	readonly #looking = new Set<string>();
	/** Whose history `#found` is from: `server` and `you`. */
	#scope = '';

	constructor(private readonly host: KeptMessagesHost) {}

	/**
	 * The kept record of `id`; undefined while it is being looked for (`looking` says so), null where none is kept or
	 * nothing is. Asking for one not looked for yet starts looking, after the caller is done: safe to ask while drawing.
	 */
	get(id: string): MessageRecord | null | undefined {
		const { keeper, server, you } = this.host;
		if (!keeper || server === undefined || you === undefined) {
			// Nothing kept now (keeping turned off, signed out): what was found may be gone with it. Looked for afresh
			// once something is (`#read` starts over for another scope).
			this.#scope = '';
			return null;
		}
		const scope = `${server}\n${you}`;
		// Read first, whoever's it is, so a caller that tracks what it reads hears when it lands.
		const found = this.#found.get(id);
		if (found !== undefined && scope === this.#scope) return found;
		return this.#want(id, scope);
	}

	#want(id: string, scope: string): undefined {
		if (this.#looking.has(id) && scope === this.#scope) return undefined;
		const first = !this.#wanted.size;
		this.#wanted.add(id);
		// Read once the drawing that asked is done: it may ask for many, and it mustn't change state as it draws.
		if (first) queueMicrotask(() => void this.#read());
		return undefined;
	}

	async #read(): Promise<void> {
		const { keeper, server, you } = this.host;
		const ids = [...this.#wanted];
		this.#wanted = new Set();
		if (!keeper || server === undefined || you === undefined || !ids.length) return;
		const scope = `${server}\n${you}`;
		if (scope !== this.#scope) {
			this.#scope = scope;
			this.#looking.clear();
			this.#found = new Map();
		}
		const todo = ids.filter((id) => !this.#looking.has(id) && !this.#found.has(id));
		if (!todo.length) return;
		for (const id of todo) this.#looking.add(id);
		const found = await keeper.keptMessages(server, you, todo);
		// Another account's meanwhile: what was read is not theirs.
		if (scope !== this.#scope) return;
		const next = new Map(this.#found);
		for (const id of todo) {
			this.#looking.delete(id);
			next.set(id, found.get(id) ?? null);
		}
		this.#found = next;
	}

	/** Looks for `id` again when next asked: kept since it was looked for (a backfill brought it). */
	recheck(id: string): void {
		if (!this.#found.has(id)) return;
		const next = new Map(this.#found);
		next.delete(id);
		this.#found = next;
	}

	/** Whether `id` is being looked for: asked for (`get`) and not found or missed yet. */
	looking(id: string): boolean {
		const { keeper, server, you } = this.host;
		if (!keeper || server === undefined || you === undefined) return false;
		return !this.#found.has(id) || `${server}\n${you}` !== this.#scope;
	}
}
