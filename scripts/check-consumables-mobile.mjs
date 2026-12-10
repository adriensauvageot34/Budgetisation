import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { runInNewContext } from "node:vm";
import Module from "node:module";
import { require } from "./lib/phase2-ts-loader.mjs";

process.env.SUPABASE_SECRET_KEY = "fixture-secret";
const householdId = randomUUID();
const user = { id: randomUUID(), app_metadata: {} };
const { defaultMonthInputs } = require("@/server/phase2/month-scenario.ts");
const { defaultMobileShortcuts, mobileShortcutsExport } = require("@/domain/phase2/consumables-mobile.ts");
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
    return {
      select() { return this; },
      eq(key, value) { filters[key] = value; return this; },
      lt(key, value) { assert.equal(key, "target_month"); filters.before = value; return this; },
      gte() { return this; },
      order() { return this; },
      update(value) { updated = value; return this; },
      async maybeSingle() {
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
        return Promise.resolve({ data: past.map(([, row]) => ({ stock: row.payload.decision.consumableStock })), error: null }).then(resolve);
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
const file = mobileShortcutsExport("https://example.test", token, defaultMobileShortcuts, {
  detergent: { label: "Supermarché", observed: false }, binBags: { label: "Marchand de test", observed: true },
});
const exported = file.categories[0].shortcuts;
assert.equal(new Set(exported.map(row => row.id)).size, 4);
assert.equal(exported[3].name, "Autre produit");
assert(file.variables.every(variable => exported[3].bodyContent.includes("{{" + variable.id + "}}")));
assert(JSON.parse(file.variables[0].data).values.includes("coffee"));
assert(exported.every(row => row.method === "POST" && row.authentication === "bearer" && row.authToken === token));
assert.deepEqual(exported.slice(0, 3).map(row => JSON.parse(row.bodyContent)), defaultMobileShortcuts);
assert.deepEqual(new Set(shoppingProducts), new Set(Object.keys(productRows)));
assert.equal(shoppingProducts[0], "toiletPaper");
assert.deepEqual(new Set(shoppingProducts.map(shoppingCategory)), new Set(shoppingCategoryKeys));
assert.deepEqual(shoppingPlace("binBags"), { label: "Supermarché", observed: false });
assert.deepEqual(shoppingPlace("mascara", { names: [], merchant: "Sephora", pointOfSale: "Polygone" }),
  { label: "Sephora · Polygone", observed: true });
assert.deepEqual(shoppingPlace("vitaminC", { names: [], merchant: "Amazon" }),
  { label: "Amazon · En ligne", observed: true });
assert.equal(shoppingPlace("vitaminC", { names: [], merchant: "Amazon", uncertain: true }).observed, false);

let prompts = 0;
const selectedValues = {};
const abort = () => { throw new Error("cancelled"); };
runInNewContext(exported[3].codeOnPrepare, {
  abort,
  showSelection: options => {
    prompts++;
    if (prompts === 1) {
      assert.deepEqual(Object.keys(options), shoppingCategoryKeys);
      return "home";
    }
    assert.deepEqual(Object.keys(options), shoppingProducts.filter(product => shoppingCategory(product) === "home"));
    assert.equal(options.detergent, "Lessive");
    assert.equal(options.binBags, "Sacs-poubelle — Marchand de test");
    return "binBags";
  },
  setVariable(id, value) { selectedValues[id] = value; },
});
assert.equal(prompts, 2);
assert.equal(selectedValues[file.variables[0].id], "binBags");
assert.throws(() => runInNewContext(exported[3].codeOnPrepare, {
  abort, showSelection: () => null, setVariable() { assert.fail("cancelled picker should submit nothing"); },
}), /cancelled/);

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
const { consumableStock, ...decision } = snapshot.decision;
assert.deepEqual(consumableStock, {
  coffee: { state: "enough" },
  binBags: {
    state: "empty", checkedOn: "2026-12-01", spares: 0, openedOn: "2026-11-12", cycles: [{ days: 45, price: 600 }],
  },
});
assert.deepEqual(decision, initialInputs.decision, "stock reports never change the budget");
assert.deepEqual(snapshot.declaredOutflows, initialInputs.declaredOutflows);

const replacement = await setMobileShortcutAccess([...defaultMobileShortcuts]);
assert.equal(await authorizeMobileReport("Bearer " + token, binBags), null);
assert(await authorizeMobileReport("Bearer " + replacement, binBags));
await setMobileShortcutAccess(null);
assert.equal(await authorizeMobileReport("Bearer " + replacement, binBags), null);
assert.equal((await readMobileShortcutSetup()).active, false);
console.log("PASS: classified catalogue, observed stores, categorized Android export, scoped access, concurrent reports and budget preservation");
