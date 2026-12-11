import assert from "node:assert/strict";
import { gen, property } from "@anomaly/tear/pbt";
import { propTest } from "@anomaly/tear/pbt/node";
import {
  authenticatedContinuationPath,
  resolveAuthRole,
  type AuthRole,
} from "../../src/lib/authFlow.ts";

const role = gen.constantFrom<AuthRole>("traveler", "business");

propTest(
  "resolveAuthRole: valid metadata wins, then signup intent, then account switch, then current",
  property(
    gen.record({
      metadataRole: gen.constantFrom<unknown>("traveler", "business", "admin", null, 42),
      pendingRole: gen.constantFrom<string | null>("traveler", "business", "x", null),
      intent: gen.constantFrom<string | null>("signup", "login", null, "other"),
      isAccountSwitch: gen.bool(),
      pathname: gen.constantFrom("/biz/auth", "/biz/stats", "/auth", "/signup/name", "/"),
      currentRole: role,
    }),
    (input) => {
      const got = resolveAuthRole(input);
      const validMeta = input.metadataRole === "traveler" || input.metadataRole === "business";
      if (validMeta) {
        assert.equal(got, input.metadataRole, "valid metadata role must win");
      } else if (input.intent === "signup" && (input.pendingRole === "traveler" || input.pendingRole === "business")) {
        assert.equal(got, input.pendingRole, "signup intent must keep the pending role");
      } else if (input.isAccountSwitch) {
        assert.equal(got, input.pathname.startsWith("/biz") ? "business" : "traveler", "account switch follows the entry route");
      } else {
        assert.equal(got, input.currentRole, "otherwise the current role stands");
      }
    },
  ),
);

const resumePath = gen.constantFrom(
  "/personalize",
  "/signup/name",
  "/biz/setup/summary",
  "/biz/stats",
  "/biz/auth/callback",
  "/biz",
  "",
  "//evil.com/x",
  "https://evil.com/x",
  "relative/path",
);

propTest(
  "authenticatedContinuationPath stays inside the role's own area when setup is unfinished",
  property(role, resumePath, (r, resume) => {
    const got = authenticatedContinuationPath(r, false, resume);
    assert.ok(got.length > 0, `empty continuation for (${r}, ${JSON.stringify(resume)})`);
    assert.ok(got.startsWith("/") && !got.startsWith("//"), `${JSON.stringify(got)} must be a single-slash internal path`);
    assert.ok(!got.includes("://"), `${JSON.stringify(got)} must not be an absolute URL`);
    if (r === "business") {
      assert.ok(got.startsWith("/biz/"), `business continuation ${JSON.stringify(got)} must stay under /biz/`);
      assert.ok(!got.startsWith("/biz/auth"), `business continuation ${JSON.stringify(got)} must not loop into auth`);
    } else {
      assert.ok(!got.startsWith("/biz"), `traveler continuation ${JSON.stringify(got)} must not enter the business area`);
    }
  }),
);

propTest(
  "authenticatedContinuationPath with setup done lands on the role home",
  property(role, resumePath, (r, resume) => {
    assert.equal(authenticatedContinuationPath(r, true, resume), r === "business" ? "/biz" : "/");
  }),
);
