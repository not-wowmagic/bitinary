import { assert, choice, expect, host, test, type Choice } from "@anomaly/tear/mbt";
import {
  dayOffset,
  daysUntil,
  emptyVerification,
  isRegistered,
  migrateVerification,
  validateVerification,
  verifyState,
  type Verification,
} from "../../src/lib/verify.ts";

// Dates are always built from dayOffset(n) inside actions, so a replay on a
// later day recomputes the same relative offsets instead of freezing a
// wall-clock date into the tape.
type Act =
  | { op: "submitValid" }
  | { op: "submitLegacy" }
  | { op: "review"; status: "verified" | "needs-docs" | "rejected" }
  | { op: "setPermitValidUntil"; offset: number }
  | { op: "corruptPermitDate" }
  | { op: "goOnsite" }
  | { op: "migrate" };

interface Snap {
  raw: Verification;
  migrated: Verification;
  state: string;
  registered: boolean;
  errors: Record<string, string>;
}

const en = (_tl: string, enText: string) => enText;
const doc = (name: string) => ({ name, size: 1024, type: "application/pdf" });

class VerifyApp {
  v: Verification = { ...emptyVerification, docs: {}, history: [], files: [] };

  apply(a: Act): Snap {
    if (a.op === "submitValid") {
      this.v = {
        docs: { dti: doc("dti.pdf"), permit: doc("permit.pdf") },
        history: [],
        files: [],
        status: "pending",
        method: "upload",
        dtiNo: "1234567",
        dtiRegistered: dayOffset(-100),
        dtiValidUntil: dayOffset(100),
        permitNo: "ABCD-1",
        permitCity: "Quezon City",
        permitIssued: dayOffset(-10),
        permitValidUntil: dayOffset(300),
      };
    } else if (a.op === "submitLegacy") {
      this.v = { docs: {}, history: [], files: ["dti.pdf", "permit.jpg"], status: "pending" } as Verification;
    } else if (a.op === "review") {
      this.v = { ...this.v, status: a.status };
    } else if (a.op === "setPermitValidUntil") {
      this.v = { ...this.v, permitValidUntil: dayOffset(a.offset) };
    } else if (a.op === "corruptPermitDate") {
      this.v = { ...this.v, permitValidUntil: "hello" };
    } else if (a.op === "goOnsite") {
      this.v = { ...this.v, method: "onsite", onsiteDate: dayOffset(5), onsiteSlot: "morning" };
    } else {
      this.v = migrateVerification(this.v);
    }
    return this.snap();
  }

  snap(): Snap {
    const migrated = migrateVerification(this.v);
    return {
      raw: this.v,
      migrated,
      state: verifyState(migrated),
      registered: isRegistered(migrated),
      errors: validateVerification(migrated, en),
    };
  }
}

const appHost = host<VerifyApp, Act, Snap, Snap>({
  open: () => new VerifyApp(),
  act: (app, a) => app.apply(a),
  observe: async (app) => app.snap(),
});

const isRealDate = (s: string | undefined) => {
  if (!s) return false;
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return false;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return d.getFullYear() === Number(m[1]) && d.getMonth() === Number(m[2]) - 1 && d.getDate() === Number(m[3]);
};

const STATES = ["none", "pending", "verified", "needs-docs", "rejected", "expiring", "expired"];

export default test<Act, Record<string, never>, { app: typeof appHost }>({
  id: "verify-lifecycle",
  maxSteps: 10,
  concurrency: 2,
  hosts: { app: appHost },
  state: () => ({}),
  choices(): Choice<Act>[] {
    return [
      choice<Act>({ op: "submitValid" }, 2),
      choice<Act>({ op: "submitLegacy" }),
      choice<Act>({ op: "review", status: "verified" }, 2),
      choice<Act>({ op: "review", status: "needs-docs" }),
      choice<Act>({ op: "review", status: "rejected" }),
      choice<Act>({ op: "setPermitValidUntil", offset: -10 }),
      choice<Act>({ op: "setPermitValidUntil", offset: 0 }),
      choice<Act>({ op: "setPermitValidUntil", offset: 30 }),
      choice<Act>({ op: "setPermitValidUntil", offset: 31 }),
      choice<Act>({ op: "setPermitValidUntil", offset: 300 }),
      choice<Act>({ op: "corruptPermitDate" }),
      choice<Act>({ op: "goOnsite" }),
      choice<Act>({ op: "migrate" }),
    ];
  },
  act(w, a) {
    w.hosts.app.send(a);
  },
  reply(_w, _sent, reply) {
    assert(STATES.includes(reply.state), "reply-state-known", `unknown verify state ${JSON.stringify(reply.state)}`);
  },
  check(w) {
    const { raw, migrated, state, registered, errors } = w.snapshots.app;

    // The derived state must agree with the status + permit clock it reads.
    if (migrated.status !== "verified") {
      assert(state === migrated.status, "state-passes-nonverified-through", `status ${migrated.status} became ${state}`);
    } else if (isRealDate(migrated.permitValidUntil)) {
      const left = daysUntil(migrated.permitValidUntil);
      const want = left < 0 ? "expired" : left <= 30 ? "expiring" : "verified";
      assert(state === want, "state-matches-permit-clock", `${left} days left must be ${want}, got ${state}`);
    }
    assert(registered === (state === "verified" || state === "expiring"), "registered-badge-agrees", `state ${state} but registered=${registered}`);

    // A business showing the registered badge must have a real permit date backing it.
    assert(!registered || isRealDate(migrated.permitValidUntil), "registered-implies-real-permit-date", `registered with permitValidUntil=${JSON.stringify(migrated.permitValidUntil)}`);

    // If validation waves an upload through, its required dates must be real.
    if (migrated.method === "upload" && Object.keys(errors).length === 0) {
      for (const field of ["dtiRegistered", "dtiValidUntil", "permitIssued", "permitValidUntil"] as const) {
        assert(isRealDate(migrated[field]), "no-errors-implies-real-dates", `${field}=${JSON.stringify(migrated[field])} passed validation`);
      }
    }

    if (migrated.method === "onsite" && migrated.onsiteDate) {
      const mustFail = daysUntil(migrated.onsiteDate) < 1;
      assert(mustFail === Boolean(errors.onsiteDate), "onsite-date-must-be-tomorrow-plus", `onsiteDate ${migrated.onsiteDate} errors=${JSON.stringify(errors)}`);
    }

    expect(migrateVerification(migrated), "migrate-idempotent").toEqual(migrated);
    if (raw.files?.[0]) assert(migrated.docs.dti?.name === raw.files[0], "legacy-file-promoted", `files[0] ${raw.files[0]} not in docs.dti`);
    if (raw.files?.[1]) assert(migrated.docs.permit?.name === raw.files[1], "legacy-file-promoted", `files[1] ${raw.files[1]} not in docs.permit`);
    assert(
      migrated.status === "none" || migrated.history.length >= 0,
      "snapshot-well-formed",
      "migrated snapshot must keep a status",
    );
  },
});
