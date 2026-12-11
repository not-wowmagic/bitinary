import assert from "node:assert/strict";
import { gen, property } from "@anomaly/tear/pbt";
import { propTest } from "@anomaly/tear/pbt/node";
import { distanceInKm, formatDistance, type GeoPoint } from "../../src/lib/geo.ts";

const point = gen
  .tuple(gen.int({ min: -9000, max: 9000 }), gen.int({ min: -18000, max: 18000 }))
  .map(([lat, lng]): GeoPoint => ({ lat: lat / 100, lng: lng / 100 }));

propTest(
  "distanceInKm is finite, non-negative and bounded by pi*R",
  property(gen.tuple(point, point), ([a, b]) => {
    const d = distanceInKm(
      { latitude: a.lat, longitude: a.lng },
      { latitude: b.lat, longitude: b.lng },
    );
    assert.ok(Number.isFinite(d), `distance must be finite, got ${d} for ${JSON.stringify([a, b])}`);
    assert.ok(d >= 0, `distance must be >= 0, got ${d}`);
    assert.ok(d <= Math.PI * 6371 + 1e-6, `distance ${d} exceeds antipode bound`);
  }),
);

propTest(
  "distanceInKm is symmetric and zero to self",
  property(point, point, (a, b) => {
    const ab = distanceInKm({ latitude: a.lat, longitude: a.lng }, { latitude: b.lat, longitude: b.lng });
    const ba = distanceInKm({ latitude: b.lat, longitude: b.lng }, { latitude: a.lat, longitude: a.lng });
    assert.equal(ab, ba, "distance must be symmetric");
    assert.equal(distanceInKm({ latitude: a.lat, longitude: a.lng }, { latitude: a.lat, longitude: a.lng }), 0);
  }),
);

propTest(
  "distanceInKm to the antipode is pi*R",
  property(point, (p) => {
    const d = distanceInKm(
      { latitude: p.lat, longitude: p.lng },
      { latitude: -p.lat, longitude: p.lng >= 0 ? p.lng - 180 : p.lng + 180 },
    );
    assert.ok(Number.isFinite(d), `antipode distance must be finite, got ${d} for ${JSON.stringify(p)}`);
    assert.ok(Math.abs(d - Math.PI * 6371) < 1, `antipode distance ${d} should be ~${Math.PI * 6371}`);
  }),
);

propTest(
  "formatDistance renders a non-negative distance readably",
  property(gen.int({ min: 0, max: 40000000 }).map((m) => m / 1000), (km) => {
    const s = formatDistance(km);
    assert.ok(/^\d/.test(s), `formatDistance(${km}) = ${JSON.stringify(s)} must start with a digit`);
    assert.ok(/( m| km)$/.test(s), `formatDistance(${km}) = ${JSON.stringify(s)} must end in m/km`);
  }),
);
