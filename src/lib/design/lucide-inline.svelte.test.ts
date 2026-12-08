// @vitest-environment jsdom
import type { Component } from 'svelte';
import { flushSync } from 'svelte';
import { describe, expect, it } from 'vitest';
import Bold from '@lucide/svelte/icons/bold';
import Pencil from '@lucide/svelte/icons/pencil';
import Play from '@lucide/svelte/icons/play';
import Smile from '@lucide/svelte/icons/smile';
import X from '@lucide/svelte/icons/x';
import { inlineLucide, lucideEdits, lucideIcon, lucideMarkup } from '../../../scripts/lucide-inline';
import * as dom from '$lib/test/dom';

/**
 * Components' lucide icons are drawn as static markup at build time (`lucideInline`, scripts/lucide-inline.ts): the
 * `<svg>` lucide's own component draws for the same props, so nothing changes to the eye or to assistive tech. These
 * compare the two, and check that every component's icons are inlined, so none is left to lucide's component (~900
 * calls each to draw).
 */

// Lucide's own attributes but for the size, as apron.css sets them on `.lucide` for an inlined icon: read from it, so a
// change there is a change here. (Read from disk: Vitest hands CSS imports over empty, and the app has no Node types.)
const fsModule = 'node:fs';
const { readFileSync } = (await import(/* @vite-ignore */ fsModule)) as { readFileSync: (path: string, encoding: 'utf8') => string };
const rule = /^\.lucide \{([^}]*)\}/m.exec(readFileSync('src/lib/design/apron.css', 'utf8'))?.[1] ?? '';
const LUCIDE_CSS = Object.fromEntries(rule.split(';').map((part) => part.split(':').map((side) => side.trim())).filter(([name]) => name));

/**
 * What an `<svg>` draws: its attributes (an inlined one's with `.lucide`'s and its `style` as lucide sets them), the
 * classes it's given (lucide's naming ones aside: `lucide-<name>`, `lucide-icon`), and its shapes.
 */
function described(svg: Element) {
	const own = Object.fromEntries([...svg.attributes].filter((a) => !['class', 'style', 'xmlns'].includes(a.name)).map((a) => [a.name, a.value]));
	const styled = Object.fromEntries((svg.getAttribute('style') ?? '').split(';').filter(Boolean).map((rule) => rule.split(':').map((part) => part.trim())));
	const attrs = svg.classList.contains('lucide') && !svg.hasAttribute('stroke') ? { ...LUCIDE_CSS, ...own, ...styled } : { ...own, ...styled };
	const classes = [...svg.classList].filter((name) => name === 'lucide' || !name.startsWith('lucide')).toSorted();
	const shapes = [...svg.children].map((child) => [child.tagName.toLowerCase(), Object.fromEntries([...child.attributes].map((a) => [a.name, a.value]))]);
	return { attrs, classes, shapes };
}

/** Lucide's component drawn with `props`, described. */
function drawn(icon: Component<never>, props: Record<string, unknown>) {
	const root = dom.render(icon, props as never);
	flushSync();
	const svg = root.querySelector('svg')!;
	dom.unmount(root);
	return described(svg);
}

/** The markup inlined for `name` with props as written in a component, described. */
function inlined(name: string, written: [string, string | null][]) {
	// The props here are literals: `{15}` as Svelte would set it.
	const markup = lucideMarkup(lucideIcon(name), written)!.replace(/=\{([^{}]*)\}/g, (_, value: string) => `="${value}"`);
	return described(new DOMParser().parseFromString(markup, 'image/svg+xml').documentElement);
}

describe('lucide icons inlined', () => {
	it.each([
		['bold, as it comes', Bold, 'bold', {}, []],
		['sized, its stroke set, hidden, with classes', Pencil, 'pencil', { size: 15, strokeWidth: 1.8, 'aria-hidden': 'true', class: 'ap-icon mine' }, [['size', '{15}'], ['strokeWidth', '{1.8}'], ['aria-hidden', '"true"'], ['class', '"ap-icon mine"']]],
		['filled and stroked, named and given a role', Play, 'play', { size: 16, fill: 'currentColor', role: 'img', 'aria-label': 'Play' }, [['size', '{16}'], ['fill', '"currentColor"'], ['role', '"img"'], ['aria-label', '"Play"']]],
		['an old name, as the icon it now is', Smile, 'smile', { size: 18 }, [['size', '"18"']]],
		['width over size, stroke over color, a stroke width written as its attribute', X, 'x', { size: 20, width: 10, color: 'red', stroke: 'blue', 'stroke-width': '3' }, [['size', '{20}'], ['width', '{10}'], ['color', '"red"'], ['stroke', '"blue"'], ['stroke-width', '"3"']]]
	] as const)('draws %s as lucide does', (_, component, name, props, written) => {
		expect(inlined(name, written as never)).toEqual(drawn(component as Component<never>, props));
	});

	it('inlines a self-closing tag and drops the import nothing else uses; leaves what it can’t read', () => {
		const source = [
			'<script lang="ts">',
			"\timport Bold from '@lucide/svelte/icons/bold';",
			"\timport Play from '@lucide/svelte/icons/play';",
			"\tconst tools = [{ icon: Play }];",
			'</script>',
			'<p>Bold text</p>',
			'<Bold size={18} class={["a", on && "b"]} />',
			'<Play {...rest} />'
		].join('\n');
		const out = inlineLucide(source);
		expect(out).not.toContain('icons/bold');
		// A number as text, so the size is in the markup Svelte clones, not set on each icon drawn.
		expect(out).toMatch(/<svg width="18" height="18" /);
		expect(out).toMatch(/<svg [^>]*class=\{\["lucide", \["a", on && "b"\]\]\}/);
		expect(out).toContain('<p>Bold text</p>');
		// Spread, and passed around as a value: left to lucide's component, its import kept.
		expect(out).toContain('<Play {...rest} />');
		expect(out).toContain('icons/play');
	});

	it('keeps an import used where only a parser sees it, and sizes an icon whose size is an expression as lucide would', () => {
		const source = [
			'<script lang="ts">',
			"\timport Link from '@lucide/svelte/icons/link';",
			"\tconst pick = (s: string) => (/^https?:\\/\\//.test(s) ? Link : undefined);",
			'</script>',
			'<Link size={big ? 20 : undefined} />'
		].join('\n');
		const out = inlineLucide(source);
		expect(out).toContain('icons/link');
		expect(out).toContain('width={(big ? 20 : undefined) ?? 24}');
	});

	it('maps what it hands on back to where it was written', () => {
		const source = ['<script lang="ts">', "\timport Bold from '@lucide/svelte/icons/bold';", '\tconst after = 1;', '</script>', '<Bold size={18} /><p>{after}</p>'].join('\n');
		const edits = lucideEdits(source)!;
		const out = edits.toString();
		const { mappings } = edits.generateDecodedMap({ hires: true });
		// Where the text at `needle` in what's handed on was written: its line (from 1) and column.
		const at = (needle: string) => {
			const index = out.indexOf(needle);
			const line = out.slice(0, index).split('\n').length - 1;
			const column = index - out.lastIndexOf('\n', index - 1) - 1;
			const segment = mappings[line].findLast(([generated]) => generated <= column)!;
			return { line: segment[2]! + 1, column: segment[3]! + (column - segment[0]) };
		};
		// The import is gone, a line up; and the <p> follows a longer <svg>: both still point where they're written.
		expect(at('const after')).toMatchObject({ line: 3, column: 1 });
		expect(at('<p>')).toMatchObject({ line: 5, column: source.split('\n')[4].indexOf('<p>') });
	});

	it('leaves no component drawing a lucide icon at run time', () => {
		const sources = import.meta.glob<string>('/src/**/*.svelte', { query: '?raw', import: 'default', eager: true });
		expect(Object.keys(sources).length).toBeGreaterThan(50);
		const left = Object.entries(sources).filter(([, code]) => /@lucide\/svelte\/icons\//.test(inlineLucide(code))).map(([path]) => path);
		expect(left).toEqual([]);
	});
});
