<script lang="ts">
	import Button from '$lib/design/components/Button.svelte';

	/**
	 * Stands in for the composer while you only read (`ext:permissions` with
	 * `write: false`): says why, and offers a guest the sign-in that may lift
	 * it. Rooms can still be listed and read, without joining.
	 */
	interface Props {
		/** You read as a guest: signing in may let you post. */
		guest: boolean;
		/** Reading an archive (`ext:archive`): what it is, said in place of the guest's line, with no sign-in to offer. */
		archive?: string;
		onsignin: () => void;
	}
	let { guest, archive, onsignin }: Props = $props();
</script>

<div class="ap-composer ap-composer-readonly" role="note">
	<p class="ap-composer-readonly-text">
		{#if archive}
			{archive}
		{:else if guest}
			You’re reading as a guest. Sign in to post.
		{:else}
			You can read here, but this server doesn’t let you post, react, or join rooms.
		{/if}
	</p>
	{#if guest && !archive}
		<Button variant="primary" size="sm" onclick={onsignin} label="Sign in" />
	{/if}
</div>
