import assert from "node:assert/strict";
import { require } from "./lib/phase2-ts-loader.mjs";

const { stockNeed } = require("@/domain/phase2/stock-needs");
const { parseShoppingCommand } = require("@/domain/phase2/shopping-list");
const { allocationPosts, seedAllocation } = require("@/domain/phase2/month-allocation");
const { forecastCashPath } = require("@/server/phase2/forecast-cash-path");
const { previewMobileReplacement } = require("@/server/phase2/mobile-replacement");
const { projectMobileJourney } = require("@/server/phase2/mobile-journey");
const { plannedLineGross } = require("@/domain/phase2/planned-money");
const { mobilePaymentState } = require("@/domain/phase2/mobile-payment");

assert.equal(stockNeed({ state: "soon", pack: { total: 3, remaining: 1 }, spares: 1 }, false), "none");
assert.equal(stockNeed({ state: "empty", pack: { total: 3, remaining: 0 }, spares: 1 }, false), "refill");
assert.equal(stockNeed({ state: "empty", spares: 0 }, false), "empty");
assert.equal(stockNeed({ state: "empty" }, false), "check");
assert.equal(stockNeed({ state: "enough", spares: 1 }, true), "requested");
assert.ok(parseShoppingCommand({ type: "observe-stock", product: "showerGel", expected: "a".repeat(32),
  state: "empty", pack: { total: 3, remaining: 0 }, spares: 1 }));

const month = "2026-12", today = "2026-12-10";
const card = { id: "c1", title: "Resto et Uber", status: "PLANNED", plannedDate: today, updatedAt: today + "T18:00:00Z",
  context: {}, costItems: [{ id: "meal", label: "Resto", quantity: "1", unitAmount: "45.00" },
    { id: "car", label: "Uber", quantity: "1", unitAmount: "18.00" }] };
const facts = { central: 15622, prudent: 5887, fixed: 0, savings: 0, protectedOther: 6300, partial: false, sources: [],
  posts: Object.fromEntries(allocationPosts.map(key => [key, { estimate: 0, engaged: 0, floor: 0 }])) };
const data = { facts, draft: seedAllocation(facts, {}, "0"), bankBalance: { amount: null },
  insights: { cash: { missing: [] } }, cashPath: forecastCashPath("0.00", [], []), nextFixed: null,
  stored: { inputs: { decision: { categoryTargets: {} } } }, savingsGoals: [], stock: {}, today, revision: "fictive",
  mobileHome: { upcoming: [{ id: card.id, payable: true }], toDeclare: [], focus: null }, cardScope: { expenses: [card] } };
data.previewExpenses = async rows => {
  const cost = rows.reduce((sum, entry) => sum + entry.costItems.reduce(
    (total, line) => total + Math.round(Number(plannedLineGross(line)) * 100), 0), 0);
  return { ...data, facts: { ...facts, protectedOther: cost } };
};
const replacement = await previewMobileReplacement(data, month, { id: card.id, version: card.updatedAt, amount: "70" });
assert.equal(replacement.replacement.included, 6300);
assert.equal(replacement.replacement.difference, 700);
assert.equal(replacement.central, 8622);
assert.equal(replacement.prudent, -1113);
assert.equal(card.costItems[0].unitAmount, "45.00");
const deposit = mobilePaymentState({ base: card.costItems, commands: [
  { id: "p1", kind: "pay", complete: false, lines: [{ amount: 5200, originalId: "meal", settlesOriginal: true }] },
] });
assert.equal(deposit.remaining, 1800, "the meal overrun does not fund the Uber");
assert.equal(deposit.total, 7000);
const noUber = mobilePaymentState({ base: card.costItems, commands: [
  ...deposit.payments, { id: "omit", kind: "skip-line", target: "car" },
] });
assert.equal(noUber.remaining, 0);
assert.equal(noUber.total, 5200);

const goal = (goalId, label, project, targetCents, allocations) => ({
  goalId, label, project, targetCents, allocations, budgetKind: "exact", revision: 1,
  templateKey: null, travelTopic: null, deadline: null,
});
const bag = goal("bag", "Sac", "travel", 14000, [
  { id: "acquired", month, cents: 6000, status: "saved", accounted: true },
  { id: "reserved", month, cents: 2000, status: "planned", accounted: false },
]);
const clothes = goal("clothes", "Vêtements", "other", 12000, []);
const unpriced = goal("unpriced", "Excursion", "travel", null, []);
const base = { goals: [bag, clothes, unpriced], month, today, free: 8000, partial: false, bankThrough: "2026-12-06" };
const before = projectMobileJourney({ ...base, scenario: { additional: 0, priority: bag.goalId } });
assert.equal(before.milestones.find(row => row.id === bag.goalId).conditional, 6000);
assert.equal(before.projects[0].conditional, 2000);
const after = projectMobileJourney({ ...base, scenario: { additional: 6300, priority: bag.goalId } });
const step = after.milestones.find(row => row.id === bag.goalId);
assert.equal(step.acquired, 6000);
assert.equal(step.conditional, 1700);
assert.equal(step.scenarioLoss, 4300);
assert.equal(after.projects[0].conditional, 0);
assert.equal(after.unpriced, 1);
console.log("PASS parcours Android fictif · réserve, remplacement à 70 €, financement partagé.");
