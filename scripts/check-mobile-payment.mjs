import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import Module from "node:module";
import { require } from "./lib/phase2-ts-loader.mjs";
import { plannedExpenseMemoryClient } from "./lib/planned-expense-memory-client.mjs";
import { fixtureCase } from "./lib/phase2-temporal-fixture.mjs";

const month = "2026-12", today = "2026-12-12";
const householdId = randomUUID(), adrien = randomUUID(), manon = randomUUID();
const people = [{ personId: adrien, displayName: "Adrien", status: "active" }, { personId: manon, displayName: "Manon", status: "active" }];
const cardId = "01442696-24bd-4af0-964f-882922f413ac", olderRest = "f272ac26-c4d1-4629-af5c-c57ea32566f8", originalLine = randomUUID();
const date = "2026-12-11";
const observations = [];
const bank = [];
const makeRow = (id, amount = "45.00", title = "Resto avec les amis") => ({
  planned_expense_id: id, household_id: householdId, target_month: month + "-01", family_key: "food", subtype_key: "restaurant",
  title, planned_date: date, status: "PLANNED", cost_items: [{
    id: originalLine, label: "Repas", unitAmount: amount, quantity: "1", assetKey: "restaurant:meal_total", baselineKey: null,
  }], context: {}, created_by: adrien, updated_by: adrien, created_at: "2026-12-08T14:00:00Z", updated_at: "2026-12-08T14:00:00Z",
});
const db = plannedExpenseMemoryClient([makeRow(cardId), makeRow(olderRest, "80.00", "Dîner réservé")]);
const { BootstrapAuthenticationRequiredError } = require("@/server/bootstrap/errors");
const { reconcilePlannedObservations } = require("@/server/phase2/planned-observation-reconciliation");
const { forecastRemainingMonth, matchesForecastCategory } = require("@/server/phase2/remaining-month-forecast");
const { readPlannedExpenses, grossPlannedExpenseCost } = require("@/server/phase2/planned-expenses");
const { inspectMobileReceipt, receiptAmounts } = require("@/server/phase2/mobile-receipt");
const { mobileBudgetSummary } = require("@/server/phase2/mobile-budget");
const { projectMobileBudgetHome } = require("@/server/phase2/mobile-budget-home");
const { projectPlannedExpenseCards } = require("@/server/phase2/planned-expense-cards");
const { seedAllocation, allocationPosts } = require("@/domain/phase2/month-allocation");
const { emptyActivityFacts } = require("@/domain/phase2/month-activity-plan");
const { reference, evidence } = fixtureCase(month, today);
evidence.currentEconomicEntries = observations;
evidence.bankObservations = bank;
const facts = { central: 180000, prudent: 155000, fixed: 60000, savings: 30000, protectedOther: 0,
  partial: false, sources: [], posts: Object.fromEntries(allocationPosts.map(key => [key, { estimate: 5000, engaged: 1000, floor: 1000 }])),
  activityPlan: emptyActivityFacts() };
const snapshot = { meta: { targetMonth: month }, predictionEvidence: evidence };
let actor = adrien;
const ModuleLoad = Module._load;
Module._load = function(path, parent, isMain) {
  if (path === "next/cache") return { revalidatePath() {} };
  if (path === "@/server/bootstrap/context") return { getBootstrapSession: async () => {
    if (!actor) throw new BootstrapAuthenticationRequiredError();
    return { session: { user: { id: actor }, supabase: db }, context: { people, persons: people, household: { householdId, timezone: "Europe/Paris" } } };
  } };
  if (path === "@/server/phase2/planning-date") {
    const original = ModuleLoad.call(this, path, parent, isMain);
    return { ...original, planningDate: (zone, stamp) => stamp ? original.planningDate(zone, stamp) : today };
  }
  if (path === "@/app/objectifs/actions") return { applyMonthAllocation: async () => ({ ok: true }) };
  if (path === "@/app/mois-a-venir/planned-expenses-actions") return {};
  if (path === "@/server/phase2/month-allocation-context") return { allocationContext: async () => {
    const expenses = await readPlannedExpenses(db, householdId, month);
    const result = () => reconcilePlannedObservations(expenses, observations, matchesForecastCategory, {});
    return { today, householdId, userId: actor, supabase: db, facts, stock: {}, draft: seedAllocation(facts, {}, "0"),
      stored: { inputs: { decision: { categoryTargets: {} } } }, bankBalance: { amount: null },
      insights: { cash: { point: null, payday: null, missing: [], estimatedDates: false } }, savingsGoals: [], revision: "synthetic",
      cardScope: { forecast: snapshot, expenses, assertIndependent() {}, async assertCurrent() {},
        evaluate: () => ({ scenario: { observationMatches: result().matches } }) },
      mobileHome: projectMobileBudgetHome({ month, today, timezone: "Europe/Paris", cards: projectPlannedExpenseCards(expenses, today, result().matches),
        planCards: [], linkedCards: new Set(), fixed: [] }), };
  } };
  return ModuleLoad.call(this, path, parent, isMain);
};
const routes = require("@/app/api/mobile/budget/payment/route");
const budgets = require("@/app/api/mobile/budget/route");
const receipts = require("@/app/api/mobile/budget/receipt/route");
const url = "https://budget.example/api/mobile/budget/payment?month=" + month;
const read = async (card) => (await (await routes.GET(new Request(url + "&card=" + card))).json()).card;
const send = (payload) => routes.POST(new Request(url, { method: "POST",
  headers: { "content-type": "application/json", origin: "https://budget.example" }, body: JSON.stringify(payload) }));
const pay = (lines, fields = {}) => ({ kind: "pay", id: randomUUID(), date, lines, methods: [], complete: true, ...fields });
const purchase = (amount, merchant, type = "Restaurant", fields = {}) => ({ operationId: randomUUID(), date,
  amount, merchant, person: null, subcategory: type, preciseType: null, fundingComplete: true, funding: { BANK: amount }, ...fields });
const expect = async (payload, code = 200) => {
  const response = await send(payload), body = await response.json();
  assert.equal(response.status, code, JSON.stringify(body));
  return body.card;
};

if (!process.argv.includes("--serve")) {
  let card = await read(cardId);
  assert.equal(card.planned, 4500);
  const action = pay([{ label: "Repas", amount: 5200, originalId: originalLine }, { label: "Uber", amount: 1800, post: "vehicle" }],
    { payer: adrien, merchant: "Resto + Uber", date: today, time: "01:20", methods: [{ method: "CARD", amount: 7000 }] });
  const queued = { card: cardId, version: card.version, action };
  actor = null;
  await expect(queued, 401);
  actor = adrien;
  card = await expect(queued);
  assert.deepEqual([card.id, card.planned, card.paid, card.difference, card.status], [cardId, 4500, 7000, 2500, "declared"]);
  const writes = db.writes.length;
  actor = manon;
  assert.equal((await read(cardId)).payments[0].payer, "Adrien");
  assert.equal((await expect(queued)).paid, 7000);
  assert.equal(db.writes.length, writes);
  await expect({ ...queued, action: { ...action, id: randomUUID() } }, 409);

  const first = purchase("70.00", "Resto + Uber", "Restaurant", { date: today });
  const ambiguous = purchase("70.00", "Resto + Uber", "Restaurant", { date: today });
  observations.push(first, ambiguous);
  card = await read(cardId);
  assert.equal(card.status, "declared");
  assert.equal(card.candidateCount, 2);
  observations.pop();
  card = await read(cardId);
  assert.deepEqual([card.status, card.observed], ["matched", 7000]);
  const rows = await readPlannedExpenses(db, householdId, month);
  const matched = reconcilePlannedObservations(rows, observations, matchesForecastCategory, {});
  assert.ok(!matched.unmatchedExpenses.some(row => row.id === cardId));
  assert.equal(matched.matches.find(row => row.plannedExpenseId === cardId).observedEconomic, "70.00");
  const onlyCard = rows.filter(row => row.id === cardId);
  const prediction = forecastRemainingMonth(reference, evidence, today, onlyCard);
  assert.equal(Number(prediction.importedOptional) + Number(prediction.importedEssential), 70);
  assert.equal(prediction.projectImpact.central, "0.00");

  const mixed = randomUUID();
  await expect({ card: mixed, origin: "pleasure", action: pay([{ label: "Part plaisir", amount: 1200 }],
    { merchant: "Supermarché", receipt: { total: 6400 } }) });
  observations.push(purchase("64.00", "Supermarché", "Courses alimentaires"));
  const basket = await read(mixed);
  assert.equal(basket.status, "matched");
  assert.equal(basket.paid, 1200);
  assert.equal(basket.payments[0].ticketTotal, 6400);
  assert.equal(basket.reviews[0].observed.amount, 6400);
  const basketRows = await readPlannedExpenses(db, householdId, month);
  const mixedForecast = forecastRemainingMonth(reference, evidence, today, basketRows.filter(row => row.id === mixed));
  assert.equal(Number(mixedForecast.importedOptional) + Number(mixedForecast.importedEssential), 134);
  assert.equal(mixedForecast.projectImpact.central, "0.00");
  const linked = await expect({ card: mixed, version: basket.version, action: { id: randomUUID(), kind: "link", target: cardId } });
  assert.equal(linked.linkedCard.id, cardId);
  assert.equal(linked.paid, 1200);
  assert.deepEqual((await read(cardId)).linkedPayments.map(row => [row.id, row.paid]), [[mixed, 1200]]);
  await expect({ card: mixed, version: linked.version, action: { id: randomUUID(), kind: "link", target: null } });
  assert.deepEqual((await read(cardId)).linkedPayments, []);

  const separate = randomUUID();
  let multi = await expect({ card: separate, origin: "outing", action: pay([
    { label: "Resto", amount: 5200, date: "2026-12-11" }, { label: "Uber", amount: 1800, post: "vehicle", time: "01:20" }],
    { merchant: "Bistrot du quai", date: today }) });
  assert.equal(multi.payments[0].lines[1].time, "01:20");
  observations.push(purchase("52.00", "Bistrot du quai", "Restaurant", { date: "2026-12-11" }), purchase("19.20", "UBER *TRIP", "Taxi / VTC", { date: today }),
    purchase("17.40", "UBER *TRIP", "Taxi / VTC"));
  multi = await read(separate);
  assert.equal(multi.reviews[0].observed?.amount, 5200, JSON.stringify(multi.reviews));
  assert.equal(multi.reviews[1].candidates.length, 2);
  multi = await expect({ card: separate, version: multi.version, action: { id: randomUUID(), kind: "match",
    target: multi.reviews[1].id, observed: multi.reviews[1].candidates.find(row => row.amount === 1920).id } });
  assert.deepEqual([multi.status, multi.observed, multi.settledDelta], ["matched", 7120, 120]);

  const deposit = pay([{ label: "Acompte", amount: 2000 }], { complete: false, merchant: "Dîner réservé" });
  const before = await read(olderRest);
  let partial = await expect({ card: olderRest, version: before.version, action: deposit });
  assert.deepEqual([partial.status, partial.paid, partial.remaining], ["partial", 2000, 6000]);
  assert.equal(grossPlannedExpenseCost((await readPlannedExpenses(db, householdId, month)).find(row => row.id === olderRest)), "80.00");
  observations.push(purchase("20.00", "Dîner réservé"));
  const settlement = reconcilePlannedObservations(await readPlannedExpenses(db, householdId, month), observations, matchesForecastCategory, {});
  assert.equal(grossPlannedExpenseCost(settlement.unmatchedExpenses.find(row => row.id === olderRest)), "60.00");
  bank.push({ id: randomUUID(), amount: "10.00", direction: "IN", date: today, merchant: "Ami" });
  card = await expect({ card: cardId, version: card.version,
    action: { id: randomUUID(), kind: "refund", date: today, paymentId: action.id, amount: 1000, merchant: "Ami" } });
  assert.deepEqual(card.refunds.map(row => [row.paymentId, row.amount, row.bankObserved]), [[action.id, 1000, true]]);
  assert.equal(card.paid, 7000);

  const coffee = randomUUID(), coffeePayment = pay([{ label: "Boulangerie", amount: 480 }], { receipt: { total: 500, photo: "aW1hZ2U=" } });
  const baked = await expect({ card: coffee, origin: "bakery", action: coffeePayment });
  const corrected = await expect({ card: coffee, version: baked.version, action: pay([{ label: "Boulangerie", amount: 500 }],
    { replaces: coffeePayment.id, receipt: { total: 500 } }) });
  assert.equal(corrected.payments[0].hasPhoto, true);
  const undone = await expect({ card: coffee, version: corrected.version, action: { id: randomUUID(), kind: "undo", target: corrected.payments[0].id } });
  assert.equal(undone.paid, 480);
  const cancelled = await expect({ card: coffee, version: undone.version, action: { id: randomUUID(), kind: "undo", target: coffeePayment.id } });
  assert.equal(cancelled.status, "undone");
  assert.equal(cancelled.paid, 0);

  assert.deepEqual(receiptAmounts("SOUS TOTAL 52,00\nTOTAL TTC 64,00\nTVA 4,40\nRENDU 6,00"), [6400]);
  const sharp = require("sharp");
  const png = await sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="250"><rect width="100%" height="100%" fill="white"/><text x="60" y="130" font-family="Arial" font-size="65">TOTAL TTC 64,00 EUR</text></svg>')).png().toBuffer();
  const receiptReading = await inspectMobileReceipt(png);
  assert.equal(receiptReading.amounts[0], 6400);
  const totalLine = receiptReading.locations.find(location => location.amount === 6400);
  assert.ok(totalLine.left >= 0 && totalLine.left < totalLine.right && totalLine.right <= 1);
  assert.ok(totalLine.top > .2 && totalLine.bottom > totalLine.top && totalLine.bottom < .65);
  console.log("PASS paiement: 45 → 70 → 70, comptes isolés, reprise/rejeu, panier 64/12, rattachement, acompte, remboursement, annulation et OCR");
}

if (process.argv.includes("--serve")) {
  const { createServer } = await import("node:http");
  createServer(async (req, res) => {
    const path = new URL(req.url, "http://127.0.0.1:17819");
    if (path.pathname === "/connexion") {
      res.setHeader("Content-Type", "text/html;charset=utf-8");
      res.end('<meta name="viewport" content="width=device-width, initial-scale=1"><h1>Connexion de test</h1><a style="font-size:24px;padding:24px" href="/budget-mobile/connecte">Ouvrir le budget de test</a>');
      return;
    }
    if (path.pathname === "/budget-mobile/connecte") { res.setHeader("Set-Cookie", "fixture=1; Path=/; HttpOnly"); res.end("Connecté"); return; }
    if (path.pathname === "/test-import" && req.method === "POST") {
      observations.push(purchase("70.00", "Bistrot", "Restaurant", { date: today }));
      res.end("Import fictif terminé");
      return;
    }
    if (path.pathname === "/test-rows") {
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify(db.rows));
      return;
    }
    actor = req.headers.cookie === "fixture=1" ? adrien : null;
    let body = "";
    for await (const chunk of req) body += chunk;
    const request = new Request(path, { method: req.method, headers: req.headers, ...(req.method === "POST" ? { body } : {}) });
    const router = path.pathname.endsWith("/payment") ? routes : path.pathname.endsWith("/receipt") ? receipts : budgets;
    const response = await router[req.method](request);
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(await response.text());
  }).listen(17819, "127.0.0.1", () => console.log("Paiements Android fictifs :17819"));
}
