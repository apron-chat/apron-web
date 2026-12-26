// @vitest-environment jsdom
import { flushSync } from 'svelte';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import PeopleForm from './PeopleForm.svelte';
import type { PickPerson } from './types';
import * as dom from '$lib/test/dom';
import { byLabel, queryByText } from '$lib/test/queries';

beforeAll(dom.stubDialog);

const bob: PickPerson = { user_id: 'bob', name: 'Bob' };
const carol: PickPerson = { user_id: 'carol', name: 'Carol', existing: true };
const dev: PickPerson = { user_id: 'dev', name: 'Dev', detail: 'Can’t be added' };

/** As New private room has it: a Name, conversations you have offered to open, and the button's words for who is picked. */
const privateRoom = { title: 'New private room', label: 'To', name: '', onopen: vi.fn() };
/** As Add Members has it: named for the room, and sets of people picked together. */
const adding = { title: 'Add people to design', label: 'Add' };

/** The form, with its chips kept in state as the app keeps them: a pick toggles, a remove takes one out. */
function render(props: Record<string, unknown> = {}) {
	const state = $state<Record<string, unknown>>({ open: true, action: 'Go', people: [bob, carol, dev], chosen: [], query: '', onsubmit: vi.fn(), ...privateRoom, onopen: vi.fn(), ...props });
	const ids = () => (state.chosen as PickPerson[]).map((person) => person.user_id);
	state.onpick = vi.fn((userId: string) => {
		state.chosen = ids().includes(userId) ? (state.chosen as PickPerson[]).filter((person) => person.user_id !== userId) : [...(state.chosen as PickPerson[]), (state.people as PickPerson[]).find((person) => person.user_id === userId)!];
	});
	state.onremove = vi.fn((userId: string) => (state.chosen = (state.chosen as PickPerson[]).filter((person) => person.user_id !== userId)));
	dom.render(PeopleForm, state as never);
	flushSync();
	return { state, ids, field: byLabel(state.label as string), list: dom.queryByRole('listbox', 'People')! };
}

const options = (list: HTMLElement) => [...list.querySelectorAll<HTMLElement>('[role="option"]')];

describe('PeopleForm', () => {
	describe('starting a private room', () => {
		it('lists people as options of a listbox the field controls, with who you already talk to offered to open', () => {
			const { field, list } = render();
			expect(queryByText('New private room')).not.toBeNull();
			expect(field.getAttribute('aria-controls')).toBe(list.id);
			expect(list.getAttribute('aria-multiselectable')).toBe('true');
			expect(field.getAttribute('role')).toBe('combobox');
			expect(options(list).map((option) => [
				option.querySelector('.ap-pick-who')?.textContent, option.querySelector('.ap-pick-tag')?.textContent, option.getAttribute('aria-selected')
			])).toEqual([['Bob@bob', undefined, 'false'], ['Carol@carol', 'Already talking · Open', 'false'], ['DevCan’t be added', undefined, 'false']]);
			// Nothing is submitted with no one picked.
			expect(dom.button('Go').disabled).toBe(true);
		});

		it('moves through the people with the arrows, picks with Enter, and takes the last chip back with Backspace', () => {
			const { state, ids, field, list } = render();
			dom.press(field, 'ArrowDown');
			flushSync();
			expect(field.getAttribute('aria-activedescendant')).toBe(options(list)[0].id);
			expect(dom.press(field, 'Enter')).toBe(false);
			flushSync();
			expect(ids()).toEqual(['bob']);
			expect(options(list)[0].getAttribute('aria-selected')).toBe('true');
			expect(dom.button('Go').disabled).toBe(false);
			// Carol, with someone picked already, joins the group rather than opening her conversation.
			dom.press(field, 'ArrowDown');
			dom.press(field, 'Enter');
			flushSync();
			expect(ids()).toEqual(['bob', 'carol']);
			expect(state.onopen).not.toHaveBeenCalled();
			// Two picked: a Name.
			expect(byLabel('Name')).toBeTruthy();
			dom.press(field, 'Backspace');
			flushSync();
			expect(ids()).toEqual(['bob']);
			expect(queryByText('Name')).toBeNull();
			// A chip's × takes it out too.
			dom.button('Remove Bob').click();
			flushSync();
			expect(ids()).toEqual([]);
		});

		it('picks a person typed for at once, and opens the conversation you already have with one picked alone', () => {
			const { state, ids, field, list } = render();
			dom.type(field, 'car');
			// Typing puts the keyboard on the first match.
			expect(field.getAttribute('aria-activedescendant')).toBe(options(list)[0].id);
			state.people = [carol];
			flushSync();
			dom.press(field, 'Enter');
			flushSync();
			expect(state.onopen).toHaveBeenCalledWith('carol');
			expect(ids()).toEqual([]);
			expect(state.query).toBe('');
		});

		it('submits the people picked, and at the limit offers your private rooms to leave instead', async () => {
			const { state } = render({ chosen: [bob], quota: { used: 2, max: 5 } });
			expect(queryByText('2 of 5')).not.toBeNull();
			await dom.submit();
			expect(state.onsubmit).toHaveBeenCalledOnce();
			dom.unmount();
			const onleaveroom = vi.fn();
			render({ chosen: [bob], quota: { used: 5, max: 5 }, full: [{ id: 'p1', name: 'Dev', faces: [{ user_id: 'dev' }], detail: 'Quiet for a week' }], fullMore: 4, onleaveroom });
			expect(dom.byRole('alert').textContent).toMatch(/You’re in 5 private rooms, the most this server allows at once\.\s*Leave one to start another\./);
			expect(dom.queryByRole('listbox')).toBeNull();
			expect(dom.button('Go').disabled).toBe(true);
			expect(queryByText('and 4 more')).not.toBeNull();
			dom.button('Leave Dev').click();
			expect(onleaveroom).toHaveBeenCalledWith('p1');
		});
	});

	describe('adding to a room', () => {
		const add = (props: Record<string, unknown> = {}) => render({ ...adding, name: undefined, onopen: undefined, people: [bob, carol], ...props });

		it('picks people as for a private room, named for the room, and adds them: no Name, and no conversation to open', async () => {
			const { state, ids, field, list } = add();
			expect(queryByText('Add people to design')).not.toBeNull();
			expect(field.getAttribute('aria-controls')).toBe(list.id);
			// Picking someone you already talk to adds them like anyone else: nothing here opens a conversation.
			expect(list.querySelector('.ap-pick-tag')).toBeNull();
			dom.press(field, 'ArrowDown');
			dom.press(field, 'Enter');
			flushSync();
			expect(ids()).toEqual(['bob']);
			dom.type(field, 'car');
			state.people = [carol];
			flushSync();
			dom.press(field, 'Enter');
			flushSync();
			expect(ids()).toEqual(['bob', 'carol']);
			expect(queryByText('Name')).toBeNull();
			await dom.submit();
			expect(state.onsubmit).toHaveBeenCalledOnce();
			dom.press(field, 'Backspace');
			flushSync();
			expect(ids()).toEqual(['bob']);
		});

		it('leaves Enter to an input method while it composes a name, as Safari after compositionend too', () => {
			const { state, ids, field } = add();
			dom.type(field as HTMLInputElement, 'ぼ');
			expect(dom.press(field, 'Enter', { isComposing: true })).toBe(true);
			expect(dom.press(field, 'Enter', { keyCode: 229 })).toBe(true);
			flushSync();
			expect(ids()).toEqual([]);
			expect(state.onpick).not.toHaveBeenCalled();
		});

		it('picks everyone in a set, such as a role, together, and puts them back together once all are picked', () => {
			const mods: PickPerson = { user_id: 'mod', name: '@mod', group: ['bob', 'carol'], detail: '2 people with this role' };
			const { state, list } = add({ people: [mods, bob, carol] });
			state.onpickgroup = vi.fn((userIds: string[]) => {
				const ids = (state.chosen as PickPerson[]).map((person) => person.user_id);
				state.chosen = userIds.every((id) => ids.includes(id)) ? [] : [bob, carol];
			});
			flushSync();
			const row = () => list.querySelectorAll('[role="option"]')[0];
			expect(row().querySelector('.ap-pick-group-glyph')).not.toBeNull();
			expect(row().textContent).toContain('2 people with this role');
			expect(row().getAttribute('aria-selected')).toBe('false');
			(row() as HTMLElement).click();
			flushSync();
			expect(state.onpickgroup).toHaveBeenCalledWith(['bob', 'carol']);
			expect(state.onpick).not.toHaveBeenCalled();
			expect(row().getAttribute('aria-selected')).toBe('true');
		});

		it('waits while it works, says what went wrong, and what the list says with no one in it', () => {
			add({ chosen: [bob, carol], status: 'saving', action: 'Adding…', error: 'Unable to add Carol: Denied.' });
			expect(dom.button('Adding…').disabled).toBe(true);
			expect(dom.button('Cancel').disabled).toBe(true);
			expect(dom.byRole('alert').textContent).toBe('Unable to add Carol: Denied.');
			dom.unmount();
			add({ people: [], empty: 'No one else to add yet' });
			expect(queryByText('No one else to add yet')).not.toBeNull();
		});
	});

	it('offers Hide guests where there are guests, for either use, beside a private room’s quota', () => {
		const { state } = render({ guests: true, hideGuests: true, quota: { used: 1, max: 5 } });
		const box = byLabel<HTMLInputElement>('Hide guests');
		expect(box.checked).toBe(true);
		expect(box.closest('.ap-pick-start')?.querySelector('.ap-quota')?.textContent?.trim()).toBe('1 of 5');
		box.click();
		flushSync();
		expect(state.hideGuests).toBe(false);
		dom.unmount();
		render({ ...adding, name: undefined, onopen: undefined });
		expect(queryByText('Hide guests')).toBeNull();
	});
});
