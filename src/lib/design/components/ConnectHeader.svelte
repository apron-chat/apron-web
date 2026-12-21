<script lang="ts">
	import ChevronDown from '@lucide/svelte/icons/chevron-down';
	import ChevronUp from '@lucide/svelte/icons/chevron-up';
	import { tick, type Snippet } from 'svelte';
	import type { ConnectServer } from './types';
	import { initials } from './util';

	interface Props {
		/** The Server field: `bind:url`. */
		url?: string;
		/**
		 * `server.welcome` (§3.2): its Markdown, rendered and sanitized by you, shown above the Server field. Each `server` frame
		 * replaces it. It starts folded to its first three lines, as a room's description does: where it runs longer, a fade and
		 * Read all, and a click anywhere on it unfolds it; Show less folds it again.
		 */
		welcome?: Snippet;
		/** Something is under way: the Server field waits. */
		busy?: boolean;
		/** `data-testid` on the Server field. */
		urlTestid?: string;
		/** The server in the field, once it has answered: its name and avatar (§3.1), with its address. */
		server?: ConnectServer;
		/** Its `description` (§3.1): its Markdown, rendered and sanitized by you, under its name. */
		description?: Snippet;
		/** `data-testid` on the server's row. */
		serverTestid?: string;
		/**
		 * Goes back to choosing the server: shown as Change beside the server, which then stands in for the Server
		 * field. Without it, the field shows under the server.
		 */
		onchange?: () => void;
		/** Where a link leads on the server in the field, such as `#eng`, before it is contacted. */
		linked?: string;
		/** Something to know before signing in that stops nothing, such as another protocol version (§3.1): a bold title, then the text. */
		warning?: { title: string; text: string };
	}
	let { url = $bindable(''), welcome, busy = false, urlTestid, server, description, serverTestid, onchange, linked, warning }: Props = $props();
	/** The image that didn't load (offline, say, with nothing cached): initials in its place until another comes. */
	let broken = $state<string | undefined>();
	/** The server whose welcome was unfolded: another server's starts folded again. */
	let unfoldedFor = $state<string | undefined>();
	const folded = $derived(unfoldedFor !== (server?.address ?? ''));
	/** The welcome runs past its fold: folded, it fades out, with Read all; unfolded, Show less. */
	let overflows = $state(false);
	let content: HTMLElement | undefined;
	/** Whether the welcome runs past its fold: asked only while folded, as only then does the fold cut it. */
	const runsPast = (content: HTMLElement): boolean => content.offsetHeight > content.parentElement!.clientHeight + 1;
	/**
	 * Measures the welcome against its fold as either lays out (a ResizeObserver: no layout forced of its own), while it
	 * is folded: unfolded, it keeps the answer it had folded, and Show less asks again (it may fit by then, the window
	 * wider or the welcome shorter). The fold is watched too: folding changes its height while the welcome keeps its
	 * own, as when another server's starts folded.
	 */
	function measure(node: HTMLElement) {
		content = node;
		const fold = node.parentElement!;
		const observer = new ResizeObserver(() => {
			if (fold.closest('.ap-welcome-folded')) overflows = runsPast(node);
		});
		observer.observe(node);
		observer.observe(fold);
		return () => {
			observer.disconnect();
			if (content === node) content = undefined;
		};
	}
	const unfold = () => (unfoldedFor = server?.address ?? '');
	let body = $state<HTMLElement>();
	let readAll = $state<HTMLButtonElement>();
	/** Read all leaves focus on the welcome it unfolded, not on a button that now says Show less. */
	async function more(): Promise<void> {
		unfold();
		await tick();
		body?.focus();
	}
	/**
	 * Show less folds it again and leaves focus on Read all, which takes its place; where the welcome fits by now, there is
	 * no Read all, and focus goes to the welcome.
	 */
	async function less(): Promise<void> {
		unfoldedFor = undefined;
		await tick();
		if (content) overflows = runsPast(content);
		await tick();
		(overflows ? readAll : body)?.focus();
	}
	/** Cut off, a click anywhere on the welcome unfolds it, but not one on a link or a button, or one that ends a selection. */
	function click(event: MouseEvent): void {
		if (!folded || !overflows || (event.target as Element | null)?.closest('a, button')) return;
		if (window.getSelection()?.toString()) return;
		void more();
	}
</script>

<!--
	The top of the connect screen's card (SignInForm's `header`): the server, its welcome and the Server field. The
	app's name is ConnectPage's, in the header above the card. It has no root of its own: its parts are the card's first rows.
-->
{#if !server}<p class="ap-connect-tag">Connect to a server</p>{/if}
{#if server}
	<div class="ap-connect-server" data-testid={serverTestid}>
		{#if server.avatar && server.avatar !== broken}<img class="ap-rail-tile ap-connect-tile" src={server.avatar} alt="" onerror={() => (broken = server?.avatar)} />{:else}<span class="ap-rail-tile ap-connect-tile" aria-hidden="true">{initials(server.name)}</span>{/if}
		<span class="ap-room-text">
			<span class="ap-connect-server-name">{server.name}</span>
			<span class="ap-connect-address">{server.address}</span>
		</span>
		{#if onchange}<button class="ap-link ap-connect-change" type="button" disabled={busy} onclick={onchange}>Change</button>{/if}
	</div>
	{#if description}<div class="ap-connect-server-desc ap-msg-text">{@render description()}</div>{/if}
{/if}
{#if warning}<p class="ap-connect-warn"><strong>{warning.title}</strong> {warning.text}</p>{/if}
{#if welcome}
	<!-- Focus on a link under the fold unfolds it, so the keyboard never lands on something hidden. The pointer unfolds it from anywhere on it; the keyboard has Read all. -->
	<!-- svelte-ignore a11y_no_static_element_interactions, a11y_click_events_have_key_events -->
	<div class={['ap-welcome', folded && 'ap-welcome-folded', folded && overflows && 'ap-welcome-clipped', !folded && overflows && 'ap-welcome-unfolded']} onclick={click}
		onfocusin={(event) => folded && !(event.target as Element).closest('.ap-welcome-more') && event.target !== body && unfold()}>
		<div class="ap-welcome-body" tabindex="-1" bind:this={body}><div class="ap-msg-text" {@attach measure}>{@render welcome()}</div></div>
		{#if overflows}
			<div class="ap-welcome-foot">
				{#if folded}<button class="ap-btn ap-btn-sm ap-btn-ghost ap-welcome-more" type="button" bind:this={readAll} onclick={more}>Read all<ChevronDown size={16} strokeWidth={2} aria-hidden="true" /></button>
				{:else}<button class="ap-btn ap-btn-sm ap-btn-ghost ap-welcome-more" type="button" onclick={less}>Show less<ChevronUp size={16} strokeWidth={2} aria-hidden="true" /></button>{/if}
			</div>
		{/if}
	</div>
{/if}
{#if linked && !server}<p class="ap-connect-intent">A link opened this page to <strong>{linked}</strong> on this server.</p>{/if}
{#if !(server && onchange)}
	<label class="ap-fieldlabel">Server
		<input class="ap-field ap-field-mono" data-testid={urlTestid} type="text" inputmode="url" bind:value={url} placeholder="wss://server.apron.chat/" disabled={busy} autocomplete="url" autocapitalize="none" autocorrect="off" spellcheck="false" />
	</label>
{/if}
