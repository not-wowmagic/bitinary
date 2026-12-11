import assert from "node:assert/strict";
import { gen, property } from "@anomaly/tear/pbt";
import { propTest } from "@anomaly/tear/pbt/node";
import { estimateTransfer, toTripView } from "../../src/lib/jimbotTrip.ts";
import {
  maxSynthStops,
  medianMenuPrice,
  parseListedPrice,
  pickDiverseStops,
  typeBucket,
} from "../../supabase/functions/jimbot/normalize.ts";

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

/* ------------------------------ estimateTransfer ------------------------------ */

propTest(
  "estimateTransfer: free under 1km, flat jeepney fee from 1km, at least 5 minutes",
  property(gen.int({ min: 0, max: 400000 }).map((c) => c / 100), (km) => {
    const t = estimateTransfer(km);
    assert.ok(Number.isFinite(t.minutes) && Number.isInteger(t.minutes) && t.minutes >= 5, `minutes for ${km}km: ${t.minutes}`);
    assert.ok(t.cost === 0 || t.cost === 15, `cost for ${km}km: ${t.cost}`);
    assert.equal(t.cost === 0, km < 1, `free iff walkable at ${km}km`);
  }),
);

propTest(
  "estimateTransfer minutes and cost never decrease as distance grows",
  property(
    gen.tuple(gen.int({ min: 0, max: 400000 }), gen.int({ min: 0, max: 400000 })).map(([a, b]) => [Math.min(a, b) / 100, Math.max(a, b) / 100] as const),
    ([lo, hi]) => {
      const a = estimateTransfer(lo);
      const b = estimateTransfer(hi);
      assert.ok(b.minutes >= a.minutes && b.cost >= a.cost, `${lo}km ${JSON.stringify(a)} vs ${hi}km ${JSON.stringify(b)}`);
    },
  ),
);

/* ------------------------------ prices ------------------------------ */

propTest(
  "parseListedPrice reads back a plain peso amount",
  property(gen.int({ min: 0, max: 99 }), (n) => {
    assert.equal(parseListedPrice(`₱${n}`), n, `₱${n}`);
    assert.equal(parseListedPrice(`PHP ${n}`), n, `PHP ${n}`);
  }),
);

propTest(
  "parseListedPrice reads back a comma-formatted range midpoint",
  property(
    gen.tuple(gen.int({ min: 10, max: 999_999 }), gen.int({ min: 10, max: 999_999 })).map(([a, b]) => [Math.min(a, b), Math.max(a, b)] as const),
    ([lo, hi]) => {
      const fmt = (n: number) => `₱${n.toLocaleString("en-US")}`;
      assert.equal(parseListedPrice(`${fmt(lo)} - ${fmt(hi)}`), Math.round((lo + hi) / 2), `${fmt(lo)} - ${fmt(hi)}`);
    },
  ),
);

propTest(
  "parseListedPrice rejects non-amounts",
  property(gen.constantFrom("mid", "cheap", "contact for price", "₱₱", "₱", "", "free"), (s) => {
    assert.equal(parseListedPrice(s), null, JSON.stringify(s));
  }),
);

propTest(
  "medianMenuPrice is the middle of the non-negative prices, null when there are none",
  property(gen.array(gen.int({ min: -100, max: 1000 }), { minLength: 0, maxLength: 8 }), (prices) => {
    const valid = prices.filter((n) => n >= 0);
    const m = medianMenuPrice(prices);
    if (valid.length === 0) assert.equal(m, null, JSON.stringify(prices));
    else assert.ok(m != null && m >= Math.min(...valid) && m <= Math.max(...valid), `median ${m} of ${JSON.stringify(prices)}`);
    assert.equal(medianMenuPrice([...prices].reverse()), m, "median must not depend on input order");
  }),
);

/* ------------------------------ pickDiverseStops ------------------------------ */

propTest(
  "pickDiverseStops respects its limit, never repeats an id, and only picks a stay when overnight",
  property(
    gen.array(
      gen.record({
        id: gen.constantFrom("a", "b", "c", "d", "e", "f"),
        business_type: gen.constantFrom("hotel", "kainan", "kapihan", "attraction", "museum", "shop", "resort"),
      }),
      { minLength: 0, maxLength: 10 },
    ),
    gen.record({
      days: gen.int({ min: 1, max: 3 }),
      foodTrip: gen.bool(),
      overnight: gen.bool(),
    }),
    (rows, opts) => {
      const picked = pickDiverseStops(rows, opts);
      assert.ok(picked.length <= maxSynthStops(opts.days, opts.foodTrip, opts.overnight), `picked ${picked.length} over the limit`);
      const ids = picked.map((r) => r.id);
      assert.equal(new Set(ids).size, ids.length, `duplicate picked ids ${JSON.stringify(ids)}`);
      for (const id of ids) assert.ok(rows.some((r) => r.id === id), `picked unknown id ${id}`);
      const stays = picked.filter((r) => typeBucket(r.business_type) === "stay").length;
      assert.ok(stays <= (opts.overnight ? 1 : 0), `picked ${stays} stays with overnight=${opts.overnight}`);
    },
  ),
);

/* ------------------------------ toTripView arithmetic ------------------------------ */

const costState = gen.constantFrom<"listed" | "estimated" | "unknown">("listed", "estimated", "unknown");

const stopGen = gen
  .record({
    businessId: gen.constantFrom("a", "b", "c"),
    estCost: gen.option(gen.int({ min: -200, max: 2000 })),
    costState,
    lat100: gen.option(gen.int({ min: -9000, max: 9000 })),
    lng100: gen.option(gen.int({ min: -18000, max: 18000 })),
    transfers: gen.bool(),
  })
  .map((s) => ({
    time: "09:00",
    businessId: s.businessId,
    name: s.businessId,
    note: null,
    estCost: s.estCost,
    costState: s.costState,
    lat: s.lat100 == null ? undefined : s.lat100 / 100,
    lng: s.lng100 == null ? undefined : s.lng100 / 100,
  }));

propTest(
  "toTripView money arithmetic agrees with its own lines",
  property(
    gen.array(stopGen, { minLength: 1, maxLength: 4 }),
    gen.record({
      lodging: gen.constantFrom<string | null>("h", null),
      limit: gen.option(gen.int({ min: 0, max: 5000 })),
      stayLines: gen.array(gen.record({ amount: gen.int({ min: -100, max: 1500 }), costState }), { minLength: 0, maxLength: 2 }),
      transfers: gen.bool(),
    }),
    (stops, extra) => {
      const view = toTripView(
        {
          itineraryDraft: { title: "T", area: "QC", lodgingBusinessId: extra.lodging, days: [{ day: 1, stops }] },
          budget: {
            currency: "PHP",
            limit: extra.limit,
            total: 0,
            perPerson: null,
            isEstimate: true,
            lines: extra.stayLines.map((l) => ({ label: "Hotel (stay)", amount: l.amount, businessId: "h", costState: l.costState })),
          },
          places: [],
        },
        { includeTransfers: extra.transfers },
      );
      assert.ok(view, "a draft with stops must produce a view");

      for (const line of view.lines) {
        assert.ok(Number.isFinite(line.amount), `line amount must be finite, got ${line.amount} (${line.label})`);
        assert.ok(line.amount >= 0, `line amount must be >= 0, got ${line.amount} (${line.label})`);
      }
      assert.equal(sum(view.lines.map((l) => l.amount)), view.knownTotal, "lines must add up to knownTotal");
      assert.equal(sum(view.lines.filter((l) => l.costState === "listed").map((l) => l.amount)), view.knownListed, "listed lines must add up to knownListed");
      assert.equal(sum(view.lines.filter((l) => l.costState === "estimated").map((l) => l.amount)), view.estimatedTotal, "estimated lines must add up to estimatedTotal");
      assert.equal(view.partial, view.unknownCount > 0, "partial iff any cost is unknown");
      assert.equal(
        view.budgetConfidence,
        view.unknownCount > 0 ? "incomplete" : view.estimatedTotal > 0 ? "rough" : "solid",
        "confidence must follow unknown/estimated counts",
      );
      if (view.over) {
        assert.ok(view.unknownCount === 0 && view.budgetLimit != null && view.knownTotal > view.budgetLimit, "over only when known total exceeds the limit with nothing unknown");
      }
      for (const day of view.days) {
        for (const s of day.stops) {
          assert.equal(s.estCost == null, s.costState === "unknown", `stop ${s.businessId} estCost/costState disagree`);
          if (s.transferFromPreviousMinutes != null) {
            assert.ok(Number.isFinite(s.transferFromPreviousMinutes), `transfer minutes for ${s.businessId}`);
          }
        }
      }
      const countedStay = extra.lodging
        ? sum(extra.stayLines.filter((l) => l.costState !== "unknown" && l.amount >= 0).map((l) => l.amount))
        : 0;
      assert.equal(view.stayTotal, countedStay, "stayTotal must be the stay cost actually counted in the budget");
    },
  ),
);

propTest(
  "toTripView never lets a non-finite stop cost into the totals",
  property(gen.float64({ allowNan: true, allowInfinity: true }), (cost) => {
    const view = toTripView({
      itineraryDraft: {
        title: "T",
        area: "QC",
        days: [{ day: 1, stops: [{ time: "09:00", businessId: "a", name: "a", note: null, estCost: cost, costState: "listed" }] }],
      },
      places: [],
    });
    assert.ok(view && Number.isFinite(view.knownTotal), `knownTotal must stay finite for estCost=${cost}, got ${view?.knownTotal}`);
  }),
);
