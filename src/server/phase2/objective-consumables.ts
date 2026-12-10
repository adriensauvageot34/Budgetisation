import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { parseCanonicalHouseholdScope } from "@/analytics/facts/canonical";
import { productRows, type ConsumableReference } from "@/domain/phase2/consumables";
import type { ConsumableTicket } from "@/domain/phase2/consumable-tracking";
import type { ProductKey } from "@/domain/phase2/month-activity-plan";
import type { EconomicReferenceEntry } from "./month-reference";

type HouseholdPerson = { personId: string; displayName: string };
type ProductObservation = { nom: string | null; need_key: string | null; quantite: number | null };
type CanonicalItem = ProductObservation & {
  montant_economique: number | null;
  uncertain: boolean | null;
  operations: { date_bancaire: string | null; date_transaction_reelle: string | null; marchand?: string | null };
};
type Observation = { name: string; need: string; date: string; quantity: number; unitPrice?: number; uncertain?: boolean; merchant?: string; pointOfSale?: string };

const keysByNeed: Partial<Record<string, ProductKey>> = {
  maquillage_manon_mascara: "mascara",
  maquillage_manon_sourcils: "brows",
  maquillage_manon_fixateur: "setting",
  maquillage_manon_eyeliner: "eyeliner",
  skincare_manon_hydratant: "faceCream",
  skincare_manon_nettoyant: "faceWash",
  skincare_manon_masque: "masks",
  skincare_manon_snail_mucin: "snail",
  skincare_manon_vitamine_c: "vitaminC",
  cire_adrien: "wax",
  haircare_adrien_cire: "wax",
};
const textMatchers: readonly [ProductKey, RegExp][] = [
  ["talc", /\btalc\b|\btalco\b/iu],
  ["depilatoryWax", /(?:cire d.[eé]pilation|(?:derma|ital)wax)/iu],
  ["castor", /huile de ricin/iu],
  ["fiber", /soin fortifiant|fiber booster/iu],
  ["collagen", /cr[eè]me.*collag[eè]ne/iu],
  ["polishRemover", /dissolvant/iu],
  ["topCoat", /top coat|base.*ongles/iu],
  ["nailStickers", /stickers?.*ongles/iu],
  ["beardBalm", /baume.*barbe/iu],
  ["beardPencil", /crayon.*barbe/iu],
  ["beardDye", /coloration.*barbe/iu],
  ["pods", /cartouche.*vap/iu],
  ["coils", /(?:r[eé]sistance|bobine).*(?:gtx|vap)/iu],
  ["liquids", /(?:e-liquide|fiole.*liquide|liquide.*vape)/iu],
  ["detergent", /\blessive\b/iu],
  ["tablets", /(?:pastilles?|tablettes?).*(?:vaisselle|finish|sun\b)/iu],
];

function identifyProduct(name: string, need: string) {
  if (Object.hasOwn(keysByNeed, need)) return keysByNeed[need];
  return textMatchers.find(([, match]) => match.test(name))?.[0]
    ?? (Object.entries(productRows) as [ProductKey, {label: string}][]).find(([, product]) =>
      product.label.length > 4 && name.toLowerCase() === product.label.toLowerCase())?.[0];
}

function observation(row: ProductObservation, date: string | null, amount: number | null, uncertain = false, merchant?: string, pointOfSale?: string): Observation[] {
  const name = row.nom?.trim();
  if (!name || !date) return [];
  const unitPrice = !uncertain && amount !== null && amount > 0 ? Math.round(amount * 100 / Math.max(1, row.quantite ?? 1)) : undefined;
  return [{ name: name.slice(0, 130), need: row.need_key ?? "", date, quantity: row.quantite ?? 1, unitPrice, uncertain,
    merchant: merchant?.trim() || undefined, pointOfSale: pointOfSale?.trim() || undefined }];
}

export async function readConsumableReferences(client: SupabaseClient, household: string, persons: readonly HouseholdPerson[], through: string) {
  if (!persons.length) return {};
  const [direct, legacy] = await Promise.all([
    client.from("product_observations").select("nom,need_key,date_achat,quantite,montant_paye,marchand,point_de_vente")
      .in("person_id", persons.map(person => person.personId)).lte("date_achat", through)
      .order("date_achat", { ascending: false }).limit(240),
    readLegacyItems(client, household, persons, through),
  ]);
  const rows = [...(direct.data ?? []).flatMap(row => observation(row, row.date_achat, row.montant_paye, false,
    row.marchand ?? undefined, row.point_de_vente ?? undefined)), ...legacy]
    .sort((a, b) => b.date.localeCompare(a.date));
  const found: Partial<Record<ProductKey, ConsumableReference>> = {};
  for (const row of rows) {
    const key = identifyProduct(row.name, row.need);
    if (!key) continue;
    const previous = found[key];
    if (!previous) found[key] = { names: [row.name], date: row.uncertain ? undefined : row.date, price: row.unitPrice,
      ...(row.uncertain && { uncertain: true }) };
    else if (previous.uncertain && !row.uncertain) {
      found[key] = { names: [row.name], date: row.date, price: row.unitPrice };
    } else if (!!previous.uncertain === !!row.uncertain && !previous.names.includes(row.name) && previous.names.length < 4) {
      previous.names.push(row.name);
    }
    if (!row.uncertain) {
      const current = found[key]!;
      if (row.merchant && !current.merchant) {
        current.merchant = row.merchant;
        if (row.pointOfSale) current.pointOfSale = row.pointOfSale;
      }
      const history = current.history ??= [];
      if (history.length < 24 && !history.some(other => other.date === row.date && other.name === row.name))
        history.push({ name: row.name, date: row.date, quantity: row.quantity });
    }
  }
  return found;
}

async function readLegacyItems(client: SupabaseClient, household: string, persons: readonly HouseholdPerson[], through: string) {
  // Imported item rows predate household IDs. Use the same admission as Canonical.
  const { data: scope, error: scopeError } = await client.from("canonical_household_scope_control")
    .select("household_count,household_id,status").limit(2);
  if (scopeError || scope?.length !== 1 || parseCanonicalHouseholdScope(scope[0]) !== household) return [];
  const { data, error } = await client.from("operation_items")
    .select("nom,need_key,quantite,montant_economique,uncertain,operations!inner(date_bancaire,date_transaction_reelle,marchand)")
    .in("personne_concernee", persons.map(person => person.displayName))
    .in("categorie", ["Soins personnels", "Tabac & vape"])
    .lte("operations.date_bancaire", through).order("item_id").limit(480);
  if (error) return [];
  return (data as unknown as CanonicalItem[]).flatMap(row =>
    observation(row, row.operations.date_transaction_reelle ?? row.operations.date_bancaire, row.montant_economique, row.uncertain === true,
      row.operations.marchand ?? undefined))
    .filter(row => row.date <= through);
}

export async function readConsumableTickets(client: SupabaseClient, observed: readonly EconomicReferenceEntry[]) {
  const rows = observed.filter(row => row.merchant && row.amountStatus !== "PARTIAL" && Number(row.amount) > 0);
  const tickets = new Map<string, ConsumableTicket>();
  const byOperation = new Map<string, ConsumableTicket>();
  const seen = new Set<string>();
  for (const row of rows) {
    const id = row.purchaseEventId ? "purchase:" + row.purchaseEventId : "operation:" + row.operationId;
    const total = Math.round(Number(row.amount) * 100);
    const component = row.purchaseEventId ? id : row.canonicalComponentKey ?? id;
    if (seen.has(component)) continue;
    seen.add(component);
    const ticket = tickets.get(id);
    if (ticket) { ticket.total += total; continue; }
    const next: ConsumableTicket = { id, date: row.date, merchant: row.merchant!, total, items: [] };
    tickets.set(id, next);
    if (!row.operationId.startsWith("purchase:")) byOperation.set(row.operationId, next);
  }
  const operations = [...byOperation.keys()];
  const pages = Array.from({ length: Math.ceil(operations.length / 80) }, (_, index) => operations.slice(index * 80, index * 80 + 80));
  const results = await Promise.all(pages.map(ids => client.from("operation_items")
    .select("item_id,operation_id,nom,need_key,quantite,montant_economique,uncertain").in("operation_id", ids).limit(1200)));
  for (const { data } of results) for (const row of data ?? []) {
    const ticket = byOperation.get(row.operation_id), quantity = Number(row.quantite ?? 1);
    const total = Math.round(Number(row.montant_economique ?? 0) * 100);
    if (ticket && row.nom && !row.uncertain && total > 0 && total <= ticket.total && Number.isInteger(quantity) && quantity > 0 && quantity <= 99) {
      const product = identifyProduct(row.nom, row.need_key ?? "");
      ticket.items.push({ id: row.item_id, name: row.nom, quantity, total, ...(product && { product }) });
    }
  }
  return [...tickets.values()].sort((a, b) => b.date.localeCompare(a.date));
}
