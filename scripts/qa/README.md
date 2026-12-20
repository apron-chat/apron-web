# Visual and performance QA

Screenshots, pixel diffs and perf comparisons of the app on `/__preview`, which runs the full client
against the in-memory server (`src/lib/preview/memory-server.ts`), so nothing needs a backend; and the
browser tests in `e2e/` (`npm run e2e`, [below](#npm-run-e2e-the-browser-tests)). They run locally; CI runs
only the perf budget ([below](#qa-budget-the-perf-budget-in-ci)). Everything they write goes under `.qa/` (gitignored). `/__preview` exists only in builds made with
`APRON_PREVIEW=1` (and under `vite dev`): the QA snapshots and `npm run e2e` set it, and a production `npm run build`
leaves the page and its code out. To serve a build of your own here, make it with `APRON_PREVIEW=1 npm run build`.

```sh
npm run qa -- ab --base main                        # the redesign workflow (below)
npm run qa -- ab --base main --suite main,stress,edge --perf
npm run qa -- ab --base main --filter desktop--dark  # while iterating
npm run qa -- help                                  # every command and option
```

It needs Chromium: `QA_CHROMIUM=/path/to/chrome`, or the build playwright-core 1.64 expects
(chromium-1248) under `PLAYWRIGHT_BROWSERS_PATH` or Playwright's cache
(`npx playwright-core install chromium` installs it).

## `qa ab`: before and after a change

`qa ab --base <ref>` builds `<ref>` and your working tree (or `--head <ref>`) each in its own snapshot
under `.qa/snap/`, serves both on free ports, shoots every suite on both, and writes
`.qa/runs/<time>-<ref>/index.html`: each changed shot with before|after crops of each changed region and
links to the full screenshots and diff. It prints one line per suite, such as `main: 110/110 identical`.

- Snapshots: the ref comes from `git archive` (plus its `protocol` submodule commit when the local
  submodule has it), the working tree from its tracked and untracked files. Both link the checkout's
  `node_modules` (`--install` runs `npm ci` instead, for a base with other dependencies). A ref's build is
  cached by commit (`--rebuild` redoes it, `qa clean` drops them); the working tree's is removed after the
  run (`--keep` keeps it). Rebuilding the checkout mid-run can't change what a comparison serves.
- Each shot is taken on both builds back to back, alternating which goes first, so a busy machine slows
  both alike. Waits are fixed, so a scene can flake under load: a failing scene is retried
  (`--retries`, default 1), and everything that differed or failed is shot again on both sides; a
  difference that doesn't repeat is reported as flaky, not changed (`--no-recheck` skips this).
- `--jobs` (default 2) runs that many scenes at once; use 1 on a slow or busy machine.

## Other commands

```sh
npm run qa -- serve .qa/snap/<sha>/build                 # serve a build (prints its URL)
npm run qa -- shoot --url http://127.0.0.1:4173 --suite edge --out .qa/shots/mine --clean
npm run qa -- diff .qa/shots/base .qa/shots/mine          # summary + diff PNGs; exit 1 if any differ
npm run qa -- compare .qa/shots/base .qa/shots/mine --out .qa/cmp   # + crops and index.html
npm run qa -- perf --url http://127.0.0.1:4001 --url http://127.0.0.1:4002 --runs 7
npm run qa -- prof --url http://127.0.0.1:4001 --url http://127.0.0.1:4002
npm run qa -- sheet .qa/sheet.json                        # curated before/after panels as one PNG
```

- `perf` loads each URL in a fresh, cache-disabled context at 4× CPU throttle (`--cpu`), strictly
  interleaved (AB, BA, AB…), and measures load (ready, FCP, LCP, CLS, script/layout/style time, long
  tasks, heap, the tab's memory) and each of the suite's `interactions` (frames, worst and p95 frame, jank,
  layout/style/script time, the memory it leaves behind, the tab's memory after it; see "Memory" below). It prints `median [min–max]` per URL and the Δ against the first, marked `~` when the
  ranges overlap (noise), and writes all samples as JSON. Use several runs (5–7) and read the spread:
  the machine may be busy, and it warns when its load average is high. `--only load,type-composer` picks
  probes; `qa ab --perf` runs it on both builds and adds bundle sizes.
- Probes named `-busy` load an account at scale (the memory server's `manyRooms` and `filler` knobs: 40
  more rooms, 1500 messages in general), where costs that grow with rooms or history show. A probe
  without an `action` measures the load, which also counts `startupJsKB`: the JS the page parses to start.
- `prof` CPU-profiles page load and lists the functions whose self time changed most.
- `startup` times how long the first messages take to show, in wall time, strictly interleaved between builds:
  `npm run qa -- startup --build .qa/base --build build`. By default a **repeat visit on a phone** (the service
  worker's cached app, 390×844, 4× CPU), as most visits to an installed app are; `--visit first` starts from an
  empty cache, `--visit deploy` is a return after a deploy (the files a deploy renames, by `startup-budget`'s split,
  come from the network; it needs builds made with this checkout's `vite.config.ts`: a copied build reads
  its map from `<dir>.chunk-sources.json`, so copy `.svelte-kit/output/chunk-sources.json` there with it), `--device desktop` loads a
  laptop's screen, `--net 4g|3g` throttles the network (the builds are served brotli-compressed, over HTTP/1.1 unless
  `--http 2`; give `--http 1.1 --http 2` to compare both, each build over each), `--rtt 150` makes the in-memory server answer
  a round trip late (`PreviewKnobs.rttMs`) so waits on the server count, and `--busy` loads the busy account. Each
  `apron:*` startup mark (`src/lib/startup-marks.ts`: app, socket-open, signed-in, rooms, first-messages) is listed, so
  a change shows where it moved the time. So are the load's `requests`, and the KB it took from the network
  (`networkKB`) and from the service worker's cache (`cachedKB`), at each file's size as sent. Timings are noisy:
  use 7+ runs and compare builds, not numbers.
- `sheet` takes `{ "panels": [{ "title", "note", "before", "after", "box": [l, t, r, b], "scale" }] }`
  (paths relative to the spec; `before` optional) and renders it with real text, for a PR description.

## `qa budget`: the perf budget in CI

Timings swing by tens of percent between runs and machines; counts don't. `qa budget` loads a preview build
and runs every perf probe (once, under reduced motion so animations don't count per frame; a probe over budget runs
`--recheck` (2) more times and its medians decide; `--update` records medians of 3), then
checks the counts against `scripts/qa/perf-budget.json`: layouts, style recalcs, JS function calls and the
memory it leaves behind per probe; requests, startup JS, DOM nodes and heap per load; gzipped bundle sizes. CI runs it on every pull
request (`perf-budget` in `.github/workflows/ci.yml`), on one runner. `--shard 1/3` to `3/3` splits it across
machines if it grows: each checks its share of the probes, and the first the bundle's size.

```sh
APRON_PREVIEW=1 npm run build && npm run qa -- budget         # check the build in build/
npm run qa -- budget --update --changed                        # a cost that's meant, or a gain: record what moved
npm run build && npm run qa -- startup-budget --build build    # the JS a production build loads to start (CI too)
npm run qa -- startup-budget --update --changed                # record what moved, and new counts
npm run qa -- budget --out .qa/counts.json                     # also write every run's counts
npm run qa -- budget-diff .qa/counts.json ci-counts.json       # which counts match in every run on both
```

`startup-budget` weighs a first visit and a return after a deploy separately. Chunk names carry a hash of
their contents, and the service worker keeps every file of the deploys a visitor has had, so a returning
visitor fetches only the files whose names changed. A file keeps its name across deploys when it holds only
dependencies (the build writes which chunks hold the app's own code to `.svelte-kit/output/chunk-sources.json`),
doesn't carry the deploy's version (SvelteKit's runtime does), and names no file that changes. The app's own
files that stand in for part of a dependency (markdown-it's, in `vite.config.ts`'s `STAND_INS`) count as the
dependency. markdown-it and DOMPurify get a chunk of their own, so they stay cached. This is the best case, a
deploy that changes only the app's own code: Svelte's chunk holds only the parts of Svelte the app uses, so a
deploy whose code starts using another renames it, and every chunk that imports it (nearly all the startup JS,
markdown-it's too, which imports the bundler's helpers from it). Its counts:

| count | what it is |
| --- | --- |
| `startupFiles`, `startupJsKB`, `startupJsBrotliKB` | the JS a first visit loads to start: files, raw, brotli |
| `startupAppJsBrotliKB` | the part of that a returning visitor fetches again on the first load after a deploy |
| `jsBrotliKB` | all of the build's JS, which the service worker downloads in the background on a first visit |
| `appJsBrotliKB` | the part of that it downloads again after each deploy |

When it fails, the table names the probe and count. Find the cause with `qa perf` and `qa prof` against
`main`, or `qa ab --base main --perf`. If the cost is the price of a feature, `--update` and commit the
baseline with the change, so the review sees it. After making something cheaper, `--update` too: the
baseline is a ratchet, and a gain not written into it can be spent again unnoticed.

The counts hold on any machine, fast or slow, busy or idle, because nothing in them follows real time:

- **Fake clock.** The page runs on Playwright's clock: its timers, frames and idle callbacks fire only as the
  windows advance it, in 50 ms steps that each wait for fetches to finish, so a slow runner's timers fire at
  the same moments as a fast one's. Interactions start 3 s after ready, past the start-up timers (the
  on-demand chunk's prefetch, 2 s after mount); nothing is counted then, so those 3 s run in 500 ms steps.
  A step that waits 15 s for requests fails, naming them.
- **JS calls** are counted with V8's precise coverage: the functions the app's own scripts call in each
  window, in all and by chunk (`--out` lists the chunks).
- **Slack.** An interaction's layouts and style recalcs may go 1 over its baseline. The load's may go a few
  over, since the browser still draws its frames in real time. Calls may go 0.5% over, for mouse moves
  Playwright sends in real time. Bytes 1%. An interaction's heap growth may go 64 KB or 10% over, its nodes 2 or
  1%, its listeners 1.
- **One Chromium.** A different version counts differently (one to the next moves style recalcs by a few per
  probe), so the baseline records its Chromium and the check refuses another: run it in the build
  playwright-core installs. After upgrading Playwright, record a new baseline with `--update`.

Across an Intel machine and three CI runners with different AMD CPUs, 38 of 42 counts were the same in every
run, against 21 of 42 when the windows were real time. Under full CPU load on every core, every interaction's
counts matched the baseline exactly.

### Memory

Each count is read after a full garbage collection, so it is what the page holds, not garbage waiting to go.

| count | where | what it is |
| --- | --- | --- |
| `heapMB` | load, budget | the JS heap the page holds once loaded |
| `domNodes` | load, budget | elements in the page once loaded |
| `heapGrowthKB` | interaction, budget | what the interaction left in the JS heap, from just before it to after its `settle` |
| `nodeGrowth` | interaction, budget | DOM nodes it left, in the page or detached and only held by JS |
| `listenerGrowth` | interaction, budget | event listeners it left |
| `tabMB` | both, `qa perf` and `qa ab --perf` only | the tab's memory: its renderer's private footprint, as Chrome's task manager shows it |

An interaction that adds to the page (sending messages, opening preferences) grows them by what it adds. One that
replaces a view with another (switching rooms, opening a thread) changes them by the new view's size less the old
one's, so a saving in the old view would read as growth: such a probe sets `growth: false` and isn't budgeted on
them. A leak is growth that repeats: a view
still held after it closes, a listener never removed, a cache with no bound. `switch-room-repeat-busy` looks for
it: one round trip between two rooms to load both, then five more, measured. Nodes and listeners don't grow. The
heap grows by about 100 KB a round over those five, and about 16 KB a round after them, which a heap snapshot puts on the
browser's side (V8 optimizing the code, and the performance timeline's entries for each route change and paint),
not the app's; the fake clock makes it the same each run. A leak shows over that: a room view held on each switch
adds thousands of nodes, and the heap's slack (64 KB) lets through less than 13 KB a round. When a probe's growth is over
budget, compare heap snapshots (DevTools' Memory panel, or `HeapProfiler.takeHeapSnapshot`) taken after a few
rounds and after many more, grouped by constructor.

The budget counts JS calls with V8's precise coverage, which changes how V8 compiles the code, so its heap counts
differ from `qa perf`'s unless that runs with `--calls` too. On the budget's fake clock the heap's counts hold within
about 1 KB between runs, the repeat probe's too (in
`qa perf`'s real time, within a few tens of KB); nodes and listeners don't move. `tabMB` takes in what the JS
heap leaves out (the DOM, layout and style data, decoded images, canvases, compiled code), but moves by a percent or two between runs as the process
returns freed memory to the system or doesn't yet, so it is only compared between builds (`qa perf`, `qa ab
--perf`), not budgeted. The service worker runs in another process and isn't counted.


Shot ids are `<scene>--<viewport>--<theme>.png` (extra shots add `--<suffix>`); `--filter` keeps the ids
containing any of its comma-separated parts.

## Adding a suite

A suite is a file in `scripts/qa/suites/`; its name is the file name (`--suite <name>`). Add one for each
redesign whose states the existing suites don't reach:

```js
// scripts/qa/suites/threads.js
import { VIEWPORTS, openRoom, send } from '../lib/helpers.js';

export default {
	description: 'Thread list and thread view states.',
	viewports: { desktop: VIEWPORTS.desktop, phone: VIEWPORTS.phone },
	themes: ['light', 'dark'],
	scenes: [
		{ name: 'thread-open', steps: (p) => openRoom(p, 'Deploy checklist') },
		{
			name: 'thread-reply',
			viewports: ['desktop'],
			steps: async (p) => {
				await openRoom(p, 'Deploy checklist');
				await send(p, 'Looks good to me.');
			}
		}
	]
};
```

Each scene runs in a fresh context: fixed clock (`NOW`), reduced motion, device scale 1 unless the
viewport says otherwise, the preview loaded and fonts ready; then `steps(page, t)`, then the screenshot.
Scenes can also set `viewports` / `themes` (subsets), `context(context, t)` (before the page opens, e.g.
`rewriteBundle` to change the seed data; the scene fails if a rewrite stops matching), `extra(page, t)`
(after the shot; `await t.shot('suffix')` takes more) and `timeout`. Suite-level options: `timeout`
(default 5000 ms), `settle` (wait after load, 500 ms), `path` (`/__preview`), `beforeShot(page, t)`,
`extra`, `contextOptions`, and `interactions` (perf probes: `{ name, viewport?, setup?(page, { wait }),
action(page, { wait }), settle?, growth?, cost? }`, where `wait(ms)` lets the page's time pass on either clock; see
`main.js` and `runPerf` in `lib/perf.js`).

Use the helpers in `lib/helpers.js` rather than raw clicks: `press` taps on touch viewports and clicks
elsewhere, `send` presses Send (Enter inserts a newline on phones), `roomsPane`, `openRoom`,
`showMembers` and `rename` handle the one-pane layout under 720px, and `react` taps the picker's search
on touch. `t` carries `viewport`, `theme`, `touch` and `narrow`. Check a new suite with
`npm run qa -- shoot --suite threads --url <served build>` and look at the PNGs before relying on it.

## `npm run e2e`: the browser tests

`e2e/` holds Playwright tests (`@playwright/test`, in the same Chromium as the QA scripts) for what only a
real browser shows: contenteditable keys, layout geometry, history, focus and accessibility. They run
against the built `/__preview`, so they need no backend either. CI runs the short run (`npm run e2e:short`)
on each pull request; the full run is for before merging.

```sh
npm run e2e                                    # build, serve build/, run everything (before merging)
npm run e2e:short                              # between iterations: about half the time (see below)
npm run e2e -- composer layout                 # build, then only these spec files
npx playwright test -c e2e/playwright.config.ts navigation   # without rebuilding
npx playwright test -c e2e/playwright.config.ts --ui         # step through, with the page alongside
npx playwright show-report .qa/e2e/report                    # after a run: traces of what failed
```

`E2E_BUILD=<dir>` serves another build (a snapshot, a mutant); `E2E_URL=<url>` uses one already served.
`npm run e2e:short` (`E2E_TIER=short`) leaves out the interop contract's check (its scenes still run, for the flows
they assert on), the files `FULL_ONLY` in `e2e/playwright.config.ts` names, and tests tagged `@full`. Tag a test or `describe` `{ tag: '@full' }` when it is
slow for what it adds between iterations: many viewports, axe, or real timers.
Results, traces and the report go to `.qa/e2e/`. There are no retries: a test that fails once is a finding.
A failed test's trace keeps its actions, console and network, with a screenshot and the page's ARIA snapshot; CI's
also keeps DOM snapshots and a screencast. To chase a flake, run its test with them and many times over:
`E2E_TRACE=full npx playwright test -c e2e/playwright.config.ts e2e/<spec>.spec.ts:<line> --repeat-each 30`.

Writing one: a test's new page costs about 1.5 s before it does anything, and a fresh start on the same page about
0.5 s. So a new case that sets up as an existing test does goes in that test as a `test.step`, after
`preview.fresh(fragment, knobs?)` (the preview again, with nothing kept on this device, and other knobs where given)
or `preview.forget()` then `preview.openRoot(options)` (the scripted server); `preview.reload(fragment)` opens it
again keeping what this device kept. What a step sets up on the page (routes, init scripts, the clock, the viewport,
`page.on` handlers) stays for the steps after it (but `openRoot` routes offsite requests away again, so set a
step's own offsite routes after it): take a handler off (`page.off`) once its step is done, and order the
steps with the rest in mind. A test that runs past about 8 s calls `test.slow()`. Assert what someone would notice:
what shows, what goes out, and how parts sit relative to each other (inside, above, not overlapping), not pixel
offsets, CSS values or incidental wording, unless a regression made one matter.

| Spec | Checks |
|---|---|
| `composer.spec.ts` | Mentions: `@ad`, the arrow keys and Tab make a chip that goes out as `@ada` with `mentions: ["ada"]`; Escape dismisses the picker so Enter sends the text; Backspace after a chip gives back the name; on a phone Enter is a new line. |
| `layout.spec.ts` | At 1280, 900, 390, 360 and 320px, light and dark, with long names and four roles: no role badge sliced, a name gives way only down to `--ap-name-min`, a message header is one line, nothing scrolls sideways; under 960px the member list overlays the conversation. |
| `messages.spec.ts` | A message row's controls as the page wires them: React opens the picker (its `aria-expanded` follows it) and the pick reacts to that message, a chip lists who reacted, Reply fills the composer's reply, a shift-click in select mode picks the range, an image opens full screen; a shared name's handle carries the `sender-handle` test id. |
| `navigation.spec.ts` | Room, thread and message links; Back and Forward through rooms and threads, also to a thread left since; the phone's rooms list as a history entry. |
| `privacy.spec.ts` | A server that drops `private` from a new room or thread: the app says so and doesn't open it to post in. |
| `private-rooms.spec.ts` | Message on a profile card starts a private room (`room_set` with `private: true`, then `room_join` for them) that opens under Private, and opens it again rather than another; the + beside Private picks people (Enter, Backspace), names the room and adds each in turn, counting against `private_rooms`; a room someone else added you to shows its banner until put away; a guest starts none. |
| `a11y.spec.ts` | axe-core on connect, room, preferences and thread, desktop and phone: no serious or critical violation beyond `e2e/a11y-baseline.json` (per rule, by count). After fixing some, `E2E_UPDATE_A11Y=1 npm run e2e -- a11y` lowers the baseline; commit it. |
| `status.spec.ts` | `seen` (§4.5.2): an offline member's profile card says "Last seen 2h ago" (`profile-seen`, a `<time>` with the exact time as its tooltip) and their row's tooltip says so, from the scripted server's listing; nothing for someone online or for you; live, it goes when they come back online and comes back new when they go again. |
| `extensions.spec.ts` | The server's `title`, `description` and `avatar` beside its address on the connect screen, in Recent (one entry per normalized address, entries saved under another spelling folded in) and the sidebar's head; `ext:permissions` as an object (`write: false` for a guest and an account, `add_members` only in private rooms without it, the old list ignored); `ext:settings` without `guest_posting` or `add_members`; `ext:emoji` keys as images in text (static copies under reduced motion, never in code), in reactions, in the picker (not `hidden` ones) and the `:shortcode` list; unknown keys as placeholders that toggle the key; ❤ and ❤️ as one chip; bidi overrides dropped and names isolated; `ext:command_list` asked for on connecting to an account with nothing kept (a guest's as its first command starts), its commands offered with apron-web's own as `/` is typed (a command's forms after its first word, Tab and Enter taking one, Enter running one named in full; `/server ` listing the command and its forms, and the entry of the one named staying shown while its arguments are typed, Enter sending it), Browse all commands and `/help` (asking for it again, sending nothing) opening the command reference, a heading per `group` in order and each command's code, description and Required label, a command pressed (or used from the keyboard) putting `/name ` in the composer, a server's `/kick` listed in its group and sent as a command while apron-web's is crossed out, "In this room" on a command that uses the room and one that requires it sent with it, `/help` sent to the server while no list is known, and nothing offered or asked without it. |
| `connect.spec.ts` | The sidebar's head: the server's avatar (or initials) and title over its host, the host alone without a title, a long title cut short with an ellipsis, its address the tooltip, and nothing to press; the profile's **Connect to a server…** opens the connect screen for a guest and an account, from the keyboard, and on a phone beside the head's › back. |
| `contract-scenes.spec.ts`, `contract.spec.ts` | The interop contract, below. |

Tests drive the app as a user does (roles and names, the test ids interop relies on) and assert the wire from
the frames the memory server recorded (`preview.sent('message')`). The memory server
(`src/lib/preview/memory-server.ts`) takes knobs from `window.__APRON_PREVIEW__`, which the `preview` fixture
sets from `test.use({ knobs })`: `seed: 'rich'` (long names with four roles, a name clash, avatars, a reply, a
mention of you, an embed of each kind, a room to browse), `dropPrivate: 'rooms' | 'threads'`, `account`
(the viewer signs in to an account, not as a guest, as starting a private conversation takes), and
`capabilities` to add (`embed:upload`, `status`, `ext:emoji`; with `status`, Ada is online, Grace idle, Margaret do not
disturb, and Linus offline, last seen three hours ago), `permissions` (your `you.ext.permissions` in place of
`{add_members: true}`), and `server` (fields of the `server` frame to add, `ext` merged by its keys, such as an
`emoji` `catalog_url`). With knobs set the server is `window.__apronPreview`
(`frames`, `post(room, from, body)` for a message from someone else, `reactAs(from, message, emojis)` for
someone else's reactions, `addYouToPrivate(from, title?)` for a
private room someone else added you to, `setPresence(user, status)` for a change of someone's shown status,
with a new `seen` when it goes `offline`); without them the preview is the demo, unchanged. Either way it seeds
a private conversation with Grace and a titled private room, and advertises `ext:settings` `private_rooms: 5`
and `ext:permissions` with `add_members`. `preview.openRoot(options?)` opens `/` instead, against a scripted WebSocket server (`e2e/mock-server.ts`)
for the connect screen and sign-in (with `status`: General's Bob is online, and Ada offline, last seen two hours
before the fixed clock; `options.server` adds fields to its `server` frame, `options.you` to `you`, and `options.token` signs in to an account rather than a guest); every request off the machine is refused, so no test reaches a real server.

### The interop contract

apron-server-go's browser suite (`tests/interop`) finds this app's elements by test ids, accessible names and
CSS selectors. `npm run qa -- contract --from <apron-server-go>/tests/interop` (or `APRON_INTEROP_DIR`) reads
them from its specs into `e2e/interop-contract.json`, each with the interop lines that use it; commit the file.
`contract-scenes.spec.ts` walks the app through the states those tests reach and records what each shows;
`contract.spec.ts` then fails for any entry no scene showed, naming the interop tests that would break. When
one fails: keep the id or name, or change it in both repositories; or, if the state just isn't reached, add a
scene, or list it in `OUT_OF_REACH` with why (those are checked more weakly: their text must still be in the
built bundle). `KNOWN_BREAKS` lists real mismatches, as `test.fixme`, until one side is fixed. With
apron-server-go checked out beside this repository (or `APRON_INTEROP_DIR` set), the check also fails when
`interop-contract.json` is stale; `npm run qa -- contract --check` says the same.

### In CI

Not wired up, by choice. It would take: a job that runs `npx playwright install --with-deps chromium` (or
caches `~/.cache/ms-playwright`) and sets `QA_CHROMIUM` or leaves playwright-core's lookup to find it; `npm
run e2e` with `--reporter=github,html` and the `.qa/e2e/` report and traces uploaded as artifacts; about 2
minutes on 2 cores. The axe and layout results depend on the fonts installed, so the baseline would need
regenerating on the CI image (or the image's fonts pinned), and the contract freshness check would need
apron-server-go checked out next to it (or it skips).
