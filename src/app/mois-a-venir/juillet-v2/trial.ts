"use server";

import { withProductAuthentication } from "@/app/product-query";
import { getBootstrapSession } from "@/server/bootstrap/context";
import { JULY_COMPOSER_MONTH, JULY_PILOT_DATE } from "@/domain/phase2/planner/realized-month-entry";
import { nextForecastMonth, type ForecastTrialResult } from "@/domain/phase2/forecast-trial";
import { canMoveForecastExpense, monthCashPath, readForecastMoves } from "@/server/phase2/forecast-move";
import { createCanonicalReadClient } from "@/server/canonical/client";
import { readMonthPredictionEvidence } from "@/server/phase2/month-prediction-evidence";
import { readPlanningMonthForecast } from "@/server/phase2/month-planning-read";
import { readMonthInputs } from "@/server/phase2/month-inputs";
import { readPlannedExpenses } from "@/server/phase2/planned-expenses";
import { retrospectiveForecast } from "@/server/phase2/retrospective-forecast";
import { plannedLineGross } from "@/domain/phase2/planned-money";
import { difference, forecastBudgetReading, presentBudgetJourney, total } from "@/server/phase2/forecast-budget-presentation";
import { julyBudgetWindow, julyForecastCash, presentJulyBudgetJourney } from "@/server/phase2/planner/july-budget";
import { readJulyPlanning } from "@/server/phase2/planner/read-july-planning";
import { afterForecastAddition, applyForecastReductions, forecastAddition, readForecastEdits, withUndatedForecastEdits } from "@/server/phase2/forecast-adjustments";
import { deriveMonthScenario } from "@/server/phase2/month-scenario";

export async function previewJulyMoves(raw: unknown, rawEdits?: unknown): Promise<ForecastTrialResult> {
  const { context, session } = await withProductAuthentication(getBootstrapSession);
  if (!context.household) return { ok: false, message: "Le foyer n’est plus accessible." };
  try {
    const moves = Array.isArray(raw) && raw.length === 0 ? [] : readForecastMoves(raw, JULY_COMPOSER_MONTH, "2026-07-16");
    const edits = readForecastEdits(rawEdits, JULY_COMPOSER_MONTH, "2026-07-16");
    if (edits.groceriesRemaining !== undefined) throw new TypeError("FORECAST_GROCERIES_UNAVAILABLE");
    const { baseline, budget, pilot } = await readJulyPlanning(context, session.supabase, moves, edits.reductions, "estimate");
    const window = julyBudgetWindow(budget);
    return { ok: true, before: baseline.final.central, after: afterForecastAddition(budget.final.central, edits),
      budgetAfter: forecastBudgetReading(presentJulyBudgetJourney(budget).amounts, edits),
      cashBefore: julyForecastCash(baseline, pilot.cashAtCutoff), cashAfter: withUndatedForecastEdits(julyForecastCash(budget, pilot.cashAtCutoff), edits),
      alternativeCash: edits.alternativeDate ? { date: edits.alternativeDate,
        path: withUndatedForecastEdits(julyForecastCash(budget, pilot.cashAtCutoff), edits, edits.alternativeDate) } : undefined,
      rangeAfter: [afterForecastAddition(budget.final.low, edits)!, afterForecastAddition(budget.final.high, edits)!],
      remainingAfter: { ...window, expenses: total(window.expenses, forecastAddition(edits))!, difference: difference(window.difference, forecastAddition(edits))! },
      next: moves.some(move => move.date > "2026-07-31") ? {
        month: nextForecastMonth(JULY_COMPOSER_MONTH), moved: budget.movedToNext, before: null, after: null,
      } : null };
  } catch (error) {
    if (!(error instanceof TypeError)) throw error;
    return { ok: false, message: "Cet ajustement dépasse le reste estimé, ou une carte a changé. Vérifie les montants et les dates." };
  }
}

export async function previewNovemberReplayMoves(raw: unknown, rawEdits?: unknown): Promise<ForecastTrialResult> {
  const { context, session } = await withProductAuthentication(getBootstrapSession);
  const household = context.household;
  if (!household) return { ok: false, message: "Le foyer n’est plus accessible." };
  const month = "2026-11";
  const { householdId, timezone } = household;
  const client = createCanonicalReadClient();
  const cutoff = JULY_PILOT_DATE;
  async function readAtCutoff(targetMonth: string) {
    const evidence = readMonthPredictionEvidence(client, householdId, targetMonth, true,
      { asOfDate: cutoff, timezone });
    const [forecast, stored, expenses] = await Promise.all([
      readPlanningMonthForecast(client, householdId, targetMonth, evidence),
      readMonthInputs(session.supabase, householdId, targetMonth, { through: cutoff }),
      readPlannedExpenses(session.supabase, householdId, targetMonth),
    ]);
    return retrospectiveForecast(forecast, stored, expenses, cutoff, true);
  }
  try {
    const moves = Array.isArray(raw) && raw.length === 0 ? [] : readForecastMoves(raw, month, cutoff);
    const edits = readForecastEdits(rawEdits, month, cutoff);
    if (edits.groceriesRemaining !== undefined) throw new TypeError("FORECAST_GROCERIES_UNAVAILABLE");
    const baseline = await readAtCutoff(month);
    const before = baseline.evaluate();
    const matched = new Set(before.observationMatches.map(item => item.plannedExpenseId));
    const adjusted = moves.map(move => {
      const expense = baseline.expenses.find(item => item.id === move.id);
      if (!expense || !canMoveForecastExpense(expense, cutoff, matched.has(move.id))) throw new TypeError("FORECAST_MOVE_NOT_AVAILABLE");
      return { ...expense, targetMonth: move.date.slice(0, 7), plannedDate: move.date };
    });
    const receivingMonth = nextForecastMonth(month);
    const ids = new Set(moves.map(move => move.id));
    const expenses = [...baseline.expenses.filter(expense => !ids.has(expense.id)), ...adjusted.filter(expense => expense.targetMonth === month)];
    const choice = { forecast: baseline.forecast, inputs: before.inputs, expenses, asOf: cutoff };
    const after = edits.reductions?.length
      ? deriveMonthScenario(choice.forecast, applyForecastReductions(choice, edits.reductions), null, cutoff, expenses)
      : baseline.evaluate(expenses);
    const shifted = adjusted.filter(expense => expense.targetMonth === receivingMonth);
    let next: Extract<ForecastTrialResult, { ok: true }>["next"] = null;
    if (shifted.length) {
      const moved = total(...shifted.flatMap(expense => expense.costItems.map(plannedLineGross)))!;
      next = { month: receivingMonth, moved, before: null, after: null };
      try {
        const receiving = await readAtCutoff(receivingMonth);
        next = { ...next, before: receiving.evaluate().economicPlan?.narrative.final.central ?? null,
          after: receiving.evaluate([...receiving.expenses, ...shifted]).economicPlan?.narrative.final.central ?? null };
      } catch (error) {
        if (!(error instanceof Error && error.message === "FORECAST_TARGET_MONTH_NOT_FUTURE")) throw error;
      }
    }
    const final = after.economicPlan?.narrative.final;
    return { ok: true, before: before.economicPlan?.narrative.final.central ?? null, after: afterForecastAddition(final?.central ?? null, edits),
      budgetAfter: forecastBudgetReading(presentBudgetJourney(after, baseline.forecast.referencePlan).amounts, edits),
      rangeAfter: final ? [afterForecastAddition(final.highConsumption, edits)!, afterForecastAddition(final.lowConsumption, edits)!] : undefined,
      cashBefore: monthCashPath(before), cashAfter: withUndatedForecastEdits(monthCashPath(after), edits),
      alternativeCash: edits.alternativeDate ? { date: edits.alternativeDate,
        path: withUndatedForecastEdits(monthCashPath(after), edits, edits.alternativeDate) } : undefined,
      next };
  } catch (error) {
    if (!(error instanceof TypeError)) throw error;
    return { ok: false, message: "Cette dépense ne peut plus être déplacée dans la projection au 15 juillet." };
  }
}
