import { assert, choice, expect, host, test, type Choice } from "@anomaly/tear/mbt";
import { toTripView, type TripView } from "../../src/lib/jimbotTrip.ts";
import type { JimbotCostState } from "../../src/data/chat.ts";

type RawStop = {
  time: string;
  businessId: string;
  name: string;
  note: string | null;
  estCost: number | null;
  costState: JimbotCostState;
  lat?: number;
  lng?: number;
};
type StayLine = { label: string; amount: number; businessId: string; costState: JimbotCostState };

type Act =
  | { op: "addStop"; kind: "listed" | "estimated" | "unknown" | "negative" }
  | { op: "addStay"; kind: "listed" | "unknown" }
  | { op: "toggleTransfers" };

interface Snap {
  view: TripView | null;
  stopCount: number;
  stayLines: StayLine[];
  lodging: string | null;
}

const COORDS: [number, number][] = [
  [14.6, 121.0],
  [14.63, 121.03],
  [14.65, 121.0],
  [10.3, 122.0],
];

class TripApp {
  stops: RawStop[] = [];
  stayLines: StayLine[] = [];
  lodging: string | null = null;
  transfers = false;
  counter = 0;

  apply(a: Act): TripView | null {
    if (a.op === "addStop") {
      const n = this.counter;
      this.counter += 1;
      const [lat, lng] = COORDS[n % COORDS.length];
      const base = { time: "09:00", businessId: `s${n}`, name: `Stop ${n}`, note: null, lat, lng };
      if (a.kind === "listed") this.stops.push({ ...base, estCost: 250, costState: "listed" });
      else if (a.kind === "estimated") this.stops.push({ ...base, estCost: 300, costState: "estimated" });
      else if (a.kind === "unknown") this.stops.push({ ...base, estCost: null, costState: "unknown" });
      else this.stops.push({ ...base, estCost: -50, costState: "listed" });
    } else if (a.op === "addStay") {
      this.lodging = "hotel";
      this.stayLines.push({ label: "Hotel (stay)", amount: 800, businessId: "hotel", costState: a.kind });
    } else {
      this.transfers = !this.transfers;
    }
    return this.view();
  }

  view(): TripView | null {
    return toTripView(
      {
        itineraryDraft: {
          title: "T",
          area: "QC",
          lodgingBusinessId: this.lodging,
          days: [{ day: 1, stops: this.stops }],
        },
        budget: {
          currency: "PHP",
          limit: null,
          total: 0,
          perPerson: null,
          isEstimate: true,
          lines: this.stayLines,
        },
        places: [],
      },
      { includeTransfers: this.transfers },
    );
  }

  snap(): Snap {
    return { view: this.view(), stopCount: this.stops.length, stayLines: [...this.stayLines], lodging: this.lodging };
  }
}

const appHost = host<TripApp, Act, TripView | null, Snap>({
  open: () => new TripApp(),
  act: (app, a) => app.apply(a),
  observe: async (app) => app.snap(),
});

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

export default test<Act, Record<string, never>, { app: typeof appHost }>({
  id: "trip-view",
  maxSteps: 12,
  concurrency: 2,
  hosts: { app: appHost },
  state: () => ({}),
  choices(): Choice<Act>[] {
    return [
      choice<Act>({ op: "addStop", kind: "listed" }, 3),
      choice<Act>({ op: "addStop", kind: "estimated" }, 2),
      choice<Act>({ op: "addStop", kind: "unknown" }, 2),
      choice<Act>({ op: "addStop", kind: "negative" }),
      choice<Act>({ op: "addStay", kind: "listed" }),
      choice<Act>({ op: "addStay", kind: "unknown" }),
      choice<Act>({ op: "toggleTransfers" }),
    ];
  },
  act(w, a) {
    w.hosts.app.send(a);
  },
  reply(_w, _sent, reply) {
    if (!reply) return;
    assert(
      reply.lines.every((l) => Number.isFinite(l.amount)),
      "reply-line-amounts-finite",
      `non-finite line amount in ${JSON.stringify(reply.lines)}`,
    );
  },
  check(w) {
    const { view, stopCount, stayLines, lodging } = w.snapshots.app;
    assert((view == null) === (stopCount === 0), "null-only-when-no-stops", `view=${view ? "present" : "null"} with ${stopCount} stops`);
    if (!view) return;

    for (const line of view.lines) {
      assert(Number.isFinite(line.amount) && line.amount >= 0, "line-amounts-sane", `line ${line.label} amount=${line.amount}`);
    }
    expect(sum(view.lines.map((l) => l.amount)), "lines-sum-to-known-total").toEqual(view.knownTotal);
    expect(sum(view.lines.filter((l) => l.costState === "listed").map((l) => l.amount)), "listed-lines-sum-to-known-listed").toEqual(view.knownListed);
    expect(sum(view.lines.filter((l) => l.costState === "estimated").map((l) => l.amount)), "estimated-lines-sum-to-estimated-total").toEqual(view.estimatedTotal);
    assert(view.partial === (view.unknownCount > 0), "partial-matches-unknown", `partial=${view.partial} unknown=${view.unknownCount}`);
    assert(
      view.budgetConfidence === (view.unknownCount > 0 ? "incomplete" : view.estimatedTotal > 0 ? "rough" : "solid"),
      "confidence-matches-counts",
      `confidence=${view.budgetConfidence} unknown=${view.unknownCount} estimated=${view.estimatedTotal}`,
    );

    const dayStops = view.days.flatMap((d) => d.stops);
    for (const s of dayStops) {
      assert((s.estCost == null) === (s.costState === "unknown"), "stop-cost-null-iff-unknown", `${s.businessId} estCost=${s.estCost} state=${s.costState}`);
      if (s.transferFromPreviousMinutes != null) {
        assert(Number.isFinite(s.transferFromPreviousMinutes) && s.transferFromPreviousMinutes >= 5, "transfer-minutes-sane", `${s.businessId} transfer=${s.transferFromPreviousMinutes}`);
      }
    }
    expect(
      sum(dayStops.filter((s) => s.costState !== "unknown").map((s) => s.estCost ?? 0)),
      "day-spend-is-day-stops",
    ).toEqual(view.daySpendTotal);

    const countedStay = lodging ? sum(stayLines.filter((l) => l.costState !== "unknown").map((l) => l.amount)) : 0;
    expect(view.stayTotal, "stay-total-counts-only-counted-stay").toEqual(countedStay);
  },
});
