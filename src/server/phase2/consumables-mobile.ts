import "server-only";

import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { forecastWindowMonths } from "@/app/mois-a-venir/month-entry";
import { parseMobileShortcuts, type MobileStockReport } from "@/domain/phase2/consumables-mobile";
import { type StockObservation } from "@/domain/phase2/month-activity-plan";
import { parseMonthDecisionSettings } from "@/domain/phase2/month-decision-contract";
import { shoppingPlace, shoppingProducts, type ShoppingPlaces } from "@/domain/phase2/consumables-shopping";
import { getAuthenticatedBootstrapClient } from "@/server/bootstrap/auth";
import { getCurrentHousehold, getHouseholdPersons } from "@/server/bootstrap/queries";
import { createCanonicalReadClient } from "@/server/canonical/client";
import { readStoredMonthInputs, saveMonthInputs } from "./month-inputs";
import { planningDate } from "./planning-date";
import { readConsumableReferences } from "./objective-consumables";

const accessKey = "budgetisation_consumables_mobile";
const accessDuration = 365 * 24 * 60 * 60 * 1_000;
const uuid = "[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}";
const accessPattern = new RegExp("^Bearer (" + uuid + ")\\.([A-Za-z0-9_-]{43})\\.([A-Za-z0-9_-]{43})$");

type MobileAccess = {
  householdId: string;
  timezone: string;
  expiresAt: number;
  hash: string;
  shortcuts: MobileStockReport[];
  catalog: boolean;
};

const digest = (token: string) => createHash("sha256").update(token).digest("base64url");
function signature(token: string) {
  const secret = process.env.SUPABASE_SECRET_KEY;
  if (!secret) throw new Error("CONSUMABLES_MOBILE_CONFIGURATION");
  return createHmac("sha256", secret).update("budgetisation/consumables-mobile/v1\n" + token).digest("base64url");
}

function readAccess(metadata: Record<string, unknown>, now = Date.now()): MobileAccess | null {
  const row = metadata[accessKey] as Partial<MobileAccess> | null | undefined;
  if (!row || typeof row.hash !== "string" || typeof row.householdId !== "string"
    || typeof row.timezone !== "string" || typeof row.expiresAt !== "number" || row.expiresAt <= now) return null;
  const shortcuts = parseMobileShortcuts(row.shortcuts);
  return shortcuts ? { householdId: row.householdId, timezone: row.timezone, expiresAt: row.expiresAt, hash: row.hash,
    shortcuts, catalog: row.catalog === true } : null;
}

export async function readMobileShortcutSetup() {
  const { supabase, user } = await getAuthenticatedBootstrapClient();
  const household = await getCurrentHousehold(supabase);
  const access = readAccess(user.app_metadata);
  const places: ShoppingPlaces = {};
  if (household) {
    try {
      const persons = await getHouseholdPersons(supabase, household.householdId);
      if (persons.length) {
        const references = await readConsumableReferences(
          createCanonicalReadClient(), household.householdId, persons, planningDate(household.timezone),
        );
        for (const product of shoppingProducts) {
          const place = shoppingPlace(product, references[product]);
          if (place.observed) places[product] = place;
        }
      }
    } catch {
      // The product catalogue is still usable with its suggested places.
    }
  }
  return { canPair: !!household, active: !!access && access.householdId === household?.householdId,
    shortcuts: access?.householdId === household?.householdId ? access?.shortcuts : undefined, places };
}

export async function setMobileShortcutAccess(shortcuts: MobileStockReport[] | null) {
  const { supabase, user } = await getAuthenticatedBootstrapClient();
  const household = shortcuts ? await getCurrentHousehold(supabase) : null;
  if (shortcuts && !household) throw new Error("CONSUMABLES_MOBILE_HOUSEHOLD");
  const payload = user.id + "." + randomBytes(32).toString("base64url");
  const token = shortcuts ? payload + "." + signature(payload) : null;
  const value = household && token ? {
    householdId: household.householdId, timezone: household.timezone, expiresAt: Date.now() + accessDuration,
    hash: digest(token), shortcuts, catalog: true,
  } : null;
  const { error } = await createCanonicalReadClient().auth.admin.updateUserById(user.id, { app_metadata: { [accessKey]: value } });
  if (error) throw error;
  return token;
}

export async function authorizeMobileReport(authorization: string, report: MobileStockReport) {
  const parsed = accessPattern.exec(authorization);
  if (!parsed) return null;
  const [, userId, nonce, givenSignature] = parsed;
  const expected = signature(userId + "." + nonce);
  if (!timingSafeEqual(Buffer.from(givenSignature), Buffer.from(expected))) return null;

  const client = createCanonicalReadClient();
  const { data: { user }, error } = await client.auth.admin.getUserById(userId);
  if (error && error.status !== 404) throw error;
  if (!user || (user.banned_until && Date.parse(user.banned_until) > Date.now())) return null;
  const access = readAccess(user.app_metadata);
  if (!access || access.hash !== digest(authorization.slice("Bearer ".length))
    || (!access.catalog && !access.shortcuts.some(row => row.product === report.product && row.state === report.state))) return null;
  return { client, userId, householdId: access.householdId, timezone: access.timezone };
}

async function inheritedObservation(client: SupabaseClient, householdId: string, month: string, product: MobileStockReport["product"]) {
  const { data, error } = await client.from("phase2_month_inputs").select("stock:payload->decision->consumableStock")
    .eq("household_id", householdId).lt("target_month", month + "-01")
    .gte("target_month", forecastWindowMonths[0] + "-01").order("target_month", { ascending: false });
  if (error) throw error;
  for (const row of data ?? []) {
    const stock = row.stock as Partial<Record<MobileStockReport["product"], StockObservation>> | null;
    if (stock?.[product]) return stock[product];
  }
}

export async function recordMobileStock(
  access: NonNullable<Awaited<ReturnType<typeof authorizeMobileReport>>>, report: MobileStockReport, now = new Date(),
) {
  const { client, userId, householdId, timezone } = access;
  const today = planningDate(timezone, now);
  const month = today.slice(0, 7);
  if (!forecastWindowMonths.includes(month)) return false;
  for (let attempt = 0; attempt < 3; attempt++) {
    const stored = await readStoredMonthInputs(client, householdId, month);
    const current = stored.inputs.decision?.consumableStock?.[report.product];
    if (current?.state === report.state && current.checkedOn === today) return true;
    const prior = current ?? await inheritedObservation(client, householdId, month, report.product);
    const observation: StockObservation = { ...prior, state: report.state, checkedOn: today };
    if (report.state === "empty" && prior?.spares !== undefined) observation.spares = 0;
    const decision = parseMonthDecisionSettings({ ...stored.inputs.decision,
      consumableStock: { ...stored.inputs.decision?.consumableStock, [report.product]: observation } });
    try {
      await saveMonthInputs(client, householdId, month, userId, { ...stored.inputs, decision }, { updatedAt: stored.updatedAt });
      return true;
    } catch (error) {
      if (!(error instanceof TypeError) || error.message !== "MONTH_INPUT_STALE" || attempt === 2) throw error;
    }
  }
  return false;
}
