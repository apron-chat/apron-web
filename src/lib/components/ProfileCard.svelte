<script lang="ts">
	import { hasUnlisted, keepsBio, type ChatClient, type RoomSnapshot } from '$lib/protocol/client';
	import { renderBio } from '$lib/protocol/markdown';
	import { isSystemId } from '$lib/protocol/types';
	import { lastSeen, ownStatusLabel } from '$lib/ui/user-status';
	import { minuteNow } from '$lib/ui/clock.svelte';
	import { directory } from '$lib/ui/directory.svelte';
	import { placePicker } from '$lib/ui/emoji';
	import { profileCard } from '$lib/ui/profile-card.svelte';
	import { anchored } from '$lib/ui/anchored.svelte';
	import type { SessionView } from '$lib/ui/session.svelte';
	import ProfileCard from '$lib/design/components/ProfileCard.svelte';
	import Avatar from '$lib/design/components/Avatar.svelte';
	import { hueOf } from '$lib/ui/messages';
	import { messageThem, START_FAILED } from '$lib/ui/private-rooms';
	import { isWaiting } from '$lib/ui/members';
	import { failure, Task } from '$lib/ui/task.svelte';

	/**
	 * Who a mention, a sender or a member is: the design system's ProfileCard,
	 * filled from the directory (their avatar, name, `@user_id`, status, roles,
	 * bio, and whether they're in the open room), with what you can do about them.
	 * Fixed to the viewport so the timeline never clips it: placed beside what
	 * opened it on wide screens, a bottom sheet on narrow ones.
	 */

	interface Props {
		client: ChatClient | undefined;
		session: SessionView;
		/** The open pane's room: the thread when one is open. */
		room: RoomSnapshot | undefined;
		/** Adding members is offered here as in the member list (§4.2.2). */
		canChange: boolean;
		/** Mention is offered while the composer takes text. */
		canMention: boolean;
		/** Message is offered: signed in to an account (not a guest) that may create rooms (capability `rooms`). */
		canMessage?: boolean;
		onmention: (userId: string) => void;
		/** The server named the room Message is starting, before it opens: one you started, not one someone added you to. */
		onnamed?: (roomId: string) => void;
		/** Opens a private room: the conversation you already have with them, or the one Message just started. */
		onopenroom?: (roomId: string) => void;
	}
	let { client, session, room, canChange, canMention, canMessage = false, onmention, onnamed, onopenroom }: Props = $props();

	const WIDTH = 320;

	let box = $state<HTMLDivElement | undefined>();
	let measured = $state(0);
	/**
	 * Adding them to the room, opening a conversation with them, copying their ID: each on its own, as one doesn't
	 * wait for another, and what came of it, this card's until another opens. The note is the last one used's.
	 */
	const tasks = { add: new Task(), message: new Task(), copy: new Task() };
	let used = $state<keyof typeof tasks>();
	let note = $derived(used ? tasks[used].note : undefined);

	let request = $derived(profileCard.current);
	const popover = anchored(profileCard, () => box, (anchor) =>
		placePicker(anchor.getBoundingClientRect(), { width: innerWidth, height: innerHeight }, { width: WIDTH, height: measured || 200, rtl: getComputedStyle(anchor).direction === 'rtl' })
	);
	let placement = $derived(popover.placement);

	let person = $derived(request ? directory.person({ user_id: request.userId }) : undefined);
	/** Their `status` (§4.5), when the server sends one: on the avatar and in words. An unknown one shows its value. */
	let status = $derived(directory.status(person));
	let userId = $derived(person?.user_id ?? request?.userId ?? '');
	let name = $derived(directory.name(person));
	/** The name as the card shows it: a remote user's server after it (`ext:remote`), "Sam (chat.example)". */
	let label = $derived(directory.label(person));
	let me = $derived(directory.isMe(userId));
	/** When they were last seen (§4.5.2), while they show offline: never yours. Redone each minute, so `recently` and `15m ago` move on. */
	let seen = $derived.by(() => {
		const id = directory.seen(person);
		return id === undefined ? undefined : lastSeen(id, minuteNow());
	});
	let shares = $derived(person ? directory.sharesName(person) : false);
	let system = $derived(isSystemId(userId));
	/** `roles` (§3.3) from the kept user object, else the recorded one: badges under the name, never part of it. */
	let roles = $derived(Array.isArray(person?.roles) ? person.roles : undefined);
	/** Their bio (`ext:bio`), from a server that keeps one: its `http(s)` links linked, opening in a new tab. */
	let bio = $derived(keepsBio(session.server) ? directory.bio(person) : undefined);
	let bioHtml = $derived(bio ? renderBio(bio) : '');
	/** Membership of the open room, when its listing is known; a large room may list only its recently active members (§4.2.1). */
	let listed = $derived(request?.member || room?.members?.some((member) => directory.person(member)?.user_id === userId));
	let partial = $derived(room !== undefined && hasUnlisted(room));
	let membership = $derived.by(() => {
		if (!room) return undefined;
		if (listed) return `Member of ${room.title}`;
		if (room.members === undefined) return undefined;
		return partial ? `Not among the recently active members of ${room.title}` : `Not in ${room.title}`;
	});
	let canAdd = $derived(
		canChange && !session.snapshot.memberChangesUnsupported && Boolean(client) && Boolean(room?.joined) && room?.members !== undefined && !listed && !me && !system
	);

	/**
	 * Message: for someone else, not a system identity, on a session that may start private rooms. Not for an account
	 * waiting in a lobby, which the room couldn't take: it would be kept with only you in it.
	 */
	let canMessageThem = $derived(canMessage && Boolean(client) && Boolean(onopenroom) && !me && !system && !(person && isWaiting(person)));

	// A new card starts without the last one's note, and free: what the last one started notes nothing here.
	$effect(() => {
		void request;
		for (const task of Object.values(tasks)) task.reset();
		used = undefined;
	});

	function mention(): void {
		// Closing the card clears who it shows, so take the ID first.
		const id = userId;
		profileCard.close();
		onmention(id);
	}

	async function copy(): Promise<void> {
		const id = userId;
		used = 'copy';
		await tasks.copy.run('busy', () => navigator.clipboard.writeText(`@${id}`), {
			done: () => ({ text: `Copied @${id}`, error: false }),
			failed: () => ({ text: 'Unable to copy', error: true })
		});
	}

	/**
	 * Opens the private conversation you already have with them, else starts one (`messageUser`), and opens it. Progress
	 * and errors show in the card's note; one that started but couldn't add them is kept, and the note says so.
	 */
	async function message(): Promise<void> {
		if (!client || !onopenroom) return;
		const chat = client;
		const open = onopenroom;
		const id = userId;
		used = 'message';
		await tasks.message.run('busy', (still) => messageThem(chat, session.rooms, session.you?.user_id, id, {
			named: onnamed,
			name: (failed) => directory.name({ user_id: failed }),
			// Started at the reader's asking: it opens, wherever they are now.
			open: (roomId) => {
				if (still()) profileCard.close();
				open(roomId);
			}
		}), {
			done: (kept) => (kept ? { text: kept, error: true } : undefined),
			failed: failure(START_FAILED)
		});
	}

	async function add(): Promise<void> {
		if (!client || !room) return;
		const chat = client;
		const target = room;
		const id = userId;
		used = 'add';
		await tasks.add.run('busy', () => chat.joinRoom(target.id, id).promise, {
			done: () => ({ text: `Added to ${target.title}`, error: false }),
			failed: failure('Unable to add them')
		});
	}
</script>

{#if request && placement}
	<ProfileCard
		mode={placement.mode}
		top={placement.mode === 'popover' ? placement.top : undefined}
		left={placement.mode === 'popover' ? placement.left : undefined}
		width={placement.mode === 'popover' ? WIDTH : undefined}
		{userId}
		name={label}
		you={me}
		{status}
		statusLabel={me ? ownStatusLabel(status) : undefined}
		{seen}
		{roles}
		{bio}
		sharesName={shares}
		{membership}
		onmessage={canMessageThem ? message : undefined}
		messaging={tasks.message.busy}
		onmention={canMention && !system ? mention : undefined}
		oncopyid={copy}
		onaddtoroom={canAdd ? add : undefined}
		adding={tasks.add.busy}
		{note}
		testid="profile-card"
		statusTestid="profile-status"
		seenTestid="profile-seen"
		rolesTestid="roles"
		bioTestid="profile-bio"
		bind:element={box}
		bind:offsetHeight={measured}
		onkeydown={popover.keydown}
		onfocusout={popover.focusout}
		onclose={() => profileCard.close()}
	>
		{#snippet bioBody()}{@html bioHtml}{/snippet}
		{#snippet avatar()}<Avatar {name} hue={hueOf(userId)} src={directory.avatar(person)} size="lg" {status} statusLabel={me ? ownStatusLabel(status) : undefined} remote={directory.remoteHost(person)} />{/snippet}
	</ProfileCard>
{/if}
