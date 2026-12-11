// @vitest-environment jsdom
import { flushSync, type Component } from 'svelte';
import { afterEach, describe, expect, it } from 'vitest';
import type { ClientSnapshot } from '$lib/protocol/client';
import { deploy, resetAppPage } from '$lib/test/app-page.svelte';
import { render } from '$lib/test/dom';
import type { BackfillJob } from '$lib/ui/backfill.svelte';
import { FeedbackState } from '$lib/ui/feedback.svelte';
import type { SessionView } from '$lib/ui/session.svelte';
import ConnectionNotice from './ConnectionNotice.svelte';
import EditorsPrompt from './EditorsPrompt.svelte';
import InstallPrompt from './InstallPrompt.svelte';
import JobBar from './JobBar.svelte';
import NotifyPrompt from './NotifyPrompt.svelte';
import OfflineBanner from './OfflineBanner.svelte';
import Toasts from './Toasts.svelte';
import UpdateNotice from './UpdateNotice.svelte';

/**
 * The notices sheet (src/lib/design/previews/Notices.html) shows the app's own notices beside the design system's. The
 * app's (these components) aren't in the design bundle, as they read the page's state, so the sheet shows them as they
 * draw: this renders each in the states the sheet shows and writes their markup to notices-app.js, which the sheet reads.
 *
 * It's a shortcut for iterating on notices, not a check: it runs only under `npm run notices` (APRON_NOTICES=1), which
 * also builds the design bundle and screenshots the sheet. notices-app.js isn't committed.
 */

afterEach(resetAppPage);

// The app has no Node types, so Node's modules load by name, as in tokens.test.ts.
const fsModule = 'node:fs';
const { writeFileSync } = (await import(/* @vite-ignore */ fsModule)) as { writeFileSync: (path: string, data: string) => void };
const asked = Boolean((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env.APRON_NOTICES);

const none = () => undefined;

/** A connection's state, as ConnectionNotice reads it. */
function session(connection: 'connecting' | 'reconnecting', snapshot: Partial<ClientSnapshot>, attention = true): SessionView {
	return {
		connection,
		reconnectNeedsAttention: attention,
		reconnectQuiet: false,
		waitingToReconnect: false,
		starting: false,
		stalled: false,
		offlineShown: false,
		snapshot: { status: connection, authenticated: false, disconnectedAt: 1, retryAfterMs: 0, ...snapshot } as ClientSnapshot
	} as unknown as SessionView;
}

function toasts(set: (feedback: FeedbackState) => void, error?: string) {
	const feedback = new FeedbackState();
	set(feedback);
	return { feedback, error, ondismisserror: none };
}

/** Each notice the app draws itself, in the states the sheet shows: its key there, the component and its props. */
const SCENARIOS: [key: string, component: Component<any>, props: Record<string, unknown>][] = [
	['toast-pending', Toasts, toasts((feedback) => feedback.pending('Moving 3 messages…'))],
	['toast-error', Toasts, toasts((feedback) => feedback.error(new Error('Couldn’t send that message: the server says the room is read-only for guests.')))],
	['toast-connection-error', Toasts, toasts(none, 'Couldn’t reach the server: the connection was refused.')],
	['job-loading', JobBar, { job: { state: 'loading', loaded: 1200, estimate: 4800 } satisfies BackfillJob, oncancel: none, ondismiss: none, onretention: none }],
	['job-retention', JobBar, { job: { state: 'retention', loaded: 0, days: 30 } satisfies BackfillJob, oncancel: none, ondismiss: none, onretention: none }],
	['job-failed', JobBar, { job: { state: 'failed', loaded: 0, error: 'Too many requests' } satisfies BackfillJob, oncancel: none, ondismiss: none }],
	['connection-reconnecting', ConnectionNotice, { session: session('reconnecting', { error: undefined }), onretry: none }],
	['connection-lost', ConnectionNotice, { session: session('reconnecting', { error: 'Connection lost' }), onretry: none }],
	['connection-held', ConnectionNotice, { session: session('reconnecting', { error: 'Your session ended', held: true, signInNeeded: 'email' } as Partial<ClientSnapshot>), onretry: none }],
	['offline', OfflineBanner, { ondismiss: none }],
	['update', UpdateNotice, {}],
	['notify', NotifyPrompt, { from: 'Ada', room: 'General', whenClosed: true, pointer: true, onaccept: none, ondecline: none }],
	['install', InstallPrompt, { way: 'ios-safari', alerts: true, oninstall: none, ondecline: none }],
	['editors', EditorsPrompt, { names: ['Ada', 'Grace'], onshare: none, onsend: none, oncancel: none }]
];

/** The markup without Svelte's comments, its ids numbered per notice: they count up across every test in a run. */
const markup = (root: HTMLElement) =>
	root.innerHTML
		.replace(/<!--[\s\S]*?-->/g, '')
		.replace(/\bc\d+-/g, 'n-')
		.trim();

describe.runIf(asked)('the notices sheet', () => {
	it('draws the app’s notices into notices-app.js', async () => {
		deploy.newer = true;
		const drawn: Record<string, string> = {};
		for (const [key, component, props] of SCENARIOS) {
			const root = render(component, props);
			// UpdateNotice shows once a check finds the newer deploy, as a chunk that failed to load asks for.
			if (component === UpdateNotice) window.dispatchEvent(new Event('vite:preloadError'));
			for (let turn = 0; turn < 5; turn += 1) await Promise.resolve();
			flushSync();
			drawn[key] = markup(root);
			expect(drawn[key], key).not.toBe('');
		}
		const file = [
			'// @ts-nocheck',
			'// Generated by `npm run notices` (src/lib/components/notices-sheet.svelte.test.ts): the app’s own notices as they draw, for Notices.html.',
			`window.APRON_NOTICES = ${JSON.stringify(drawn, null, '\t')};`,
			''
		].join('\n');
		writeFileSync('src/lib/design/previews/notices-app.js', file);
	});
});
