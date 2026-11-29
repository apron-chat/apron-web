import { describe, expect, it } from 'vitest';

/**
 * The design system's icons are lucide's, each drawn from lucide's data at build time (`lucideInline`, checked in
 * lucide-inline.svelte.test.ts), so they can't drift apart: no component writes an icon's shapes itself, and
 * Icons.svelte, the icons handed around as values, is lucide's tags.
 */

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

	it('leaves every icon to lucide: no component draws one’s shapes itself', () => {
		expect(Object.keys(components).length).toBeGreaterThan(50);
		const drawn = Object.entries(components).filter(([, text]) => /<svg[^>]*viewBox=["']0 0 24 24["']/.test(text)).map(([path]) => path);
		expect(drawn).toEqual([]);
	});
});
