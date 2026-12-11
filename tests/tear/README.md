# Tear tests

Regression tests written with [@anomaly/tear](https://github.com/anomalyco/tear).
Two layers, chosen per target: property tests where the right answer depends
only on one call's inputs, model tests where it depends on a sequence. Neither
layer keeps a shadow model — assertions check facts visible in the app's own
output/snapshot.

## Run

```sh
npm i -D @anomaly/tear   # already in devDependencies; model tests also need Bun on PATH
npm run test:pbt         # property tests (node --test + @anomaly/tear/pbt/node)
npm run test:tear        # model tests (tear test, needs Bun on PATH)
```

On this Windows box Bun is the npm shim, which `tear` cannot spawn directly;
prepend the real binary when running `test:tear`:

```pwsh
$env:PATH = "C:\Users\Gab\AppData\Roaming\npm\node_modules\bun\bin;$env:PATH"
npm run test:tear
```

Deeper model runs: `npx tear test tests/tear/*.tear.ts --seeds 1..4 --runs 500 --keep-going`
(2,000 trials per model).

## Model tests (`*.tear.ts`, local hosts, no tracked model state)

- `normalize.tear.ts` — sequences of add/remove/retune against
  `normalizeItineraryDraft` (supabase/functions/jimbot/normalize.ts). Invariants:
  sequential day numbers, stop times well-formed/increasing/inside 09:00–21:30,
  per-day meal/café caps, no duplicate or empty days, lodging never timed,
  budget total equals its lines, unknown costs stay null, re-normalizing is
  idempotent.
- `tripview.tear.ts` — sequences of stop/stay additions against `toTripView`
  (src/lib/jimbotTrip.ts). Invariants: line amounts finite and non-negative,
  lines sum to knownTotal/knownListed/estimatedTotal, partial/confidence agree
  with the unknown/estimated counts, daySpendTotal is exactly the day stops,
  stayTotal counts only counted stay lines.
- `verify.tear.ts` — verification lifecycle sequences (submit valid/legacy,
  reviewer decides, permit date moves, corrupt date, go onsite, migrate)
  against src/lib/verify.ts. Invariants: derived state matches status+permit
  clock, registered badge agrees with state and requires a real permit date,
  validation passing implies real dates, onsite date is tomorrow-plus,
  migrate is idempotent and promotes legacy files. All dates are built from
  relative day offsets inside actions, so replays recompute the same offsets
  on any day.

## Property tests (`*.test.ts`)

Pure-function contracts: `distanceInKm`/`formatDistance` (geo.ts),
`project`/`unproject`/`viewCentering` (usePanZoom.ts), `compact`/`peso`/
`verifiedLabel` (format.ts), verification dates/state/validation (verify.ts),
auth role resolution and continuation paths (authFlow.ts), and
`estimateTransfer`/`parseListedPrice`/`medianMenuPrice`/`pickDiverseStops`/
`toTripView` arithmetic (jimbotTrip.ts + normalize.ts).

## Not covered

React-bound state (`biz/store.tsx` save queue, `usePersistentState` key
changes, the pan/zoom event handlers), Supabase queries/RLS, and the Deno
edge function entrypoint (`index.ts` is not importable from Node/Bun tests
without side effects) have no tear tests here.
