// @vitest-environment jsdom
import { flushSync } from 'svelte';
import { describe, expect, it } from 'vitest';
import { FilterField, scopeQuery } from './filter-field.svelte';
import type { KnownRoom } from './room-search';

const known: KnownRoom[] = [
	{ id: 'general', title: 'General', joined: true },
	{ id: 'gear', title: 'Gear talk', joined: true, parentRoomId: 'general' }
];

function setup(rooms = true, query = '') {
	const state = $state({ query, caret: query.length, rooms });
	const placed: number[] = [];
	let field!: FilterField;
	const stop = $effect.root(() => {
		field = new FilterField({
			get query() { return state.query; },
			set query(value) { state.query = value; },
			get caret() { return state.caret; },
			get rooms() { return state.rooms; },
			people: () => [{ id: 'ada', name: 'Ada' }],
			roomSuggestions: known.map(({ id, title }) => ({ id, title })),
			byId: new Map(known.map((room) => [room.id, room])),
			place: (at) => {
				placed.push(at);
				state.caret = at;
			}
		});
	});
	flushSync();
	return { state, field, placed, stop };
}

/** A key in a field holding `value`, the caret at its end unless `at` says. */
function key(field: FilterField, value: string, name: string, active?: string, at = value.length): { taken: boolean; event: KeyboardEvent } {
	const input = document.createElement('input');
	input.value = value;
	input.setSelectionRange(at, at);
	const event = new KeyboardEvent('keydown', { key: name, cancelable: true });
	Object.defineProperty(event, 'target', { value: input });
	return { taken: field.key(event, active), event };
}

describe('FilterField', () => {
	it('suggests rooms for room:, not threads, while rooms are found, and takes one with Enter', () => {
		const { state, field, stop } = setup(true, 'room:ge');
		expect(field.suggesting).toBe(true);
		expect(field.roomsFound.map((room) => room.id)).toEqual(['general']);
		expect(field.shown('list')).toEqual({ list: 'list', option: 'list-0' });
		expect(key(field, state.query, 'Enter').taken).toBe(true);
		expect(state.query).toBe('room:#general ');
		expect(state.caret).toBe('room:#general '.length);
		stop();
	});

	it('suggests threads too, and people for user:, finding messages; only rooms, finding rooms', () => {
		const { state, field, stop } = setup(false, 'room:ge');
		expect(field.roomsFound.map((room) => room.id)).toEqual(['gear', 'general']);
		state.query = 'user:a';
		state.caret = state.query.length;
		flushSync();
		expect(field.peopleFound.map((person) => person.id)).toEqual(['ada']);
		state.rooms = true;
		flushSync();
		expect(field.suggesting).toBe(false);
		stop();
	});

	it('puts the suggestions away with Escape, until what is typed changes', () => {
		const { state, field, stop } = setup(true, 'room:g');
		key(field, state.query, 'Escape');
		flushSync();
		expect(field.suggesting).toBe(false);
		state.query = 'room:ge';
		state.caret = state.query.length;
		flushSync();
		expect(field.suggesting).toBe(true);
		stop();
	});

	it('goes to a room’s threads with → at the end of the field, and back with Backspace', () => {
		const { state, field, placed, stop } = setup(true, 'gen');
		// Not on a thread, nor with the caret short of the end.
		expect(key(field, state.query, 'ArrowRight', 'gear').taken).toBe(false);
		expect(key(field, state.query, 'ArrowRight', 'general', 1).taken).toBe(false);
		const { taken, event } = key(field, state.query, 'ArrowRight', 'general');
		expect([taken, event.defaultPrevented]).toEqual([true, true]);
		expect(state.query).toBe(scopeQuery('general'));
		expect(placed).toEqual([state.query.length]);
		flushSync();
		// Words after it: Backspace is the field's own.
		expect(key(field, `${state.query}de`, 'Backspace').taken).toBe(false);
		expect(key(field, state.query, 'Backspace').taken).toBe(true);
		expect(state.query).toBe('');
		expect(placed.at(-1)).toBe(0);
		stop();
	});

	it('leaves → and Backspace to the field finding messages', () => {
		const { state, field, stop } = setup(false, 'room:#general ');
		expect(key(field, state.query, 'Backspace').taken).toBe(false);
		expect(state.query).toBe('room:#general ');
		stop();
	});
});
