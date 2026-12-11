import assert from "node:assert/strict";
import { gen, property } from "@anomaly/tear/pbt";
import { propTest } from "@anomaly/tear/pbt/node";
import { compact, peso, verifiedLabel } from "../../src/lib/format.ts";

propTest(
  "compact coefficient stays below 1000 at every scale",
  property(gen.int({ min: 0, max: 2_000_000_000 }), (n) => {
    const s = compact(n);
    const m = s.match(/^([\d.]+)([KMBT]?)$/);
    assert.ok(m, `compact(${n}) = ${JSON.stringify(s)} must be a plain or K/M number`);
    assert.ok(Number(m[1]) < 1000, `compact(${n}) = ${s} must not reach 1000${m[2]}`);
    if (!m[2]) assert.equal(s, String(n), "below 1000 compact must be exact");
  }),
);

propTest(
  "compact parses back to approximately the input",
  property(gen.int({ min: 0, max: 2_000_000_000 }), (n) => {
    const s = compact(n);
    const mult = s.endsWith("T") ? 1_000_000_000_000 : s.endsWith("B") ? 1_000_000_000 : s.endsWith("M") ? 1_000_000 : s.endsWith("K") ? 1000 : 1;
    const back = Number.parseFloat(s) * mult;
    assert.ok(Math.abs(back - n) <= mult / 20 + 1, `compact(${n})=${s} parses back to ${back}`);
  }),
);

propTest(
  "peso renders a rounded non-negative amount with no decimals",
  property(gen.int({ min: 0, max: 10_000_000 }), (n) => {
    const s = peso(n);
    assert.ok(s.startsWith("₱"), `peso(${n}) = ${s}`);
    assert.ok(!s.includes("."), `peso(${n}) = ${s} must have no decimal part`);
    assert.equal(Number(s.slice(1).replace(/,/g, "")), n, `peso(${n}) = ${s} must round-trip`);
  }),
);

propTest(
  "verifiedLabel wording matches the day count",
  property(gen.int({ min: -30, max: 4000 }), (days) => {
    const s = verifiedLabel(days);
    if (days <= 0) assert.ok(s.endsWith("ngayon"), `verifiedLabel(${days}) = ${s}`);
    else if (days === 1) assert.equal(s, "Na-verify, 1 araw");
    else if (days < 30) assert.equal(s, `Na-verify, ${days} araw`);
    else {
      const months = Math.round(days / 30);
      assert.equal(s, `Na-verify, ${months} buwan`, `verifiedLabel(${days})`);
      assert.ok(months >= 1, "month count must be positive");
    }
  }),
);
