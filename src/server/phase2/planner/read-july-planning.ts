import "server-only";
import type { ForecastMove, ForecastReduction } from "@/domain/phase2/forecast-trial";
import type { SupabaseClient } from "@supabase/supabase-js";
import { plannerDigest } from "@/domain/phase2/planner/json";
import { JULY_COMPOSER_MONTH, JULY_PILOT_DATE } from "@/domain/phase2/planner/realized-month-entry";
import { createCanonicalReadClient } from "@/server/canonical/client";
import { resolveRealBankBalance } from "../bank-cash-projection";
import { readMonthPredictionEvidence } from "../month-prediction-evidence";
import { createMonthSourceCache } from "../month-source-cache";
import { composerDraftAutosaveEnabledFor } from "./composer-draft-cutover";
import { readActiveComposerDraft } from "./composer-draft-service";
import { plannerComposerEnabled } from "./cutover";
import { readJulyBudget, withJulySavings, type JulyBudgetBasis } from "./july-budget";
import { julyPilotForecast, projectJulyPilot } from "./july-pilot";
import { readJulyRealizedBoard } from "./read-composer-realized-board";
import { readMonthComposer } from "./read-model";
import type { RealizedBootstrap } from "./realized-month";
import { authorizedPlanner } from "./runtime";
import { readSavingsMonthActivity, projectSavingsReservations } from "../savings-goals";
import { total } from "../forecast-budget-presentation";
import { bankExpenseTotal } from "../forecast-spending-summary";
import { forecastPlanContexts } from "../forecast-plan-contexts";
import { trackRealizedCards } from "../card-tracking";

function validRevision(value: unknown): value is string {
  return typeof value === "string" && /^[a-f0-9]{64}$/u.test(value);
}

async function savedJulyComposer() {
  const planner = await authorizedPlanner();
  const draft = await readActiveComposerDraft(planner, JULY_COMPOSER_MONTH);
  if (!draft) return null;
  const { deps, householdId } = planner;
  return readMonthComposer({ ...deps, readWorld: deps.readComposerWorld ?? deps.readWorld },
    householdId, JULY_COMPOSER_MONTH, draft.semanticState);
}

export async function readJulyPlanning(context: RealizedBootstrap, supabase: SupabaseClient,
  moves: readonly ForecastMove[] = [], reductions: readonly ForecastReduction[] = [], requestedBasis: JulyBudgetBasis = "realized") {
  if (!context.household) throw new TypeError("COMPOSER_JULY_HOUSEHOLD_MISSING");
  const { householdId, timezone } = context.household;
  const complete = context.periods.some(period => period.month === JULY_COMPOSER_MONTH + "-01" && period.financeStatus === "complete");
  const basis = complete ? requestedBasis : "estimate";
  const useSavedDraft = basis === "estimate" && plannerComposerEnabled() && composerDraftAutosaveEnabledFor(context.user.id);
  const canonical = createCanonicalReadClient();
  const cache = createMonthSourceCache(supabase, context, JULY_COMPOSER_MONTH);

  const read = async () => {
    const [source, evidence, draft] = await Promise.all([
      readJulyRealizedBoard(context, cache),
      readMonthPredictionEvidence(canonical, householdId, JULY_COMPOSER_MONTH, true,
        { asOfDate: JULY_PILOT_DATE, timezone, cache }),
      useSavedDraft ? savedJulyComposer() : null,
    ]);
    const board = projectJulyPilot(source);
    const balance = resolveRealBankBalance({
      observation: evidence.manualBankBalanceObservation ?? null, today: JULY_PILOT_DATE,
      bank: evidence.bankObservations ?? [], intervals: evidence.bankCoverageIntervals,
    });
    const baseline = readJulyBudget(source, board, evidence, draft, [], [], basis);
    const plannedByRoot = Map.groupBy(baseline.planned, expense => expense.owner);
    const roots = draft ? forecastPlanContexts(draft.preview, draft.semanticState).map(root => {
      const lines = plannedByRoot.get(root.id);
      if (!lines?.length) return root;
      const date = lines.flatMap(line => line.date ?? []).sort()[0] ?? root.date;
      return { ...root, date, endDate: root.endDate && (!date || root.endDate >= date) ? root.endDate : date,
        amount: total(...lines.map(line => line.amount)) };
    }) : [];
    return { board, budget: moves.length || reductions.length ? readJulyBudget(source, board, evidence, draft, moves, reductions, basis) : baseline,
      baseline, pilot: julyPilotForecast(board, balance?.amount ?? null),
      bankSpending: bankExpenseTotal(evidence, JULY_COMPOSER_MONTH, JULY_PILOT_DATE),
      trackedCards: trackRealizedCards(board, JULY_PILOT_DATE, roots, !!draft) };
  };
  const planning = moves.length || reductions.length ? read() : cache.read(`july-planning:v7:${JULY_PILOT_DATE}:${basis}`, read, async () => {
    const [evidence, saved] = await Promise.all([
      canonical.rpc("composer_july_planning_revision_v1", { p_household: householdId }),
      useSavedDraft ? supabase.rpc("composer_july_saved_revision_v1", { p_household: householdId }) : null,
    ]);
    if (evidence.error || !validRevision(evidence.data) || saved && (saved.error || !validRevision(saved.data))) return null;
    // Some vehicle and place options in the existing Composer model roll over at midnight UTC.
    return plannerDigest({ evidence: evidence.data, saved: saved?.data ?? null,
      optionsDay: useSavedDraft ? new Date().toISOString().slice(0, 10) : null });
  });
  const [result, { entries }] = await Promise.all([
    planning, readSavingsMonthActivity(supabase, householdId, JULY_COMPOSER_MONTH, JULY_PILOT_DATE),
  ]);
  const savings = total(...projectSavingsReservations(entries).map(entry => entry.amount))!;
  return { ...result, savingsEntries: entries, baseline: withJulySavings(result.baseline, savings), budget: withJulySavings(result.budget, savings) };
}
