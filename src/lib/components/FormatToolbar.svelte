<script lang="ts">
	import Bold from '@lucide/svelte/icons/bold';
	import Code from '@lucide/svelte/icons/code';
	import EyeOff from '@lucide/svelte/icons/eye-off';
	import Italic from '@lucide/svelte/icons/italic';
	import Link from '@lucide/svelte/icons/link';
	import List from '@lucide/svelte/icons/list';
	import ListChecks from '@lucide/svelte/icons/list-checks';
	import ListOrdered from '@lucide/svelte/icons/list-ordered';
	import SquareCode from '@lucide/svelte/icons/square-code';
	import Strikethrough from '@lucide/svelte/icons/strikethrough';
	import TextQuote from '@lucide/svelte/icons/text-quote';
	import { codeBlock, link, prefixLines, wrap, type TextEdit } from '$lib/ui/markdown-format';
	import { rovingToolbar } from '$lib/ui/toolbar-focus';

	/**
	 * The full panel's formatting buttons, along its top: each writes the Markdown for its format around the selection
	 * or on the lines it touches, or takes it off again (`markdown-format.ts`). Loaded on demand with the panel.
	 * One Tab stop, the arrows moving between its buttons (`rovingToolbar`), in groups a screen reader names.
	 */
	interface Props {
		/** Makes a change in the field (`MessageField.apply`). */
		apply: (change: (edit: TextEdit) => TextEdit | undefined) => boolean;
		disabled?: boolean;
	}
	let { apply, disabled = false }: Props = $props();

	/** Where the browser has focusgroup, it moves the focus itself (`rovingToolbar` then does nothing). */
	const focusgroup = { focusgroup: 'toolbar wrap' };

	const groups = [
		['Text', [
			{ label: 'Bold', icon: boldIcon, change: (edit: TextEdit) => wrap(edit, '**') },
			{ label: 'Italic', icon: italicIcon, change: (edit: TextEdit) => wrap(edit, '*') },
			{ label: 'Strikethrough', icon: strikethroughIcon, change: (edit: TextEdit) => wrap(edit, '~~') },
			{ label: 'Spoiler', icon: eyeOffIcon, change: (edit: TextEdit) => wrap(edit, '||') },
			{ label: 'Link', icon: linkIcon, change: link }
		]],
		['Lists', [
			{ label: 'Bulleted list', icon: listIcon, change: (edit: TextEdit) => prefixLines(edit, 'bullet') },
			{ label: 'Numbered list', icon: listOrderedIcon, change: (edit: TextEdit) => prefixLines(edit, 'number') },
			{ label: 'Checklist', icon: listChecksIcon, change: (edit: TextEdit) => prefixLines(edit, 'task') },
			{ label: 'Quote', icon: textQuoteIcon, change: (edit: TextEdit) => prefixLines(edit, 'quote') }
		]],
		['Code', [
			{ label: 'Inline code', icon: codeIcon, change: (edit: TextEdit) => wrap(edit, '`') },
			{ label: 'Code block', icon: squareCodeIcon, change: codeBlock }
		]]
	] as const;
</script>

<!-- Its tools' icons. -->
{#snippet boldIcon()}<Bold size={18} aria-hidden="true" />{/snippet}
{#snippet italicIcon()}<Italic size={18} aria-hidden="true" />{/snippet}
{#snippet strikethroughIcon()}<Strikethrough size={18} aria-hidden="true" />{/snippet}
{#snippet eyeOffIcon()}<EyeOff size={18} aria-hidden="true" />{/snippet}
{#snippet linkIcon()}<Link size={18} aria-hidden="true" />{/snippet}
{#snippet listIcon()}<List size={18} aria-hidden="true" />{/snippet}
{#snippet listOrderedIcon()}<ListOrdered size={18} aria-hidden="true" />{/snippet}
{#snippet listChecksIcon()}<ListChecks size={18} aria-hidden="true" />{/snippet}
{#snippet textQuoteIcon()}<TextQuote size={18} aria-hidden="true" />{/snippet}
{#snippet codeIcon()}<Code size={18} aria-hidden="true" />{/snippet}
{#snippet squareCodeIcon()}<SquareCode size={18} aria-hidden="true" />{/snippet}

<!-- spread: `focusgroup`, which Svelte's types don't know yet -->
<div class="ap-composer-format" role="toolbar" aria-label="Formatting" {...focusgroup} {@attach rovingToolbar}>
	{#each groups as [name, tools], index (name)}
		{#if index > 0}<span class="ap-composer-format-sep" role="separator" aria-orientation="vertical"></span>{/if}
		<div class="ap-composer-format-group" role="group" aria-label={name}>
			{#each tools as tool (tool.label)}
				<!-- Pressing one leaves the focus, and the selection, in the field. -->
				<button type="button" class="ap-iconbtn" aria-label={tool.label} title={tool.label} {disabled} onmousedown={(event) => event.preventDefault()} onclick={() => apply(tool.change)}>
					{@render tool.icon()}
				</button>
			{/each}
		</div>
	{/each}
</div>
