<script module lang="ts">
	import Check from '@lucide/svelte/icons/check';
	import Copy from '@lucide/svelte/icons/copy';
	import Link from '@lucide/svelte/icons/link';
	import MessageSquarePlus from '@lucide/svelte/icons/message-square-plus';
	import Pencil from '@lucide/svelte/icons/pencil';
	import Reply from '@lucide/svelte/icons/reply';
	import SmilePlus from '@lucide/svelte/icons/smile-plus';
	import SquareCheckBig from '@lucide/svelte/icons/square-check-big';
	import Trash from '@lucide/svelte/icons/trash';
	import Unlink from '@lucide/svelte/icons/unlink';

	/**
	 * Icons handed around as values (a snippet each): the message toolbar's actions, which `MessageAction` carries as
	 * its `icon`, and the check its Copy turns to. Each is lucide's icon by its name, drawn as static markup at build
	 * time as every component's are (`lucideInline`), so a toolbar built as the pointer crosses each row only clones
	 * them. Each is an `.ap-icon`: its stroke from apron.css, its size `--ap-icon-size` (16px unless where it sits
	 * says so, as `--ap-icon-stroke` says its stroke), and hidden from assistive tech: what holds it names it.
	 *
	 * An icon drawn where it's written needs none of this: write lucide's tag there (`<Pencil size={15} />`).
	 */
	export { check, copy, link, messageSquarePlus, pencil, reply, smilePlus, squareCheckBig, trash, unlink };
</script>

{#snippet check()}<Check class="ap-icon" />{/snippet}
{#snippet copy()}<Copy class="ap-icon" />{/snippet}
{#snippet link()}<Link class="ap-icon" />{/snippet}
{#snippet messageSquarePlus()}<MessageSquarePlus class="ap-icon" />{/snippet}
{#snippet pencil()}<Pencil class="ap-icon" />{/snippet}
{#snippet reply()}<Reply class="ap-icon" />{/snippet}
{#snippet smilePlus()}<SmilePlus class="ap-icon" />{/snippet}
{#snippet squareCheckBig()}<SquareCheckBig class="ap-icon" />{/snippet}
{#snippet trash()}<Trash class="ap-icon" />{/snippet}
{#snippet unlink()}<Unlink class="ap-icon" />{/snippet}
