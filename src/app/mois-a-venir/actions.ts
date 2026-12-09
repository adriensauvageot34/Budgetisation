"use server";
import { assertLegacyMonthInputsWrite } from "@/server/phase2/planner/cutover";

import { nextForecastMonth, type ForecastTrialResult } from "@/domain/phase2/forecast-trial";
import { canMoveForecastExpense, monthCashPath, readForecastMoves } from "@/server/phase2/forecast-move";
import { plannedLineGross } from "@/domain/phase2/planned-money";
import { forecastBudgetReading, presentBudgetJourney, total } from "@/server/phase2/forecast-budget-presentation";
import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getAuthenticatedBootstrapClient } from "@/server/bootstrap/auth";
import { getCurrentHousehold } from "@/server/bootstrap/queries";
import { createCanonicalReadClient } from "@/server/canonical/client";
import { readPlanningMonthForecast } from "@/server/phase2/month-planning-read";
import { readMonthInputs, saveMonthInputs } from "@/server/phase2/month-inputs";
import { monthInputsSchema, type MonthInputs } from "@/server/phase2/month-scenario";
import { readPlannedExpenses } from "@/server/phase2/planned-expenses";

import { planningDate } from "@/server/phase2/planning-date";
import { parseMonthDecisionSettings } from "@/domain/phase2/month-decision-contract";
import { deriveChoiceScenario, simulateMonthChoice, monthChoiceDigest } from "@/server/phase2/month-choices";
import { monthlyEffectiveSimulation } from "@/server/phase2/planner/monthly-simulation-runtime";
import { effectiveChoiceContext } from "@/server/phase2/planner/effective-simulation";
import { afterForecastAddition, applyForecastReductions, readForecastEdits, withGroceryRemainder, withUndatedForecastEdits } from "@/server/phase2/forecast-adjustments";
import { projectPlannedExpenseCards } from "./planned-expenses-projection";
import { projectMonthControlWorkbench } from "@/server/phase2/month-control-center";
import type { MonthChoice } from "@/domain/phase2/month-choice-contract";
import { makeForecastCheckpoint, insertForecastCheckpoint } from "@/server/phase2/forecast-memory";
import { projectMonthDecision } from "@/server/phase2/month-decision-projection";
import { parseBenefitProvider, benefitResourceKey, type BenefitProvider, type MonthlyBenefitWalletInputs } from "@/domain/phase2/benefit-wallets";
import { parseSavingsMetadata } from "@/domain/phase2/savings-allocations";
import { makeMonthChoiceUndo, restoreMonthChoiceUndo } from "@/server/phase2/month-choice-undo";
import { planGoalFacts, projectGoalTrialFromScenario } from "@/server/phase2/month-goals";

const field = (form: FormData, key: string): string => String(form.get(key) ?? "").trim();
const optionalMoney = (form: FormData, key: string): string | null => field(form, key) || null;

async function mutateMonthInputs(form: FormData, controlCenter = false): Promise<void> {
  const targetMonth = field(form, "targetMonth");
  if (!/^\d{4}-(0[1-9]|1[0-2])$/u.test(targetMonth)) throw new TypeError("MONTH_INPUT_TARGET_INVALID");
  const { supabase, user } = await getAuthenticatedBootstrapClient();
  const household = await getCurrentHousehold(supabase);
  if (!household) throw new TypeError("MONTH_INPUT_HOUSEHOLD_MISSING");
  if (controlCenter && targetMonth < planningDate(household.timezone).slice(0, 7)) throw new TypeError("MONTH_DECISION_PAST_READ_ONLY");
  const directForecast = await readPlanningMonthForecast(createCanonicalReadClient(), household.householdId, targetMonth);
  const stored = await readMonthInputs(supabase, household.householdId, targetMonth);
  const expenses=await readPlannedExpenses(supabase,household.householdId,targetMonth);
  const effective=await monthlyEffectiveSimulation(supabase,household.householdId,targetMonth,
    {forecast:directForecast,monthInputs:stored.inputs,externalIntents:expenses,asOfDate:planningDate(household.timezone)});
  const forecast=effective.forecast,current:MonthInputs=monthInputsSchema.parse(effective.inputs);
  const intent = field(form, "intent");
  if (current.decision?.allocation && ["save-month-goal", "clear-month-goal", "save-category-target", "clear-category-target", "save-reserve"].includes(intent))
    throw new TypeError("MONTH_ALLOCATION_MANAGED");
  if (["update-declared-savings", "remove-declared-outflow"].includes(intent)) {
    const saving = current.declaredOutflows.find(item => item.id === field(form, "outflowId"));
    if (!saving || saving.adjustability === "PROTECTED") throw new TypeError("MONTH_CHOICE_SAVINGS_PROTECTED_OR_UNKNOWN");
  }
  const walletInputs = current.benefitWallets!;
  const withLoading = (provider: BenefitProvider, amount: string | null, date: string | null): MonthInputs => {
    const key = benefitResourceKey(provider), declaredResources = { ...current.declaredResources }, resourceOverrides = { ...current.resourceOverrides };
    if (amount === null) delete declaredResources[key]; else declaredResources[key] = amount;
    delete resourceOverrides[key];
    return { ...current, declaredResources, resourceOverrides, benefitWallets: { ...walletInputs, [provider]: {
      ...walletInputs[provider], expectedLoading: amount === null ? null : { amount, expectedDate: date } } } };
  };
  const legacySwile = (): MonthlyBenefitWalletInputs => {
    const amount = optionalMoney(form, "benefitBalance"), date = field(form, "benefitDate");
    const observations = walletInputs.SWILE.balanceObservations;
    const row = amount === null ? null : { id: observations.find(row => row.asOfDate === date)?.id ?? randomUUID(), amount, asOfDate: date,
      provenance: "USER_DECLARED" as const, ...(date < `${targetMonth}-01` ? { isOpeningObservation: true } : {}) };
    const loading = optionalMoney(form, "benefitLoading");
    return { ...walletInputs, SWILE: { ...walletInputs.SWILE,
      balanceObservations: row ? [...observations.filter(old => old.asOfDate !== date), row] : observations,
      expectedLoading: loading === null ? walletInputs.SWILE.expectedLoading : { amount: loading, expectedDate: field(form, "loadingDate") || null } } };
  };
  let next: MonthInputs;
  if (["save-month-assumption", "clear-month-assumption", "save-month-goal", "clear-month-goal", "save-category-target", "clear-category-target"].includes(intent)) {
    if (targetMonth < planningDate(household.timezone).slice(0, 7)) throw new TypeError("MONTH_DECISION_PAST_READ_ONLY");
    const decision = parseMonthDecisionSettings(current.decision);
    const assumptions = { ...decision.assumptions };
    const categoryTargets = { ...decision.categoryTargets };
    const key = field(form, "categoryKey") as keyof typeof assumptions;
    if (intent === "clear-month-assumption") delete assumptions[key];
    if (intent === "clear-category-target") delete categoryTargets[key];
    if (intent === "save-category-target") categoryTargets[key] = field(form, "categoryTarget");
    if (intent === "save-month-assumption") assumptions[key] = field(form, "assumptionMode") === "CUSTOM"
      ? { mode: "CUSTOM", amount: field(form, "assumptionAmount"), ...(field(form, "assumptionScope") === "FUTURE" ? { scope: "FUTURE" as const } : {}) }
      : { mode: field(form, "assumptionMode") as "LOWER" | "HIGHER" };
    next = { ...current, decision: parseMonthDecisionSettings({ ...decision, assumptions, categoryTargets,
      goal: intent === "clear-month-goal" ? null : intent === "save-month-goal" ? field(form, "monthGoal") : decision.goal }) };
  } else if (intent === "settings") {
    const openingAmount = optionalMoney(form, "openingAmount");
    next = { ...current, safetyReserve: field(form, "safetyReserve"),
      openingBalance: openingAmount === null ? null : { amount: openingAmount, asOfDate: field(form, "openingDate") },
      benefitWallets: legacySwile(),
    };
  } else if (intent === "save-reserve") {
    // Compatibility for an already-open old form: an explicit reserve is now a
    // personal goal, never a deduction from projected spending or cash.
    next = { ...current, decision: parseMonthDecisionSettings({ ...parseMonthDecisionSettings(current.decision), goal: field(form, "safetyReserve") }) };
  } else if (intent === "save-bank-balance") {
    const amount = optionalMoney(form, "openingAmount");
    next = { ...current, openingBalance: amount === null ? null : { amount, asOfDate: field(form, "openingDate") } };
  } else if (intent === "save-benefit") {
    next = { ...current, benefitWallets: legacySwile() };
  } else if (intent === "add-wallet-balance-observation" || intent === "remove-wallet-balance-observation") {
    const provider = parseBenefitProvider(field(form, "provider")), wallet = walletInputs[provider];
    let observations = wallet.balanceObservations;
    if (intent === "remove-wallet-balance-observation") observations = observations.filter(row => row.id !== field(form, "observationId"));
    else {
      const date = field(form, "walletBalanceDate");
      if (date > planningDate(household.timezone)) throw new TypeError("BENEFIT_OBSERVATION_IN_FUTURE");
      const id = observations.find(row => row.asOfDate === date)?.id ?? randomUUID();
      observations = [...observations.filter(row => row.asOfDate !== date), { id, amount: field(form, "walletBalanceAmount"), asOfDate: date,
        provenance: "USER_DECLARED" as const, ...(field(form, "walletOpeningObservation") === "on" ? { isOpeningObservation: true } : {}) }];
    }
    next = { ...current, benefitWallets: { ...walletInputs, [provider]: { ...wallet, balanceObservations: observations } } };
  } else if (intent === "save-wallet-expected-loading" || intent === "clear-wallet-expected-loading") {
    const provider = parseBenefitProvider(field(form, "provider"));
    next = withLoading(provider, intent === "clear-wallet-expected-loading" ? null : field(form, "walletLoadingAmount"), field(form, "walletLoadingDate") || null);
  } else if (intent === "add-event" || intent === "remove-event") {
    throw new TypeError("LEGACY_PLANNED_EVENT_WRITE_DISABLED");
  } else if (intent === "confirm-obligation") {
    const key = field(form, "componentKey");
    next = { ...current, confirmedObligations: [...current.confirmedObligations.filter((part) => part.componentKey !== key),
      { componentKey: key, amount: field(form, "obligationAmount"), dueDate: field(form, "obligationDate") }],
      declinedConditionalObligations: current.declinedConditionalObligations.filter((item) => item !== key) };
  } else if (intent === "decline-conditional" || intent === "unknown-conditional") {
    const key = field(form, "componentKey");
    if (intent === "decline-conditional" && !forecast.components.some((part) => part.key === key
      && part.knowledgeState === "CONDITIONAL_UNKNOWN" && /Ornikar|Alma/iu.test(part.label)))
      throw new TypeError("CONDITIONAL_DECISION_TARGET_INVALID");
    next = { ...current, confirmedObligations: current.confirmedObligations.filter((part) => part.componentKey !== key),
      declinedConditionalObligations: intent === "decline-conditional"
        ? [...new Set([...current.declinedConditionalObligations, key])]
        : current.declinedConditionalObligations.filter((item) => item !== key) };
  } else if (intent === "exclude-fixed" || intent === "restore-fixed") {
    const key = field(form, "componentKey");
    if (intent === "exclude-fixed" && !forecast.components.some((part) => part.key === key
      && part.nature === "CONTRACTUAL_EXPECTED" && part.additiveGroup === "obligations" && part.central !== null))
      throw new TypeError("FIXED_EXCLUSION_TARGET_INVALID");
    next = { ...current, excludedFixedObligations: intent === "exclude-fixed"
      ? [...new Set([...current.excludedFixedObligations, key])]
      : current.excludedFixedObligations.filter((item) => item !== key) };
  } else if (intent === "declare-monthly-benefits") {
    next = { ...current, benefitWallets: {
      SWILE: { ...walletInputs.SWILE, expectedLoading: { amount: field(form, "swileResource"), expectedDate: walletInputs.SWILE.expectedLoading?.expectedDate ?? null } },
      EDENRED: { ...walletInputs.EDENRED, expectedLoading: { amount: field(form, "edenredResource"), expectedDate: walletInputs.EDENRED.expectedLoading?.expectedDate ?? null } },
    } };
  } else if (intent === "set-resource-override" || intent === "clear-resource-override") {
    const key = field(form, "resourceKey");
    const supported = forecast.income.components.some((part) => part.key === key && part.central !== null)
      || ((key === "benefit:swile" || key === "benefit:edenred") && current.declaredResources[key] !== undefined);
    if (!supported) throw new TypeError("RESOURCE_OVERRIDE_TARGET_INVALID");
    const resourceOverrides = { ...current.resourceOverrides };
    if (intent === "clear-resource-override") delete resourceOverrides[key];
    else resourceOverrides[key] = field(form, "resourceAmount");
    next = { ...current, resourceOverrides };
  } else if (intent === "declare-meal-resource") {
    const key = field(form, "resourceKey");
    if (key !== "benefit:swile" && key !== "benefit:edenred") throw new TypeError("DECLARED_RESOURCE_TARGET_INVALID");
    next = withLoading(key === "benefit:swile" ? "SWILE" : "EDENRED", field(form, "resourceAmount"), walletInputs[key === "benefit:swile" ? "SWILE" : "EDENRED"].expectedLoading?.expectedDate ?? null);
  } else if (intent === "set-fixed-amount-override" || intent === "clear-fixed-amount-override") {
    const key = field(form, "componentKey");
    const fixedAmountOverrides = { ...current.fixedAmountOverrides };
    if (intent === "clear-fixed-amount-override") delete fixedAmountOverrides[key];
    else {
      if (!forecast.components.some((part) => part.key === key && part.nature === "CONTRACTUAL_EXPECTED"
        && part.additiveGroup === "obligations" && part.central !== null)) throw new TypeError("FIXED_OVERRIDE_TARGET_INVALID");
      fixedAmountOverrides[key] = { amount: field(form, "obligationAmount"),
        dueDate: field(form, "obligationDate") || null, reason: "MONTH_EXCEPTION" };
    }
    next = { ...current, fixedAmountOverrides };
  } else if (intent === "set-month-fixed-state") {
    const key = field(form, "componentKey"), state = field(form, "fixedState");
    if (!["EXPECTED", "ABSENT", "DIFFERENT"].includes(state) || !forecast.components.some(part => part.key === key && part.nature === "CONTRACTUAL_EXPECTED" && part.additiveGroup === "obligations" && part.central !== null)) throw new TypeError("FIXED_OVERRIDE_TARGET_INVALID");
    const fixedAmountOverrides = { ...current.fixedAmountOverrides };
    if (state === "DIFFERENT") fixedAmountOverrides[key] = { amount: field(form, "obligationAmount"), dueDate: field(form, "obligationDate") || null, reason: "MONTH_EXCEPTION" };
    else delete fixedAmountOverrides[key];
    next = { ...current, fixedAmountOverrides, excludedFixedObligations: state === "ABSENT" ? [...new Set([...current.excludedFixedObligations, key])] : current.excludedFixedObligations.filter(item => item !== key) };
  } else if (intent === "update-declared-savings") {
    const id = field(form, "outflowId");
    if (!current.declaredOutflows.some(item => item.id === id && item.kind === "SAVINGS")) throw new TypeError("SAVINGS_TARGET_INVALID");
    const metadata = parseSavingsMetadata({ adjustability: field(form, "outflowAdjustability") });
    next = { ...current, declaredOutflows: current.declaredOutflows.map(item => item.id === id ? { ...item, label: field(form, "outflowLabel"), amount: field(form, "outflowAmount"), dueDate: field(form, "outflowDate") || null, adjustability: metadata.adjustability } : item) };
  } else if (intent === "add-declared-savings") {
    next = { ...current, declaredOutflows: [...current.declaredOutflows, {
      id: randomUUID(), label: field(form, "outflowLabel"), amount: field(form, "outflowAmount"),
      dueDate: field(form, "outflowDate") || null, kind: "SAVINGS" as const,
      ...parseSavingsMetadata({ adjustability: field(form, "outflowAdjustability") || undefined }),
    }] };
  } else if (intent === "remove-declared-outflow") {
    next = { ...current, declaredOutflows: current.declaredOutflows.filter((item) => item.id !== field(form, "outflowId")) };
  } else throw new TypeError("MONTH_INPUT_INTENT_INVALID");
  // Validate the derived scenario against the published authority before writing.
  try {
    const expectedDigest = field(form, "expectedDigest");
    if ((expectedDigest || effective.owner==="PLAN_V1") && expectedDigest !== monthChoiceDigest(effectiveChoiceContext(effective))) throw new TypeError("STALE_PREVIEW");
    effective.evaluate(next);
  } catch (error) {
    if (error instanceof TypeError) {
      if (controlCenter) throw error;
      redirect(`/mois-a-venir?month=${targetMonth}&inputError=1`);
    }
    throw error;
  }
  await assertLegacyMonthInputsWrite(supabase, household.householdId, targetMonth, current, next);
  await effective.assertCurrent();
  await saveMonthInputs(supabase, household.householdId, targetMonth, user.id, next,
    effective.owner === "PLAN_V1" || field(form, "expectedDigest") ? { updatedAt: stored.updatedAt } : undefined);
  revalidatePath("/mois-a-venir");
}

export async function updateMonthInputs(form: FormData): Promise<void> {
  await mutateMonthInputs(form);
}

/** Same monthly mutation owner; structured errors keep the modal's local context. */
export async function updateMonthControlInputs(form: FormData) {
  try { await mutateMonthInputs(form, true); return { ok: true as const, message: "Modification enregistrée pour ce mois." }; }
  catch (error) { return { ok: false as const, code: error instanceof TypeError ? error.message : "MONTH_WRITE_FAILED", message: error instanceof TypeError && error.message === "PLAN_V3_ACTIVE_READ_ONLY"
    ? "Ce contrôle est piloté dans Composer mon mois. Ouvrez le Composer pour le modifier."
    : error instanceof TypeError && /STALE_PREVIEW|MONTH_INPUT_STALE|PLANNED_EFFECTIVE_PLAN_STALE/u.test(error.message)
    ? "Le Plan ou le mois a changé. Actualisez puis relancez la simulation ; votre saisie est conservée."
    : error instanceof TypeError
    ? "Vérifiez le montant, la date et le contrôle concerné. Les mois passés restent en lecture seule."
    : "Enregistrement impossible pour le moment. Réessayez ; votre saisie est conservée." }; }
}

async function decisionContext(targetMonth: string) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/u.test(targetMonth)) throw new TypeError("MONTH_INPUT_TARGET_INVALID");
  const { supabase, user } = await getAuthenticatedBootstrapClient();
  const household = await getCurrentHousehold(supabase);
  if (!household) throw new TypeError("MONTH_INPUT_HOUSEHOLD_MISSING");
  const asOf = planningDate(household.timezone);
  if (targetMonth < asOf.slice(0, 7)) throw new TypeError("MONTH_DECISION_PAST_READ_ONLY");
  const forecast = await readPlanningMonthForecast(createCanonicalReadClient(), household.householdId, targetMonth);
  const [stored, expenses] = await Promise.all([readMonthInputs(supabase, household.householdId, targetMonth), readPlannedExpenses(supabase, household.householdId, targetMonth)]);
  let simulation:ReturnType<typeof monthlyEffectiveSimulation>|undefined;
  const effective=()=>simulation??=monthlyEffectiveSimulation(supabase,household.householdId,targetMonth,
    {forecast,monthInputs:stored.inputs,externalIntents:expenses,asOfDate:asOf});
  return { supabase, user, household, asOf, forecast, stored, expenses,effective };
}

/** Read-only comparison of dates on the same owners used by the forecast. */
export async function previewForecastMoves(targetMonth: string, raw: unknown, rawEdits?: unknown): Promise<ForecastTrialResult> {
  const ctx = await decisionContext(targetMonth);
  try {
    const moves = Array.isArray(raw) && raw.length === 0 ? [] : readForecastMoves(raw, targetMonth, ctx.asOf);
    const edits = readForecastEdits(rawEdits, targetMonth, ctx.asOf);
    const official = await ctx.effective();
    const initial = official.evaluate();
    const matched = new Set(initial.scenario.observationMatches.map(item => item.plannedExpenseId));
    const replacements = moves.map(({ id, date }) => {
      const row = official.expenses.find(item => item.id === id);
      if (!row || !canMoveForecastExpense(row, ctx.asOf, matched.has(id))) throw new TypeError("FORECAST_MOVE_NOT_AVAILABLE");
      official.assertIndependent(id);
      return { ...row, targetMonth: date.slice(0, 7), plannedDate: date };
    });
    const ids = new Set(moves.map(move => move.id));
    const expenses = [...official.expenses.filter(row => !ids.has(row.id)), ...replacements.filter(row => row.targetMonth === targetMonth)];
    const choice = effectiveChoiceContext(official);
    if (edits.groceriesRemaining !== undefined && official.ownership.categoryKeys.includes("groceries"))
      throw new TypeError("FORECAST_GROCERIES_UNAVAILABLE");
    const inputs = applyForecastReductions(withGroceryRemainder({ ...choice, expenses, effective: choice.effective && { ...choice.effective, derive: inputs => {
      const projection = official.evaluate(inputs, expenses);
      if (!projection.economicKnown) throw new TypeError("PLANNED_EFFECTIVE_PROJECTION_UNKNOWN");
      return projection.scenario;
    } } }, edits.groceriesRemaining), (edits.reductions ?? []).filter(row => row.key !== "groceries" || edits.groceriesRemaining === undefined));
    const variant = official.evaluate(inputs, expenses);
    await official.assertCurrent();
    const nextMonth = nextForecastMonth(targetMonth);
    const shifted = replacements.filter(row => row.targetMonth === nextMonth);
    const margin = (value: typeof initial) => value.economicKnown ? value.scenario.economicPlan?.narrative.final.central ?? null : null;
    let next: Extract<ForecastTrialResult, {ok: true}>["next"] = null;
    if (shifted.length) {
      const moved = total(...shifted.flatMap(row => row.costItems.map(plannedLineGross)))!;
      next = { month: nextMonth, moved, before: null, after: null };
      try {
        const receiving = await (await decisionContext(nextMonth)).effective();
        const before = receiving.evaluate();
        const after = receiving.evaluate(receiving.inputs, [...receiving.expenses, ...shifted]);
        await receiving.assertCurrent();
        const remaining = margin(after);
        next = { ...next, before: margin(before), after: remaining, goalGap: remaining === null || receiving.inputs.decision?.goal == null
          ? null : total(remaining, "-" + receiving.inputs.decision.goal) };
      } catch (error) {
        if (!(error instanceof TypeError) && !(error instanceof Error && error.message === "FORECAST_TARGET_MONTH_NOT_FUTURE")) throw error;
        // The moved amount remains known when the other month's estimate cannot be derived.
      }
    }
    const final = variant.economicKnown ? variant.scenario.economicPlan?.narrative.final : undefined;
    const budget = presentBudgetJourney(variant.scenario, official.forecast.referencePlan,
      projectPlannedExpenseCards(expenses, ctx.asOf, variant.scenario.observationMatches));
    const after = afterForecastAddition(margin(variant), edits);
    const goals = projectGoalTrialFromScenario(targetMonth, variant.scenario, official.inputs.decision, official.forecast.referencePlan,
      expenses, ctx.asOf, official.forecast.predictionEvidence?.currentEconomicEntries ?? [], official.ownership.categoryKeys, after,
      variant.preview ? planGoalFacts(variant.preview) : undefined, true, official.forecast.predictionEvidence);
    return { ok: true, before: margin(initial), after, goals,
      budgetAfter: forecastBudgetReading(variant.economicKnown ? budget.amounts : { ...budget.amounts, resources: null }, edits, budget.postRanges),
      rangeAfter: final && budget.range ? [afterForecastAddition(budget.range.expensive, edits)!, afterForecastAddition(budget.range.quiet, edits)!] : undefined,
      cashBefore: monthCashPath(initial.scenario), cashAfter: withUndatedForecastEdits(monthCashPath(variant.scenario), edits),
      alternativeCash: edits.alternativeDate ? { date: edits.alternativeDate, path: withUndatedForecastEdits(monthCashPath(variant.scenario), edits, edits.alternativeDate) } : undefined,
      next };
  } catch (error) {
    if (!(error instanceof TypeError)) throw error;
    return { ok: false, message: "Cet ajustement dépasse le reste estimé, ou le programme a changé. Vérifie les montants et les dates." };
  }
}

export async function saveForecastGroceryRemainder(targetMonth: string, rawAmount: string) {
  try {
    const amount = readForecastEdits({ groceriesRemaining: rawAmount }).groceriesRemaining;
    if (amount === undefined) throw new TypeError("FORECAST_GROCERIES_UNAVAILABLE");
    const ctx = await decisionContext(targetMonth);
    const official = await ctx.effective();
    if (official.ownership.categoryKeys.includes("groceries")) return { ok: false, message: "Cette enveloppe se modifie dans Édition, dans le Plan du mois." };
    const choice = effectiveChoiceContext(official);
    withGroceryRemainder(choice, amount);
    const form = new FormData();
    for (const [key, value] of Object.entries({ targetMonth, intent: "save-month-assumption", categoryKey: "groceries",
      assumptionMode: "CUSTOM", assumptionAmount: amount, assumptionScope: "FUTURE", expectedDigest: monthChoiceDigest(choice) })) form.set(key, value);
    return await updateMonthControlInputs(form);
  } catch (error) {
    if (!(error instanceof TypeError)) throw error;
    return { ok: false, message: "Vérifiez le montant et les courses à confirmer, puis relancez l’essai." };
  }
}

/** Explicit conservation only; consultation and simulation never write. */
export async function preserveMonthForecast(targetMonth: string): Promise<{ ok: boolean; message: string }> {
  const ctx = await decisionContext(targetMonth);
  const effective = await ctx.effective();
  const projection = effective.evaluate();
  const plan = projection.scenario.economicPlan;
  if (!projection.economicKnown || !plan) return { ok: false, message: "Complétez les montants à prévoir avant de conserver l’estimation." };
  await effective.assertCurrent();
  await insertForecastCheckpoint(createCanonicalReadClient(), ctx.household.householdId, ctx.user.id, targetMonth, ctx.asOf,
    makeForecastCheckpoint(effective.forecast, projection.scenario.inputs, plan, ctx.asOf));
  revalidatePath("/mois-a-venir");
  return { ok: true, message: "Estimation conservée. Elle pourra être comparée aux imports complets du mois." };
}

export async function simulateMonthBehavior(targetMonth: string, preset: string) {
  const ctx = await decisionContext(targetMonth);
  const categoryKey = preset === "restaurant-zero" ? "household-restaurants" : preset === "groceries-minus-100" ? "groceries" : preset === "tobacco-minus-20" ? "tobacco-vape" : null;
  if (!categoryKey) throw new TypeError("MONTH_BEHAVIOR_PRESET_INVALID");
  // Compatibility for an old open UI. The shared engine owns all arithmetic.
  const choice: MonthChoice = { operations: [preset === "groceries-minus-100"
    ? { kind: "CATEGORY", categoryKey, strategy: "REDUCE_AMOUNT", amount: "100.00" }
    : { kind: "CATEGORY", categoryKey, strategy: "REDUCE_PERCENT", percent: preset === "restaurant-zero" ? "100" : "20" }] };
  const context=effectiveChoiceContext(await ctx.effective());
  const result = simulateMonthChoice(context, choice);
  return { ok: true as const, categoryKey, amount: result.nextInputs.decision!.assumptions[categoryKey]!.amount!,
    projection: result.view.after, delta: result.view.delta,
    decision: projectMonthDecision(result.plan, result.nextInputs.decision!, targetMonth, context.asOf, context.expenses, context.forecast.forecastMemory) };
}

export async function previewMonthChoice(targetMonth: string, choice: unknown) {
  const ctx = await decisionContext(targetMonth);
  return simulateMonthChoice(effectiveChoiceContext(await ctx.effective()), choice).view;
}

export async function previewMonthControlCenter(targetMonth: string, purpose: unknown, operations: unknown) {
  const ctx = await decisionContext(targetMonth);
  return projectMonthControlWorkbench(effectiveChoiceContext(await ctx.effective()), purpose, operations);
}

/** Explicit adoption re-reads all authorities and rejects a stale preview. */
export async function applyMonthChoice(targetMonth: string, choice: unknown, expectedDigest: string) {
  const ctx = await decisionContext(targetMonth);
  const effective=await ctx.effective(),context=effectiveChoiceContext(effective);
  if (expectedDigest !== monthChoiceDigest(context)) return { ok: false as const, code: "STALE_PREVIEW" as const, message: "Le mois a changé. Relancez la simulation avant d’adopter ce choix." };
  const result = simulateMonthChoice(context, choice);
  if (!result.view.applicable) return { ok: false as const, message: "Ce choix dépend d’un plan annuel : simulation disponible, adoption non disponible." };
  try { await assertLegacyMonthInputsWrite(ctx.supabase, ctx.household.householdId, targetMonth, ctx.stored.inputs, result.nextInputs); }
  catch (error) { if (error instanceof TypeError && error.message === "PLAN_V3_ACTIVE_READ_ONLY") return { ok: false as const, code: "PLAN_V3_ACTIVE_READ_ONLY" as const, message: "Ce contrôle est piloté dans Composer mon mois." }; throw error; }
  const undoToken = makeMonthChoiceUndo(context, result.nextInputs, choice, ctx.household.householdId, ctx.user.id);
  try{await effective.assertCurrent();await saveMonthInputs(ctx.supabase, ctx.household.householdId, targetMonth, ctx.user.id, result.nextInputs,
    effective.owner==="PLAN_V1"?{updatedAt:ctx.stored.updatedAt}:undefined);}
  catch(error){if(error instanceof TypeError&&/MONTH_INPUT_STALE|PLANNED_EFFECTIVE_PLAN_STALE/u.test(error.message))return {ok:false as const,code:"STALE_PREVIEW" as const,message:"Le mois a changé. Relancez la simulation ; aucun choix n’a été écrasé."};throw error;}
  revalidatePath("/mois-a-venir");
  return { ok: true as const, preview: result.view, undoToken, message: "Choix adopté pour ce mois." };
}

export async function undoMonthChoice(targetMonth: string, token: string) {
  const ctx = await decisionContext(targetMonth);
  try {
    const effective=await ctx.effective(),context=effectiveChoiceContext(effective);
    const next = restoreMonthChoiceUndo(context, token, ctx.household.householdId, ctx.user.id);
    deriveChoiceScenario(context,next);
    await assertLegacyMonthInputsWrite(ctx.supabase, ctx.household.householdId, targetMonth, ctx.stored.inputs, next);
    await effective.assertCurrent();
    await saveMonthInputs(ctx.supabase, ctx.household.householdId, targetMonth, ctx.user.id, next,
      effective.owner==="PLAN_V1"?{updatedAt:ctx.stored.updatedAt}:undefined);
    revalidatePath("/mois-a-venir");
    return { ok: true as const };
  } catch { return { ok: false as const, message: "Le mois a changé ou le délai d’annulation est dépassé. L’état enregistré est conservé." }; }
}
