/**
 * Stands in for `$app/state` and `$app/navigation` in the rune tests (`vite.config.ts` points both here), for
 * components that keep a history entry or offer an update: `pushState` sets `page.state` as SvelteKit's does, and a
 * test plays Back by setting it back; `updated` finds a newer deploy once `deploy.newer` says there is one. Tests in a
 * worker share it, so `resetAppPage()` after a test that changes it.
 */
export const page = $state({ state: {} as App.PageState });

export const pushes: App.PageState[] = [];

export function pushState(_url: string, state: App.PageState): void {
	pushes.push(state);
	page.state = state;
}

/** Whether a newer deploy is out, for `updated.check` to find, and how many checks asked. */
export const deploy = { newer: false, checks: 0 };

let found = $state(false);

/** SvelteKit's `updated`: a newer deploy is out once `check` finds one (`version.json`). */
export const updated = {
	get current(): boolean {
		return found;
	},
	async check(): Promise<boolean> {
		deploy.checks += 1;
		if (deploy.newer) found = true;
		return deploy.newer;
	}
};

export function resetAppPage(): void {
	page.state = {};
	pushes.length = 0;
	deploy.newer = false;
	deploy.checks = 0;
	found = false;
}
