<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import FilterSuggestions from './FilterSuggestions.svelte';
	import SearchPanel from '$lib/design/components/SearchPanel.svelte';
	import type { ChatClient, RoomListing, RoomSnapshot } from '$lib/protocol/client';
	import { directory } from '$lib/ui/directory.svelte';
	import { FilterField, scopeQuery } from '$lib/ui/filter-field.svelte';
	import type { RoomSuggestion } from '$lib/ui/room-autocomplete';
	import { RoomFinder } from '$lib/ui/room-finder.svelte';
	import type { RoomPick } from '$lib/ui/room-picks';
	import { parseQuery } from '$lib/ui/search';

	/**
	 * Picks a room or thread, for what `preset` is for (`$lib/ui/room-picks`): where a thread moves (Move thread to… in
	 * its header's menu), or picked messages (Move to… in the selection bar). Search's rooms and threads, found and
	 * drawn the same way (`RoomFinder` in a SearchPanel) with Search's field (`FilterField`: `room:` for a room's
	 * threads, → to them and Backspace back), narrowed to what the preset may pick among those you can see now: joined,
	 * open, or listed to join. It may start at a room's threads, with that room first.
	 */
	interface Props {
		client: ChatClient;
		/** What it's for: what it says, what it may pick, and where it starts. */
		preset: RoomPick;
		/** The rooms shown: joined, or open without joining. */
		rooms: RoomSnapshot[];
		/** The rooms listed to join (`room_list` `not_joined`, §4.2.1), and each room's threads listed to join. */
		listed?: RoomListing[];
		threadsListed?: Record<string, RoomListing[]>;
		unread?: Record<string, number>;
		mentions?: Record<string, number>;
		/** The server lists rooms (capability `rooms`): the rooms to join are listed as it opens, and with `room:`, a room's threads. */
		canList?: boolean;
		/** The rooms `room:` suggests, as the composer's `#` does: those shown, and those listed to join. */
		roomSuggestions?: RoomSuggestion[];
		/** A room picked, by its `room_id`; it then closes. */
		onpick: (roomId: string) => void;
		onclose: () => void;
		testid?: string;
	}
	let { client, preset, rooms, listed = [], threadsListed = {}, unread = {}, mentions = {}, canList = false, roomSuggestions = [], onpick, onclose, testid }: Props = $props();

	let open = $state(true);
	let panel = $state<SearchPanel | undefined>();
	let query = $state(untrack(() => (preset.scope === undefined ? '' : scopeQuery(preset.scope))));
	let caret = $state(untrack(() => query.length));
	let parsed = $derived(parseQuery(query));

	const finder = new RoomFinder({
		get client() { return client; },
		get rooms() { return rooms; },
		get listed() { return listed; },
		get threadsListed() { return threadsListed; },
		get unread() { return unread; },
		get mentions() { return mentions; },
		get you() { return directory.you; },
		get query() { return parsed; },
		active: true,
		get canList() { return canList; },
		get eligible() { return preset.eligible; },
		stored: false,
		get pinned() { return preset.pinned; }
	});

	const pickerId = $props.id();
	const filters = new FilterField({
		get query() { return query; },
		set query(value) { query = value; },
		get caret() { return caret; },
		rooms: true,
		get roomSuggestions() { return roomSuggestions; },
		get byId() { return finder.byId; },
		place: (at) => void panel?.place(at)
	});

	// What it starts with stays: the caret goes after it, ready for words. And the rooms to join, as recent as the
	// client keeps a listing: those you haven't joined can be picked too.
	onMount(() => {
		void panel?.place(query.length);
		if (untrack(() => canList)) client.listRooms().catch(() => undefined);
	});
</script>

<SearchPanel
	bind:this={panel} bind:open bind:query bind:caret title={preset.title} kind="rooms" results={finder.results}
	onfieldkey={(event, active) => preset.threads && filters.key(event, active)} suggesting={preset.threads ? filters.shown(pickerId) : undefined}
	more={(finder.found?.total ?? 0) > finder.results.length} foot={finder.foot}
	note={preset.note} placeholder={preset.placeholder} empty={preset.empty}
	{onpick} {onclose} listTestid={testid}
>
	<!-- Only a pick that finds threads names a room for them: one of rooms alone has no `room:`. -->
	{#snippet suggestions()}{#if preset.threads}<FilterSuggestions field={filters} id={pickerId} testid="room-picker-suggestions" />{/if}{/snippet}
</SearchPanel>
