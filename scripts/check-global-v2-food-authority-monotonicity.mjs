import assert from "node:assert/strict";
import { assertGlobalFoodAuthorityMonotonicity, selectGlobalFoodBackgroundVisibility } from "./lib/global-food-authority-monotonicity.mjs";

const promoted = { sourceRevision: 9, methodVersion: "global_food_rhythm@v2-purchase-aware" };
for (const sourceRevision of [9, 10, 21]) {
  assert.equal(selectGlobalFoodBackgroundVisibility("DEFAULT", promoted, sourceRevision), "PURCHASE_AWARE_PILOT");
  assert.doesNotThrow(() => assertGlobalFoodAuthorityMonotonicity(promoted, sourceRevision, "global_food_rhythm@v2-purchase-aware"));
  assert.throws(
    () => assertGlobalFoodAuthorityMonotonicity(promoted, sourceRevision, "global_food_rhythm@v1"),
    /GLOBAL_FOOD_AUTHORITY_DOWNGRADE_REQUIRES_EXPLICIT_ROLLBACK/u,
  );
}
const legacy = { sourceRevision: 9, methodVersion: "global_food_rhythm@v1" };
assert.equal(selectGlobalFoodBackgroundVisibility("DEFAULT", legacy, 10), "DEFAULT");
assert.equal(selectGlobalFoodBackgroundVisibility("PURCHASE_AWARE_PILOT", legacy, 10), "PURCHASE_AWARE_PILOT");
assert.doesNotThrow(() => assertGlobalFoodAuthorityMonotonicity(legacy, 10, "global_food_rhythm@v1"));
console.log("Global V2 Food authority monotonicity: PASS");
