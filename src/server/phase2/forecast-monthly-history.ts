import "server-only";
import Big from "big.js";
import { plannedAsset } from "@/domain/phase2/planned-assets";
import type { CostItem } from "@/domain/phase2/planned-contract";
import { referenceQuantile, type EconomicReferenceEntry } from "./month-reference";
import { FORECAST_POLICY } from "./forecast-statistics";

export const MONTHLY_FORECAST_HISTORY_START = "2025-08";
export const MONTHLY_FORECAST_FIRST_TARGET = "2026-12";
export const monthlyLeisureKey = "other-leisure";
export const monthlyEssentialKey = "other-essentials";
export const monthlyFuelKey = "fuel-purchases";
export const cashFuelSubcategory = "Carburant";
export const monthlyHistoricalKeys = ["groceries", "tobacco-vape", "household-restaurants", monthlyLeisureKey, monthlyEssentialKey, monthlyFuelKey] as const;
export const leisureForecastKeys = ["household-restaurants", monthlyLeisureKey] as const;

const leisureSubcategories = new Set(["Bar", "Glacier / dessert", "Café / salon de thé", "Activité / loisir",
  "Billet / entrée événement", "Fournitures de fête", "Culture / multimédia", "Vêtements", "Cadeau"]);
const leisureModules = new Set(["bar", "club", "house_party", "activity", "fishing", "clothing", "gift"]);
// One-off repairs and driving lessons enter through fixed obligations or explicit cards.
// Fuel has its own monthly allowance. Commute usage is an allocation within it.
const separateConstraints = /carburant|réparation|entretien.*auto|entretien.*voiture|pièces.*auto|permis|ornikar|amende/iu;

export function isAdditionalLeisure(row: EconomicReferenceEntry) {
  return row.subcategory !== cashFuelSubcategory && row.nature !== "Fixe" && (leisureSubcategories.has(row.subcategory)
    || row.nature === "Variable" && row.importance === "Optionnelle");
}

export function isOtherConstraint(row: EconomicReferenceEntry) {
  return row.nature === "Variable" && ["Indispensable", "Contrainte"].includes(row.importance ?? "")
    && !separateConstraints.test(row.subcategory);
}

/** Match only clear Composer modules to the existing discretionary allowance.
 * A repair or a purchase financed by a reserved pot keeps its own treatment. */
export function forecastHistorySlot(item: CostItem, context?: { repair?: unknown; savingsFunding?: { useReservation?: boolean } }) {
  if (item.baselineKey || context?.repair || context?.savingsFunding?.useReservation) return item.baselineKey;
  const module = item.modulePath?.at(-1) ?? (item.assetKey ? plannedAsset(item.assetKey)?.module : undefined);
  return module && leisureModules.has(module) ? monthlyLeisureKey : null;
}

export function isForecastFuelUsage(item: CostItem) {
  return item.assetKey === "transport:fuel_usage";
}

export type HistoricalMonthRange = Readonly<{
  low: string; central: string; high: string; mean: string; lean: string; minimumObserved: string;
  minimumObservedMonth: string; months: readonly string[];
}>;

/** Use measured totals. A month without a recorded purchase counts as zero
 * only with bank coverage and only for the explicitly bank-only categories. */
export function historicalMonthRange(rows: readonly EconomicReferenceEntry[], months: readonly string[],
  zeroMonths: readonly string[] = []): HistoricalMonthRange | null {
  const monthly = new Map<string, Big>();
  const partial = new Set<string>();
  for (const row of rows) {
    const month = row.date.slice(0, 7);
    if (row.amountStatus === "PARTIAL") partial.add(month);
    else monthly.set(month, (monthly.get(month) ?? new Big(0)).plus(row.amount));
  }
  const samples = months.filter(month => !partial.has(month) && (monthly.has(month) || zeroMonths.includes(month)))
    .map(month => ({ month, amount: (monthly.get(month) ?? new Big(0)).toNumber() }));
  if (samples.length < FORECAST_POLICY.minimumMonths) return null;
  const amounts = samples.map(sample => sample.amount);
  const quantile = (fraction: number) => new Big(referenceQuantile(amounts, fraction)).toFixed(2);
  const minimum = samples.reduce((lowest, sample) => sample.amount < lowest.amount ? sample : lowest);
  return { low: quantile(.25), central: quantile(.5), high: quantile(.75),
    mean: amounts.reduce((sum, amount) => sum.plus(amount), new Big(0)).div(amounts.length).toFixed(2), lean: quantile(.10),
    minimumObserved: new Big(minimum.amount).toFixed(2), minimumObservedMonth: minimum.month, months: samples.map(sample => sample.month) };
}
