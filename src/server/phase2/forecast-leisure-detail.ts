import "server-only";
import Big from "big.js";
import { plannedAsset, rootAssetModule, type AssetModule } from "@/domain/phase2/planned-assets";
import { costItemCashTreatment, plannedLineGross } from "@/domain/phase2/planned-money";
import type { ForecastPlanContext } from "./forecast-plan-contexts";
import type { PlannedExpense } from "./planned-expenses";
import { economicObservations } from "./planned-observation-reconciliation";
import { matchesForecastCategory, type MonthPredictionEvidence } from "./remaining-month-forecast";
import { referenceQuantile, type EconomicReferenceEntry } from "./month-reference";
import { historicalMonthRange, leisureForecastKeys } from "./forecast-monthly-history";

const types = ["restaurant", "takeaway", "bar", "night", "activity", "clothing", "gift", "other"] as const;
export type LeisureType = typeof types[number];
const subcategories: Readonly<Record<string, LeisureType>> = {
  Restaurant: "restaurant", "Fast-food / snack": "takeaway", "Livraison de repas": "takeaway",
  Bar: "bar", "Café / salon de thé": "bar", "Billet / entrée événement": "night", "Fournitures de fête": "night",
  "Activité / loisir": "activity", "Glacier / dessert": "activity", "Culture / multimédia": "activity",
  Vêtements: "clothing", Cadeau: "gift",
};
const modules: Partial<Record<AssetModule, LeisureType>> = {
  restaurant: "restaurant", fast_food: "takeaway", bar: "bar", club: "night", house_party: "night",
  activity: "activity", fishing: "activity", clothing: "clothing", gift: "gift",
};
const templates: Readonly<Record<string, LeisureType>> = {
  restaurant: "restaurant", "fast-food": "takeaway", delivery: "takeaway",
  bar: "bar", "night-out": "night", party: "night", activity: "activity", gift: "gift",
};
export const classifyLeisureObservation = (row: EconomicReferenceEntry) =>
  leisureForecastKeys.some(key => matchesForecastCategory(key, row)) ? subcategories[row.subcategory] ?? "other" : undefined;

type PlannedCard = Pick<PlannedExpense, "id" | "targetMonth" | "familyKey" | "subtypeKey" | "costItems" | "status" | "context">
  & { observedMatch?: unknown; needsRealityConfirmation: boolean };
type MonetaryRange = { low: string; central: string; high: string };
export type ForecastLeisureDetail = {
  type: LeisureType;
  transaction: MonetaryRange | null;
  monthly: MonetaryRange | null;
  months: number;
  payments: number;
  observed: string | null;
  observedPartial: boolean;
  planned: string | null;
  reserved: string | null;
  unpriced: number;
};

/** Read-only comparisons within the forecast's leisure envelope. The monthly
 * budget continues to use its existing totals and absorption rules. */
export function projectForecastLeisureDetail(evidence: MonthPredictionEvidence | undefined, targetMonth: string, cutoff: string,
  observed: readonly EconomicReferenceEntry[], cards: readonly PlannedCard[], appliedCards: readonly ForecastPlanContext[] = []): ForecastLeisureDetail[] {
  const history = evidence?.history;
  const before = targetMonth < cutoff.slice(0, 7) ? targetMonth : cutoff.slice(0, 7);
  const usable = history?.economicEntries.filter(row => {
    const month = row.date.slice(0, 7);
    return month >= history.startMonth && month <= history.endMonth && month < before
      && (history.closedMonths?.includes(month) ?? true);
  }) ?? [];
  const past = Map.groupBy(usable, classifyLeisureObservation);
  const current = Map.groupBy(observed.filter(row => row.date.startsWith(targetMonth) && row.date <= cutoff), classifyLeisureObservation);
  const commitments = new Map<LeisureType, { planned: Big; reserved: Big; unpriced: number }>();
  const add = (type: LeisureType, amount: string | null, reserved = false) => {
    const entry = commitments.get(type) ?? { planned: new Big(0), reserved: new Big(0), unpriced: 0 };
    if (amount === null) entry.unpriced += 1;
    else if (reserved) entry.reserved = entry.reserved.plus(amount);
    else entry.planned = entry.planned.plus(amount);
    commitments.set(type, entry);
  };
  for (const card of cards) {
    if (card.targetMonth !== targetMonth || card.observedMatch || card.context.cancelledAt || card.context.repair) continue;
    const rootModule = rootAssetModule(card.familyKey, card.subtypeKey);
    const root = modules[rootModule]
      ?? (["outing", "purchase"].includes(card.familyKey) ? "other" : undefined);
    for (const item of card.costItems) {
      if (costItemCashTreatment(item) === "ECONOMIC_ONLY" || (item.baselineKey && item.baselineKey !== "household-restaurants")) continue;
      const module = item.modulePath?.at(-1) ?? (item.assetKey ? plannedAsset(item.assetKey)?.module : undefined) ?? rootModule;
      if (module === "groceries" || module === "work_meal") continue;
      const type = (module && modules[module]) ?? root ?? "other";
      add(type, plannedLineGross(item), card.needsRealityConfirmation || card.status === "DECLARED_REALIZED");
    }
    if (root && !card.context.noExpense && (!card.costItems.length || card.context.project?.unpricedComponents?.length))
      add(root, null);
  }
  for (const card of appliedCards) {
    const type = card.presetKey === "bar-apero" ? "bar" : card.presetKey === "clothing-shopping" ? "clothing" : templates[card.templateKey];
    if (type) add(type, card.amount);
  }
  const sum = (rows: readonly EconomicReferenceEntry[]) => rows.reduce((amount, row) => amount.plus(row.amount), new Big(0)).toFixed(2);
  return types.flatMap(type => {
    const pastRows = past.get(type) ?? [], currentRows = current.get(type) ?? [];
    const commitment = commitments.get(type);
    if (!pastRows.length && !currentRows.length && !commitment) return [];
    const amounts = economicObservations(pastRows).filter(payment => payment.amountStatus !== "PARTIAL" && Number(payment.amount) > 0)
      .map(payment => Number(payment.amount));
    const quantile = (fraction: number) => new Big(referenceQuantile(amounts, fraction)).toFixed(2);
    const monthly = historicalMonthRange(pastRows, [...new Set(pastRows.map(row => row.date.slice(0, 7)))].sort());
    return [{
      type, transaction: amounts.length >= 3 ? { low: quantile(.25), central: quantile(.5), high: quantile(.75) } : null,
      monthly: monthly && { low: monthly.low, central: monthly.central, high: monthly.high },
      months: monthly?.months.length ?? 0, payments: amounts.length,
      observed: currentRows.length ? sum(currentRows) : null,
      observedPartial: currentRows.some(row => row.amountStatus === "PARTIAL"),
      planned: commitment?.planned.gt(0) ? commitment.planned.toFixed(2) : null,
      reserved: commitment?.reserved.gt(0) ? commitment.reserved.toFixed(2) : null, unpriced: commitment?.unpriced ?? 0,
    }];
  });
}
