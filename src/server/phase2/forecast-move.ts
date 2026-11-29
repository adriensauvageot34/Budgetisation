import "server-only";
import { getPlannedExpenseDateRange } from "@/domain/phase2/planned-dates";
import { isForecastDate, nextForecastMonth, type ForecastMove } from "@/domain/phase2/forecast-trial";
import type { PlannedExpense } from "./planned-expenses";
import type { MonthScenario } from "./month-scenario";
import { forecastCashPath } from "./forecast-cash-path";

export function readForecastMoves(value: unknown, month: string, cutoff: string): ForecastMove[] {
  if (!Array.isArray(value) || !value.length || value.length > 12) throw new TypeError("FORECAST_MOVES_INVALID");
  const ids = new Set<string>();
  const next = nextForecastMonth(month);
  return value.map(move => {
    if (!move || typeof move.id !== "string" || !move.id.length || move.id.length > 160 || ids.has(move.id)
      || !isForecastDate(move.date) || move.date < cutoff || ![month, next].includes(move.date.slice(0, 7)))
      throw new TypeError("FORECAST_MOVES_INVALID");
    ids.add(move.id);
    return { id: move.id, date: move.date };
  });
}

/** Only open intentions with a single date qualify for the simple report. */
export function canMoveForecastExpense(expense: Pick<PlannedExpense, "status" | "plannedDate" | "context" | "familyKey">,
  cutoff: string, reconciled: boolean) {
  if (reconciled || expense.status !== "PLANNED" || expense.plannedDate && expense.plannedDate < cutoff) return false;
  const timing = getPlannedExpenseDateRange(expense);
  return !timing.isRange && !timing.hasReturn && !expense.context.route && !expense.context.project?.unpricedComponents?.length;
}

export function monthCashPath(scenario: MonthScenario) {
  return scenario.economicPlan?.datedCash ?? forecastCashPath(scenario.planningReference.balance.amount, [],
    ["Dates et flux bancaires à confirmer"]);
}
