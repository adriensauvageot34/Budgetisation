import assert from "node:assert/strict";
import Module from "node:module";
import { require } from "./lib/phase2-ts-loader.mjs";

const { allocationPosts, allocationBalance, seedAllocation, parseAllocationDraft } = require("@/domain/phase2/month-allocation");
const { emptyActivityFacts, emptyActivityPlan } = require("@/domain/phase2/month-activity-plan");
const { allocationCashReading } = require("@/domain/phase2/month-allocation-insights");
const { forecastCashPath } = require("@/server/phase2/forecast-cash-path");
const { BootstrapAuthenticationRequiredError } = require("@/server/bootstrap/errors");
const { calculateMobileTrial, mobileBudgetSummary, parseMobileTrial } = require("@/server/phase2/mobile-budget");

const month = "2026-12";
const today = month + "-11";
const payday = month + "-18";
const travelId = "ba3ac1a3-2d55-4869-98de-76df8e30968a";
const facts = {
  central: 180_000, prudent: 155_000, fixed: 60_000, savings: 30_000, protectedOther: 0,
  partial: false, sources: [],
  posts: Object.fromEntries(allocationPosts.map(key => [key, { estimate: 7_000, engaged: 2_000, floor: 2_000 }])),
  activityPlan: { ...emptyActivityFacts(), prices: { fontes: 1350, coffee: 800, adrien: 1000 },
    meals: { ...emptyActivityFacts().meals, adrien: { used: 0, wallet: 700 } } },
};
const draft = seedAllocation(facts, {}, "50");
draft.envelopes.groceries.locked = true;
draft.activityPlan = { ...emptyActivityPlan(), products: { coffee: { state: "buy", price: 800, quantity: 1 } } };
const cashPath = forecastCashPath("150.00", [
  { date: month + "-13", amount: "-50.00", label: "Charge" },
  { date: payday, amount: "1500.00", label: "Salaire" },
], []);
const fixture = { facts, draft, bankBalance: { amount: "150.00", asOfDate: today },
  nextFixed: { label: "Charge", date: month + "-13", amount: "50.00" }, stock: { coffee: { state: "soon" } },
  stored: { inputs: { decision: { categoryTargets: {}, shoppingList: { lines: { coffee: { quantity: 2 } } } } } },
  revision: "fixture-revision", today, insights: { cash: allocationCashReading(cashPath, today, payday) }, cashPath, savingsGoals: [
    { goalId: travelId, label: "Voyage", project: "travel", targetCents: 50000, deadline: null, templateKey: null,
      revision: 1, allocations: [
        { id: "deposit", month, cents: 10000, status: "saved", accounted: true },
        { id: "reservation", month, cents: 3000, status: "planned", accounted: false },
      ] },
  ] };
const summary = mobileBudgetSummary(fixture, month);
const trial = payload => calculateMobileTrial(fixture, month, parseMobileTrial(payload));

assert.equal(summary.margin, allocationBalance(facts, draft).remainder);
assert.equal(summary.margin - summary.minimum, summary.free);
assert.deepEqual(summary.bank, { amount: 15000, date: today });
assert.deepEqual(summary.travel, { deposited: 10000, reserved: 3000, remaining: 40000 });
const purchase = trial({ amount: "25,00", date: today, alternative: month + "-19" });
assert.equal(purchase.after, summary.margin - 2500);
assert.equal(purchase.cash.after, 12500);
assert.equal(purchase.alternative.after, 157500);
assert.equal(purchase.cash.lowest.cents, 7500);
assert.equal(purchase.alternative.lowest.cents, 10000);
assert.equal(trial({ product: "coffee", replace: true }).impact, 0);
assert.equal(trial({ basket: true, replace: true }).impact, 800);
assert.equal(trial({ product: "binBags" }).priceRequired, true);
const funded = trial({ amount: "149", goal: travelId });
assert.equal(funded.fromSavings, 10000);
assert.equal(funded.fromReservation, 3000);
assert.equal(funded.impact, 1900);
assert.deepEqual(trial({ activity: "delivery", occurrences: 2 }).prices, { low: 6000, high: 9000 });
assert.deepEqual(trial({ activity: "delivery", goal: travelId }).afterAtPrices, { low: summary.margin, high: summary.margin });
assert.equal(trial({ activity: "fontes", occurrences: 3 }).amount, 4050);
assert.equal(trial({ activity: "adrien", occurrences: 3 }).bankCost, 900);

const shortage = trial({ amount: ((summary.free + 1500) / 100).toFixed(2), strategy: "spread" });
assert.ok(shortage.options.length);
assert.ok(shortage.options.every(option => option.changes.every(change => change.key !== "groceries")));
assert.equal(shortage.afterAdjustment, summary.minimum);
assert.ok(shortage.savable);
assert.equal(shortage.draftForSave.envelopes.groceries.cents, draft.envelopes.groceries.cents);
const split = trial({ goal: travelId, split: { savings: "10", clothes: "10", friends: "10" } });
assert.ok(split.savable);
assert.equal(split.after, summary.margin - 3000);
assert.equal(parseAllocationDraft(split.draftForSave).projects[0].marginGoal, travelId);
assert.throws(() => trial({ amount: "20", date: month + "-09" }), /DATE_INVALID/);

let authenticated = false;
let writes = 0;
const original = Module._load;
Module._load = function(request, parent, isMain) {
  switch (request) {
    case "@/server/bootstrap/context": return { getBootstrapSession: async () => {
      if (!authenticated) throw new BootstrapAuthenticationRequiredError();
      return { context: { household: { timezone: "Europe/Paris" } } };
    } };
    case "@/server/phase2/month-allocation-context": return { allocationContext: async () => fixture };
    case "@/server/phase2/planning-date": return { planningDate: () => today };
    case "@/app/objectifs/actions": return { applyMonthAllocation: async (target, revision, proposal) => {
      assert.equal(target, month);
      assert.equal(revision, fixture.revision);
      assert.ok(parseAllocationDraft(proposal));
      writes++;
      return { ok: true };
    } };
    default: return original.call(this, request, parent, isMain);
  }
};
const { GET, POST } = require("@/app/api/mobile/budget/route");
const origin = "https://budget.example";
const url = origin + "/api/mobile/budget";
const post = (body, originHeader = origin) => POST(new Request(url, { method: "POST",
  headers: { "content-type": "application/json", origin: originHeader }, body: JSON.stringify(body) }));
assert.equal((await GET(new Request(url))).status, 401);
authenticated = true;
const response = await GET(new Request(url));
assert.equal(response.headers.get("cache-control"), "private, no-store");
assert.equal((await response.json()).margin, summary.margin);
assert.equal((await post({ amount: "20" }, "https://other.example")).status, 403);
const preview = await (await post({ amount: "20", next: true })).json();
assert.equal(preview.following.after, summary.margin - 2000);
assert.equal(preview.model, undefined);
assert.equal(writes, 0);
const proposal = { save: true, goal: travelId, split: { savings: "10", clothes: "10", friends: "10" } };
assert.equal((await post({ ...proposal, revision: "old" })).status, 409);
assert.equal(writes, 0);
assert.equal((await post({ ...proposal, revision: fixture.revision })).status, 200);
assert.equal(writes, 1);
console.log("PASS: Budget mobile, liquidités datées, cagnotte, réachats, enveloppes verrouillées et écriture sur confirmation");
