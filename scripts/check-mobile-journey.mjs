import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import Module from "node:module";
import { require } from "./lib/phase2-ts-loader.mjs";
import { plannedExpenseMemoryClient } from "./lib/planned-expense-memory-client.mjs";
import { forecast, inputs, deriveMonthScenario } from "./check-phase2-october-contract.mjs";
import { fixtureCase } from "./lib/phase2-temporal-fixture.mjs";

const month = "2026-12", zone = "Europe/Paris", origin = "http://127.0.0.1:17830";
let today = "2026-12-10", bankThrough = "2026-12-06", imported = false;
const RealDate = Date;
globalThis.Date = class FixtureDate extends RealDate {
  constructor(...args) { super(...(args.length ? args : [FixtureDate.now()])); }
  static now() { return RealDate.parse(today + "T10:00:00Z"); }
};
const household = randomUUID(), user = randomUUID(), partner = randomUUID();
const cardId = "22f18c37-d551-46bd-a6a8-d247dea15789";
const people = [{ personId: user, displayName: "Adrien", status: "active" }, { personId: partner, displayName: "Manon", status: "active" }];
const client = plannedExpenseMemoryClient();
const flight = "75b37362-6693-464c-afc7-be12e6e5f51e", bag = "dd112e83-ec35-4172-96a1-1dc870033450", couple = randomUUID();
const allocation = (cents, status, target = month) => ({ id: randomUUID(), cents, month: target, status, accounted: status === "saved" });
const flights = { goalId: flight, project: "travel", label: "Billets d’avion", travelTopic: "flights", targetCents: 80000, deadline: "2027-01-31",
  revision: 1, templateKey: "flight", budgetKind: "estimate", allocations: [allocation(60000, "saved"), allocation(5000, "planned"), allocation(15000, "planned", "2027-01")] };
const savingsGoals = [flights, { goalId: bag, project: "travel", label: "Sac de voyage", travelTopic: "bags", targetCents: 14000, deadline: "2027-02-10",
  revision: 1, templateKey: "bag", budgetKind: "exact", allocations: [allocation(6000, "saved")] },
{ goalId: couple, project: "other", label: "Un week-end à deux", travelTopic: null, targetCents: 24000, deadline: "2027-03-05",
  revision: 1, templateKey: null, budgetKind: "estimate", allocations: [allocation(7500, "saved")] }];
const observations = [];
const { seedAllocation, allocationPosts } = require("@/domain/phase2/month-allocation");
const { emptyActivityFacts } = require("@/domain/phase2/month-activity-plan");
const { readPlannedExpenses, grossPlannedExpenseCost } = require("@/server/phase2/planned-expenses");
const { BootstrapAuthenticationRequiredError } = require("@/server/bootstrap/errors");
const { projectPlannedExpenseCards } = require("@/server/phase2/planned-expense-cards");
const { projectMobileBudgetHome } = require("@/server/phase2/mobile-budget-home");
const { reconcilePlannedObservations } = require("@/server/phase2/planned-observation-reconciliation");
const { forecastRemainingMonth, matchesForecastCategory } = require("@/server/phase2/remaining-month-forecast");
const { agendaDefaults } = require("@/domain/phase2/outing-agenda");
const { calendarKey, googleAgendaProvider, agendaEventId } = require("@/server/phase2/google-agenda");
const agendaCalendar = { id: "calendar-fictif", key: calendarKey("calendar-fictif"), label: "Agenda de test", writable: true, primary: true };
const sharedCalendar = { id: "partage-fictif", key: calendarKey("partage-fictif"), label: "Agenda partagé", writable: false, primary: false };
const connection = { refresh: "fictif", calendars: [agendaCalendar, sharedCalendar],
  preferences: { ...agendaDefaults, duration: 90, busy: [sharedCalendar.key] } };
const events = new Map();
let googleFailure = false, dropPaymentResponse = 0;
const paymentAttempts = [];
const provider = googleAgendaProvider("test", async (path, request) => {
  const url = new URL(path), id = url.pathname.split("/").at(-1);
  const json = (body, status = 200) => Response.json(body, { status });
  if (id === "freeBusy") return json({ calendars: { [agendaCalendar.id]: { busy: [] }, [sharedCalendar.id]: { busy: [] } } });
  if (googleFailure) throw new Error("Google indisponible dans le foyer fictif");
  const event = events.get(id);
  if (request.method === "GET") return json(event ?? {}, event ? 200 : 404);
  const data = JSON.parse(request.body);
  const confirmed = { ...event, ...data, status: "confirmed", htmlLink: "https://calendar.google.com/calendar/event?eid=test", etag: "confirmed" };
  events.set(confirmed.id, confirmed); return json(confirmed);
});

async function allocationContext(_auth, target = month) {
  const monthly = JSON.parse(JSON.stringify(forecast).replaceAll("2026-10", target));
  const settings = JSON.parse(JSON.stringify(inputs).replaceAll("2026-10", target));
  const expenses = await readPlannedExpenses(client, household, target);
  const evaluate = (input = settings, rows = expenses) => ({ scenario: deriveMonthScenario(monthly, input, null, today, rows), economicKnown: true });
  const { evidence } = fixtureCase(target, today);
  evidence.currentEconomicEntries = observations;
  const reconciliation = reconcilePlannedObservations(expenses, observations, matchesForecastCategory, {});
  const economic = forecastRemainingMonth(fixtureCase(target, today).reference, evidence, today, expenses);
  const spent = Math.round(100 * (Number(economic.importedOptional) + Number(economic.importedEssential) + Number(economic.projectImpact.central)));
  const facts = { central: 180000, prudent: 155000, fixed: 60000, savings: 30000, protectedOther: 32000 + spent,
    partial: false, sources: [], posts: Object.fromEntries(allocationPosts.map(key => [key, { estimate: 5000, engaged: 1000, floor: 1000 }])),
    activityPlan: emptyActivityFacts() };
  const targets = { vehicle: "22.00", "other-leisure": "50.00", "household-restaurants": "80.00" };
  const draft = seedAllocation(facts, targets, "0");
  return { facts, draft, today, householdId: household, userId: user, supabase: client, stock: {}, revision: "voyage-fixture-v1",
    insights: { cash: { point: null, payday: null, missing: [], estimatedDates: false } }, bankBalance: { amount: "182.21", asOfDate: bankThrough },
    stored: { inputs: { decision: { categoryTargets: targets } } }, savingsGoals,
    cardScope: { forecast: { ...monthly, predictionEvidence: evidence }, expenses, inputs: settings, asOf: today,
      assertIndependent() {}, async assertCurrent() {}, evaluate },
    mobileHome: projectMobileBudgetHome({ month: target, today, timezone: zone,
      cards: projectPlannedExpenseCards(expenses, today, reconciliation.matches), linkedCards: new Set(), planCards: [], fixed: [],
      coverage: { BANK: { coverageThrough: bankThrough, coverageStatus: "FULL" } } }) };
}
function statements() { return [{ accountId: "livret-fictif", label: "Livret Voyage", asOf: bankThrough, startsOn: month + "-01",
  balance: imported ? 2704000 : 2684000, months: [{ month, netByDate: new Map(imported ? [[bankThrough, 20000]] : []) }] }]; }
function importSunday() {
  if (imported) return;
  imported = true; today = "2026-12-13"; bankThrough = today;
  for (const [amount, merchant, subcategory] of [["52.00", "Bistrot", "Restaurant"], ["18.00", "UBER *TRIP", "Taxi / VTC"]]) {
    observations.push({ operationId: randomUUID(), amount, merchant, subcategory, date: "2026-12-12", funding: { BANK: amount },
      fundingComplete: true, amountStatus: "KNOWN", preciseType: null, person: null });
  }
  flights.allocations = [allocation(80000, "saved"), ...flights.allocations.slice(1)];
}

let authenticated = true;
const importModule = Module._load;
Module._load = function(path, parent, isMain) {
  if (path === "next/cache") return { revalidatePath() {} };
  if (path === "@/server/bootstrap/context") return { getBootstrapSession: async () => {
    if (!authenticated) throw new BootstrapAuthenticationRequiredError();
    return { session: { user: { id: user }, supabase: client }, context: { persons: people, household: { householdId: household, timezone: zone } } };
  } };
  if (path === "@/server/phase2/planning-date") return { planningDate: () => today };
  if (path === "@/server/phase2/month-allocation-context") return { allocationContext };
  if (path === "@/server/phase2/bank-statements") return {
    readSavingsStatements: async () => statements(),
    readBankStatementDates: async () => ({ accounts: [{ label: "Compte fictif", date: bankThrough }], commonThrough: undefined }),
    readBankOperationAccounts: async (_household, ids) => new Map(ids.map(id => [id, "Compte fictif"])),
  };
  if (path === "@/app/mois-a-venir/planned-expenses-actions") return {};
  if (path === "@/app/objectifs/actions") return {};
  if (path === "@/server/phase2/google-agenda") return { ...importModule.call(this, path, parent, isMain),
    googleAgendaConfig: () => ({ origin }), agendaConnectionStore: () => ({ read: async () => connection }), connectToGoogleAgenda: async () => provider };
  return importModule.call(this, path, parent, isMain);
};
const budget = require("@/app/api/mobile/budget/route");
const agenda = require("@/app/api/agenda/route");
const payments = require("@/app/api/mobile/budget/payment/route");
const route = path => path.startsWith("/api/agenda") ? agenda : path.startsWith("/api/mobile/budget/payment") ? payments : budget;
const response = async (path, body) => {
  const request = new Request(origin + path, { method: body ? "POST" : "GET",
    headers: { origin, "Content-Type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const reply = await route(path)[request.method](request), result = await reply.json();
  assert.equal(reply.status, 200, JSON.stringify(result)); return result;
};
const budgetPath = "/api/mobile/budget", agendaPath = "/api/agenda", paymentPath = budgetPath + "/payment?month=" + month;
const mainOuting = { title: "Resto et Uber", date: "2026-12-12", lines: [{ part: "meal", unit: "45" }, { part: "uber", unit: "18" }] };
async function check() {
  const begin = await response(budgetPath);
  assert.equal(begin.journey.cap, flight);
  assert.equal(begin.journey.bank[0].asOf, "2026-12-06");
  assert.deepEqual(begin.journey.milestones[0], { id: flight, label: "Billets d’avion", art: "flight", state: "reserved", project: "travel",
    target: 80000, estimated: true, acquired: 60000, saved: 60000, purchased: 0, reserved: 5000, remaining: 20000, percent: 75,
    needed: 15000, conditional: 15000, afterScenario: 0, scenarioLoss: 0, coverageMonth: "2027-01", finishedOn: null });
  const diner = await response(budgetPath, { outing: { ...mainOuting, lines: mainOuting.lines.slice(0, 1) } });
  assert.equal(diner.bank, 4500);
  const estimate = await response(budgetPath, { outing: mainOuting });
  assert.equal(estimate.bank, 6300);
  assert.equal(diner.after - estimate.after, 1800);
  const transfer = estimate.offers.find(row => row.from === "household-restaurants" && row.to === "vehicle");
  assert.deepEqual([transfer.cents, transfer.fromBefore, transfer.fromAfter, transfer.toBefore, transfer.toAfter, transfer.toFloor], [600, 2500, 1900, -600, 0, 1000]);
  const selection = { ...mainOuting, transfers: [{ from: transfer.from, to: transfer.to }] };
  const receipt = await response(budgetPath, { outing: selection, saveOuting: true, id: cardId, revision: estimate.revision });
  assert.deepEqual([receipt.card.id, receipt.card.total, receipt.card.lines.length], [cardId, "63.00", 2]);
  assert.deepEqual(client.rows[0].context.budgetFunding.transfers, [{ from: transfer.from, to: transfer.to, cents: 600 }]);
  const slots = await response(agendaPath, { action: "slots", card: cardId, from: "2026-12-12", to: "2026-12-13",
    intent: "evening", duration: 90, calendars: [agendaCalendar.key] });
  const booking = { card: cardId, date: slots.slots[0].date, time: slots.slots[0].time, duration: 90, calendar: agendaCalendar.key };
  const preview = await response(agendaPath, { ...booking, action: "preview" });
  await response(agendaPath, { ...booking, action: "save", command: randomUUID(), confirmation: preview.confirmation });
  assert.equal(events.size, 1);
  assert.ok(events.get(agendaEventId(cardId)).description.includes(cardId));
  today = "2026-12-12";
  const card = (await response(paymentPath + "&card=" + cardId)).card;
  const command = { card: cardId, version: card.version, action: { id: randomUUID(), kind: "pay", date: today,
    complete: true, merchant: "Bistrot", methods: [], lines: [{ label: "Repas", amount: 5200, originalId: card.expenseLines[0].id },
      { label: "Uber", amount: 1800, originalId: card.expenseLines[1].id }] } };
  const payment = await response(paymentPath, command);
  assert.deepEqual([payment.card.id, payment.card.planned, payment.card.paid], [cardId, 6300, 7000]);
  assert.equal((await response(paymentPath, command)).card.payments.length, 1);
  const declared = await response(budgetPath);
  assert.equal(declared.journey.bank[0].asOf, "2026-12-06");
  assert.equal(declared.journey.milestones[0].acquired, 60000);
  assert.ok(declared.journey.milestones[0].conditional < begin.journey.milestones[0].conditional);
  importSunday();
  const review = (await response(paymentPath + "&card=" + cardId)).card;
  assert.deepEqual([review.status, review.observed], ["matched", 7000]);
  const scope = await allocationContext(null, month);
  const compared = forecastRemainingMonth(fixtureCase(month, today).reference, scope.cardScope.forecast.predictionEvidence, today, scope.cardScope.expenses);
  assert.equal(Number(compared.importedEssential) + Number(compared.importedOptional), 70);
  assert.equal(compared.projectImpact.central, "0.00");
  assert.equal(grossPlannedExpenseCost(scope.cardScope.expenses[0]), "70.00");
  const after = await response(budgetPath);
  assert.equal(after.journey.cap, bag);
  assert.equal(after.journey.bank[0].weekNet, 20000);
  assert.equal(after.journey.milestones.find(row => row.id === flight).state, "funded");
  assert.ok(after.journey.bank[0].balance > begin.journey.bank[0].balance);
  assert.deepEqual(review.reviews.map(row => [row.label, row.observed.amount]), [["Repas", 5200], ["Uber", 1800]]);
  console.log("PASS parcours fictif : 6 € d’arbitrage, une carte à deux lignes pour 63 €, 70 € déclarés et rapprochés une fois malgré la resoumission, événement et Voyage.");
}

if (process.argv.includes("--serve")) await serve(); else await check();

async function serve() {
  const { createServer } = await import("node:http");
  const fs = await import("node:fs/promises");
  const path = await import("node:path");
  const { build } = require(process.env.AGENDA_ESBUILD_MODULE ?? "esbuild");
  const root = path.resolve("outputs/journey-fixture");
  await fs.mkdir(root, { recursive: true });
  await build({ stdin: { contents: `import {createRoot} from "react-dom/client"; import {AgendaWorkspace} from "./src/app/agenda/workspace";
    const params=new URLSearchParams(location.search);
    createRoot(document.querySelector("#root")).render(<AgendaWorkspace cardId={params.get("carte")} intent={params.get("action")} />);`, resolveDir: process.cwd(), loader: "tsx" },
    outfile: path.join(root, "app.js"), bundle: true, jsx: "automatic", define: { "process.env.NODE_ENV": '"production"' }, loader: { ".css": "local-css" },
    plugins: [{ name: "links", setup(builder) {
      builder.onResolve({ filter: /^next\/link$/ }, () => ({ path: "link", namespace: "fixture" }));
      builder.onLoad({ filter: /.*/, namespace: "fixture" }, () => ({ contents: 'import React from "react"; export default p=>React.createElement("a",p)', resolveDir: process.cwd() }));
    } }] });
  createServer(async (req, res) => {
    try {
      const url = new URL(req.url, origin);
      if (url.pathname === "/connexion") { res.setHeader("Content-Type", "text/html;charset=utf-8"); res.end('<meta name="viewport" content="width=device-width, initial-scale=1"><a style="font-size:24px;padding:24px" href="/budget-mobile/connecte">Ouvrir le budget de test</a>'); return; }
      if (url.pathname === "/budget-mobile/connecte") { res.setHeader("Set-Cookie", "fixture=1; Path=/; HttpOnly"); res.end("Connecté"); return; }
      if (url.pathname === "/test-rows") { res.end(JSON.stringify(client.rows)); return; }
      if (url.pathname === "/test-events") { res.end(JSON.stringify([...events])); return; }
      if (url.pathname === "/test-agenda") { googleFailure = url.searchParams.get("mode") === "offline"; res.end("OK"); return; }
      if (url.pathname === "/test-connection") { dropPaymentResponse = Number(url.searchParams.get("drops")); res.end("OK"); return; }
      if (url.pathname === "/test-payments") { res.end(JSON.stringify(paymentAttempts)); return; }
      if (url.pathname === "/test-ambiguous") {
        observations.push({ ...observations.find(row => row.merchant === "UBER *TRIP"), operationId: randomUUID(), merchant: "UBER * AUTRE" });
        res.end("OK"); return;
      }
      if (url.pathname === "/test-today" && req.method === "POST") { today = "2026-12-12"; res.end("12 déc."); return; }
      if (url.pathname === "/test-import" && req.method === "POST") { importSunday(); res.end("Import fictif terminé"); return; }
      if (url.pathname === "/agenda") {
        res.setHeader("Content-Type", "text/html;charset=utf-8");
        res.end('<!doctype html><html lang="fr"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/app.css"><style>body{margin:0;font:15px system-ui;background:#f3eaf9}.button-primary,.button-ghost{font-weight:700;border-radius:8px;padding:8px 12px;border:1px solid #d5bfdf}.button-primary{background:#5e3788;color:white}.button-ghost{background:#f8effc;color:#452768}</style><div id="root"></div><script src="/app.js"></script></html>'); return;
      }
      if (url.pathname === "/app.js" || url.pathname === "/app.css") { res.setHeader("Content-Type", url.pathname.endsWith(".css") ? "text/css" : "text/javascript"); res.end(await fs.readFile(path.join(root, path.basename(url.pathname)))); return; }
      authenticated = req.headers.cookie === "fixture=1";
      let raw = "";
      for await (const chunk of req) raw += chunk;
      const request = new Request(url, { method: req.method, headers: req.headers, ...(req.method === "POST" ? { body: raw } : {}) });
      const reply = await route(url.pathname)[req.method](request);
      if (url.pathname === "/api/mobile/budget/payment" && req.method === "POST") {
        const command = JSON.parse(raw);
        paymentAttempts.push({ card: command.card, action: command.action.id, status: reply.status });
        if (dropPaymentResponse > 0) { dropPaymentResponse--; res.destroy(); return; }
      }
      res.writeHead(reply.status, Object.fromEntries(reply.headers)); res.end(await reply.text());
    } catch (error) { console.error(error); res.writeHead(500); res.end("Erreur de scénario fictif"); }
  }).listen(17830, "127.0.0.1", () => console.log("Scénario Voyage fictif sur http://127.0.0.1:17830"));
}
