import assert from "node:assert/strict";
import { gen, property } from "@anomaly/tear/pbt";
import { propTest } from "@anomaly/tear/pbt/node";
import { project, unproject, viewCentering, type View } from "../../src/lib/usePanZoom.ts";

const view = gen
  .tuple(
    gen.int({ min: -1000, max: 1000 }),
    gen.int({ min: -1000, max: 1000 }),
    gen.int({ min: 45, max: 320 }), // scale 0.45..3.20, the hook's clamp range
    gen.int({ min: -180, max: 180 }),
  )
  .map(([x, y, s, r]): View => ({ x, y, s: s / 100, r }));

const pt = gen
  .tuple(gen.int({ min: -5000, max: 5000 }), gen.int({ min: -5000, max: 5000 }))
  .map(([x, y]) => ({ x: x / 10, y: y / 10 }));

const near = (a: number, b: number, eps = 1e-6) => Math.abs(a - b) <= eps * Math.max(1, Math.abs(a), Math.abs(b));

propTest(
  "unproject(project(p)) round-trips inside the zoom clamp range",
  property(view, pt, (v, p) => {
    const q = unproject(v, project(v, p));
    assert.ok(near(q.x, p.x) && near(q.y, p.y), `round-trip ${JSON.stringify(p)} -> ${JSON.stringify(q)} under ${JSON.stringify(v)}`);
  }),
);

propTest(
  "project(unproject(q)) round-trips inside the zoom clamp range",
  property(view, pt, (v, q) => {
    const p = project(v, unproject(v, q));
    assert.ok(near(p.x, q.x) && near(p.y, q.y), `round-trip ${JSON.stringify(q)} -> ${JSON.stringify(p)} under ${JSON.stringify(v)}`);
  }),
);

propTest(
  "viewCentering puts the world point at the view centre",
  property(view, pt, (v, p) => {
    const size = { w: 800, h: 600 };
    const centred = viewCentering(p, size, v.s, v.r, 0);
    const screen = project(centred, p);
    assert.ok(near(screen.x, size.w / 2) && near(screen.y, size.h / 2), `centre ${JSON.stringify(screen)} under ${JSON.stringify(centred)}`);
    assert.equal(centred.s, v.s);
    assert.equal(centred.r, v.r);
  }),
);
