<script lang="ts">
	import type { ReactionChip } from './types';

	/**
	 * One emoji as a small chip, as a reaction's: its picture for a custom one (`ext:emoji`), else the character;
	 * `removed` strikes it through, for one taken back.
	 */
	interface Props {
		emoji: string;
		image?: ReactionChip['image'];
		removed?: boolean;
	}
	let { emoji, image, removed = false }: Props = $props();
</script>

<span class={['ap-emojikey', removed && 'ap-emojikey-removed']} title={removed ? `Take back ${emoji}` : emoji}>{#if image}<img class="ap-cemoji" src={image.src} alt={emoji} style:aspect-ratio={image.width && image.height ? `${image.width} / ${image.height}` : '1 / 1'} />{:else}{emoji}{/if}</span>
