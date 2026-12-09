import { defineConfig } from '@playwright/test';
import { availableParallelism } from 'node:os';
// The QA scripts' browser lookup: QA_CHROMIUM, else playwright-core's build under PLAYWRIGHT_BROWSERS_PATH.
import { chromiumPath } from '../scripts/qa/lib/browser.js';

/**
 * The browser suite: the built app's `/__preview` route (the full client on the in-memory protocol server),
 * driven by Playwright. `npm run e2e` builds and runs it; see scripts/qa/README.md. CI runs the short run below.
 *
 * `E2E_URL` tests a build served elsewhere; `E2E_BUILD` serves another build directory (default `build/`).
 *
 * `E2E_TIER=short` (`npm run e2e:short`) is the run between iterations: it leaves out the slow files below, the
 * tests tagged `@full`, and the interop contract's check. Its scenes still run, in parallel with the rest, but without
 * recording what they show for the check, which was most of their time: each walks a whole flow and asserts on the way,
 * as reply-and-react caught a click lost after the keyboard (#250).
 * The full run (`npm run e2e`) is for before merging.
 */
const short = process.env.E2E_TIER === 'short';
/** Whole files the short run leaves out: layout over many viewports, axe scans, and paths that wait on real timers. */
const FULL_ONLY = /\/(layout|a11y|background-loading|reconnect|history)\.spec\.ts$/;

export default defineConfig({
	testDir: '.',
	testMatch: '*.spec.ts',
	outputDir: '../.qa/e2e/results',
	globalSetup: './global-setup.ts',
	fullyParallel: true,
	// One per CPU, up to 8: Playwright's default (half the CPUs) left a 4-CPU machine, such as a CI runner, waiting on 2,
	// and 4 take about a quarter less time there. From 16 CPUs up it is the default again.
	workers: Math.min(availableParallelism(), 8),
	forbidOnly: true,
	// No retries: a flaky test is a finding, not something to paper over. `--retries 1` while investigating.
	retries: 0,
	timeout: 20_000,
	expect: { timeout: 5_000 },
	reporter: [['list'], ['html', { outputFolder: '../.qa/e2e/report', open: 'never' }]],
	grepInvert: short ? /@full/ : undefined,
	projects: [
		{ name: 'app', testIgnore: short ? [/contract/, FULL_ONLY] : /contract/ },
		// The interop contract: the scenes record what they show, then the check reads the records (the full run only).
		// Without the check, the scenes only walk their flows and assert: looking for every entry is most of their time.
		{ name: 'contract-scenes', testMatch: 'contract-scenes.spec.ts', timeout: 60_000, metadata: { record: !short } },
		...(short ? [] : [{ name: 'contract', testMatch: 'contract.spec.ts', dependencies: ['contract-scenes'] }])
	],
	use: {
		browserName: 'chromium',
		launchOptions: { executablePath: chromiumPath() },
		locale: 'en-US',
		timezoneId: 'UTC',
		contextOptions: { reducedMotion: 'reduce' },
		viewport: { width: 1280, height: 800 },
		// A failed test's trace. CI keeps the full one (DOM snapshots and screencast), as a rare failure there can't be run
		// again to look closer. Locally it keeps the actions, console and network, with the failure's screenshot and
		// error context: recording snapshots of every test, passed or not, was about a quarter of the run. `E2E_TRACE=full`
		// records them, to chase a flake.
		trace: process.env.CI || process.env.E2E_TRACE === 'full' ? 'retain-on-failure' : { mode: 'retain-on-failure', screenshots: false, snapshots: false },
		// No service worker unless a test asks for one (`offline`, `drafts`): each test's page is a first visit, whose
		// worker would download and cache every file of the app (~85 requests, 2.5 MB) as the test runs, about a sixth of
		// the run's time. It also takes over the page's fetches, out of reach of its routes (see `media-gate`).
		serviceWorkers: 'block',
		screenshot: 'only-on-failure'
	}
});
