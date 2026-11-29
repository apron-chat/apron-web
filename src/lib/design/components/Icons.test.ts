import { describe, expect, it } from 'vitest';
import { lucideIcon, type Shape } from '../../../../scripts/lucide-inline';

/**
 * The design system's icons are lucide's, each drawn from lucide's data at build time (`lucideInline`, checked in
 * lucide-inline.svelte.test.ts), so they can't drift apart: no component writes an icon's shapes itself, and
 * Icons.svelte, the icons handed around as values, is lucide's tags. apron.css draws a few as mask data URIs, where
 * no markup can hold one (a message body is a sanitized string): each is exactly one of lucide's. And icons.md lists
 * every icon in use and where, so a new one shows in a diff, beside the one it might duplicate.
 */

// Lucide's icon names, from its files (the app has no Node types: hence the indirection).
const fsModule = 'node:fs';
const { readdirSync, readFileSync } = (await import(/* @vite-ignore */ fsModule)) as { readdirSync(path: URL): string[]; readFileSync(path: URL, encoding: 'utf8'): string };
const LUCIDE = new URL('../../../../node_modules/@lucide/svelte/dist/icons/', import.meta.url);
const CSS = ['apron.css', 'rail.css'].map((file) => [file, readFileSync(new URL(`../${file}`, import.meta.url), 'utf8')] as const);

/** Shapes as one string, attributes in lucide's order, to compare. */
const markup = (shapes: Shape[]) => shapes.map(([tag, attrs]) => `<${tag} ${Object.entries(attrs).filter(([name]) => name !== 'key').map(([name, value]) => `${name}="${value}"`).join(' ')}/>`).join('');

/** Every lucide icon by its shapes, to name a drawing by. */
function lucideByShapes(): Map<string, string> {
	const names = readdirSync(LUCIDE).filter((file) => file.endsWith('.svelte')).map((file) => file.slice(0, -'.svelte'.length));
	return new Map(names.map((name) => [markup(lucideIcon(name).node), name]));
}

/** Each icon a stylesheet draws as a data URI: where, its `<svg>`'s own attributes and its shapes as written. */
function cssIcons(): { where: string; svg: Record<string, string>; shapes: string }[] {
	return CSS.flatMap(([file, css]) => [...css.matchAll(/([.\w-]+)\s*\{[^{}]*?url\("data:image\/svg\+xml,([^"]*)"\)/g)].map(([, selector, data]) => {
		const svg = decodeURIComponent(data);
		const attrs = (text: string) => Object.fromEntries([...text.matchAll(/([\w-]+)='([^']*)'/g)].map(([, k, v]) => [k, v]));
		const shapes = [...svg.matchAll(/<(\w+) ([^>]*?)\s*\/>/g)].map(([, tag, text]) => [tag, attrs(text)] as Shape);
		return { where: `${file} ${selector}`, svg: attrs(/^<svg ([^>]*)>/.exec(svg)?.[1] ?? ''), shapes: markup(shapes) };
	}));
}

const ICONS = '/src/lib/design/components/Icons.svelte';
const components = import.meta.glob<string>('/src/**/*.svelte', { query: '?raw', import: 'default', eager: true });
const source = components[ICONS];
const icons = [...source.matchAll(/\{#snippet (\w+)\(\)\}(.*?)\{\/snippet\}/g)].map(([, name, body]) => ({ name, body }));

describe('Icons', () => {
	it('exports each icon it has, each one of lucide’s tags by its name', () => {
		expect(icons.length).toBeGreaterThan(0);
		const exported = source.match(/export \{([^}]*)\}/)?.[1].split(',').map((name: string) => name.trim()).filter(Boolean);
		expect(exported?.toSorted()).toEqual(icons.map(({ name }) => name).toSorted());
		for (const { name, body } of icons) {
			const tag = name[0].toUpperCase() + name.slice(1);
			const kebab = name.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
			expect(body, name).toBe(`<${tag} class="ap-icon" />`);
			expect(source, name).toContain(`import ${tag} from '@lucide/svelte/icons/${kebab}';`);
		}
	});

	it('draws each icon a stylesheet draws as one of lucide’s, exactly', () => {
		const icons = cssIcons();
		// Every one is read: none written another way (unquoted, in single quotes) slips past.
		expect(icons.length).toBe(CSS.reduce((count, [, css]) => count + (css.match(/data:image\/svg\+xml/g)?.length ?? 0), 0));
		const lucide = lucideByShapes();
		expect(icons.filter(({ shapes }) => !lucide.has(shapes)).map(({ where }) => where)).toEqual([]);
		// Drawn as lucide draws: its box, stroke width, caps and joins (the mask takes its colour from the text).
		for (const { where, svg } of icons) {
			expect({ ...svg, stroke: undefined }, where).toEqual({ xmlns: 'http://www.w3.org/2000/svg', viewBox: '0 0 24 24', fill: 'none', stroke: undefined, 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' });
		}
	});

	it('lists every icon in use and where (icons.md; `npx vitest run src/lib/design/components/Icons.test.ts -u` rewrites it)', async () => {
		const used = new Map<string, Set<string>>();
		const use = (name: string, where: string) => used.set(name, (used.get(name) ?? new Set()).add(where));
		for (const [path, text] of Object.entries(components)) {
			for (const [, name] of text.matchAll(/from ['"]@lucide\/svelte\/icons\/([a-z0-9-]+)['"]/g)) use(name, path.replace(/^\/src\/lib\//, ''));
		}
		const lucide = lucideByShapes();
		for (const { where, shapes } of cssIcons()) use(lucide.get(shapes) ?? '?', `design/${where}`);
		const rows = [...used].toSorted(([a], [b]) => a.localeCompare(b)).map(([name, where]) => `| \`${name}\` | ${[...where].toSorted().join('<br>')} |`);
		const text = [
			'# Icons in use',
			'',
			'Every icon Apron draws, all of them [lucide](https://lucide.dev/icons/)’s, and where. Before adding one, look here for',
			'one that already means the same thing. Written by `src/lib/design/components/Icons.test.ts`, which fails while this',
			'is out of date: `npx vitest run src/lib/design/components/Icons.test.ts -u` rewrites it.',
			'',
			'| Icon | Used in |',
			'|---|---|',
			...rows,
			''
		].join('\n');
		await expect(text).toMatchFileSnapshot('../icons.md');
	});

	it('leaves every icon to lucide: no component draws one’s shapes itself', () => {
		expect(Object.keys(components).length).toBeGreaterThan(50);
		const drawn = Object.entries(components).filter(([, text]) => /<svg[^>]*viewBox=["']0 0 24 24["']/.test(text)).map(([path]) => path);
		expect(drawn).toEqual([]);
	});
});
