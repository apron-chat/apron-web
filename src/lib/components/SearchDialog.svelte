<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import FilterSuggestions from './FilterSuggestions.svelte';
	import SearchPanel from '$lib/design/components/SearchPanel.svelte';
	import type { SearchMode, SearchResult } from '$lib/design/components/types';
	import { times } from '$lib/design/components/util';
	import type { HistoryKeeper } from '$lib/history/history-keeper';
	import type { Backfill } from '$lib/ui/backfill.svelte';
	import type { ChatClient, RoomListing, RoomSnapshot } from '$lib/protocol/client';
	import { isSystemId, type MessageRecord } from '$lib/protocol/types';
	import { directory } from '$lib/ui/directory.svelte';
	import { MessageSearch } from '$lib/ui/message-search.svelte';
	import { plainTextOf, senderName } from '$lib/ui/messages';
	import { FilterField } from '$lib/ui/filter-field.svelte';
	import type { RoomSuggestion } from '$lib/ui/room-autocomplete';
	import { RoomFinder } from '$lib/ui/room-finder.svelte';
	import { searchKey } from '$lib/ui/search-keys';
	import { parseQuery, snippet } from '$lib/ui/search';
	import { dayLabelOf } from '$lib/ui/time';

	/**
	 * Search Local History, in two modes, which keep what's typed between them: rooms and threads by name
	 * (`RoomFinder`), and messages (`MessageSearch`). This is the field's side of both: the mode, its `user:` and
	 * `room:` suggestions, its keys, and what a pick opens.
	 */
	interface Props {
		client: ChatClient;
		/** Which it opens on. */
		mode: 'rooms' | 'messages';
		/** What keeps history on this device, while it keeps this session's; none against an in-memory server. */
		keeper?: HistoryKeeper;
		/** Loads older history from the server for Load More from Server, with its progress and Cancel. */
		backfill: Backfill;
		/** Not connected: what's here is searched, and Load More from Server waits for the connection. */
		offline?: boolean;
		/** Not connected because the browser has no network: what waits says so, rather than that it waits to reconnect. */
		noNetwork?: boolean;
		/** The rooms shown: joined, or open without joining. */
		rooms: RoomSnapshot[];
		/** The rooms listed to join (`room_list` `not_joined`, §4.2.1), and each room's threads listed to join. */
		listed?: RoomListing[];
		threadsListed?: Record<string, RoomListing[]>;
		/** What's new in each room, by `room_id`, as the rooms list counts it. */
		unread?: Record<string, number>;
		mentions?: Record<string, number>;
		/** The server lists rooms (capability `rooms`): a room's threads you haven't joined are listed once `room:` names it. */
		canList?: boolean;
		/** The rooms `room:` suggests, as the composer's `#` does: those shown, and those listed to join. */
		roomSuggestions: RoomSuggestion[];
		/** What is searched, in words, under the field, for messages. */
		note?: string;
		/** What the field starts with for messages, the caret after it: such as the open room's filter, `room:#general `. */
		initial?: string;
		/** Each mode's shortcut, as the platform writes it ("⌘K", "Ctrl Alt /"); none on a touch screen. */
		keys?: { rooms: string; messages: string };
		onopen: (message: MessageRecord) => void;
		/** A room or thread picked, by its `room_id`: it opens, joined or to read. */
		onopenroom: (roomId: string) => void;
		/** How far back history is kept, beside the title ("30 Days"), and pressing it: Preferences, at History. */
		kept?: string;
		onhistory?: () => void;
		onclose: () => void;
	}
	let { client, mode: opening, keeper, backfill, offline = false, noNetwork = false, rooms, listed = [], threadsListed = {}, unread = {}, mentions = {}, canList = false, roomSuggestions, note, initial = '', keys, onopen, onopenroom, kept, onhistory, onclose }: Props = $props();

	let open = $state(true);
	let mode = $state(untrack(() => opening));
	let query = $state(untrack(() => (opening === 'messages' ? initial : '')));
	let panel = $state<SearchPanel | undefined>();
	let caret = $state(untrack(() => query.length));

	// What it starts with stays: the caret goes after it, ready for words.
	onMount(() => void panel?.place(query.length));

	/** What is typed, read: its words, and its `user:` and `room:` filters. */
	let parsed = $derived(parseQuery(query));
	/** The users met, as they change while it is open. */
	let users = $state.raw(untrack(() => client.snapshot().users));
	onMount(() => client.subscribe((snapshot) => (users = snapshot.users)));

	const messages = new MessageSearch({
		get client() { return client; },
		get keeper() { return keeper; },
		get backfill() { return backfill; },
		get offline() { return offline; },
		get noNetwork() { return noNetwork; },
		get rooms() { return rooms; },
		get query() { return parsed; },
		get active() { return mode === 'messages'; }
	});
	const finder = new RoomFinder({
		get client() { return client; },
		get rooms() { return rooms; },
		get listed() { return listed; },
		get threadsListed() { return threadsListed; },
		get unread() { return unread; },
		get mentions() { return mentions; },
		get you() { return directory.you; },
		get query() { return parsed; },
		get active() { return mode === 'rooms'; },
		get canList() { return canList; }
	});

	/** How `aria-keyshortcuts` names the platform's modifier. */
	const modifier = $derived(keys?.rooms.startsWith('⌘') ? 'Meta' : 'Control');
	const modes = $derived<SearchMode[]>([
		{ id: 'rooms', label: 'Rooms and threads', ...(keys ? { keys: keys.rooms, shortcut: `${modifier}+K` } : {}) },
		{ id: 'messages', label: 'Messages', ...(keys ? { keys: keys.messages, shortcut: `${modifier}+Alt+/` } : {}) }
	]);

	/**
	 * Ctrl/⌘K and Ctrl+Alt+/ (⌘⌥/) switch to rooms and to messages, wherever the keyboard is in the dialog: the page's
	 * own shortcuts stand aside while a dialog is open. `/` alone is typed, and Ctrl/⌘F is the browser's find.
	 */
	function switchKey(event: KeyboardEvent): void {
		if (event.defaultPrevented) return;
		const to = searchKey(event, false);
		if (!to) return;
		event.preventDefault();
		mode = to;
	}

	// --- The field's filters: `user:` and `room:` suggestions, and → and Backspace to a room's threads and back ---

	const pickerId = $props.id();
	const filters = new FilterField({
		get query() { return query; },
		set query(value) { query = value; },
		get caret() { return caret; },
		get rooms() { return mode === 'rooms'; },
		// Everyone met, but the system identities, as the composer's `@` lists them.
		people: () => Object.values(users).filter((user) => !isSystemId(user.user_id)).map((user) => ({ id: user.user_id, name: user.name, avatar: directory.avatar(user) })),
		get roomSuggestions() { return roomSuggestions; },
		get byId() { return finder.byId; },
		place: (at) => void panel?.place(at)
	});

	// --- Results ---

	/** Where a message is: its room's title, or a thread's with its room's after it. */
	function placeOf(roomId: string): string {
		const room = rooms.find((candidate) => candidate.id === roomId);
		if (!room) return roomId;
		const parent = room.parentRoomId === undefined ? undefined : rooms.find((candidate) => candidate.id === room.parentRoomId);
		return parent ? `${room.title} · ${parent.title}` : room.title;
	}

	let messageResults = $derived.by((): SearchResult[] => {
		const text = parsed.text;
		return messages.found.map((message) => {
			const at = times(Number(message.message_id));
			const day = dayLabelOf(message.message_id);
			return {
				id: message.message_id,
				room: placeOf(message.room_id),
				who: senderName(message),
				...(day ? { when: `${day} ${at.short ?? ''}`.trim() } : {}),
				...(at.exact ? { exact: at.exact } : {}),
				parts: snippet(plainTextOf(message), text)
			};
		});
	});

	function pick(id: string): void {
		if (mode === 'rooms') {
			onopenroom(id);
			return;
		}
		const message = messages.found.find((candidate) => candidate.message_id === id);
		if (message) onopen(message);
	}
</script>

<svelte:window onkeydown={switchKey} />

<SearchPanel
	bind:this={panel} bind:open bind:query bind:caret bind:mode {modes} kind={mode}
	onfieldkey={(event, active) => filters.key(event, active)} suggesting={filters.shown(pickerId)}
	results={mode === 'rooms' ? finder.results : messageResults} searching={mode === 'messages' && messages.searching}
	more={mode === 'rooms' ? (finder.found?.total ?? 0) > finder.results.length : messages.more}
	note={mode === 'rooms' ? undefined : note}
	placeholder={mode === 'rooms' ? 'A room or thread, room:#name for its threads' : 'Words, user:@name, room:#name'}
	foot={mode === 'rooms' ? finder.foot : messages.foot}
	{kept} {onhistory} onpick={pick} {onclose} listTestid="search-results"
>
	{#snippet suggestions()}<FilterSuggestions field={filters} id={pickerId} testid="search-suggestions" />{/snippet}
</SearchPanel>
