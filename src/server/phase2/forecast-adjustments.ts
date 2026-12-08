import "server-only";
import Big from "big.js";
import { forecastExtraAmount } from "@/domain/phase2/forecast-extra";
import type { ForecastCashPath, ForecastEdits, ForecastReduction } from "@/domain/phase2/forecast-trial";
import { isForecastDate } from "@/domain/phase2/forecast-trial";
import { forecastCashPath } from "./forecast-cash-path";
import { isDecisionCategoryKey } from "@/domain/phase2/month-choice-contract";
import { parseMonthDecisionSettings } from "@/domain/phase2/month-decision-contract";
import { deriveChoiceScenario, simulateMonthChoice, type MonthChoiceContext } from "./month-choices";
import { difference, total } from "./forecast-budget-presentation";
import type { RemainingCategory } from "./remaining-month-forecast";

export const forecastAdjustableRemainder = (category: Pick<RemainingCategory, "pendingExpectedEconomic" | "remainingForecastEconomic">) =>
  Number(category.pendingExpectedEconomic.central) > 0 ? null : category.remainingForecastEconomic.central;

export function readForecastEdits(raw: unknown, month?: string, cutoff?: string): ForecastEdits {
  if (raw === undefined) return {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new TypeError("FORECAST_EDITS");
  const { purchase, purchaseDate, alternativeDate, purchaseKind, deposit, depositDate, groceriesRemaining, savings, reductions } = raw as Record<string, unknown>;
  function amount(value: unknown) {
    if (value === undefined) return undefined;
    const parsed = typeof value === "string" && forecastExtraAmount(value);
    if (!parsed) throw new TypeError("FORECAST_AMOUNT");
    return parsed;
  }
  if (reductions !== undefined && (!Array.isArray(reductions) || reductions.length > 12)) throw new TypeError("FORECAST_REDUCTIONS");
  const rows = (reductions ?? []) as unknown[];
  const keys = new Set<string>();
  const date = (value: unknown) => {
    if (value === undefined) return undefined;
    if (!purchase || !isForecastDate(value) || month && value.slice(0, 7) !== month || cutoff && value < cutoff)
      throw new TypeError("FORECAST_PURCHASE_DATE");
    return value;
  };
  if (purchaseKind !== undefined && (purchaseKind !== "repair" || !purchase)) throw new TypeError("FORECAST_PURCHASE_KIND");
  if (deposit !== undefined || depositDate !== undefined) {
    const advance = amount(deposit), total = amount(purchase), due = date(purchaseDate), advanceDate = date(depositDate), other = date(alternativeDate);
    if (purchaseKind !== "repair" || !advance || !total || !due || !advanceDate || advanceDate > due || other && advanceDate > other || new Big(advance).gte(total))
      throw new TypeError("FORECAST_DEPOSIT");
  }
  return {
    purchase: amount(purchase), savings: amount(savings),
    purchaseDate: date(purchaseDate), alternativeDate: date(alternativeDate), purchaseKind, deposit: amount(deposit), depositDate: date(depositDate),
    groceriesRemaining: groceriesRemaining === "0" || groceriesRemaining === "0.00" ? "0.00" : amount(groceriesRemaining),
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

export function withGroceryRemainder(context: MonthChoiceContext, amount: string | undefined) {
  if (amount === undefined) return context;
  const { inputs } = context;
  const prediction = deriveChoiceScenario(context).economicPlan?.narrative.prediction;
  const groceries = prediction?.essential.find(category => category.key === "groceries");
  if (!groceries || context.effective?.ownership.categoryKeys.includes("groceries"))
    throw new TypeError("FORECAST_GROCERIES_UNAVAILABLE");
  const decision = parseMonthDecisionSettings(inputs.decision);
  return { ...context, inputs: { ...inputs, decision: { ...decision,
    assumptions: { ...decision.assumptions, groceries: { mode: "CUSTOM" as const, amount, scope: "FUTURE" as const } } } } };
}

/** A new undated expense or reservation consumes budget room immediately. */
export const forecastAddition = (edits: ForecastEdits) => total(edits.purchase ?? "0.00", edits.savings ?? "0.00")!;
export const afterForecastAddition = (value: string | null, edits: ForecastEdits) => difference(value, forecastAddition(edits));
export function withUndatedForecastEdits(path: ForecastCashPath, edits: ForecastEdits, date = edits.purchaseDate): ForecastCashPath {
  const missing = edits.purchase && !date || edits.savings || edits.reductions?.length || edits.groceriesRemaining !== undefined
    ? [...path.missing, "Des ajustements restent à dater"] : path.missing;
  if (!edits.purchase || !date || path.opening === null) return { ...path, missing };
  let previous = path.opening;
  const movements = path.points.map(point => {
    const movement = { date: point.date, amount: new Big(point.amount).minus(previous).toFixed(2), label: point.label };
    previous = point.amount;
    return movement;
  });
  if (edits.deposit && edits.depositDate) movements.push({ date: edits.depositDate, amount: new Big(edits.deposit).neg().toFixed(2), label: "Acompte à l’essai" });
  return forecastCashPath(path.opening, [...movements, { date, amount: new Big(edits.purchase).minus(edits.deposit ?? 0).neg().toFixed(2),
    label: edits.purchaseKind === "repair" ? "Réparation à l’essai" : "Achat à l’essai" }], missing, path.estimatedDates);
}
