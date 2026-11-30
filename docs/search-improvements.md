# Search improvements — November 2026

Exact-size groups expose failures that are less visible with spare capacity.
Improvement now validates moves before returning them, so an invalid direct move
cannot hide an available legal swap. Swaps also work between non-full groups.
The least-happy ordering uses the final scorer, including negative peer weights
and low-score penalties. Cohort top choices are computed from weights without
depending on spreadsheet column order or changing the input arrays.

An intact group can change to an unused topic or exchange topics with another
group. This lets exact quartets change their active topics without passing through
illegal three-person groups and singletons. Candidates must still improve the
full objective and satisfy group sizes.

For classes of at most 32 students, Generate polishes each legal starter for up to
10 improvement iterations using the full scoring settings. Larger searches retain
the cheaper construction-only generation. This is still heuristic exploration,
not an optimality guarantee. Each construction receives isolated preference
arrays, and the generation wrapper respects the requested number of rounds.

The Improve a Good Schedule button falls back to tied schedules when no schedule
is strictly above the population average.

## Verification

Run the relevant regressions:

```sh
./node_modules/.bin/vitest run src/scheduler/hillclimbing/improveSchedule.test.ts src/scheduler/hillclimbing/generator.test.ts src/svelte/lib/selectGoodSchedule.test.ts src/scheduler/scoring/scoreSchedule.test.ts
```

The quartet regression starts at 80 points, exposes a legal swap worth 90, and
checks that an invalid 100-point direct move does not block that swap. Separate
tests cover whole-group topic changes, cohort validation, fairness-aware starter
polishing, tied populations, and preservation of preference inputs.

## Test the built add-on

Use the existing Svelte/Apps Script pipeline:

```sh
npm run build
npx clasp push
npx clasp open
```

In Apps Script, choose Deploy → Test deployments → Editor Add-on. Create/select
a Latest Code test with Installed and Enabled and the intended test spreadsheet,
then Execute. Open CAMP from the test spreadsheet and verify the footer build
timestamp/commit before comparing searches. Pushing the head source does not
update the version pinned by the published Marketplace extension.

## Local Auto-tab preview

The navigation is Auto / Build / Explore / Load / Save. Auto runs the automatic
search and retains the best result when stopped; Build contains manual search
controls, and Explore inspects the resulting schedules. The Auto summary shows
the best score, score gained when resuming an existing pool, new schedules found,
total schedules, and elapsed time. View schedules switches to Explore without
clearing the result pool.

Auto's current action, progress bar, and action history use the same operation
names as the manual Build buttons. Those names are shared in
`src/svelte/lib/searchActions.ts`. The expanded action history keeps the latest
100 timestamped entries, including action starts, completions, skips, schedule
counts, and best scores. It remains available after stopping a search; score
history is separate.

For layout and interaction checks, first run `npm run build-worker`, then start
Vite and open `/mock/mock.html`. To use a private fixture instead of the default
mock data, set `VITE_CAMP_DEV_DATA_URL` to its Vite-served JavaScript module URL.
The module should default-export a `PreferenceData` object. Keep student data in
the ignored `.camp-preview/` folder. For example:

```sh
VITE_CAMP_DEV_DATA_URL=/@fs/absolute/path/to/CAMP/.camp-preview/data.js npx vite --host 127.0.0.1 --force
```

`--force` refreshes Vite's dependency cache after replacing a stale local package
link. Local mock writes download a schedule file rather than changing a Sheet.

If the UI package resolves to a missing local legacy directory, install the
`contain-css-svelte` version declared by this project's package manifest, with its
dependencies. Do not substitute the current Svelte 5 version into this Svelte 4 app.
