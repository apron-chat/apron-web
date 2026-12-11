<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import type { EditDraft, StagedFile } from '$lib/ui/pane-drafts.svelte';
	import type { TextOrigin } from '$lib/ui/directory.svelte';
	import AttachmentTile from '$lib/design/components/AttachmentTile.svelte';
	import type { EmbedEdits, MediaTypes, UploadState } from '$lib/protocol/client';
	import type { MentionPerson } from '$lib/protocol/markdown';
	import type { Embed } from '$lib/protocol/types';
	import { embedTile } from '$lib/ui/attachments';
	import { directory } from '$lib/ui/directory.svelte';
	import type { RoomSuggestion } from '$lib/ui/room-autocomplete';
	import { composing } from '$lib/design/components/compose';
	import Composer from './Composer.svelte';

	/**
	 * Your message being edited, in the app's `Composer` (its `edit`), in place of the draft:
	 * the same field, with mentions as chips and the same autocomplete, the
	 * emoji button, and Expand to the full panel with its formatting and
	 * Preview. The message's embeds show over it as tiles as on a draft. A
	 * tile's (x) leaves that embed out of the save and an upload's name can be
	 * changed (its `title`, §4.8.4); nothing is sent until Save, and Cancel or
	 * Escape drops it all. An upload still being written can't be removed.
	 * Files attached (picked, pasted, dropped or recorded) show after them, and
	 * are added to it as it is saved, as they would be to a draft. Who
	 * it mentions is saved from its chips. What it has got to is `draft`'s, which
	 * the page keeps per pane, so going elsewhere and back finds it as it was.
	 */
	interface Props {
		/** The message's text as the edit opened. */
		text: string;
		/** The edit so far, changed in place as it is written: without one, its own, from `text`. */
		draft?: EditDraft;
		/** The message's first line, on the tab over the field, and where its text was written (`Directory.textOrigin`). */
		quote?: { text: string; origin?: TextOrigin };
		/** The tab's text: goes to the message. */
		onjump?: () => void;
		embeds: Embed[];
		/** Files this client is writing to upload embeds, by `embed_id`. */
		uploads: Record<string, UploadState>;
		/** Who the message mentions now (`body.mentions`): their `@user_id`s in the text show as chips, known or not. */
		mentions?: string[];
		/** Who an `@` can name, as in the composer. */
		people?: MentionPerson[];
		/** Rooms and threads a `#` can name. */
		rooms?: RoomSuggestion[];
		/** The new text, the embed changes if there are any, who the new text mentions (`body.mentions`, §3.5), and the files attached. */
		onsave: (text: string, edits: EmbedEdits | undefined, mentions: string[], files: StagedFile[]) => void;
		oncancel: () => void;
		/** The mention picker opened: a moment to refresh who can be named. */
		onmention?: () => void;
		/** Files can be attached (`embed:upload`), of these types (`Composer`'s). */
		canUpload?: boolean;
		uploadLimits?: MediaTypes;
		/** Picked, pasted or recorded files, to stage onto `draft.files`. */
		onfiles?: (files: File[]) => void;
	}
	let { text, draft: given, quote, onjump, embeds, uploads, mentions: mentioned = [], people = [], rooms = [], onsave, oncancel, onmention, canUpload = false, uploadLimits, onfiles }: Props = $props();

	const own = $state<EditDraft>(untrack(() => ({ id: '', base: text, text, mentions: [], removed: [], titles: {}, files: [] })));
	const draft = untrack(() => given ?? own);
	let composer = $state<Composer | undefined>();
	// It opens with the focus, the caret at the end.
	onMount(() => composer?.focus(true));
	/** Embeds removed and renamed so far, by `embedKey`; applied to the message as it is now when saved. */
	let removed = $derived(draft.removed);
	let titles = $derived(draft.titles);

	/** An embed's name in the edit: its `embed_id`, or its value on a server that stores embeds as given. */
	const embedKey = (embed: Embed): string => embed.embed_id ?? JSON.stringify(embed);
	let shown = $derived(embeds.filter((embed) => !removed.includes(embedKey(embed))));
	let renamed = $derived(shown.flatMap((embed) => {
		const title = titles[embedKey(embed)];
		return title !== undefined && title !== embedTile(embed, directory.mediaGate).name ? [{ embed, title }] : [];
	}));
	let changed = $derived(draft.text !== text || shown.length !== embeds.length || renamed.length > 0 || draft.files.length > 0);
	/** A message keeps text or an embed (§3.5); emptied, it's deleted instead. */
	let canSave = $derived(Boolean(draft.text.trim()) || shown.length > 0 || draft.files.length > 0);
	const writing = (embed: Embed): boolean => Boolean(embed.embed_id && uploads[embed.embed_id] && !uploads[embed.embed_id].failed);

	/** Focuses the field, the caret where it was. */
	export function focus(): void {
		composer?.focus();
	}

	/** Its full panel is open, to make room for it. Reactive. */
	export function isExpanded(): boolean {
		return composer?.isExpanded() ?? false;
	}

	/** Its text is past one line, to make room for it. Reactive. */
	export function isGrown(): boolean {
		return composer?.isGrown() ?? false;
	}

	/** Escape anywhere in it that nothing took first (a name being typed keeps its own) cancels. */
	function keydown(event: KeyboardEvent): void {
		if (event.key !== 'Escape' || composing(event) || event.defaultPrevented) return;
		event.preventDefault();
		oncancel();
	}

	/** The Composer's Send: the field is finished (`MessageField.finish`) before this. */
	function save(): void {
		if (!canSave) return;
		if (!changed) {
			oncancel();
			return;
		}
		const dropped = embeds.filter((embed) => removed.includes(embedKey(embed)));
		const edits: EmbedEdits = { ...(dropped.length ? { removed: dropped } : {}), ...(renamed.length ? { renamed } : {}) };
		onsave(draft.text, dropped.length || renamed.length ? edits : undefined, draft.mentions, draft.files);
	}
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<!-- Adds nothing to the layout: the composer lays out in the pane as it does for a draft, its full panel too. -->
<div data-testid="message-editor" style:display="contents" onkeydown={keydown}>
	<Composer bind:this={composer} bind:value={draft.text} bind:mentions={draft.mentions} {people} {rooms} {onmention} onsend={save} {canUpload} {uploadLimits} files={draft.files} {onfiles}
		onunstage={(id) => { draft.files = draft.files.filter((file) => file.id !== id); }}
		onrename={(id, title) => { draft.files = draft.files.map((file) => (file.id === id ? { ...file, title } : file)); }}
		edit={{ embeds: shown.length > 0 ? tiles : undefined, canSave, known: mentioned, quote, onjump, oncancel }} />
</div>

{#snippet tiles()}
	{#each shown as embed, index (embed.embed_id ?? index)}
		{@const key = embedKey(embed)}
		{@const tile = embedTile(embed, directory.mediaGate)}
		{@const name = titles[key] ?? tile.name}
		<AttachmentTile {name} detail={tile.detail} kind={tile.kind} src={tile.src} labelTestid="edit-attachment"
			onrename={tile.renamable ? (title) => { draft.titles[key] = title; } : undefined}
			onremove={writing(embed) ? undefined : () => { draft.removed = [...draft.removed, key]; }} />
	{/each}
{/snippet}
