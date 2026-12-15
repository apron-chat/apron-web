# Working on apron-web

The repo needs Node 24 or later (`engine-strict`).

## Testing while you iterate

Run only the tests that cover what you changed. Leave the full suites for the final check.

- **Unit tests:** `npm run test:changed` runs the tests that import, directly or not, a file changed since `origin/main`, uncommitted changes included (seconds, against ~15 s for all). Changing `package.json` or `vite.config.ts` runs them all. A whole directory, such as `npx vitest run src/lib/ui`, takes nearly as long as the full suite. Test files that use `vi.mock` run isolated on their own; nothing else is needed for them.
- **Types:** `npm run check` when you changed types or component props.
- **e2e:** the specs serve `build/`, so build the preview once and rebuild after app changes: `APRON_PREVIEW=1 npx vite build`. Then run the specs for what you touched: `npx playwright test -c e2e/playwright.config.ts e2e/<spec>.spec.ts`.
- **Broad UI changes:** use `npm run e2e:short` (about 3 min on 4 CPUs). It skips the slowest specs, tests tagged `@full` and the interop contract's check, but runs its scenes.
- **Perf budget:** while iterating, check only the probes your change affects: `npm run qa -- budget --build build --only <probe>,<probe>`.
- **Pills, toasts and cards:** `npm run notices` draws every notice on one sheet, at a wide and a phone width, and writes `.qa/notices/notices.html` with screenshots in light, dark and right to left (`--no-shots` skips them). Use it to review a change to any of them side by side; CI doesn't run it.

**Final check**, once, before pushing for review or merging:

```sh
npm test && npm run check && npm run e2e && npm run qa -- budget --build build
```

`npm run e2e` rebuilds `build/` with the preview, which the budget then uses.

**After the final check has passed**, don't run it all again for small follow-up changes (review fixes, renames, comments, a CSS tweak). Re-run what they touch:

- `npm run test:changed`, and `npm run check` if they change types or props.
- The e2e specs for the areas they touch. CI runs only the short run, so if they touch what a full-run-only spec covers (`layout`, `a11y`, `reconnect`, `history`, `background-loading`, or a test tagged `@full`), run that spec too.
- The perf budget only if they touch rendering, reactivity, CSS or startup code.

CI runs the unit tests, the short e2e run and the budget again on every push.

## Keeping the app fast

- **Run the perf budget** (`npm run qa -- budget --build build`) when a change touches rendering, reactivity, CSS or startup code. It compares exact counts (layouts, style recalcs, JS calls, DOM nodes, requests, startup JS, heap at load, and the heap, DOM nodes and listeners each interaction leaves behind) against `scripts/qa/perf-budget.json`, and CI runs it too. It runs only in the Chromium the baseline was recorded with: `npx playwright-core install chromium` installs it.
  - If it fails, find the cause before anything else.
  - It keeps its whole report in `.qa/budget/report.txt`, and ends with the counts over budget. Read the report rather than running the budget again to see output you cut off.
  - A subagent reviewing a change doesn't run the budget; the agent that made the change does.
  - Run `--update --changed` only when the cost is intended or a saving is real (it records only counts that moved past their slack, and new ones). Say which in the commit message.
- **Measure in counts, not timings.** Timings on a shared machine swing by tens of percent. `qa perf` and `qa prof` are for digging further (see `scripts/qa/README.md`).
- **Reactivity:** each client snapshot is a new object.
  - Read the session's parts (`session.rooms`, `session.activeRoom`, `session.room(id)`), not `session.snapshot`. Anything that reads the whole snapshot re-runs on every message.
  - Keep derived arrays and objects the same when their contents are the same (`steady()` in `Sidebar.svelte` and `src/lib/ui/timeline.ts`), so rows don't redraw.
  - Effects that read layout (`scrollHeight`, `getComputedStyle`, `getBoundingClientRect`) force a layout each time they run. Run them only when what they measure can have changed.
- **CSS:** avoid `:has()` on large subtrees; a class set from state is cheaper. Keep `prefers-reduced-motion` rules specific enough to win.
- **Startup:** new code loads with the app unless it is imported on demand (`src/lib/components/lazy.ts`). Watch `startupJsKB` in the budget.
  - CI also checks the JS a production build loads to start (`npm run build && npm run qa -- startup-budget --build build`); `--update --changed` it only for an intended cost or a real saving.
  - When you change what loads on demand or what the first screen draws, run `npx playwright test -c e2e/playwright.config.ts e2e/startup.spec.ts` (code held back until it arrives, and the first painted frame).
  - To time startup, compare builds with `npm run qa -- startup --build <before> --build build --rtt 150` (a phone's repeat visit by default; see `scripts/qa/README.md`).
- **Proposing optimizations and tradeoffs:** a speed-up must not change what users see or do.
  - When one would (a screen that loads late, a feature unavailable until something arrives), or when it costs much more code or storage than it saves, don't commit it.
  - Propose it instead, with the measured before/after counts, what users would notice, and a recommendation.
  - Report leads you found but didn't pursue, with numbers, rather than dropping them.

## Pull requests and HISTORY.md

We squash-merge, so a PR's title and description become its commit on main. Keep them true to what the branch does, including changes made in review, until it merges.

If users of Apron would notice the change or need to know about it, add it to `HISTORY.md` in the same PR by following the prompt at the top of that file. If you can start a subagent, give the task to a fresh one: pass it the prompt, `git diff origin/main`, and the PR's description, but not your own summary, then review what it writes. A fresh reader judges the change by what it does for users, not by how you think of it.
