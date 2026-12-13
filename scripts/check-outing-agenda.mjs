import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import Module from "node:module";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { require } from "./lib/phase2-ts-loader.mjs";
import { forecast, inputs, deriveMonthScenario } from "./check-phase2-october-contract.mjs";
import { plannedExpenseMemoryClient } from "./lib/planned-expense-memory-client.mjs";

const december = "2026-12", january = "2027-01", today = "2026-12-12", origin = "https://budget.example";
const fixedNow = Date.parse(today + "T11:00:00Z"), RealDate = Date;
globalThis.Date = class FixtureDate extends RealDate {
  constructor(...args) { super(...(args.length ? args : [fixedNow])); }
  static now() { return fixedNow; }
};
const user = randomUUID(), household = randomUUID(), cardId = randomUUID(), otherCard = randomUUID();
const cost = { id: randomUUID(), label: "Repas", assetKey: "restaurant:meal_total", unitAmount: "63.00", quantity: "1", baselineKey: null };
const local = id => ({ planned_expense_id: id, household_id: household, target_month: december + "-01", family_key: "food", subtype_key: "restaurant",
  title: "Resto du dimanche", planned_date: "2026-12-27", status: "PLANNED", cost_items: [cost], context: {}, created_by: user, updated_by: user,
  created_at: "2026-12-12T10:00:00Z", updated_at: "2026-12-12T10:00:00Z" });
const client = plannedExpenseMemoryClient([local(cardId), { ...local(otherCard), household_id: randomUUID() }]);
const { calendarKey, agendaEventId, googleAgendaProvider } = require("@/server/phase2/google-agenda");
const { agendaDefaults, agendaActionSchema, agendaTimes } = require("@/domain/phase2/outing-agenda");
const { readPlannedExpenses, requireExpense, writeMobilePayment, grossPlannedExpenseCost } = require("@/server/phase2/planned-expenses");
const { mobilePaymentItems } = require("@/domain/phase2/mobile-payment");
const { paymentLineId } = require("@/server/phase2/mobile-payment-reconciliation");
const { agendaPaymentMonths } = require("@/server/phase2/agenda-budget-slices");
const { agendaCardView, runAgendaAction } = require("@/server/phase2/outing-agenda-service");
const { BootstrapAuthenticationRequiredError } = require("@/server/bootstrap/errors");
const work = { id: "test-sorties", key: calendarKey("test-sorties"), label: "Sorties du foyer", writable: true, primary: true };
const shared = { id: "test-partage", key: calendarKey("test-partage"), label: "Agenda partagé", writable: false, primary: false };
const connection = { refresh: "fictif", calendars: [work, shared], preferences: agendaDefaults };
const events = new Map(), writes = [];
let breakAfterCreation = true;
let breakBeforeCreation = !process.argv.includes("--browser");
const provider = googleAgendaProvider("test", async (path, request) => {
  const url = new URL(path), [, , , , cal, , id] = url.pathname.split("/");
  assert.equal(request.headers.Authorization, "Bearer test");
  const response = (value, status = 200) => Response.json(value, { status });
  if (url.pathname.endsWith("/freeBusy")) {
    const body = JSON.parse(request.body);
    assert.deepEqual(body.items.map(row => row.id), [work.id, shared.id]);
    return response({ calendars: { [work.id]: { busy: [] }, [shared.id]: { busy: [{ start: "2026-12-27T10:00:00Z", end: "2026-12-27T19:00:00Z" }] } } });
  }
  assert.equal(cal, work.id);
  const current = events.get(id);
  if (request.method === "GET") {
    if (breakBeforeCreation) { breakBeforeCreation = false; return response({}, 503); }
    return response(current ?? {}, current ? 200 : 404);
  }
  if (request.method === "POST") {
    const body = JSON.parse(request.body);
    assert.equal(body.id, agendaEventId(cardId));
    assert.equal(events.size, 0);
    const event = { ...body, status: "confirmed", htmlLink: "https://calendar.google.com/calendar/event?eid=test", etag: "v1" };
    events.set(body.id, event); writes.push("create");
    if (breakAfterCreation) { breakAfterCreation = false; throw new Error("Réponse perdue après création"); }
    return response(event);
  }
  assert.equal(request.headers["If-Match"], current.etag);
  if (request.method === "DELETE") {
    events.delete(id); writes.push("delete");
    return new Response(null, { status: 204 });
  }
  assert.equal(request.method, "PATCH");
  const result = { ...current, ...JSON.parse(request.body), etag: current.etag + "1" };
  events.set(id, result); writes.push("update");
  return response(result);
});

async function scope(month) {
  const monthForecast = JSON.parse(JSON.stringify(forecast).replaceAll("2026-10", month));
  const settings = JSON.parse(JSON.stringify(inputs).replaceAll("2026-10", month));
  const expenses = await readPlannedExpenses(client, household, month);
  return { forecast: monthForecast, expenses, inputs: settings, asOf: today,
    evaluate: (input = settings, rows = expenses) => ({ scenario: deriveMonthScenario(monthForecast, input, null, today, rows), economicKnown: true }),
    assertIndependent() {}, async assertCurrent() {} };
}
const state = { client, household, user, zone: "Europe/Paris", origin, now: today + "T11:00:00Z", connection, provider: async () => provider, month: scope };
const actualLoad = Module._load;
Module._load = function(path, parent, isMain) {
  if (path === "next/cache") return { revalidatePath() {} };
  if (path === "@/server/bootstrap/context") return { getBootstrapSession: async () => {
    if (!session) throw new BootstrapAuthenticationRequiredError();
    return { session: { user: { id: user }, supabase: client }, context: { household: { householdId: household, timezone: state.zone } } };
  } };
  if (path === "@/server/phase2/google-agenda") return { ...actualLoad.call(this, path, parent, isMain),
    googleAgendaConfig: () => ({ origin }), agendaConnectionStore: () => ({ read: async () => connection }), connectToGoogleAgenda: async () => provider };
  if (path === "@/server/phase2/month-allocation-context") return { allocationContext: async (_auth, month) => ({ cardScope: await scope(month) }) };
  return actualLoad.call(this, path, parent, isMain);
};
let session = true;
const { POST } = require("@/app/api/agenda/route");
const headers = { origin, "content-type": "application/json" };
const post = (body, requestHeaders = headers) => POST(new Request(origin + "/api/agenda", { method: "POST", headers: requestHeaders, body: JSON.stringify(body) }));
const send = async payload => {
  const result = await post(payload), body = await result.json();
  assert.equal(result.status, 200, JSON.stringify(body));
  return body;
};
const booking = { card: cardId, date: "2026-12-27", time: "20:00", duration: 120, calendar: work.key, place: "Bistrot fictif" };
const choices = { action: "slots", card: cardId, from: "2026-12-27", to: "2027-01-03", duration: 120,
  intent: "weekend", weekendDay: "sunday", calendars: [work.key, shared.key], destination: work.key };
if (process.argv.includes("--browser")) {
  const { build } = require(process.env.AGENDA_ESBUILD_MODULE ?? "esbuild");
  const { createServer } = await import("node:http");
  const fs = await import("node:fs/promises");
  const path = await import("node:path");
  const out = path.resolve("outputs/agenda-test-browser");
  await fs.mkdir(out, { recursive: true });
  await build({ stdin: { contents: `import {createRoot} from "react-dom/client"; import {AgendaWorkspace} from "./src/app/agenda/workspace";
    createRoot(document.querySelector("#root")).render(<AgendaWorkspace cardId="${cardId}"/>);`, resolveDir: process.cwd(), loader: "tsx" },
    bundle: true, jsx: "automatic", define: { "process.env.NODE_ENV": '"production"' }, loader: { ".css": "local-css" }, outfile: path.join(out, "app.js"),
    plugins: [{ name: "fixture-next-link", setup(build) {
      build.onResolve({ filter: /^next\/link$/ }, () => ({ path: "link", namespace: "fixture" }));
      build.onLoad({ filter: /.*/, namespace: "fixture" }, () => ({ contents: 'import React from "react"; export default p=>React.createElement("a",p)', resolveDir: process.cwd() }));
    } }] });
  createServer(async (req, res) => {
    const url = new URL(req.url, "http://127.0.0.1:17829");
    if (url.pathname === "/api/agenda") {
      let response;
      if (req.method === "POST") {
        const parts = [];
        for await (const chunk of req) parts.push(chunk);
        response = await post(JSON.parse(Buffer.concat(parts)), { ...headers, origin });
      } else {
        response = Response.json({ configured: true, connected: true, today, timeZone: state.zone, margin: 91583,
          card: agendaCardView(await requireExpense(client, household, cardId), state.zone),
          calendars: [work, shared], preferences: { ...agendaDefaults, busy: [work.key], intent: "evening" } });
      }
      res.writeHead(response.status, { "content-type": "application/json" });
      res.end(await response.text());
    } else if (url.pathname === "/app.js" || url.pathname === "/app.css") {
      res.writeHead(200, { "content-type": url.pathname.endsWith(".css") ? "text/css" : "text/javascript" });
      res.end(await fs.readFile(path.join(out, path.basename(url.pathname))));
    } else {
      res.writeHead(200, { "content-type": "text/html;charset=utf-8" });
      res.end('<!doctype html><html lang="fr"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/app.css"><style>body{margin:0;font:16px system-ui;background:#f3eaf9}button,a{cursor:pointer}.button-primary,.button-ghost{font:inherit;font-weight:700;border-radius:8px;padding:8px 12px;border:1px solid #d5bfdf}.button-primary{background:#5e3788;color:white}.button-ghost{background:#f8effc;color:#452768}</style><div id="root"></div><script src="/app.js"></script></html>');
    }
  }).listen(17829, "127.0.0.1", () => console.log("Agenda fictif sur http://127.0.0.1:17829"));
} else await check();

async function check() {
assert.equal((await post(choices, { ...headers, origin: "https://example.net" })).status, 403);
session = false;
assert.equal((await post(choices)).status, 401);
session = true;
await assert.rejects(runAgendaAction(state, agendaActionSchema.parse({ ...choices, card: otherCard })), /NOT_FOUND/u);
const slots = await send(choices);
assert.deepEqual(slots.slots.map(({ date, time }) => [date, time]), [["2026-12-27", "20:00"], ["2027-01-03", "11:00"]]);
assert.deepEqual(slots.calendars, [{ key: work.key, label: work.label }, { key: shared.key, label: shared.label }]);
assert.throws(() => agendaTimes("2027-03-28", "02:30", 120, "Europe/Paris"), RangeError);

// First Google is unavailable, then it writes the event and drops its response.
const creation = await send({ action: "preview", ...booking });
const create = { action: "save", ...booking, command: randomUUID(), confirmation: creation.confirmation };
const pending = await send(create);
assert.equal(pending.card.agenda.status, "pending");
assert.equal(events.size, 0);
const lost = await send({ action: "retry", card: cardId });
assert.equal(lost.card.agenda.status, "pending");
assert.equal(events.size, 1);
assert.equal(client.rows.length, 2);
const recovered = await send({ action: "retry", card: cardId });
assert.equal(recovered.card.agenda.status, "synced");
await send(create);
assert.equal(writes.filter(row => row === "create").length, 1);
assert.ok(events.get(agendaEventId(cardId)).description.includes(`/agenda?carte=${cardId}`));

// Pay a deposit in December while the same card still has 43.00 left to pay.
const previous = await requireExpense(client, household, cardId);
const ledger = { version: 1, base: previous.costItems, commands: [{ kind: "pay", id: randomUUID(), date: "2026-12-12",
  methods: [], complete: false, lines: [{ label: "Acompte", amount: 2000 }] }] };
const expense = { familyKey: previous.familyKey, subtypeKey: previous.subtypeKey, title: previous.title, plannedDate: previous.plannedDate,
  costItems: mobilePaymentItems(ledger, paymentLineId), context: { ...previous.context, mobilePayment: ledger,
    agenda: { ...previous.context.agenda, paymentMonths: agendaPaymentMonths(ledger) } } };
await writeMobilePayment(client, household, december, user, cardId, expense, "PLANNED", previous, async () => {});

const next = { ...booking, date: "2027-01-03" };
const move = await send({ action: "preview", ...next });
assert.deepEqual(move.margins.map(row => [row.month, row.effect]), [[december, 4300], [january, -4300]]);
assert.equal((await post({ action: "save", ...next, command: randomUUID(), confirmation: creation.confirmation })).status, 409);
const moved = await send({ action: "save", ...next, command: randomUUID(), confirmation: move.confirmation });
assert.equal(moved.card.id, cardId);
assert.equal(moved.card.month, january);
assert.equal(events.get(agendaEventId(cardId)).start.dateTime, "2027-01-03T19:00:00Z");
assert.equal(grossPlannedExpenseCost((await readPlannedExpenses(client, household, december))[0]), "20.00");
assert.equal(grossPlannedExpenseCost((await readPlannedExpenses(client, household, january))[0]), "43.00");

const cancellation = await send({ action: "preview-cancel", card: cardId });
assert.deepEqual(cancellation.margins.map(row => [row.month, row.effect]), [[january, 4300]]);
const cancelled = await send({ action: "cancel", card: cardId, command: randomUUID(), confirmation: cancellation.confirmation });
assert.equal(cancelled.card.agenda.cancelled, true);
assert.equal(cancelled.card.paid, 2000);
assert.equal(cancelled.card.remaining, 0);
assert.equal(events.size, 0);
assert.equal((await readPlannedExpenses(client, household, january)).length, 0);
assert.equal(grossPlannedExpenseCost((await readPlannedExpenses(client, household, december))[0]), "20.00");
assert.equal(client.rows[0].context.mobilePayment.commands[0].date, "2026-12-12");
console.log("PASS Agenda fictif : disponibilités Adrien/Manon, création, réponse perdue, reprise unique, report décembre/janvier, annulation et acompte conservé.");

const sql = await PGlite.create();
try {
  await sql.exec(`create role anon; create role authenticated;
    create schema auth;
    create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$ select current_setting('fixture.uid', true)::uuid $$;
    grant usage on schema auth to authenticated;
    create table public.phase2_planned_expenses(context jsonb);`);
  await sql.exec(await readFile("supabase/migrations/20261212192410_phase2_google_agenda.sql", "utf8"));
  const second = randomUUID(), ciphertext = "fixture.encrypted.".repeat(3);
  await sql.query("insert into auth.users values ($1), ($2)", [user, second]);
  await sql.exec(`set role authenticated; set fixture.uid = '${user}';`);
  await sql.query("insert into public.phase2_google_agenda_connections (user_id, encrypted_connection) values ($1,$2)", [user, ciphertext]);
  await assert.rejects(sql.query("insert into public.phase2_google_agenda_connections (user_id, encrypted_connection) values ($1,$2)", [second, ciphertext]), /row-level security/u);
  assert.equal((await sql.query("select user_id from public.phase2_google_agenda_connections")).rows[0].user_id, user);
  await sql.exec(`set fixture.uid = '${second}';`);
  assert.deepEqual((await sql.query("select user_id from public.phase2_google_agenda_connections")).rows, []);
  await sql.exec("reset role; set role anon;");
  await assert.rejects(sql.query("select * from public.phase2_google_agenda_connections"), /permission denied/u);
  console.log("PASS migration PostgreSQL isolée : données de connexion séparées par utilisateur et accès anonyme refusé.");
} finally { await sql.close(); }
}
