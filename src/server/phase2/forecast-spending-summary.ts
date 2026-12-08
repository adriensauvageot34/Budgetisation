import "server-only";
import Big from "big.js";
import type { MonthScenario } from "./month-scenario";
import type { MonthForecastSnapshot } from "./month-forecast-snapshot";
import type { ForecastRange } from "./month-forecast";
import type { PlannedExpenseScenarioEntry } from "./planned-expenses";
import { forecastRemainingMonth, type MonthPredictionEvidence } from "./remaining-month-forecast";
import { total } from "./forecast-budget-presentation";

export function bankExpenseTotal(evidence: MonthPredictionEvidence | undefined, month: string, cutoff: string) {
  const operations = evidence?.bankObservations?.filter(row => row.date.startsWith(month) && row.date <= cutoff
    && (row.sourceSystem === undefined || row.sourceSystem === "Banque"));
  if (!operations?.length) return month > cutoff.slice(0, 7) ? "0.00" : null;
  return total(...operations.filter(row => row.direction === "OUT").map(row => new Big(row.amount).abs().toFixed(2)));
}

export function estimatedMonthSpending(scenario: MonthScenario, forecast: Pick<MonthForecastSnapshot, "referencePlan" | "predictionEvidence" | "calibration">,
  cards: readonly PlannedExpenseScenarioEntry[], cutoff: string): ForecastRange {
  const plan = scenario.economicPlan;
  if (plan) return {
    low: total(plan.certainOutflows.total, plan.necessaryVariables.total.low, plan.flexibleVariables.total.low, plan.plannedExpenses.netImpact.low),
    central: total(plan.certainOutflows.total, plan.necessaryVariables.total.central, plan.flexibleVariables.total.central, plan.plannedExpenses.netImpact.central),
    high: total(plan.certainOutflows.total, plan.necessaryVariables.total.high, plan.flexibleVariables.total.high, plan.plannedExpenses.netImpact.high),
  };
  const { referencePlan, predictionEvidence } = forecast;
  if (!scenario.spendingPrediction && (!referencePlan || !predictionEvidence))
    return cards.length ? { low: null, central: null, high: null } : scenario.economicCost;
  const prediction = scenario.spendingPrediction ?? forecastRemainingMonth(referencePlan!, predictionEvidence!, cutoff, cards, scenario.inputs.decision?.assumptions, forecast.calibration);
  const fixed = scenario.planningReference.certainOutflows.total;
  return {
    low: total(fixed, prediction.joint.low.essential, prediction.joint.low.optional, prediction.joint.low.impact),
    central: total(fixed, prediction.essentialProvision.central, prediction.optionalProvision.central, prediction.projectImpact.central),
    high: total(fixed, prediction.joint.high.essential, prediction.joint.high.optional, prediction.joint.high.impact),
  };
}
