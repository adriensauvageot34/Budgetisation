import type { MonthGoalReport } from "./month-goal-tracking";

export type ForecastMove = { id: string; date: string };
export type ForecastReduction = { key: string; amount: string; keep?: string };
export type ForecastEdits = { reductions?: readonly ForecastReduction[]; groceriesRemaining?: string; purchase?: string; purchaseDate?: string;
  alternativeDate?: string; purchaseKind?: "repair"; deposit?: string; depositDate?: string; savings?: string };
export const hasForecastEdits = (value: ForecastEdits) => Boolean(value.reductions?.length || value.groceriesRemaining !== undefined || value.purchase || value.savings);
export type ForecastCashPoint = { date: string; amount: string; label: string; inflow: boolean };
export type ForecastCashPath = {
  opening: string | null;
  lowest: ForecastCashPoint | null;
  firstShortfall: ForecastCashPoint | null;
  points: readonly ForecastCashPoint[];
  missing: readonly string[];
  estimatedDates: boolean;
};
export type ForecastBudgetWindow = { income: string; expenses: string; difference: string };
export type ForecastBudgetRange = readonly [expensive: string, quiet: string];
export type ForecastBudgetStep = { id: string; amount: string | null; remaining: string | null; remainingRange?: readonly [string, string] };
export type ForecastTrialResult =
  | { ok: true; before: string | null; after: string | null;
    cashBefore: ForecastCashPath; cashAfter: ForecastCashPath;
    alternativeCash?: { date: string; path: ForecastCashPath };
    rangeAfter?: ForecastBudgetRange;
    remainingAfter?: ForecastBudgetWindow;
    budgetAfter?: readonly ForecastBudgetStep[];
    goals?: MonthGoalReport;
    next: { month: string; moved: string; before: string | null; after: string | null; goalGap?: string | null } | null }
  | { ok: false; message: string };
export const isForecastDate = (value: unknown): value is string => typeof value === "string"
  && /^\d{4}-\d{2}-\d{2}$/u.test(value) && Number.isFinite(Date.parse(value))
  && new Date(value).toISOString().slice(0, 10) === value;

export function nextForecastMonth(month: string) {
  const [year, number] = month.split("-").map(Number);
  return new Date(Date.UTC(year!, number!, 1)).toISOString().slice(0, 7);
}
