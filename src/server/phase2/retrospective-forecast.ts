import "server-only";

import type { MonthForecastSnapshot } from "./month-forecast-snapshot";
import type { StoredMonthInputs } from "./month-inputs";
import type { PlannedExpense } from "./planned-expenses";
import { buildMonthReference } from "./month-reference";
import { deriveMonthScenario } from "./month-scenario";

export function retrospectiveForecast(forecast: MonthForecastSnapshot, stored: StoredMonthInputs, intentions: readonly PlannedExpense[],
  cutoff: string, trainThroughCutoff: boolean) {
  const expenses = intentions.filter(expense => expense.status === "PLANNED" || expense.updatedAt.slice(0, 10) <= cutoff);
  const openingBalance = stored.inputs.openingBalance && stored.inputs.openingBalance.asOfDate <= cutoff ? stored.inputs.openingBalance : null;
  const history = forecast.predictionEvidence?.history;
  if (trainThroughCutoff && history) {
    const referencePlan = buildMonthReference(history, forecast.meta.targetMonth, [], { allowPartial: true });
    forecast = { ...forecast, referencePlan: { ...referencePlan, estimatedDays: forecast.referencePlan?.estimatedDays ?? {} } };
  }
  const snapshot = { ...forecast, forecastMemory: [] };
  const inputs = { ...stored.inputs, openingBalance };
  const evaluate = (rows: readonly PlannedExpense[] = expenses) => deriveMonthScenario(snapshot, inputs, null, cutoff, rows);
  return { forecast, expenses, evaluate };
}
