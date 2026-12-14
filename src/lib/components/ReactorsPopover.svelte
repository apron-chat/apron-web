<script lang="ts">
	import { directory } from '$lib/ui/directory.svelte';
	import { placePicker } from '$lib/ui/emoji';
	import { reactorsList } from '$lib/ui/reactors.svelte';
	import { anchored } from '$lib/ui/anchored.svelte';
	import ReactorsPopover from '$lib/design/components/ReactorsPopover.svelte';
	import type { Reactor } from '$lib/design/components/types';
	import Avatar from '$lib/design/components/Avatar.svelte';
	import { hueOf } from '$lib/ui/messages';

	/**
	 * Who reacted with an emoji, for the chip long-pressed or right-clicked:
	 * the design system's ReactorsPopover, each person's avatar, name and
	 * `@user_id` from the directory, you first. Fixed to the viewport so the
	 * timeline never clips it: a popover beside the chip on wide screens, a
	 * bottom sheet on narrow ones.
	 */

	const WIDTH = 260;

	let box = $state<HTMLDivElement | undefined>();
	let measured = $state(0);

	let request = $derived(reactorsList.current);
	let reactors = $derived(request?.reactors() ?? []);
	const popover = anchored(reactorsList, () => box, (anchor) =>
		placePicker(anchor.getBoundingClientRect(), { width: innerWidth, height: innerHeight }, { width: WIDTH, height: measured || 120, rtl: getComputedStyle(anchor).direction === 'rtl' })
	);
	let placement = $derived(popover.placement);
	/** Each by the name they show as, with `@user_id` under it only where another user shares the name. */
	let rows = $derived(
		reactors.map((user): Reactor => {
			const id = directory.person(user)?.user_id ?? user.user_id;
			const name = directory.name(user);
			const origin = directory.remoteHost(user);
			return { user_id: id, name, avatar: directory.avatar(user), you: directory.isMe(id), handle: directory.sharesName(user), ...(origin ? { origin } : {}) };
		})
	);

	let hint = $derived(request?.hint());
	// The last reaction taken back leaves nobody to list, and its chip goes with it; a suggested one stays, with its hint.
	$effect(() => {
		if (request && reactors.length === 0 && !(hint && request.shown())) reactorsList.close();
	});
</script>

{#if request && placement}
	<ReactorsPopover
		mode={placement.mode}
		top={placement.mode === 'popover' ? placement.top : undefined}
		left={placement.mode === 'popover' ? placement.left : undefined}
		width={placement.mode === 'popover' ? WIDTH : undefined}
		emoji={request.shown_as?.() ?? request.emoji}
		reactors={rows}
		{hint}
		testid="reactors"
		rowTestid="reactor"
		bind:element={box}
		bind:offsetHeight={measured}
		onkeydown={popover.keydown}
		onfocusout={popover.focusout}
	>
		{#snippet avatar(reactor)}<Avatar name={reactor.name ?? reactor.user_id} hue={hueOf(reactor.user_id)} src={reactor.avatar} remote={reactor.origin} />{/snippet}
	</ReactorsPopover>
{/if}
