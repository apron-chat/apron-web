<script lang="ts">
	import Button from '$lib/design/components/Button.svelte';

	/**
	 * Stands in for the composer while you only read (`ext:permissions` with
	 * `write: false`): says why, and offers a guest Sign in where there is a
	 * way in this browser can use. Rooms can still be listed and read, without joining.
	 */
	interface Props {
		/** You read as a guest: signing in may let you post. */
		guest?: boolean;
		/** The server offers a way to sign in that this browser can use (signInScheme). Signed out, Sign in shows regardless. */
		canSignIn?: boolean;
		/** Reading an archive (`ext:archive`): what it is, said in place of the guest's line, with no sign-in to offer. */
		archive?: string;
		/**
		 * Signed out: the server denied the connection (§1.1), the session waits for a sign-in, or the connection found
		 * no way to sign in by itself, and nothing signs you in until you act. Said in place of the rest, with the
		 * connection banner's Sign in.
		 */
		signedOut?: boolean;
		onsignin: () => void;
	}
	let { guest = false, canSignIn = false, archive, signedOut = false, onsignin }: Props = $props();
</script>

<div class="ap-composer ap-composer-readonly" role="note">
	<p class="ap-composer-readonly-text">
		{#if signedOut}
			You’re signed out, so nothing can be sent here. Sign in to go on.
		{:else if archive}
			{archive}
		{:else if guest}
			You’re reading as a guest. Sign in to post.
		{:else}
			You can read here, but this server doesn’t let you post, react, or join rooms.
		{/if}
	</p>
	{#if signedOut || (guest && canSignIn && !archive)}
		<Button variant="primary" size="sm" onclick={onsignin} label="Sign in" />
	{/if}
</div>
