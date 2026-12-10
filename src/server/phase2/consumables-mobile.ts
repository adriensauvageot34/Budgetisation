import "server-only";

import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { parseHouseholdId } from "@/core/identity";
import { forecastWindowMonths } from "@/app/mois-a-venir/month-entry";
import { parseMobileShortcuts, type MobileStockReport } from "@/domain/phase2/consumables-mobile";
import { shoppingPlace, shoppingProducts, type ShoppingPlaces } from "@/domain/phase2/consumables-shopping";
import { getAuthenticatedBootstrapClient } from "@/server/bootstrap/auth";
import { getCurrentHousehold, getHouseholdPersons } from "@/server/bootstrap/queries";
import { createCanonicalReadClient } from "@/server/canonical/client";
import { planningDate } from "./planning-date";
import { readConsumableReferences } from "./objective-consumables";
import { updateShoppingList } from "./shopping-list";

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
  shopping: boolean;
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
    shortcuts, catalog: row.catalog === true, shopping: row.shopping === true } : null;
}

export async function readMobileShortcutSetup() {
  const { supabase, user } = await getAuthenticatedBootstrapClient();
  const household = await getCurrentHousehold(supabase);
  const access = readAccess(user.app_metadata);
  const places = household ? await readMobilePlaces(supabase, household.householdId, household.timezone).catch(() => ({})) : {};
  return { canPair: !!household, active: !!access && access.householdId === household?.householdId,
    shortcuts: access?.householdId === household?.householdId ? access?.shortcuts : undefined, places };
}

export async function readMobilePlaces(client: SupabaseClient, householdId: string, timezone: string): Promise<ShoppingPlaces> {
  const persons = await getHouseholdPersons(client, parseHouseholdId(householdId));
  if (!persons.length) return {};
  const references = await readConsumableReferences(createCanonicalReadClient(), householdId, persons, planningDate(timezone));
  const places: ShoppingPlaces = {};
  for (const product of shoppingProducts) {
    const place = shoppingPlace(product, references[product]);
    if (place.observed) places[product] = place;
  }
  return places;
}

export async function setMobileShortcutAccess(shortcuts: MobileStockReport[] | null) {
  const { supabase, user } = await getAuthenticatedBootstrapClient();
  const household = shortcuts ? await getCurrentHousehold(supabase) : null;
  if (shortcuts && !household) throw new Error("CONSUMABLES_MOBILE_HOUSEHOLD");
  const payload = user.id + "." + randomBytes(32).toString("base64url");
  const token = shortcuts ? payload + "." + signature(payload) : null;
  const value = household && token ? {
    householdId: household.householdId, timezone: household.timezone, expiresAt: Date.now() + accessDuration,
    hash: digest(token), shortcuts, catalog: true, shopping: true,
  } : null;
  const { error } = await createCanonicalReadClient().auth.admin.updateUserById(user.id, { app_metadata: { [accessKey]: value } });
  if (error) throw error;
  return token;
}

async function lookupMobileAccess(authorization: string) {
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
  if (!access || access.hash !== digest(authorization.slice("Bearer ".length))) return null;
  return { access, client, userId, householdId: access.householdId, timezone: access.timezone };
}

export async function authorizeMobileReport(authorization: string, report: MobileStockReport) {
  const auth = await lookupMobileAccess(authorization);
  if (!auth || (!auth.access.catalog && !auth.access.shortcuts.some(row => row.product === report.product && row.state === report.state))) return null;
  return auth;
}

export async function authorizeMobileShopping(authorization: string) {
  const auth = await lookupMobileAccess(authorization);
  return auth?.access.shopping ? auth : null;
}

export async function recordMobileStock(access: NonNullable<Awaited<ReturnType<typeof authorizeMobileReport>>>,
  report: MobileStockReport, now = new Date()) {
  if (!forecastWindowMonths.includes(planningDate(access.timezone, now).slice(0, 7))) return false;
  await updateShoppingList(access, { type: "signal", ...report }, now);
  return true;
}
