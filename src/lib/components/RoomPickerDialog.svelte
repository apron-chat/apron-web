<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import SearchPanel from '$lib/design/components/SearchPanel.svelte';
	import type { ChatClient, RoomListing, RoomSnapshot } from '$lib/protocol/client';
	import { directory } from '$lib/ui/directory.svelte';
	import { RoomFinder } from '$lib/ui/room-finder.svelte';
	import type { KnownRoom } from '$lib/ui/room-search';
	import { parseQuery } from '$lib/ui/search';

	/**
	 * Picks a room to move something into: a thread (Move to… in its header's menu), or picked messages (Other room…
	 * in the selection bar). Search's rooms and threads, found and drawn the same way (`RoomFinder` in a SearchPanel),
	 * narrowed to the rooms `eligible` takes among those you can see now: joined, open, or listed to join.
	 */
	interface Props {
		client: ChatClient;
		/** Its title, such as "Move thread to". */
		title: string;
		/** Under the field: what it lists, such as "Rooms that aren’t private". */
		note?: string;
		placeholder: string;
		/** In the list when there is nothing it can list. */
		empty: string;
		/** The rooms shown: joined, or open without joining. */
		rooms: RoomSnapshot[];
		/** The rooms listed to join (`room_list` `not_joined`, §4.2.1), and each room's threads listed to join. */
		listed?: RoomListing[];
		threadsListed?: Record<string, RoomListing[]>;
		unread?: Record<string, number>;
		mentions?: Record<string, number>;
		/** The server lists rooms (capability `rooms`): the rooms to join are listed as it opens, and with `room:`, a room's threads. */
		canList?: boolean;
		/** Which rooms it offers. */
		eligible: (room: KnownRoom) => boolean;
		/** A room picked, by its `room_id`; it then closes. */
		onpick: (roomId: string) => void;
		onclose: () => void;
		testid?: string;
	}
	let { client, title, note, placeholder, empty, rooms, listed = [], threadsListed = {}, unread = {}, mentions = {}, canList = false, eligible, onpick, onclose, testid }: Props = $props();

	let open = $state(true);
	let query = $state('');
	let caret = $state(0);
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
		get eligible() { return eligible; },
		stored: false
	});

	// The rooms to join, as recent as the client keeps a listing: those you haven't joined can be picked too.
	onMount(() => {
		if (untrack(() => canList)) client.listRooms().catch(() => undefined);
	});
</script>

<SearchPanel
	bind:open bind:query bind:caret {title} kind="rooms" results={finder.results}
	more={(finder.found?.total ?? 0) > finder.results.length} {note} {placeholder} {empty} foot={finder.foot}
	onpick={onpick} {onclose} listTestid={testid}
/>
