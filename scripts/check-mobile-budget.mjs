import assert from "node:assert/strict";
import Module from "node:module";
import { require } from "./lib/phase2-ts-loader.mjs";

const { allocationPosts, allocationBalance, seedAllocation, parseAllocationDraft } = require("@/domain/phase2/month-allocation");
const { emptyActivityFacts, emptyActivityPlan } = require("@/domain/phase2/month-activity-plan");
const { allocationCashReading } = require("@/domain/phase2/month-allocation-insights");
const { forecastCashPath } = require("@/server/phase2/forecast-cash-path");
const { BootstrapAuthenticationRequiredError } = require("@/server/bootstrap/errors");
const { calculateMobileTrial, mobileBudgetSummary, parseMobileTrial } = require("@/server/phase2/mobile-budget");
const { projectMobileBudgetHome } = require("@/server/phase2/mobile-budget-home");
const { sourceCoverage } = require("@/server/phase2/forecast-opportunities");
const { calculateMobileOuting, mobileOutingCard, parseMobileOuting } = require("@/server/phase2/mobile-outing");
const { parsePlannedExpenseDraft, grossPlannedExpenseCost } = require("@/server/phase2/planned-expenses");
const { plannedBudgetCharges } = require("@/domain/phase2/planned-budget-funding");

const month = "2026-12";
const today = month + "-10";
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
const bankThrough = month + "-06";
const cardVersion = month + "-08T14:00:00Z";
const makeCard = (id, title, plannedDate, amount, context = {}, options = {}) => ({
  id, familyKey: "food", subtypeKey: "restaurant", title, plannedDate, targetMonth: month, grossCost: amount,
  status: "PLANNED", context, updatedAt: cardVersion, costItems: [], needsRealityConfirmation: false, ...options,
});
const mobileHomeInput = {
  today, month, timezone: "Europe/Paris", linkedCards: new Set(),
  cards: [
    makeCard("resto-jeudi", "Resto avec les amis", today, "45.00", { restaurant: { plannedTime: "20:00" } }),
    makeCard("bar-mercredi", "Un verre après le travail", month + "-09", "18.00", {}, { needsRealityConfirmation: true }),
    makeCard("restaurant-annule", "Soirée annulée", month + "-11", "15.00", { cancelledAt: cardVersion }),
  ],
  planCards: [{ id: "cinema", label: "Cinéma samedi", templateKey: "activity", date: month + "-12", time: "18:30", amount: "24.00" }],
  fixed: [{ key: "assurance", label: "Assurance auto", date: month + "-11", amount: "84.00", state: "EXPECTED", dateCertainty: "HISTORICAL_ESTIMATE" }],
  coverage: {
    BANK: sourceCoverage("BANK", month + "-01", today, [{ start: month + "-01", end: bankThrough }], "FULL", month + "-08"),
    MOBILITY: sourceCoverage("MOBILITY", month + "-01", today, [{ start: month + "-01", end: bankThrough }], "FULL", bankThrough),
  },
  lastBankBalance: { amount: "150.00", asOfDate: bankThrough },
};
const fixture = { facts, draft, bankBalance: { amount: "150.00", asOfDate: today },
  nextFixed: { label: "Charge", date: month + "-13", amount: "50.00" }, stock: { coffee: { state: "soon" } },
  stored: { inputs: { decision: { categoryTargets: {}, shoppingList: { lines: { coffee: { quantity: 2 } } } } } },
  revision: "fixture-revision", today, insights: { cash: allocationCashReading(cashPath, today, payday) }, cashPath, savingsGoals: [
    { goalId: travelId, label: "Voyage", project: "travel", targetCents: 50000, deadline: null, templateKey: null,
      revision: 1, allocations: [
        { id: "deposit", month, cents: 10000, status: "saved", accounted: true },
        { id: "reservation", month, cents: 3000, status: "planned", accounted: false },
      ] },
  ], mobileHome: projectMobileBudgetHome(mobileHomeInput) };
const summary = mobileBudgetSummary(fixture, month);
const trial = payload => calculateMobileTrial(fixture, month, parseMobileTrial(payload));

assert.equal(summary.margin, allocationBalance(facts, draft).remainder);
assert.equal(summary.margin - summary.minimum, summary.free);
assert.deepEqual(summary.bank, { amount: 15000, date: today });
assert.deepEqual(summary.travel, { deposited: 10000, reserved: 3000, remaining: 40000 });
assert.deepEqual(summary.home.freshness, { bankThrough, cardsOn: month + "-08", mobilityThrough: bankThrough });
assert.equal(mobileHomeInput.coverage.BANK.safeThrough, month + "-03");
assert.deepEqual(summary.home.lastBank, { amount: 15000, date: bankThrough });
assert.equal(summary.home.focus.key, "card:resto-jeudi");
assert.equal(summary.home.focus.time, "20:00");
assert.deepEqual(summary.home.upcoming.map(row => row.key), ["card:resto-jeudi", "fixed:assurance", "plan:cinema"]);
assert.equal(summary.home.upcoming[1].estimatedDate, true);
assert.deepEqual(summary.home.toDeclare.map(row => row.key), ["card:bar-mercredi"]);
assert.deepEqual(summary.home.pleasure, { target: null, estimate: 21000, engaged: 6000, remaining: 15000 });
assert.equal(mobileBudgetSummary({ ...fixture, saved: draft }, month).home.pleasure.target, 21000);
assert.equal(projectMobileBudgetHome({ ...mobileHomeInput, coverage: undefined }).freshness.bankThrough, null);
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

const outingDraft = structuredClone(draft);
outingDraft.envelopes.vehicle.cents = 3200;
outingDraft.envelopes["household-restaurants"].cents = 8000;
outingDraft.envelopes["other-leisure"].cents = 6000;
outingDraft.envelopes.activities.locked = true;
const outgoing = [];
const householdId = "dc4eb71d-75db-4ceb-bbe9-18fdce9eb420";
const outingUserId = "8fdbbaf8-a406-4c0d-b759-92dca903b051";
let scopeChecks = 0;
const database = { from(table) {
  assert.equal(table, "phase2_planned_expenses");
  return { insert(row) {
    assert.equal(row.household_id, householdId);
    assert.equal(row.created_by, outingUserId);
    assert.equal(row.status, "PLANNED");
    const stored = { ...row, created_at: cardVersion, updated_at: cardVersion };
    const card = parsePlannedExpenseDraft({ familyKey: row.family_key, subtypeKey: row.subtype_key,
      title: row.title, plannedDate: row.planned_date, costItems: row.cost_items, context: row.context }, month);
    outgoing.push({ ...card, id: row.planned_expense_id, householdId: row.household_id, targetMonth: month, createdBy: row.created_by,
      updatedBy: row.updated_by, createdAt: stored.created_at, updatedAt: stored.updated_at, status: row.status });
    return { select: () => ({ single: async () => ({ data: stored, error: null }) }) };
  } };
} };
const outingFixture = { ...fixture, draft: outingDraft, saved: outingDraft, userId: outingUserId, householdId, supabase: database,
  cardScope: { expenses: outgoing, forecast: { meta: { targetMonth: month } }, inputs: {}, asOf: today,
    assertCurrent: async () => { scopeChecks++; }, evaluate: (_inputs, cards) => {
      assert.equal(cards.at(-1).status, "PLANNED");
      assert.equal(cards.at(-1).costItems.length, 2);
      return { scenario: { economicPlan: {} } };
    } } };
const outingPayload = { title: "Resto et Uber", date: today, lines: [{ part: "meal", unit: "45" }, { part: "uber", unit: "18" }] };
const transfer = { from: "other-leisure", to: "vehicle" };
const simulateOuting = (raw = outingPayload, data = outingFixture) => calculateMobileOuting(data, month, parseMobileOuting(raw));
const initialOuting = simulateOuting();
assert.equal(initialOuting.total, 6300);
assert.equal(initialOuting.before - initialOuting.after, 6300);
assert.deepEqual(initialOuting.envelopes.filter(row => row.key === "vehicle").map(({ before, after, missing }) => [before, after, missing]), [[1200, -600, 600]]);
assert.ok(initialOuting.offers.some(row => row.from === transfer.from && row.cents === 600 && row.fromAfter === 3400 && row.toAfter === 0));
assert.ok(!initialOuting.offers.some(row => row.from === "activities" || row.from === "groceries"));
assert.throws(() => simulateOuting({ ...outingPayload, transfers: [{ from: "activities", to: "vehicle" }] }), /OUTING_INVALID/);
const constrained = structuredClone(outingDraft);
constrained.envelopes["other-leisure"].floor = 5700;
const onlyThreeFree = { ...outingFixture, draft: constrained, saved: constrained };
assert.ok(!simulateOuting(outingPayload, onlyThreeFree).offers.some(row => row.from === "other-leisure"));
const appliedOuting = simulateOuting({ ...outingPayload, transfers: [transfer] });
assert.equal(appliedOuting.envelopes.find(row => row.key === "vehicle").final, 0);
assert.equal(appliedOuting.envelopes.find(row => row.key === "other-leisure").final, 3400);
assert.equal(appliedOuting.after, initialOuting.after);
const ranged = simulateOuting({ lines: [{ part: "meal", low: "35", high: "50", quantity: 2, share: "65", swile: "10", expected: "15" }] });
assert.deepEqual([ranged.total, ranged.share, ranged.bank, ranged.expected], [8500, 6500, 5500, 1500]);
assert.deepEqual([ranged.priceRange.low, ranged.priceRange.high], [7000, 10000]);
assert.ok(ranged.priceRange.marginLow < ranged.after && ranged.after < ranged.priceRange.marginHigh);
const partial = simulateOuting(outingPayload, { ...outingFixture, facts: { ...facts, partial: true, central: null } });
assert.equal(partial.after, null);
assert.equal(partial.partial, true);
assert.deepEqual(partial.offers, []);
assert.equal(simulateOuting({ lines: [{ part: "meal", habit: "delivery", unit: "41", quantity: 2 }] }).total, 8200);
assert.equal(simulateOuting({ lines: [{ part: "meal", habit: "adrien", unit: "12" }] }).bank, 500);
const fullMenu = parseMobileOuting({ lines: ["meal", "drink", "ticket", "parking", "uber", "other"].map(part => ({ part, unit: "9" })) });
const menuDraft = mobileOutingCard(householdId, fullMenu, calculateMobileOuting(outingFixture, month, fullMenu), []);
assert.equal(grossPlannedExpenseCost(parsePlannedExpenseDraft(menuDraft, month, "WRITE")), "54.00");

let authenticated = false;
let writes = 0;
const cardWrites = [];
const original = Module._load;
Module._load = function(request, parent, isMain) {
  switch (request) {
    case "@/server/bootstrap/context": return { getBootstrapSession: async () => {
      if (!authenticated) throw new BootstrapAuthenticationRequiredError();
      return { context: { household: { timezone: "Europe/Paris", householdId }, persons: [] }, session: { user: { id: outingUserId } } };
    } };
    case "@/server/phase2/month-allocation-context": return { allocationContext: async () => serveOutingFixture ? outingFixture : fixture };
    case "next/cache": return { revalidatePath: () => undefined };
    case "@/server/phase2/planning-date": return { planningDate: () => today };
    case "@/app/mois-a-venir/planned-expenses-actions": return { changeKanbanCard: async (target, id, version, action, day) => {
      if (version !== cardVersion) return { ok: false, message: "La carte a changé." };
      cardWrites.push({ target, id, action, day });
      return { ok: true };
    } };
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
let serveOutingFixture = false;
const origin = "https://budget.example";
const url = origin + "/api/mobile/budget";
const post = (body, originHeader = origin) => POST(new Request(url, { method: "POST",
  headers: { "content-type": "application/json", origin: originHeader }, body: JSON.stringify(body) }));
assert.equal((await GET(new Request(url))).status, 401);
authenticated = true;
const response = await GET(new Request(url));
assert.equal(response.headers.get("cache-control"), "private, no-store");
const responseBody = await response.json();
assert.equal(responseBody.margin, summary.margin);
assert.equal(responseBody.home.focus.key, "card:resto-jeudi");
assert.equal(responseBody.home.freshness.bankThrough, bankThrough);
assert.equal((await post({ cardAction: "declare", id: "bar-mercredi", version: cardVersion })).status, 422);
assert.equal((await post({ cardAction: "cancel", id: "bar-mercredi", version: "obsolete" })).status, 409);
assert.deepEqual(cardWrites, []);
assert.equal((await post({ cardAction: "move", id: "bar-mercredi", version: cardVersion, date: month + "-13" })).status, 200);
assert.deepEqual(cardWrites, [{ target: month, id: "bar-mercredi", action: "move", day: month + "-13" }]);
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
serveOutingFixture = true;
const previewOuting = await (await post({ outing: { ...outingPayload, transfers: [transfer] } })).json();
assert.equal(previewOuting.accepted[0].cents, 600);
const saveOuting = { outing: { ...outingPayload, transfers: [transfer] }, saveOuting: true,
  id: "54523224-0e22-4ef0-9e90-dfea53f8659d", revision: previewOuting.revision };
assert.equal((await post({ ...saveOuting, revision: "stale" })).status, 409);
assert.equal(outgoing.length, 0);
const cardResult = await post(saveOuting);
assert.equal(cardResult.status, 200);
const receipt = (await cardResult.json()).card;
assert.equal(receipt.total, "63.00");
assert.deepEqual(receipt.lines.map(line => [line.label, line.unitAmount]), [["Repas", "45.00"], ["Uber", "18.00"]]);
assert.equal(grossPlannedExpenseCost(outgoing[0]), "63.00");
assert.deepEqual([...plannedBudgetCharges(outgoing[0].context.budgetFunding, outgoing[0].costItems)],
  [["household-restaurants", 4500], ["vehicle", 1200], ["other-leisure", 600]]);
assert.equal((await post(saveOuting)).status, 200);
assert.equal(outgoing.length, 1);
assert.equal(scopeChecks, 1);
assert.equal((await post({ ...saveOuting, outing: { ...saveOuting.outing, title: "Autre version" } })).status, 409);
console.log("PASS: Budget mobile, liquidités datées, cagnotte, réachats, enveloppes verrouillées et écriture sur confirmation");
console.log("PASS: sortie 63 €, transport −6 €, financement, fourchette, données partielles et enregistrement idempotent");
