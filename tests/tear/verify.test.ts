import assert from "node:assert/strict";
import { gen, property } from "@anomaly/tear/pbt";
import { propTest } from "@anomaly/tear/pbt/node";
import {
  dayOffset,
  daysUntil,
  migrateVerification,
  plusYears,
  validateVerification,
  verifyState,
  type Verification,
} from "../../src/lib/verify.ts";

const isRealDate = (s: string) => {
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return false;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return d.getFullYear() === Number(m[1]) && d.getMonth() === Number(m[2]) - 1 && d.getDate() === Number(m[3]);
};

propTest(
  "plusYears returns a real date in the target year",
  property(
    gen.oneOf([
      gen.constantFrom("2024-02-29", "2020-02-29", "2000-02-29"),
      gen
        .tuple(gen.int({ min: 1995, max: 2035 }), gen.int({ min: 1, max: 12 }), gen.int({ min: 1, max: 28 }))
        .map(([y, m, d]) => `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`),
    ]),
    gen.int({ min: 1, max: 10 }),
    (date, years) => {
      const out = plusYears(date, years);
      assert.ok(isRealDate(out), `plusYears(${date}, ${years}) = ${out} is not a real calendar date`);
      assert.equal(Number(out.slice(0, 4)), Number(date.slice(0, 4)) + years);
    },
  ),
);

propTest(
  "daysUntil(dayOffset(n)) is n",
  property(gen.int({ min: -4000, max: 4000 }), (n) => {
    assert.equal(daysUntil(dayOffset(n)), n, `offset ${n}`);
  }),
);

propTest(
  "verifyState maps a verified permitValidUntil to verified/expiring/expired by days left",
  property(gen.int({ min: -90, max: 90 }), (left) => {
    const v: Verification = {
      docs: {},
      history: [],
      files: [],
      status: "verified",
      permitValidUntil: dayOffset(left),
    };
    const want = left < 0 ? "expired" : left <= 30 ? "expiring" : "verified";
    assert.equal(verifyState(v), want, `${left} days left`);
  }),
);

propTest(
  "verifyState passes non-verified statuses through unchanged",
  property(gen.constantFrom("none", "pending", "needs-docs", "rejected"), (status) => {
    const v: Verification = { docs: {}, history: [], files: [], status, permitValidUntil: dayOffset(-100) };
    assert.equal(verifyState(v), status);
  }),
);

const t = (_tl: string, en: string) => en;
const validUpload = (over: Partial<Verification>): Verification => ({
  docs: {
    dti: { name: "dti.pdf", size: 1, type: "application/pdf" },
    permit: { name: "permit.pdf", size: 1, type: "application/pdf" },
  },
  history: [],
  files: [],
  status: "none",
  method: "upload",
  dtiNo: "1234567",
  dtiRegistered: dayOffset(-100),
  dtiValidUntil: dayOffset(100),
  permitNo: "ABCD-1",
  permitCity: "Quezon City",
  permitIssued: dayOffset(-10),
  permitValidUntil: dayOffset(300),
  ...over,
});

propTest(
  "validateVerification accepts a fully valid upload",
  property(gen.int({ min: 0, max: 5 }), () => {
    assert.deepEqual(validateVerification(validUpload({}), t), {});
  }),
);

propTest(
  "validateVerification rejects a non-date or impossible date in a required field",
  property(
    gen.constantFrom("hello", "2026-02-29", "2026-13-40", "2026/01/01", "32-01-01"),
    (garbage) => {
      const errors = validateVerification(validUpload({ dtiValidUntil: garbage }), t);
      assert.ok(errors.dtiValidUntil, `dtiValidUntil=${JSON.stringify(garbage)} must be rejected, got ${JSON.stringify(errors)}`);
    },
  ),
);

propTest(
  "validateVerification requires permitValidUntil after permitIssued",
  property(gen.int({ min: -30, max: 30 }), (delta) => {
    const issued = dayOffset(-10);
    const errors = validateVerification(
      validUpload({ permitIssued: issued, permitValidUntil: dayOffset(-10 + delta) }),
      t,
    );
    if (delta <= 0) assert.match(errors.permitValidUntil ?? "", /after the issue date/i, `delta ${delta} must fail the order check`);
    else if (delta >= 11) assert.ok(!errors.permitValidUntil, `delta ${delta} (valid-until in the future) must be accepted, got ${errors.permitValidUntil}`);
    else assert.doesNotMatch(errors.permitValidUntil ?? "", /after the issue date/i, `delta ${delta} is after issue; only expiry may complain`);
  }),
);

propTest(
  "migrateVerification is idempotent and promotes legacy files to docs",
  property(
    gen.array(gen.constantFrom("a.pdf", "b.jpg", ""), { minLength: 0, maxLength: 3 }),
    (files) => {
      const once = migrateVerification({ files, status: "pending" } as Partial<Verification>);
      const twice = migrateVerification(once);
      assert.deepEqual(twice, once, `migrating twice changed ${JSON.stringify(files)}`);
      assert.deepEqual(once.files, files);
      if (files[0]) assert.equal(once.docs.dti?.name, files[0]);
      if (files[1]) assert.equal(once.docs.permit?.name, files[1]);
    },
  ),
);
