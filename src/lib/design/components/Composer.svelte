<script lang="ts">
	/*
	 * The message field and what sits above it until the message is sent: the message being replied to, the draft's files
	 * and its links' previews, and an autocomplete picker. The field is a textarea, or your own (`field`).
	 */
	import FileDown from '@lucide/svelte/icons/file-down';
	import Hourglass from '@lucide/svelte/icons/hourglass';
	import Maximize from '@lucide/svelte/icons/maximize-2';
	import Minimize from '@lucide/svelte/icons/minimize-2';
	import Mic from '@lucide/svelte/icons/mic';
	import Paperclip from '@lucide/svelte/icons/paperclip';
	import Pencil from '@lucide/svelte/icons/pencil';
	import Reply from '@lucide/svelte/icons/reply';
	import Smile from '@lucide/svelte/icons/smile';
	import Square from '@lucide/svelte/icons/square';
	import X from '@lucide/svelte/icons/x';
	import { untrack, type Snippet } from 'svelte';
	import type { ClassValue } from 'svelte/elements';
	import Attachments from './Attachments.svelte';
	import Avatar from './Avatar.svelte';
	import Button from './Button.svelte';
	import Embed from './Embed.svelte';
	import EmbedRemove from './EmbedRemove.svelte';
	import WritePreview from './WritePreview.svelte';
	import { secondNow } from './clock.svelte';
	import { draftFacts, type DraftFacts } from './compose';
	import type { ComposerField, EmbedProps, MediaSrc } from './types';
	import { LONG_WAIT_MS, roomName, waitLabel, waitWords } from './util';

	/** What a command's field is set to, while the Command tag shows (`commandField`). */
	const COMMAND_FIELD = [['autocapitalize', 'none'], ['autocorrect', 'off'], ['spellcheck', 'false']] as const;

	interface Props {
		room?: string;
		placeholder?: string;
		/** The draft; `bind:value` in Svelte. With your own `field`, keep it up to date from what the field shows. */
		value?: string;
		/** Change notification for callers that can't bind (plain pages); fires after `value` updates in the textarea. */
		oninput?: (value: string) => void;
		onsend?: () => void;
		/** Whether Send is enabled, when you decide it. By default, while the draft has text (`value`) or files (`attachments`). */
		canSend?: boolean;
		/**
		 * Sending waits until then, as the server asked (`retry_after`), in epoch milliseconds: Send is off and shows an
		 * hourglass and the time left in place of its label, and comes back at zero. The draft stays; nothing is sent by itself.
		 */
		waitUntil?: number;
		/**
		 * A message sent from here is still on its way (waiting for its link previews): Send is off and, after a moment
		 * so a quick one doesn't flash, spins in place of its label. Its accessible name says Sending….
		 */
		sending?: boolean;
		/** Cap `embed:upload`: the attach and microphone buttons. Attachments go out as `upload` embeds (§4.8.3). */
		canUpload?: boolean;
		/** Picked files: Attach opens the browser's file picker (a hidden file input) and hands them over. */
		onfiles?: (files: File[]) => void;
		/** The types the file picker offers, as its `accept`, such as `image/*,audio/*`. Omit for any file. */
		accept?: string;
		/**
		 * Embed as attachment, beside Attach: the draft goes to its files rather than into the message. Offered in the full
		 * panel, and in the compact one wherever Expand is (a draft of more than one line).
		 */
		onattachdraft?: () => void;
		disabled?: boolean;
		/** Hide the microphone (no getUserMedia, or a policy choice). */
		canRecord?: boolean;
		onrecord?: () => void;
		onstoprecording?: () => void;
		/** While true the field is replaced by a "Recording m:ss" line, the mic becomes Stop, and Attach, the emoji button and Send wait. */
		recording?: boolean;
		recordingTime?: string;
		/** Set when the main pane shows a thread: posts go to its `room_id` and the placeholder reads "Reply in …" (its `name`, or "Untitled"). */
		thread?: { thread: string; name?: string } | null;
		/** Cap `command` (§4.1): while `value` starts with one "/" (`//` posts a message), a Command tag shows, the field turns monospace and Send reads Run. */
		canCommand?: boolean;
		/**
		 * Live typing: the draft is already a message that others see as it is typed (an `append` embed, §4.8.5). A Live
		 * tag shows in place of the Command tag, and Send, which finishes the message, stays on while the field is empty.
		 */
		live?: boolean;
		/**
		 * Your own field in place of the textarea, such as a ComposerEditable that shows mentions as chips. It gets the
		 * placeholder, whether the Composer is disabled and whether the draft is a command.
		 */
		field?: Snippet<[ComposerField]>;
		/** The emoji button, after the field: it opens your emoji picker. Omit to hide it. */
		onemoji?: () => void;
		/** The emoji picker is open: the button reads as pressed. */
		emojiOpen?: boolean;
		/** The emoji button's element, where a picker anchors; `bind:emojiButton`. */
		emojiButton?: HTMLButtonElement;
		/**
		 * The message being replied to: a tab joined to the top of the field, "Replying to", the sender's face and name, then
		 * one line of its text, cut short, with an × that cancels the reply.
		 */
		reply?: { name?: string; text: string; avatar?: MediaSrc; hue?: number };
		/** Replaces the reply's text after the name (or the edited message's, `editText`), such as with its mentions drawn as chips. */
		replyText?: Snippet;
		oncancelreply?: () => void;
		/** The draft's files, above the field (in an <Attachments>): AttachmentTiles, each removable and maybe renamable. */
		attachments?: Snippet;
		/** Previews of the draft's links, which go out with it as embeds; each can be removed first. */
		previews?: EmbedProps[];
		/** Replaces a preview's <Embed>, by its index in `previews`, such as with your own renderers. */
		preview?: Snippet<[number]>;
		/** A preview's (x) (an <EmbedRemove>): send the message without it. */
		onremovepreview?: (index: number) => void;
		/** An autocomplete picker (a <MentionPicker>), anchored above the field and the draft's files and link previews. */
		picker?: Snippet;
		/** `data-testid` on the reply above the field. */
		replyTestid?: string;
		/** `data-testid` on the row of files. */
		attachmentsTestid?: string;
		/** `data-testid` on the link previews. */
		previewsTestid?: string;
		/** `data-testid` on the hidden file input (`onfiles`). */
		fileInputTestid?: string;
		/** `data-testid` on the Command tag. */
		commandTestid?: string;
		/** `data-testid` on the Live tag. */
		liveTestid?: string;
		/** `data-testid` on the emoji button. */
		emojiTestid?: string;
		/** `data-testid` on Send. */
		sendTestid?: string;
		/** Classes for the default field, the textarea, added to its own; a `field` of your own takes its own. */
		class?: ClassValue;
		/**
		 * Offers the full panel: an Expand button (its glyph alone) beside the field, for writing at length with
		 * formatting; it flashes as it appears. It doesn't show while recording, or for a command or live text. Omit to
		 * hide it, as the app does until a draft has a second line.
		 */
		onexpand?: () => void;
		/**
		 * The full panel, for writing at length: the Composer takes three quarters of its pane (the box it sits in, a
		 * column with the timeline above it), with `toolbar` along its top, the field filling the rest, and the attach,
		 * microphone and emoji buttons beside Send at its foot. It is the same form, laid out anew, so the field and its
		 * caret stay as they were as it opens and closes.
		 */
		expanded?: boolean;
		/** The full panel's Collapse button, back to the compact composer with the same draft. */
		oncollapse?: () => void;
		/** The full panel's formatting buttons, at its top. */
		toolbar?: Snippet;
		/** The draft as it will show once sent, which the full panel's Preview shows in place of the field. Omit for no Preview. */
		rendered?: Snippet;
		/** The full panel shows `rendered`, not the field: Write and Preview switch it (`onpreview`). */
		previewing?: boolean;
		onpreview?: (previewing: boolean) => void;
		/** The keys that send from the full panel, shown at its foot, such as `['Ctrl', 'Enter']`. */
		sendKeys?: string[];
		/**
		 * What the draft is (blank, past one line by a break, a command, with a link), where your field can tell it more cheaply than
		 * `value`, which is read again on every key otherwise (`DraftField.facts`). Past one line, by a break or by
		 * wrapping, the field takes the box's whole width and the buttons drop to a row under it.
		 */
		facts?: DraftFacts;
		/** `data-testid` on the Expand button. */
		expandTestid?: string;
		/** `data-testid` on the full panel. */
		panelTestid?: string;
		/**
		 * The Composer edits a message already sent: "Editing" and the message's first line (`editText`) show with × on
		 * the field's top edge in place of a reply, Send reads Save, and the keys shown save. Its `attachments` are the
		 * message's embeds.
		 */
		oncancel?: () => void;
		/** The first line of the message being edited (`oncancel`), on its tab after "Editing". */
		editText?: string;
		/** The tab's text, a reply's or an edit's, is a button that goes to the message it names. */
		onquote?: () => void;
	}
	let {
		room, placeholder, value = $bindable(''), oninput, onsend, canSend, waitUntil, sending = false, canUpload, onfiles, accept, onattachdraft, disabled, canRecord, onrecord, onstoprecording, recording, recordingTime, thread, canCommand, live,
		field, onemoji, emojiOpen, emojiButton = $bindable(), reply, replyText, oncancelreply, attachments, previews, preview, onremovepreview, picker,
		replyTestid, attachmentsTestid, previewsTestid, fileInputTestid, commandTestid, liveTestid, emojiTestid, sendTestid, class: className,
		onexpand, expanded = false, oncollapse, toolbar, rendered, previewing = false, onpreview, sendKeys, facts, expandTestid, panelTestid, oncancel, editText, onquote
	}: Props = $props();

	/** It edits a sent message (`oncancel`). */
	const editing = $derived(Boolean(oncancel));

	const ph = $derived(placeholder || (thread ? `Reply in ${roomName(thread.name, thread.thread, { thread: true })}` : `Message ${room || ''}`));
	/** `facts`, else the draft's own, read on every key. */
	const draft = $derived(facts ?? draftFacts(value));
	const cmd = $derived(!!canCommand && draft.command && !live);
	/** Expand, where it's offered: not while recording, nor for a command or live text, which have no full panel. */
	const expandable = $derived(Boolean(onexpand) && !recording && !cmd && !live);
	/**
	 * What `field` is drawn with, kept as one object while its parts are the same: a snippet reads its arguments
	 * afresh at every use, and the field reads `disabled` several times a key.
	 */
	const fieldArgs = $derived({ placeholder: editing ? (placeholder ?? '') : ph, disabled: !!disabled, command: cmd, label: editing ? 'Edit message' : cmd ? 'Command' : 'Message' });
	const sendable = $derived(canSend ?? (!draft.blank || !!attachments || !!live));
	/** What's left of a wait on sending, while there is one. */
	const waitLeft = $derived(waitUntil === undefined ? 0 : Math.max(0, waitUntil - secondNow()));
	let fileInput = $state<HTMLInputElement>();
	let form = $state<HTMLFormElement>();
	/**
	 * Past one line by wrapping, while the draft is at least this long (else 0): about what the narrow field held as it
	 * wrapped, so the wider field fitting the draft on one line again doesn't flip it back and forth. It is the draft's
	 * length as it wraps while typing; for a draft that arrives wrapped (pasted, or kept from another pane), or once that
	 * guess proved too long, the least that one line of it can hold, so deleting it doesn't flip it back on every key.
	 */
	let wrapAt = $state(0);
	/** The last `wrapAt`, once the draft got shorter than it: a wrap seen again below it means the guess was too long. */
	let lastWrapAt = 0;
	const wrapped = $derived(wrapAt > 0 && value.length >= wrapAt);
	const breaks = $derived(draft.multiline);
	/**
	 * Past one line, by a line break or by wrapping: the field takes the box's whole width and the buttons sit in a row
	 * under it (ap-composer-grown), as at the full panel's foot. Not while recording, whose line takes no typing.
	 */
	const grown = $derived(!expanded && !recording && (breaks || wrapped));
	/** The draft is past one line (`ap-composer-grown`), to make room for it. Reactive, as it changes with every key: read it only where that matters. */
	export function isGrown(): boolean {
		return grown;
	}

	$effect(() => {
		if (!wrapAt || wrapped) return;
		// Emptied (sent): the next wrap is a fresh one.
		lastWrapAt = untrack(() => value.length) ? wrapAt : 0;
		wrapAt = 0;
	});
	/**
	 * While the Command tag shows (`cmd`), the field (the textarea, or your own by its `ap-composer-field` class) asks the
	 * keyboard not to capitalize or correct the command and not to mark its spelling; as the tag goes, it asks as before.
	 * An attachment on the tag, so it's set only as the draft becomes a command or stops being one, never on a key.
	 * Keyboards may take a change only from the next key or focus.
	 */
	function commandField(tag: HTMLElement): (() => void) | void {
		const field = tag.parentElement?.querySelector<HTMLElement>('.ap-composer-field');
		if (!field) return;
		const before = COMMAND_FIELD.map(([name]) => field.getAttribute(name));
		for (const [name, value] of COMMAND_FIELD) field.setAttribute(name, value);
		return () => COMMAND_FIELD.forEach(([name], index) => (before[index] === null ? field.removeAttribute(name) : field.setAttribute(name, before[index]!)));
	}
	/** The field's line height, read once. */
	let lineHeight = 0;
	// The field wrapping onto a second line, seen by its size (a ResizeObserver: no layout read on any key).
	$effect(() => {
		if (expanded || recording || !form || typeof ResizeObserver !== 'function') return;
		const field = form.querySelector<HTMLElement>('.ap-composer-field');
		if (!field) return;
		lineHeight ||= parseFloat(getComputedStyle(field).lineHeight) || 22;
		const line = lineHeight;
		let frame = 0;
		/** The box's width, which growing doesn't change: another is the pane resizing, so whether a wrap still holds is asked again. */
		let boxWidth = 0;
		const box = form;
		/**
		 * A change of layout, drawn before this frame paints. The box and field are looked at again from the next frame, so
		 * their new sizes are no loop; the box's width is kept, so a resize in between is still seen then.
		 */
		const watch = (): void => {
			observer.observe(box, { box: 'border-box' });
			observer.observe(field);
		};
		const relayout = (change: () => void): void => {
			observer.disconnect();
			change();
			frame = requestAnimationFrame(watch);
		};
		const observer = new ResizeObserver((entries) => {
			for (const entry of entries) {
				if (entry.target === box) {
					const width = entry.borderBoxSize?.[0]?.inlineSize;
					if (width === undefined) continue;
					const resized = boxWidth > 0 && width !== boxWidth;
					boxWidth = width;
					if (resized && wrapped && !breaks) return relayout(() => (wrapAt = lastWrapAt = 0));
					continue;
				}
				const { height } = entry.contentRect;
				const length = value.length;
				// An empty field taller than a line is its placeholder wrapping (the textarea's), not the draft.
				if (grown || !length || height <= line * 1.5) continue;
				const lines = Math.max(2, Math.round(height / line));
				return relayout(() => (wrapAt = lines > 2 || length < lastWrapAt ? Math.ceil(length / lines) : length));
			}
		});
		watch();
		return () => {
			cancelAnimationFrame(frame);
			observer.disconnect();
		};
	});

	function submit(event: SubmitEvent): void {
		event.preventDefault();
		if (waitLeft <= 0) onsend?.();
	}

	function picked(input: HTMLInputElement): void {
		const list = [...(input.files ?? [])];
		input.value = '';
		if (list.length) onfiles?.(list);
	}
</script>

<!-- One form, compact or the full panel (ap-composer-full, laid out by the stylesheet), so the field is never drawn anew between them. -->
<div class={['ap-composer-box', expanded && 'ap-composer-full']} data-testid={expanded ? panelTestid : undefined}>
	<!-- The picker anchors to the field's row and grows upward: from above the draft's files and link previews, which are
	     part of what's being written and stay in view, not under it (pasted after `/avatar`, say). -->
	<div class="ap-composer-wrap">
		{#if attachments}<Attachments testid={attachmentsTestid}>{@render attachments()}</Attachments>{/if}
		{#if previews && previews.length > 0}
			<div class="ap-composer-previews" data-testid={previewsTestid} aria-label="Link previews to send">
				{#each previews as embed, index (embed.url ?? index)}
					<div class="ap-composer-preview">
						{#if preview}{@render preview(index)}{:else}<!-- spread: an embed record; its fields are Embed's own props --><Embed {...embed} />{/if}
						{#if onremovepreview}<EmbedRemove label="Remove preview" onremove={() => onremovepreview(index)} />{/if}
					</div>
				{/each}
			</div>
		{/if}
		{@render picker?.()}
		<!-- The reply, a tab on the field's top edge: part of what's being written, not a line floating over the timeline. -->
		{#if editing}
			<!-- An edit, a tab on the field's top edge as a reply is: the draft waits behind it. -->
			<div class="ap-composer-reply" role="status">
				<Pencil class="ap-composer-reply-icon" aria-hidden="true" />
				{#snippet edited()}<span class="ap-composer-reply-label">Editing</span>{#if editText !== undefined}{' '}<bdi class="ap-composer-reply-quote">{#if replyText}{@render replyText()}{:else}{editText}{/if}</bdi>{/if}{/snippet}
				{@render tabText(edited)}
				<button type="button" class="ap-iconbtn" aria-label="Cancel editing" title="Cancel editing (Esc)" onclick={oncancel}><X class="ap-x" aria-hidden="true" /></button>
			</div>
		{:else if reply}
			<div class="ap-composer-reply" data-testid={replyTestid} role="status">
				<Reply class="ap-composer-reply-icon" aria-hidden="true" />
				{#snippet replied()}<span class="ap-composer-reply-label">Replying to</span>{' '}{#if reply?.name}<Avatar name={reply.name} src={reply.avatar} hue={reply.hue} size="xs" /><bdi class="ap-composer-reply-who">{reply.name}</bdi><span class="ap-sr">:</span>{' '}{/if}<bdi class="ap-composer-reply-quote">{#if replyText}{@render replyText()}{:else}{reply?.text}{/if}</bdi>{/snippet}
				{@render tabText(replied)}
				<button type="button" class="ap-iconbtn" aria-label="Cancel reply" title="Cancel reply (Esc)" onclick={oncancelreply}><X class="ap-x" aria-hidden="true" /></button>
			</div>
		{/if}
		<form class={['ap-composer', (reply || editing) && 'ap-composer-replying', disabled && 'ap-composer-disabled', cmd && 'ap-composer-cmd', grown && 'ap-composer-grown', expanded && previewing && rendered && 'ap-composer-previewing']} aria-label={editing ? 'Edit message' : 'Send a message'} onsubmit={submit} bind:this={form}>
			{#if expanded}
				<div class="ap-mdhead">
					{#if !previewing}{@render toolbar?.()}{/if}
					<span class="ap-mdhead-grow"></span>
					{#if rendered}
						<WritePreview {previewing} {onpreview} />
					{/if}
					{#if oncollapse}
						<button type="button" class="ap-iconbtn" aria-label="Collapse composer" title="Collapse (Esc)" onclick={oncollapse}>
							<Minimize size={16} aria-hidden="true" />
						</button>
					{/if}
				</div>
				{#if previewing && rendered}<div class="ap-composer-rendered">{@render rendered()}</div>{/if}
			{/if}
			{#if canUpload}
				<span class="ap-composer-tools ap-composer-tools-start">
					<button type="button" class="ap-iconbtn" onclick={() => fileInput?.click()} disabled={disabled || recording} aria-label="Attach a file" title="Attach a file">
						<Paperclip size={18} aria-hidden="true" />
					</button>
					{#if canRecord !== false}
						<button type="button" class={['ap-iconbtn', recording && 'ap-iconbtn-rec']} onclick={recording ? onstoprecording : onrecord} {disabled} aria-label={recording ? 'Stop recording' : 'Record a voice message'} aria-pressed={!!recording} title={recording ? 'Stop recording' : 'Record a voice message'}>
							{#if recording}<Square size={12} fill="currentColor" stroke="currentColor" strokeWidth={0} aria-hidden="true" />
							{:else}<Mic size={18} aria-hidden="true" />{/if}
						</button>
					{/if}
					{#if (expanded || expandable) && onattachdraft}
						<!-- The keyboard stays in the field, for a caption. -->
						<button type="button" class="ap-iconbtn" onmousedown={(e) => e.preventDefault()} onclick={onattachdraft} disabled={disabled || recording || draft.blank} aria-label="Embed as attachment" title="Embed as attachment">
							<FileDown size={18} aria-hidden="true" />
						</button>
					{/if}
				</span>
				{#if onfiles}<input class="ap-sr" type="file" multiple {accept} tabindex="-1" aria-hidden="true" data-testid={fileInputTestid} bind:this={fileInput} onchange={(e) => picked(e.currentTarget)} />{/if}
			{/if}
			{#if recording}
				<span class="ap-composer-recording" role="status"><span class="ap-composer-recdot" aria-hidden="true"></span>Recording <span class="ap-composer-rectime">{recordingTime || '0:00'}</span></span>
			{:else}
				{#if cmd}<span class="ap-composer-cmdtag" data-testid={commandTestid} {@attach commandField} title="Sent to the server, not posted"><span class="ap-pill-label">Command</span></span>{/if}
				{#if live}<span class="ap-composer-cmdtag ap-composer-livetag" data-testid={liveTestid} title="Everyone sees this message as you type it; Send finishes it"><span class="ap-composer-livedot" aria-hidden="true"></span><span class="ap-pill-label">Live</span></span>{/if}
				{#if field}{@render field(fieldArgs)}
				{:else}
					<textarea rows="1" dir="auto" placeholder={fieldArgs.placeholder} {disabled} aria-label={fieldArgs.label} class={['ap-composer-field', className]} bind:value={() => value, (v) => { value = v; oninput?.(v); }}></textarea>
				{/if}
			{/if}
			{#if onemoji || expandable}
				<span class="ap-composer-tools ap-composer-tools-end">
					{#if expandable}
						<!-- Flashes as it appears (ap-composer-expand), so the way to more room is noticed. -->
						<button type="button" class="ap-iconbtn ap-composer-expand" data-testid={expandTestid} aria-label="Expand composer" title="Expand to the full panel" onmousedown={(e) => e.preventDefault()} onclick={onexpand}>
							<Maximize size={16} aria-hidden="true" />
						</button>
					{/if}
					{#if onemoji}
						<button type="button" class={['ap-iconbtn', emojiOpen && 'ap-iconbtn-on']} data-testid={emojiTestid} aria-label="Insert emoji" title="Insert emoji" aria-haspopup="dialog" aria-expanded={!!emojiOpen} disabled={disabled || recording} bind:this={emojiButton} onclick={onemoji}>
							<Smile size={18} aria-hidden="true" />
						</button>
					{/if}
				</span>
			{/if}
			{#if expanded && sendKeys?.length && !recording}<span class="ap-composer-keys">{#each sendKeys as key, index (index)}<kbd>{key}</kbd>{/each} to {editing ? 'save' : 'send'}</span>{/if}
			<!-- Pressing Send leaves the focus in the field, so a phone's keyboard stays up between messages rather than dropping and coming back. -->
			<Button type="submit" size="sm" variant="primary" class={waitLeft > 0 ? 'ap-composer-wait' : sending ? 'ap-composer-sending' : undefined} data-testid={sendTestid} onmousedown={(e) => e.preventDefault()} aria-label={editing ? 'Save changes' : waitLeft > 0 ? `Send again in ${waitWords(waitLeft, waitLeft >= LONG_WAIT_MS)}` : sending ? 'Sending…' : cmd ? 'Run command' : 'Send message'} title={editing && !sendable ? 'A message needs text or an attachment; delete it instead' : undefined} disabled={disabled || recording || !sendable || waitLeft > 0 || sending}>
				{#snippet children()}{#if editing}Save{:else if waitLeft > 0}<Hourglass size={14} aria-hidden="true" />{waitLabel(waitLeft, waitLeft >= LONG_WAIT_MS)}{:else if sending}<span class="ap-composer-send-label">{cmd ? 'Run' : 'Send'}</span><span class="ap-composer-spin" aria-hidden="true"></span>{:else}{cmd ? 'Run' : 'Send'}{/if}{/snippet}
			</Button>
		</form>
	</div>
</div>

<!-- A tab's text: with `onquote`, a button that goes to the message it names, the keyboard staying in the field. -->
{#snippet tabText(content: Snippet)}
	{#if onquote}<button type="button" class="ap-composer-reply-text ap-composer-reply-jump" title="Go to the message" onmousedown={(e) => e.preventDefault()} onclick={onquote}>{@render content()}</button>
	{:else}<span class="ap-composer-reply-text">{@render content()}</span>{/if}
{/snippet}
