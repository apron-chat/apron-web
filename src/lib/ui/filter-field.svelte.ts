/**
 * A search field's filters as they are typed, in Search Local History (`SearchDialog`) and the room picker
 * (`RoomPickerDialog`): suggestions for the `user:` or `room:` value at the caret, as the composer suggests a mention
 * (`FilterSuggestions` draws them), and, finding rooms, the keys that go to a room's threads and back. → at the end of
 * the field on a room searches its threads (`room:#id `); Backspace there takes that away again.
 */
import type { MentionPerson } from '$lib/protocol/markdown';
import { searchRooms, type RoomSuggestion } from './room-autocomplete';
import type { KnownRoom } from './room-search';
import { filterAtCaret, searchPeople, withFilterValue } from './search';

/** What the field's filters read, as it changes. */
export interface FilterFieldHost {
	/** What's typed: set as a suggestion is taken, or as the keys go to a room's threads and back. */
	query: string;
	/** Where the caret is in it. */
	readonly caret: number;
	/** Rooms and threads are found: `room:` suggests only rooms (a thread has no threads), `user:` nothing, and → and Backspace scope. */
	readonly rooms: boolean;
	/** The people `user:` suggests, read only while a `user:` value is typed. None: it suggests no one. */
	readonly people?: () => readonly MentionPerson[];
	/** The rooms `room:` suggests, as the composer's `#` does: those shown, and those listed to join. */
	readonly roomSuggestions: readonly RoomSuggestion[];
	/** The rooms and threads found by `room_id` (`RoomFinder.byId`), for which are threads. */
	readonly byId: ReadonlyMap<string, KnownRoom>;
	/** Puts the caret at `at` in the field (`SearchPanel.place`). */
	place(at: number): void;
}

export class FilterField {
	/** The `user:` or `room:` value the caret is in; rooms are found by `room:` alone. */
	readonly at: ReturnType<typeof filterAtCaret>;
	readonly peopleFound: MentionPerson[];
	readonly roomsFound: RoomSuggestion[];
	/** Suggestions show: something matches what's typed, and Escape hasn't put them away. */
	readonly suggesting: boolean;
	/** The suggestion the keyboard is on. */
	picking = $state(0);
	/** The query as it was when Escape put the suggestions away: they come back once it changes. */
	private dismissed = $state<string | undefined>();
	private readonly host: FilterFieldHost;

	/** Made as the dialog's component starts: the keyboard goes back to the first suggestion as what's typed of the value changes. */
	constructor(host: FilterFieldHost) {
		this.host = host;
		this.at = $derived.by(() => {
			const value = filterAtCaret(host.query, host.caret);
			return value?.kind === 'users' && (host.rooms || !host.people) ? undefined : value;
		});
		this.peopleFound = $derived(this.at?.kind === 'users' && host.people ? searchPeople(host.people(), this.at.typed) : []);
		this.roomsFound = $derived(this.at?.kind === 'rooms' ? searchRooms(host.rooms ? host.roomSuggestions.filter((room) => host.byId.get(room.id)?.parentRoomId === undefined) : [...host.roomSuggestions], this.at.typed) : []);
		this.suggesting = $derived(this.at !== undefined && this.suggested > 0 && this.dismissed !== host.query);
		$effect(() => {
			void this.at?.start;
			void this.at?.typed;
			this.picking = 0;
		});
	}

	/** SearchPanel's `suggesting` while they show: their list, by its ID `list`, and the option the keyboard is on. */
	shown(list: string): { list: string; option: string } | undefined {
		return this.suggesting ? { list, option: `${list}-${this.picking}` } : undefined;
	}

	/** How many suggestions there are. */
	get suggested(): number {
		return this.at?.kind === 'users' ? this.peopleFound.length : this.roomsFound.length;
	}

	/**
	 * A key in the field (SearchPanel's `onfieldkey`), with the result the keyboard is on: true when it was taken. While
	 * suggestions show: ↑ ↓ move, Enter or Tab takes one, Escape puts them away. Finding rooms, → at the end of the field
	 * on a room searches its threads, and Backspace there, with only that typed, takes it away again.
	 */
	key(event: KeyboardEvent, active: string | undefined): boolean {
		const host = this.host;
		if (this.suggesting) {
			if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
				this.picking = event.key === 'ArrowDown' ? Math.min(this.picking + 1, this.suggested - 1) : Math.max(this.picking - 1, 0);
			} else if (event.key === 'Enter' || event.key === 'Tab') {
				this.take(this.picking);
			} else if (event.key === 'Escape') {
				this.dismissed = host.query;
			} else {
				return false;
			}
			event.preventDefault();
			return true;
		}
		if (!host.rooms || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return false;
		const field = event.target as HTMLInputElement;
		const atEnd = field.selectionStart === host.query.length && field.selectionEnd === host.query.length;
		if (event.key === 'ArrowRight' && atEnd && active !== undefined) {
			const room = host.byId.get(active);
			if (!room || room.parentRoomId !== undefined) return false;
			event.preventDefault();
			this.scope(room.id);
			return true;
		}
		if (event.key === 'Backspace' && atEnd && /^room:(?:#?\S+|"[^"]*") $/i.test(host.query)) {
			event.preventDefault();
			host.query = '';
			host.place(0);
			return true;
		}
		return false;
	}

	/** Searches `roomId`'s threads: the field reads `room:#id `, the caret after it, ready for words. */
	scope(roomId: string): void {
		this.host.query = scopeQuery(roomId);
		this.host.place(this.host.query.length);
	}

	/** Puts the suggestion at `index` in as the filter's value: `@user_id` or `#room_id`. */
	take(index: number): void {
		const at = this.at;
		const id = at?.kind === 'users' ? this.peopleFound[index]?.id : this.roomsFound[index]?.id;
		if (!at || id === undefined) return;
		const next = withFilterValue(this.host.query, at, `${at.kind === 'users' ? '@' : '#'}${id}`);
		this.host.query = next.query;
		this.host.place(next.caret);
	}
}

/** What the field reads to search `roomId`'s threads, ready for words after it. */
export function scopeQuery(roomId: string): string {
	return `room:#${roomId} `;
}
