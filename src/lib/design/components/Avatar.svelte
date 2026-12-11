<script lang="ts">
	import Globe from '@lucide/svelte/icons/globe';
	import StatusDot from './StatusDot.svelte';
	import type { Presence, MediaSrc } from './types';
	import { initials, presence } from './util';

	/**
	 * An image where the user object carries one this client will load (§4.8.6: pass it already checked), else
	 * initials: on a tint of `hue`, such as one made from the `user_id` so people are told apart at a glance, or on the
	 * denim placeholder without one. With a `status` (§4.5), a StatusDot sits on its corner; it is decorative, with
	 * `statusLabel` as its tooltip, so whoever shows the name says the status. `xs` is for a face inside a line of
	 * small text, such as a reply's quote or a link card's title, and is too small to carry a status. A remote user's
	 * (`remote`) carries a globe there instead: their status isn't shared between servers, so it never says.
	 */
	interface Props {
		name?: string;
		user_id?: string;
		src?: MediaSrc;
		size?: 'lg' | 'md' | 'sm' | 'xs';
		/** The initials' tint, 0–360. */
		hue?: number;
		/** The user's `status` (§4.5): a StatusDot on the bottom-right corner, cut out of the avatar. Absent shows none. */
		status?: Presence | (string & {});
		/** The dot's tooltip, instead of the status's own words ("Invisible · others see you as offline"). */
		statusLabel?: string;
		/** The host of the server a remote user comes from (`ext:remote`): a globe in place of the StatusDot, "From" it. */
		remote?: string;
	}
	let { name, user_id, src, size = 'md', hue, status, statusLabel, remote }: Props = $props();
	/** The image that didn't load (offline, say, with nothing cached): initials in its place until another comes. */
	let broken = $state<string | undefined>();
</script>

{#snippet face()}
	{#if src && src !== broken}
		<img class="ap-avatar ap-avatar-{size}" alt="" {src} onerror={() => (broken = src)} />
	{:else}
		<span class={['ap-avatar', `ap-avatar-${size}`, hue !== undefined && 'ap-avatar-hued']} style:--avatar-hue={hue} aria-hidden="true">{initials(name || user_id || '?')}</span>
	{/if}
{/snippet}

<!-- One block for the badge, whichever it is: most avatars have neither, and nearly all that have one a status. -->
{#if size !== 'xs' && (presence(status) !== undefined || remote)}
	<span class="ap-avatar-status ap-avatar-status-{size}{remote ? ' ap-avatar-remote' : ''}">{@render face()}{#if remote}<span class="ap-remote-badge" role="img" aria-label="From {remote}" title="From {remote}"><Globe aria-hidden="true" /></span>{:else}<StatusDot {status} {size} label={statusLabel} decorative />{/if}</span>
{:else}
	{@render face()}
{/if}
