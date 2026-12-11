// `npm run notices`: a shortcut for iterating on pills, toasts and cards. It draws the app's own notices into
// src/lib/design/previews/notices-app.js, builds the design bundle, and writes the notices sheet
// (src/lib/design/previews/Notices.html) as a page you can open plus screenshots in light, dark and right to left:
//
//   .qa/notices/notices.html
//   .qa/notices/{light,dark,rtl}.png
//
// --no-shots skips the screenshots. Either way it fails if a row can't draw or the page logs an error. It isn't a
// check CI runs.

import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { chromiumPath } from './qa/lib/browser.js';

const run = (cmd, args, env = {}) => execFileSync(cmd, args, { stdio: 'inherit', env: { ...process.env, ...env } });

run('npx', ['vitest', 'run', 'src/lib/components/notices-sheet.svelte.test.ts'], { APRON_NOTICES: '1' });
run('node', ['scripts/design-bundle.js']);

const bundle = resolve('dist-design/project/components');
const out = resolve('.qa/notices');
mkdirSync(out, { recursive: true });
const page = readFileSync(`${bundle}/Notices/preview.html`, 'utf8')
	.replace('<head>', `<head><link rel="stylesheet" href="${pathToFileURL(`${bundle}/bundle.css`)}"><script src="${pathToFileURL(`${bundle}/bundle.js`)}"></script><style>body { margin: 0; padding: 12px 20px; background: var(--bg-100); color: var(--ink); font-family: var(--font-ui, system-ui); }</style>`)
	.replace('<body>', '<body class="ap-root">');
const html = `${out}/notices.html`;
writeFileSync(html, page);
console.log(`\nnotices: ${html}`);

const shots = !process.argv.includes('--no-shots');
const browser = await chromium.launch({ executablePath: chromiumPath() });
let failed = false;
const views = [['light', 'light', 'ltr'], ['dark', 'dark', 'ltr'], ['rtl', 'light', 'rtl']];
for (const [name, theme, dir] of shots ? views : views.slice(0, 1)) {
	const tab = await browser.newPage({ viewport: { width: 1280, height: 900 }, colorScheme: theme });
	const errors = [];
	tab.on('pageerror', (e) => errors.push(e.message));
	tab.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
	await tab.goto(pathToFileURL(html).href);
	await tab.evaluate(([theme, dir]) => Object.assign(document.documentElement, { dir }).setAttribute('data-theme', theme), [theme, dir]);
	await tab.evaluate(() => document.fonts.ready);
	// Rows that couldn't draw say so in their cells.
	const missing = await tab.evaluate(() =>
		[...document.querySelectorAll('.nb-cell')]
			.filter((cell) => /Couldn’t draw|Run npm run notices/.test(cell.textContent))
			.map((cell) => `${cell.parentElement.querySelector('.nb-id').textContent}: ${cell.textContent.slice(0, 80)}`)
	);
	if (shots) await tab.screenshot({ path: `${out}/${name}.png`, fullPage: true });
	await tab.close();
	for (const line of [...errors, ...new Set(missing)]) console.error(`notices (${name}): ${line}`);
	failed ||= errors.length + missing.length > 0;
	if (shots) console.log(`notices: ${out}/${name}.png`);
}
await browser.close();
if (failed) process.exitCode = 1;
