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
import { julyRemainingForecast, readJulyBudget, withJulySavings, type JulyBudgetBasis } from "./july-budget";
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
import { projectMonthlyBenefitWallets } from "../benefit-wallet-funding";
import { addCalendarDays, makeAsOfContext } from "../forecast-opportunities";
import { buildMonthReference } from "../month-reference";
import { readMonthInputs } from "../month-inputs";
import { readPlannedExpenses, type PlannedExpenseScenarioEntry } from "../planned-expenses";
import { reconcilePlannedObservations } from "../planned-observation-reconciliation";
import { matchesForecastCategory } from "../remaining-month-forecast";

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
  moves: readonly ForecastMove[] = [], reductions: readonly ForecastReduction[] = [], requestedBasis: JulyBudgetBasis = "realized",
  includeMealWallets = false) {
  if (!context.household) throw new TypeError("COMPOSER_JULY_HOUSEHOLD_MISSING");
  const { householdId, timezone } = context.household;
  const complete = context.periods.some(period => period.month === JULY_COMPOSER_MONTH + "-01" && period.financeStatus === "complete");
  const basis = complete ? requestedBasis : "estimate";
  const useSavedDraft = basis === "estimate" && plannerComposerEnabled() && composerDraftAutosaveEnabledFor(context.user.id);
  const canonical = createCanonicalReadClient();
  const cache = createMonthSourceCache(supabase, context, JULY_COMPOSER_MONTH);
  let evidenceRead: ReturnType<typeof readMonthPredictionEvidence> | undefined;
  const readEvidence = () => evidenceRead ??= readMonthPredictionEvidence(canonical, householdId, JULY_COMPOSER_MONTH, true,
    { asOfDate: JULY_PILOT_DATE, timezone, cache });
  let draftRead: ReturnType<typeof savedJulyComposer> | undefined;
  const readDraft = () => useSavedDraft ? draftRead ??= savedJulyComposer() : null;

  const readMealWallets = async () => {
    const [evidence, stored, intentions, draft] = await Promise.all([readEvidence(),
      readMonthInputs(supabase, householdId, JULY_COMPOSER_MONTH),
      readPlannedExpenses(supabase, householdId, JULY_COMPOSER_MONTH), readDraft()]);
    const entries: readonly PlannedExpenseScenarioEntry[] = [
      ...intentions.filter(expense => expense.updatedAt.slice(0, 10) <= JULY_PILOT_DATE),
      ...(draft?.preview.compiled.financialAdapterInput.plannedExpenseEntries ?? []),
    ];
    const uniqueEntries = [...new Map(entries.map(expense => [expense.id, expense])).values()];
    const active = reconcilePlannedObservations(uniqueEntries, evidence.currentEconomicEntries.filter(row => row.date <= JULY_PILOT_DATE),
      matchesForecastCategory, evidence.personNamesById ?? {}).unmatchedExpenses;
    const reference = buildMonthReference(evidence.history, JULY_COMPOSER_MONTH, [], { allowPartial: true });
    const prediction = julyRemainingForecast(reference, evidence, uniqueEntries);
    const asOf = makeAsOfContext(JULY_COMPOSER_MONTH, JULY_PILOT_DATE, timezone);
    const next = addCalendarDays(JULY_PILOT_DATE, 1);
    const wallets = projectMonthlyBenefitWallets({ wallets: stored.inputs.benefitWallets!,
      resourceOverrides: stored.inputs.resourceOverrides, evidence: evidence.benefitWalletEvidence,
      context: { ...asOf, monthStart: next }, personNamesById: evidence.personNamesById ?? {}, expenses: active,
      observedEntries: evidence.currentEconomicEntries,
      categories: [...prediction.essential, ...prediction.optional] }).wallets;
    return { wallets, personNames: evidence.personNamesById ?? {} };
  };

  const read = async () => {
    const [source, evidence, draft] = await Promise.all([
      readJulyRealizedBoard(context, cache),
      readEvidence(), readDraft(),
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
  const [result, { entries }, mealWallets] = await Promise.all([
    planning, readSavingsMonthActivity(supabase, householdId, JULY_COMPOSER_MONTH, JULY_PILOT_DATE),
    includeMealWallets ? readMealWallets() : null,
  ]);
  const savings = total(...projectSavingsReservations(entries).map(entry => entry.amount))!;
  return { ...result, mealWallets, savingsEntries: entries, baseline: withJulySavings(result.baseline, savings), budget: withJulySavings(result.budget, savings) };
}
