import "server-only";
import Big from "big.js";
import { forecastExtraAmount } from "@/domain/phase2/forecast-extra";
import type { ForecastCashPath, ForecastEdits, ForecastReduction } from "@/domain/phase2/forecast-trial";
import { isDecisionCategoryKey } from "@/domain/phase2/month-choice-contract";
import { deriveChoiceScenario, simulateMonthChoice, type MonthChoiceContext } from "./month-choices";
import { difference, total } from "./forecast-budget-presentation";
import type { RemainingCategory } from "./remaining-month-forecast";

export const forecastAdjustableRemainder = (category: Pick<RemainingCategory, "pendingExpectedEconomic" | "remainingForecastEconomic">) =>
  Number(category.pendingExpectedEconomic.central) > 0 ? null : category.remainingForecastEconomic.central;

export function readForecastEdits(raw: unknown): ForecastEdits {
  if (raw === undefined) return {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new TypeError("FORECAST_EDITS");
  const { purchase, savings, reductions } = raw as Record<string, unknown>;
  function amount(value: unknown) {
    if (value === undefined) return undefined;
    const parsed = typeof value === "string" && forecastExtraAmount(value);
    if (!parsed) throw new TypeError("FORECAST_AMOUNT");
    return parsed;
  }
  if (reductions !== undefined && (!Array.isArray(reductions) || reductions.length > 12)) throw new TypeError("FORECAST_REDUCTIONS");
  const rows = (reductions ?? []) as unknown[];
  const keys = new Set<string>();
  return {
    purchase: amount(purchase), savings: amount(savings),
    reductions: rows.map(item => {
      if (!item || typeof item !== "object") throw new TypeError("FORECAST_REDUCTION");
      const row = item as Record<string, unknown>;
      const key = row.key, reduction = amount(row.amount);
      if (typeof key !== "string" || !isDecisionCategoryKey(key) || keys.has(key) || !reduction)
        throw new TypeError("FORECAST_REDUCTION");
      keys.add(key);
      const keep = row.keep === "0" ? "0" : amount(row.keep);
      if (key === "groceries" && !keep) throw new TypeError("FORECAST_GROCERIES_MINIMUM");
      return { key, amount: reduction, keep };
    }),
  };
}

export function forecastReductionFits(row: ForecastReduction, available: string) {
  return new Big(row.amount).plus(row.keep ?? 0).lte(available);
}

export function applyForecastReductions(context: MonthChoiceContext, rows: readonly ForecastReduction[]) {
  let inputs = context.inputs;
  for (const row of rows) {
    const current = { ...context, inputs };
    const prediction = deriveChoiceScenario(current).economicPlan?.narrative.prediction;
    const category = [...(prediction?.essential ?? []), ...(prediction?.optional ?? [])].find(item => item.key === row.key);
    const available = category && forecastAdjustableRemainder(category);
    if (!available || !forecastReductionFits(row, available)) throw new TypeError("FORECAST_REDUCTION_UNAVAILABLE");
    inputs = simulateMonthChoice(current, { operations: [{ kind: "CATEGORY", categoryKey: row.key, strategy: "REDUCE_AMOUNT", amount: row.amount }] }).nextInputs;
  }
  return inputs;
}

/** A new undated expense or reservation consumes budget room immediately. */
export const forecastAddition = (edits: ForecastEdits) => total(edits.purchase ?? "0.00", edits.savings ?? "0.00")!;
export const afterForecastAddition = (value: string | null, edits: ForecastEdits) => difference(value, forecastAddition(edits));
export function withUndatedForecastEdits(path: ForecastCashPath, edits: ForecastEdits): ForecastCashPath {
  return edits.purchase || edits.savings || edits.reductions?.length
    ? { ...path, missing: [...path.missing, "Effet bancaire des ajustements à dater"] }
    : path;
}
