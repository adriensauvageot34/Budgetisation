import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import Module from "node:module";
import { require } from "./lib/phase2-ts-loader.mjs";

process.env.SUPABASE_SECRET_KEY = "fixture-secret";
const householdId = randomUUID();
const user = { id: randomUUID(), app_metadata: {} };
const { defaultMonthInputs } = require("@/server/phase2/month-scenario.ts");
const { defaultMobileShortcuts, mobileShortcutsExport } = require("@/domain/phase2/consumables-mobile.ts");
const { claimShoppingPurchase, parseShoppingCommand } = require("@/domain/phase2/shopping-list.ts");
const { productRows } = require("@/domain/phase2/consumables.ts");
const { shoppingCategoryKeys, shoppingCategory, shoppingPlace, shoppingProducts } = require("@/domain/phase2/consumables-shopping.ts");
const [coffee, binBags] = defaultMobileShortcuts;
const initialInputs = { ...defaultMonthInputs(), decision: {
  ...defaultMonthInputs().decision, categoryTargets: { groceries: "429.00" },
} };
const rows = new Map([
  ["2026-11-01", { payload: { decision: { consumableStock: {
    binBags: { state: "soon", spares: 2, openedOn: "2026-11-12", cycles: [{ days: 45, price: 600 }] },
  } } } }],
  ["2026-12-01", { payload: structuredClone(initialInputs), updated_at: "2026-12-01T10:00:00Z" }],
]);
let concurrentChange = true;
let writes = 0;
const client = {
  auth: { admin: {
    async updateUserById(id, { app_metadata }) {
      assert.equal(id, user.id);
      Object.assign(user.app_metadata, app_metadata);
      return { error: null };
    },
    async getUserById(id) { return { data: { user: id === user.id ? user : null }, error: null }; },
  } },
  from(table) {
    assert.equal(table, "phase2_month_inputs");
    const filters = {};
    let updated;
    let inserted;
    return {
      select() { return this; },
      eq(key, value) { filters[key] = value; return this; },
      lt(key, value) { assert.equal(key, "target_month"); filters.before = value; return this; },
      gte() { return this; },
      order() { return this; },
      update(value) { updated = value; return this; },
      insert(value) { inserted = value; return this; },
      async maybeSingle() {
        if (inserted) {
          assert.equal(inserted.household_id, householdId);
          if (rows.has(inserted.target_month)) return { data: null, error: { code: "23505" } };
          rows.set(inserted.target_month, structuredClone(inserted));
          writes++;
          return { data: inserted, error: null };
        }
        assert.equal(filters.household_id, householdId);
        const row = rows.get(filters.target_month);
        if (!updated) return { data: structuredClone(row ?? null), error: null };
        if (concurrentChange) {
          concurrentChange = false;
          row.updated_at = "2026-12-01T10:01:00Z";
          row.payload.decision.consumableStock = { coffee: { state: "enough" } };
        }
        if (row.updated_at !== filters.updated_at) return { data: null, error: null };
        writes++;
        Object.assign(row, structuredClone(updated));
        return { data: row, error: null };
      },
      then(resolve) {
        assert.equal(filters.household_id, householdId);
        const past = [...rows.entries()].filter(([month]) => month < filters.before).reverse();
        return Promise.resolve({ data: past.map(([, row]) => ({ stock: row.payload.decision.consumableStock, shopping: row.payload.decision.shoppingList })), error: null }).then(resolve);
      },
    };
  },
};
const load = Module._load;
Module._load = function(request, parent, isMain) {
  if (request === "@/server/bootstrap/auth") return { getAuthenticatedBootstrapClient: async () => ({ supabase: client, user }) };
  if (request === "@/server/bootstrap/queries") return {
    getCurrentHousehold: async () => ({ householdId, timezone: "Europe/Paris" }),
    getHouseholdPersons: async () => [],
  };
  if (request === "@/server/canonical/client") return { createCanonicalReadClient: () => client };
  if (request === "next/cache") return { revalidatePath() {} };
  return load.call(this, request, parent, isMain);
};

const { authorizeMobileReport, recordMobileStock, readMobileShortcutSetup, setMobileShortcutAccess } =
  require("@/server/phase2/consumables-mobile.ts");
const { POST } = require("@/app/api/consommables/mobile/stock/route.ts");
const token = await setMobileShortcutAccess([...defaultMobileShortcuts]);
assert.equal((await readMobileShortcutSetup()).active, true);
assert(!JSON.stringify(user.app_metadata).includes(token));
const file = mobileShortcutsExport("https://example.test", token, defaultMobileShortcuts);
const exported = file.categories[0].shortcuts;
assert.equal(new Set(exported.map(row => row.id)).size, 5);
assert.deepEqual(exported.slice(3).map(row => row.name), ["Il en manque", "Courses"]);
assert(exported.every(row => row.authentication === "bearer" && row.authToken === token));
assert(exported.slice(0, 3).every(row => row.method === "POST"));
assert.deepEqual(exported.slice(0, 3).map(row => JSON.parse(row.bodyContent)), defaultMobileShortcuts);
assert(exported.slice(3).every(row => row.method === "GET" && row.responseHandling.uiType === "window"
  && row.responseHandling.contentType === "html" && row.responseHandling.javaScriptEnabled));
assert.deepEqual(new Set(shoppingProducts), new Set(Object.keys(productRows)));
assert.equal(shoppingProducts[0], "toiletPaper");
assert.deepEqual(new Set(shoppingProducts.map(shoppingCategory)), new Set(shoppingCategoryKeys));
assert.deepEqual(shoppingPlace("binBags"), { label: "Supermarché", observed: false });
assert.deepEqual(shoppingPlace("mascara", { names: [], merchant: "Sephora", pointOfSale: "Polygone" }),
  { label: "Sephora · Polygone", observed: true });
assert.deepEqual(shoppingPlace("vitaminC", { names: [], merchant: "Amazon" }),
  { label: "Amazon · En ligne", observed: true });

const { GET: shoppingPage, POST: shoppingCommand } = require("@/app/api/consommables/mobile/courses/route.ts");
const nativeRequest = new Request(exported[3].url, { headers: { authorization: "Bearer " + token } });
const screen = await shoppingPage(nativeRequest);
assert.equal(screen.status, 200);
assert.equal(screen.headers.get("cache-control"), "no-store");
const markup = await screen.text();
assert(markup.includes('/consumables-mobile/courses.js') && markup.includes('"view":"stock"'));
assert.equal((await shoppingPage(new Request(exported[3].url, { headers: { authorization: "Bearer invalid" } }))).status, 401);
assert.equal((await shoppingCommand(new Request(exported[3].url, { method: "POST",
  headers: { origin: "https://elsewhere.test", "content-type": "application/json" }, body: "{}" }))).status, 403);
assert.equal(parseShoppingCommand({ type: "restock", product: "coffee", quantity: 0, id: randomUUID() }), null);

const request = (body, key = token) => new Request(exported[0].url, { method: "POST",
  headers: { "content-type": "application/json", ...(key && { authorization: "Bearer " + key }) }, body: JSON.stringify(body) });
assert.equal((await POST(request(binBags, ""))).status, 401);
assert.equal((await POST(request({ ...coffee, state: "buy" }))).status, 400);
assert(await authorizeMobileReport("Bearer " + token, { ...coffee, state: "empty" }));
assert.equal((await POST(request(binBags, "invented"))).status, 401);

const access = await authorizeMobileReport("Bearer " + token, binBags);
assert(access);
const decemberInParis = new Date("2026-11-30T23:15:00Z");
assert.equal(await recordMobileStock(access, binBags, decemberInParis), true);
assert.equal(await recordMobileStock(access, binBags, decemberInParis), true);
assert.equal(writes, 1, "same signal on the same day is idempotent");
const snapshot = rows.get("2026-12-01").payload;
const { consumableStock, shoppingList, ...decision } = snapshot.decision;
const { mobileRevision, ...emptyBinBags } = consumableStock.binBags;
assert.match(mobileRevision, /^[0-9a-f-]{36}$/u);
assert.deepEqual({ ...consumableStock, binBags: emptyBinBags }, {
  coffee: { state: "enough" },
  binBags: {
    state: "empty", checkedOn: "2026-12-01", spares: 0, openedOn: "2026-11-12", cycles: [{ days: 45, price: 600 }],
  },
});
assert.equal(shoppingList.lines.binBags.stage, "todo");
assert.deepEqual(decision, initialInputs.decision, "stock reports never change the budget");
assert.deepEqual(snapshot.declaredOutflows, initialInputs.declaredOutflows);

const { updateShoppingList, readShoppingList } = require("@/server/phase2/shopping-list.ts");
const apply = (command, at = decemberInParis) => updateShoppingList(access, command, at);
const added = await apply({ type: "add", products: ["coffee", "detergent", "detergent"] });
assert.equal(added.added.length, 2);
assert.equal((await apply({ type: "add", products: ["coffee"] })).updated, 0);
const undone = await apply({ type: "remove", lines: [added.added[0]], undo: true });
assert(!undone.snapshot.lines.coffee);
const first = added.added[1];
const edited = await apply({ type: "edit", ...first, quantity: 3, store: "Supermarché test" });
const current = edited.snapshot.lines.detergent;
assert.equal(current.quantity, 3);
assert.equal(current.store, "Supermarché test");
assert.equal((await apply({ type: "remove", lines: [first], undo: true })).conflicts, 1);
const picked = await apply({ type: "edit", product: "detergent", rev: current.rev, stage: "picked" });
assert.equal(picked.snapshot.lines.detergent.stage, "picked");
assert(!picked.snapshot.stock.detergent, "placing it in a cart does not change stock");
const january = new Date("2026-12-31T23:15:00Z");
const beforeCheckout = await readShoppingList(access, january);
assert.equal(beforeCheckout.lines.detergent.stage, "picked", "the shared list rolls over into January");
const checkout = { type: "checkout", lines: [{ product: "detergent", rev: beforeCheckout.lines.detergent.rev }] };
const finished = await apply(checkout, january);
assert.equal(finished.updated, 1);
assert(!finished.snapshot.lines.detergent);
assert(finished.snapshot.lines.binBags);
assert.equal(finished.snapshot.stock.detergent, "enough");
assert.equal((await apply(checkout, january)).updated, 0, "checkout can be retried safely");
const jan = rows.get("2027-01-01").payload;
const matching = claimShoppingPurchase(jan.decision.shoppingList, "detergent", "2027-01-01", 3);
assert(matching?.purchased[0].receiptAttached);
assert.equal(claimShoppingPurchase(matching, "detergent", "2027-01-01", 3), undefined);
assert.deepEqual(jan.declaredOutflows, initialInputs.declaredOutflows);
const restock = { type: "restock", product: "binBags", quantity: 2, id: randomUUID() };
const restocked = await apply(restock, january);
assert.equal(restocked.snapshot.stock.binBags, "enough");
assert(!restocked.snapshot.lines.binBags);
assert.equal((await apply(restock, january)).updated, 0);

const extraId = randomUUID();
const extra = parseShoppingCommand({ type: "add-extra", id: extraId, label: "  Tomates   cerises  ", store: "Supermarché" });
assert.deepEqual(extra, { type: "add-extra", id: extraId, label: "Tomates cerises", store: "Supermarché" });
assert.equal(parseShoppingCommand({ ...extra, label: "\n " }), null);
assert.equal(parseShoppingCommand({ ...extra, label: "T".repeat(81) }), null);
assert.equal(parseShoppingCommand({ type: "signal", product: "extra:" + extraId, state: "empty" }), null);
const customAdded = await apply(extra, january);
const [customRef] = customAdded.added;
assert.equal(customRef.product, "extra:" + extraId);
assert.equal(customAdded.snapshot.lines[customRef.product].label, "Tomates cerises");
assert(customAdded.snapshot.supportsExtras);
assert.equal((await apply(extra, january)).updated, 0);
const february = new Date("2027-01-31T23:15:00Z");
assert.equal((await readShoppingList(access, february)).lines[customRef.product].stage, "todo");
const customPicked = await apply({ type: "edit", ...customRef, stage: "picked", quantity: 2 }, february);
const pickedExtra = customPicked.snapshot.lines[customRef.product];
assert.equal(pickedExtra.stage, "picked");
const staleUndo = await apply({ type: "edit", ...customRef, stage: "todo" }, february);
assert.equal(staleUndo.conflicts, 1);
const customUndo = await apply({ type: "edit", product: customRef.product, rev: pickedExtra.rev, stage: "todo" }, february);
assert.equal(customUndo.snapshot.lines[customRef.product].stage, "todo");
const customAgain = await apply({ type: "edit", product: customRef.product, rev: customUndo.snapshot.lines[customRef.product].rev, stage: "picked" }, february);
const extraCheckout = { type: "checkout", lines: [{ product: customRef.product, rev: customAgain.snapshot.lines[customRef.product].rev }] };
const customBought = await apply(extraCheckout, february);
assert(!customBought.snapshot.lines[customRef.product]);
assert.equal(customBought.snapshot.stock[customRef.product], undefined);
assert.deepEqual(customBought.snapshot.purchased[0], {
  product: customRef.product, label: "Tomates cerises", rev: extraCheckout.lines[0].rev,
  date: "2027-02-01", quantity: 2, store: "Supermarché",
});
assert.equal((await apply(extraCheckout, february)).updated, 0);
assert.equal((await apply(extra, february)).updated, 0);
assert.deepEqual(rows.get("2027-02-01").payload.declaredOutflows, initialInputs.declaredOutflows);

const startStock = await readShoppingList(access, february);
const showerObservation = {
  type: "observe-stock", product: "showerGel", state: "soon", expected: startStock.emptyStockRevision,
  pack: { remaining: 1, total: 3 }, spares: 1,
};
assert.equal(parseShoppingCommand({ ...showerObservation, pack: { remaining: 4, total: 3 } }), null);
assert.equal(parseShoppingCommand({ ...showerObservation, state: "empty" }), null);
const shower = await apply(parseShoppingCommand(showerObservation), february);
assert.equal(shower.updated, 1);
assert.deepEqual(shower.snapshot.stockDetails.showerGel.pack, { remaining: 1, total: 3 });
assert(!shower.snapshot.lines.showerGel, "an observation creates no confirmed shopping intention");
assert.equal((await apply(parseShoppingCommand(showerObservation), february)).conflicts, 1);
const reopened = await apply({ type: "open-spare", product: "showerGel", expected: shower.snapshot.stockDetails.showerGel.revision }, february);
assert.equal(reopened.snapshot.stockDetails.showerGel.spares, 0);
assert.equal(reopened.snapshot.stockDetails.showerGel.openedOn, "2027-02-01");
assert.equal((await apply({ type: "undo-stock", receipt: shower.stockUndo }, february)).conflicts, 1);
assert.equal((await apply({ type: "undo-stock", receipt: reopened.stockUndo.replace(/.$/u, x => x === "A" ? "Q" : "A") }, february)).conflicts, 1);
const previousStock = await apply({ type: "undo-stock", receipt: reopened.stockUndo }, february);
assert.equal(previousStock.snapshot.stockDetails.showerGel.spares, 1);
assert.deepEqual(previousStock.snapshot.stockDetails.showerGel.pack, { remaining: 1, total: 3 });
assert.equal((await apply({ type: "undo-stock", receipt: reopened.stockUndo }, february)).conflicts, 1);
for (let refill = 0; refill < 2; refill++) {
  const currentStock = await readShoppingList(access, february);
  const depleted = await apply({ ...showerObservation, expected: currentStock.stockDetails.showerGel.revision }, february);
  assert.equal(depleted.snapshot.stockDetails.showerGel.refillPattern, false);
  await apply({ type: "restock", product: "showerGel", quantity: 1, id: randomUUID() }, february);
}
assert.equal((await readShoppingList(access, february)).stockDetails.showerGel.refillPattern, true);
assert.deepEqual(rows.get("2027-02-01").payload.declaredOutflows, initialInputs.declaredOutflows);

const replacement = await setMobileShortcutAccess([...defaultMobileShortcuts]);
assert.equal(await authorizeMobileReport("Bearer " + token, binBags), null);
assert(await authorizeMobileReport("Bearer " + replacement, binBags));
await setMobileShortcutAccess(null);
assert.equal(await authorizeMobileReport("Bearer " + replacement, binBags), null);
assert.equal((await readMobileShortcutSetup()).active, false);
console.log("PASS: Android export, shopping permissions, shared list, one-off articles, undo, checkout, rollover, stock and financial isolation");
