<script lang="ts">
	import Trash from '@lucide/svelte/icons/trash';
	import Popover from './Popover.svelte';
	import type { PendingMenuSection, PopoverPlacement } from './types';

	/**
	 * The menu of a pending mark (`PendingMarks`), in a Popover: beside the mark on wide screens, one section for its
	 * action; as a bottom sheet on narrow ones, a section for each of the row's pending actions, oldest first, so a
	 * small mark needn't be hit exactly.
	 */
	interface Props extends PopoverPlacement {
		sections: readonly PendingMenuSection[];
		onchoose: (id: string, command: string) => void;
		element?: HTMLDivElement;
		offsetHeight?: number;
		testid?: string;
		onkeydown?: (event: KeyboardEvent) => void;
		onfocusout?: (event: FocusEvent) => void;
		onclose?: () => void;
	}
	let { sections, onchoose, element = $bindable(), offsetHeight = $bindable(0), testid, mode, top, left, width, height, onkeydown, onfocusout, onclose }: Props = $props();
</script>

<Popover label={sections.length === 1 ? `${sections[0].kind}: ${sections[0].status}` : 'Not confirmed yet'} {mode} {top} {left} {width} {height} class="ap-pendmenu" {testid} {onkeydown} {onfocusout} {onclose} bind:element bind:offsetHeight>
	{#each sections as section (section.id)}
		<section class={['ap-pendmenu-section', `ap-pendmenu-${section.tone}`]} data-state={section.tone}>
			<div class="ap-pendmenu-head"><span class="ap-pendmenu-kind">{section.kind}</span><span class="ap-pendmenu-status">{section.status}</span>{#if section.discardable}<button type="button" class="ap-iconbtn ap-pendmenu-discard" data-command="discard" aria-label="Discard queued action" title="Discard queued action" onclick={() => onchoose(section.id, 'discard')}><Trash size={16} aria-hidden="true" /></button>{:else if section.busy}<span class="ap-pendmenu-busy" aria-hidden="true"><span class="ap-spinner"></span></span>{/if}</div>
			{#if section.preview}<div class="ap-pendmenu-preview" title={section.preview}>{section.preview}</div>{/if}
			{#if section.detail}<div class="ap-pendmenu-detail">{section.detail}</div>{/if}
			{#if section.items.length}
				<div class="ap-pendmenu-actions">
					{#each section.items as item (item.command)}
						<button type="button" class="ap-btn ap-btn-sm" data-command={item.command} onclick={() => onchoose(section.id, item.command)}>{item.label}</button>
					{/each}
				</div>
			{/if}
			{#if section.note}<div class="ap-pendmenu-note">{section.note}</div>{/if}
		</section>
	{/each}
</Popover>
