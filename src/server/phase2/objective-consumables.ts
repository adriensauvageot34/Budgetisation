import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { parseCanonicalHouseholdScope } from "@/analytics/facts/canonical";
import type { ConsumableReference } from "@/domain/phase2/consumables";
import type { ProductKey } from "@/domain/phase2/month-activity-plan";

type HouseholdPerson = { personId: string; displayName: string };
type ProductObservation = { nom: string | null; need_key: string | null; quantite: number | null };
type CanonicalItem = ProductObservation & {
  montant_economique: number | null;
  uncertain: boolean | null;
  operations: { date_bancaire: string | null; date_transaction_reelle: string | null };
};
type Observation = { name: string; need: string; date: string; unitPrice?: number; uncertain?: boolean };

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
];

function observation(row: ProductObservation, date: string | null, amount: number | null, uncertain = false): Observation[] {
  const name = row.nom?.trim();
  if (!name || !date) return [];
  const unitPrice = !uncertain && amount !== null && amount > 0 ? Math.round(amount * 100 / Math.max(1, row.quantite ?? 1)) : undefined;
  return [{ name: name.slice(0, 130), need: row.need_key ?? "", date, unitPrice, uncertain }];
}

export async function readConsumableReferences(client: SupabaseClient, household: string, persons: readonly HouseholdPerson[], through: string) {
  if (!persons.length) return {};
  const [direct, legacy] = await Promise.all([
    client.from("product_observations").select("nom,need_key,date_achat,quantite,montant_paye")
      .in("person_id", persons.map(person => person.personId)).lte("date_achat", through)
      .order("date_achat", { ascending: false }).limit(240),
    readLegacyItems(client, household, persons, through),
  ]);
  const rows = [...(direct.data ?? []).flatMap(row => observation(row, row.date_achat, row.montant_paye)), ...legacy]
    .sort((a, b) => b.date.localeCompare(a.date));
  const found: Partial<Record<ProductKey, ConsumableReference>> = {};
  for (const row of rows) {
    const key = Object.hasOwn(keysByNeed, row.need) ? keysByNeed[row.need] : textMatchers.find(([, match]) => match.test(row.name))?.[0];
    if (!key) continue;
    const previous = found[key];
    if (!previous) found[key] = { names: [row.name], date: row.uncertain ? undefined : row.date, price: row.unitPrice,
      ...(row.uncertain && { uncertain: true }) };
    else if (previous.uncertain && !row.uncertain) {
      found[key] = { names: [row.name], date: row.date, price: row.unitPrice };
    } else if (!!previous.uncertain === !!row.uncertain && !previous.names.includes(row.name) && previous.names.length < 4) {
      previous.names.push(row.name);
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
    .select("nom,need_key,quantite,montant_economique,uncertain,operations!inner(date_bancaire,date_transaction_reelle)")
    .in("personne_concernee", persons.map(person => person.displayName))
    .in("categorie", ["Soins personnels", "Tabac & vape"])
    .lte("operations.date_bancaire", through).order("item_id").limit(480);
  if (error) return [];
  return (data as unknown as CanonicalItem[]).flatMap(row =>
    observation(row, row.operations.date_transaction_reelle ?? row.operations.date_bancaire, row.montant_economique, row.uncertain === true))
    .filter(row => row.date <= through);
}
