<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import SearchPanel from '$lib/design/components/SearchPanel.svelte';
	import type { ChatClient, RoomListing, RoomSnapshot } from '$lib/protocol/client';
	import { directory } from '$lib/ui/directory.svelte';
	import { RoomFinder } from '$lib/ui/room-finder.svelte';
	import { messageDestination, threadDestination, type Placed } from '$lib/ui/move-targets';
	import { parseQuery } from '$lib/ui/search';

	/**
	 * Picks a room to move something into: a thread (Move to… in its header's menu), or picked messages (Other room…
	 * in the selection bar). Search's rooms and threads, found and drawn the same way (`RoomFinder` in a SearchPanel),
	 * narrowed to the rooms where what is `moving` may go (`$lib/ui/move-targets`) among those you can see now: joined,
	 * open, or listed to join. What it says is here, not in the page, so it loads with the picker.
	 */
	interface Props {
		client: ChatClient;
		/** What moves: a thread under `parent`, or messages picked in `source`. */
		moving: { kind: 'thread'; parent: string } | { kind: 'messages'; source: string };
		/** A room or thread by `room_id` as the page knows it, for which rooms are private or under one (messages only). */
		byId: (id: string) => Placed | undefined;
		/** The rooms shown: joined, or open without joining. */
		rooms: RoomSnapshot[];
		/** The rooms listed to join (`room_list` `not_joined`, §4.2.1), and each room's threads listed to join. */
		listed?: RoomListing[];
		threadsListed?: Record<string, RoomListing[]>;
		unread?: Record<string, number>;
		mentions?: Record<string, number>;
		/** The server lists rooms (capability `rooms`): the rooms to join are listed as it opens, and with `room:`, a room's threads. */
		canList?: boolean;
		/** A room picked, by its `room_id`; it then closes. */
		onpick: (roomId: string) => void;
		onclose: () => void;
		testid?: string;
	}
	let { client, moving, byId, rooms, listed = [], threadsListed = {}, unread = {}, mentions = {}, canList = false, onpick, onclose, testid }: Props = $props();

	const thread = $derived(moving.kind === 'thread');
	const eligible = $derived(moving.kind === 'thread' ? threadDestination(moving.parent) : messageDestination(moving.source, byId));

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
	bind:open bind:query bind:caret title={thread ? 'Move thread to' : 'Move messages to'} kind="rooms" results={finder.results}
	more={(finder.found?.total ?? 0) > finder.results.length} foot={finder.foot}
	note={thread ? 'Rooms that aren’t private. The thread keeps its members and replies.' : 'Rooms and threads that aren’t private.'}
	placeholder={thread ? 'A room' : 'A room or thread, room:#name for its threads'}
	empty={thread ? 'No other room to move it to.' : 'No other room or thread to move them to.'}
	onpick={onpick} {onclose} listTestid={testid}
/>
