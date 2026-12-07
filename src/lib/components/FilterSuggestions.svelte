<script lang="ts">
	import AutocompletePicker from './AutocompletePicker.svelte';
	import type { FilterField } from '$lib/ui/filter-field.svelte';

	/**
	 * The suggestions for the `user:` or `room:` value at a search field's caret (`FilterField`), under the field: a
	 * SearchPanel's `suggestions`, in Search Local History and the room picker.
	 */
	interface Props {
		field: FilterField;
		/** The list's ID, which the field names in `aria-controls`; option `i` is `${id}-${i}`. */
		id: string;
		testid?: string;
	}
	let { field, id, testid }: Props = $props();
</script>

{#if field.suggesting && field.at?.kind === 'users'}
	<AutocompletePicker {id} query={field.at.typed} people={field.peopleFound} active={field.picking} {testid} onpick={(index) => field.take(index)} onhover={(index) => (field.picking = index)} />
{:else if field.suggesting && field.at}
	<AutocompletePicker {id} query={field.at.typed} rooms={field.roomsFound} active={field.picking} {testid} onpick={(index) => field.take(index)} onhover={(index) => (field.picking = index)} />
{/if}
