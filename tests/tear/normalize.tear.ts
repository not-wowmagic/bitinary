import { assert, choice, expect, host, test, type Choice } from "@anomaly/tear/mbt";
import {
  normalizeItineraryDraft,
  resolveStopCost,
  typeBucket,
  type NormalizeResult,
  type PlaceMeta,
} from "../../supabase/functions/jimbot/normalize.ts";

// Fixed venue pool the model draws from. Coordinates mix a Quezon City cluster
// with a far south pair so travel-time overflow and proximity ordering occur.
const POOL: PlaceMeta[] = [
  { id: "f1", name: "Kainan One", business_type: "kainan", price_range: "₱200-₱400", latitude: 14.6, longitude: 121.0 },
  { id: "f2", name: "Resto Two", business_type: "restaurant", price_range: "₱300", latitude: 14.62, longitude: 121.02 },
  { id: "f3", name: "Eatery Three", business_type: "eatery", price_range: "₱₱", menuPrices: [150, 250], latitude: 14.61, longitude: 121.01 },
  { id: "c1", name: "Kapihan One", business_type: "kapihan", price_range: "₱150", latitude: 14.605, longitude: 121.005 },
  { id: "c2", name: "Cafe Two", business_type: "cafe", price_range: "₱₱", menuPrices: [90, 120], latitude: 14.615, longitude: 121.015 },
  { id: "a1", name: "Attraction One", business_type: "attraction", price_range: "₱100", latitude: 14.6, longitude: 121.03 },
  { id: "a2", name: "Museum", business_type: "museum", price_range: null, latitude: 14.64, longitude: 121.0 },
  { id: "a3", name: "Far Park", business_type: "park", price_range: "₱50", latitude: 10.3, longitude: 122.0 },
  { id: "a4", name: "Far Shop", business_type: "shop", price_range: "mid", latitude: 10.31, longitude: 122.01 },
  { id: "h1", name: "Hotel One", business_type: "hotel", price_range: "₱2,000", latitude: 14.6, longitude: 121.02 },
  { id: "h2", name: "Resort Two", business_type: "resort", price_range: "₱3,000", latitude: 10.31, longitude: 122.01 },
];
const metaById = new Map(POOL.map((p) => [p.id, p]));

type StopKind = { time: string | null; businessId: string; note: string | null; estCost: number | null };
type Act =
  | { op: "add"; id: string }
  | { op: "remove"; id: string }
  | { op: "days"; days: number }
  | { op: "foodTrip"; value: boolean };

interface Snap {
  result: NormalizeResult;
  ids: string[];
  hints: { days: number; foodTrip: boolean };
}

class DraftApp {
  ids: string[] = [];
  days = 1;
  foodTrip = false;

  apply(a: Act): NormalizeResult {
    if (a.op === "add") this.ids.push(a.id);
    else if (a.op === "remove") this.ids = this.ids.filter((id) => id !== a.id);
    else if (a.op === "days") this.days = a.days;
    else this.foodTrip = a.value;
    return this.result();
  }

  result(): NormalizeResult {
    const stops: StopKind[] = this.ids.map((businessId) => ({ time: null, businessId, note: null, estCost: null }));
    return normalizeItineraryDraft({
      draft: { title: "Plan", area: "Quezon City", days: stops.length ? [{ day: 1, stops }] : [] },
      placesMeta: POOL,
      hints: { days: this.days, foodTrip: this.foodTrip },
    });
  }

  snap(): Snap {
    return { result: this.result(), ids: [...this.ids], hints: { days: this.days, foodTrip: this.foodTrip } };
  }
}

const appHost = host<DraftApp, Act, NormalizeResult, Snap>({
  open: () => new DraftApp(),
  act: (app, a) => app.apply(a),
  observe: async (app) => app.snap(),
});

const toMin = (t: string) => {
  const [h, m] = t.split(":").map(Number);
  return h * 60 + m;
};

export default test<Act, Record<string, never>, { app: typeof appHost }>({
  id: "normalize-itinerary",
  maxSteps: 12,
  concurrency: 2,
  hosts: { app: appHost },
  state: () => ({}),
  choices(w): Choice<Act>[] {
    return [
      ...POOL.flatMap((p): Choice<Act>[] => [
        choice<Act>({ op: "add", id: p.id }),
        choice<Act>({ op: "remove", id: p.id }),
      ]),
      choice<Act>({ op: "days", days: 1 }),
      choice<Act>({ op: "days", days: 2 }),
      choice<Act>({ op: "days", days: 3 }),
      choice<Act>({ op: "foodTrip", value: !w.snapshots.app.hints.foodTrip }),
    ];
  },
  act(w, a) {
    w.hosts.app.send(a);
  },
  reply(w, _sent, reply) {
    const ids = reply.draft.days.flatMap((d) => d.stops.map((s) => s.businessId));
    assert(new Set(ids).size === ids.length, "no-duplicate-stops", `duplicate timed stops in ${JSON.stringify(ids)}`);
    if (reply.lodgingBusinessId) {
      assert(!ids.includes(reply.lodgingBusinessId), "lodging-not-timed", `${reply.lodgingBusinessId} is both lodging and a timed stop`);
    }
  },
  check(w) {
    const { result, hints } = w.snapshots.app;
    const { draft, budgetPatch, lodgingBusinessId } = result;
    const timed = draft.days.flatMap((d) => d.stops);

    expect(draft.days.map((d) => d.day), "day-numbers-sequential").toEqual(draft.days.map((_, i) => i + 1));
    assert(draft.lodgingBusinessId === lodgingBusinessId, "lodging-field-agrees", "result and draft disagree on lodging");

    for (const day of draft.days) {
      let prev = -1;
      for (const s of day.stops) {
        assert(/^\d{2}:\d{2}$/.test(s.time ?? ""), "stop-times-well-formed", `${s.businessId} has time ${JSON.stringify(s.time)}`);
        const mins = toMin(s.time as string);
        assert(mins >= 9 * 60 && mins <= 21 * 60 + 30, "stop-times-in-day-window", `${s.businessId} at ${s.time} is outside 09:00-21:30`);
        assert(mins > prev, "stop-times-strictly-increase", `${s.businessId} at ${s.time} does not increase within day ${day.day}`);
        prev = mins;
        assert((s.estCost == null) === (s.costState === "unknown"), "unknown-cost-stays-null", `${s.businessId} estCost=${s.estCost} costState=${s.costState}`);
      }
      const meals = day.stops.filter((s) => typeBucket(metaById.get(s.businessId)?.business_type) === "food").length;
      const cafes = day.stops.filter((s) => typeBucket(metaById.get(s.businessId)?.business_type) === "cafe").length;
      assert(meals <= (hints.foodTrip ? 4 : 2), "per-day-meal-cap", `day ${day.day} has ${meals} meals (foodTrip=${hints.foodTrip})`);
      assert(cafes <= (hints.foodTrip ? 2 : 1), "per-day-cafe-cap", `day ${day.day} has ${cafes} cafes (foodTrip=${hints.foodTrip})`);
    }

    if (timed.length > 0) {
      assert(draft.days.every((d) => d.stops.length > 0), "no-empty-days", `empty day among ${JSON.stringify(draft.days.map((d) => d.stops.length))}`);
    }

    const lineIds = budgetPatch.lines.map((l) => l.businessId);
    expect(budgetPatch.total, "budget-total-is-line-sum").toEqual(budgetPatch.lines.reduce((a, l) => a + l.amount, 0));
    const priced = timed.filter((s) => s.estCost != null).map((s) => s.businessId);
    const lodgingPriced = lodgingBusinessId && resolveStopCost(metaById.get(lodgingBusinessId)).amount != null;
    expect([...lineIds].sort(), "budget-lines-match-stops").toEqual([...priced, ...(lodgingPriced ? [lodgingBusinessId] : [])].sort());

    const again = normalizeItineraryDraft({ draft, placesMeta: POOL, hints: { days: hints.days, foodTrip: hints.foodTrip } });
    expect(again.draft, "normalize-idempotent").toEqual(draft);
  },
});
