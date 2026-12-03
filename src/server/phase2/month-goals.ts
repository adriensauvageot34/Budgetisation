import "server-only";
import Big from "big.js";
import { monthGoalPosts, type MonthGoalKey, type MonthGoalPost, type MonthGoalReading, type MonthGoalReport } from "@/domain/phase2/month-goal-tracking";
import { parseMonthDecisionSettings, type MonthDecisionSettings } from "@/domain/phase2/month-decision-contract";
import { costItemCashTreatment, plannedLineGross } from "@/domain/phase2/planned-money";
import { difference, total, type BudgetJourney } from "./forecast-budget-presentation";
import { matchesForecastCategory, type RemainingMonthPrediction } from "./remaining-month-forecast";
import { referenceQuantile, type EconomicReferenceEntry, type MonthReferencePlan } from "./month-reference";
import type { PlannedExpense } from "./planned-expenses";
import type { MonthScenario } from "./month-scenario";
import { needsRealityConfirmation } from "@/domain/phase2/planned-mutations";
import type { PlanScenarioPreview } from "@/domain/phase2/planner/compiler-contract";
import { plannedContextGoal } from "./forecast-plan-contexts";
import { slotReferenceKeys } from "./planner/plan-slot-resolver";
import { forecastHistorySlot, monthlyLeisureKey } from "./forecast-monthly-history";

const zero = "0.00";
type GoalCard = Pick<PlannedExpense, "familyKey" | "subtypeKey" | "status" | "context" | "costItems"> & {
  observedMatch?: unknown;
  needsRealityConfirmation?: boolean;
};

export function matchesLeisureSubcategory(label: string) {
  const name = label.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
  return /^(activite \/ loisir|spectacle|billet de concert|cinema|bar \/|discotheque|parc d.attractions)/u.test(name);
}

export function matchesMonthGoalPost(key: MonthGoalPost, row: EconomicReferenceEntry) {
  return key === "leisure"
    ? matchesForecastCategory("household-restaurants", row) || matchesLeisureSubcategory(row.subcategory)
    : matchesForecastCategory(key, row);
}

/** Know the household's intent from typed keys; an unclassified line stays unclassified. */
export function goalPostForCard(card: Pick<GoalCard, "familyKey" | "subtypeKey">): MonthGoalPost | undefined {
  if (card.familyKey === "food") {
    if (card.subtypeKey === "groceries") return "groceries";
    if (["restaurant", "fast_food"].includes(card.subtypeKey ?? "")) return "leisure";
  }
  if (card.familyKey === "outing" || card.familyKey === "activity") return "leisure";
}

export function goalReading(key: MonthGoalKey, target: string | null, projected: string | null,
  detail: Omit<MonthGoalReading, "key" | "target" | "projected" | "headroom"> = {}): MonthGoalReading {
  const committed = detail.observed === undefined ? null
    : total(detail.observed, detail.confirmedByUser ?? zero, detail.planned ?? zero, detail.reserved ?? zero);
  return { ...detail, key, target, projected, headroom: key === "end" ? difference(projected, target) : difference(target, projected),
    ...(committed !== null && target !== null ? { remainingAllowance: difference(target, committed) } : {}) };
}

export function goalReadingForTrial(row: MonthGoalReading, addition: string) {
  const projected = row.key === "end" ? difference(row.projected, addition) : total(row.projected, addition);
  return goalReading(row.key, row.target, projected, { ...row, ...(row.key !== "end" ? { planned: total(row.planned ?? zero, addition)! } : {}) });
}

function sumEconomic(items: readonly EconomicReferenceEntry[]) {
  const unique = new Map(items.map(item => [
    item.purchaseEventId ? "purchase:" + item.purchaseEventId : item.canonicalComponentKey ?? "operation:" + item.operationId, item.amount,
  ]));
  return total(...unique.values())!;
}

export function projectRealizedGoalPosts(settings: MonthDecisionSettings, entries: readonly EconomicReferenceEntry[], partial: boolean,
  margin: string | null = null, includeUnset = false): MonthGoalReport {
  const rows: MonthGoalReport = {};
  for (const key of Object.keys(monthGoalPosts) as MonthGoalPost[]) {
    const target = settings.categoryTargets[key] ?? null;
    if (!includeUnset && target === null) continue;
    const related = entries.filter(row => matchesMonthGoalPost(key, row));
    const observed = sumEconomic(related);
    const contributors = target !== null && new Big(observed).gt(target)
      ? [...Map.groupBy(related, row => row.merchant || row.subcategory)].map(([label, costs]) => ({ label, amount: sumEconomic(costs) }))
        .sort((a, b) => new Big(b.amount).cmp(a.amount)).slice(0, 2) : undefined;
    rows[key] = goalReading(key, target, observed, { observed, contributors, partial: partial || related.some(r => r.amountStatus === "PARTIAL"), actual: true });
  }
  if (includeUnset || settings.goal !== null) rows.end = goalReading("end", settings.goal, margin, { actual: true, partial });
  return rows;
}

export function goalComparable(key: MonthGoalPost, history: readonly EconomicReferenceEntry[], through: string,
  completeMonths: readonly string[]) {
  const grouped = Map.groupBy(history.filter(row => row.date.slice(0, 7) < through && completeMonths.includes(row.date.slice(0, 7))
    && matchesMonthGoalPost(key, row) && row.amountStatus !== "PARTIAL"), row => row.date.slice(0, 7));
  const months = [...grouped.keys()].sort().slice(-6);
  if (months.length < 3) return undefined;
  const samples = months.map(month => Number(sumEconomic(grouped.get(month)!)));
  return { low: referenceQuantile(samples, .25).toFixed(2), central: referenceQuantile(samples, .5).toFixed(2),
    high: referenceQuantile(samples, .75).toFixed(2) };
}

export type PlanGoalFacts = {
  remaining: Partial<Record<MonthGoalPost, string | null>>;
  planned: Partial<Record<MonthGoalPost, string | null>>;
};

/** Project only compiler amounts with an explicit post or a dedicated owned slot. */
export function planGoalFacts(preview: PlanScenarioPreview): PlanGoalFacts {
  const { compiled } = preview;
  const owned = compiled.planSlots.filter(slot => slot.role === "BEHAVIOR" && slot.owned);
  const slots = new Map(owned.map(slot => [slot.baseline.slotIdentityKey, slotReferenceKeys(slot)]));
  const contexts = new Map(compiled.contexts.map(context => [context.contextOccurrenceId, context]));
  const rootFor = (id: string) => {
    let node = contexts.get(id);
    while (node?.parentContextOccurrenceId) node = contexts.get(node.parentContextOccurrenceId);
    return node;
  };
  const classified: Partial<Record<MonthGoalPost, (string | null)[]>> = {};
  for (const component of compiled.components) {
    if (component.externalEntryId !== null || !component.contextOccurrenceId
      || costItemCashTreatment({ assetKey: component.assetKey ?? null }) === "ECONOMIC_ONLY") continue;
    const root = rootFor(component.contextOccurrenceId);
    if (!root || root.status === "SUGGESTED") continue;
    const keys = slots.get(component.binding.slotIdentityKey ?? "") ?? [];
    const rootKey = root.templateKey === "purchase-basket" && component.assetKey?.startsWith("groceries:")
      ? "groceries" : plannedContextGoal(root.templateKey);
    const post = keys.length === 1 && Object.hasOwn(monthGoalPosts, keys[0]!) ? keys[0] as MonthGoalPost : rootKey;
    if (post) (classified[post] ??= []).push(component.evaluation.economicAmount);
  }
  const remaining = Object.fromEntries((Object.keys(monthGoalPosts) as MonthGoalPost[]).flatMap(key => {
    const targets = owned.filter(slot => slotReferenceKeys(slot).includes(key));
    if (!targets.length) return [];
    return [[key, targets.every(slot => slotReferenceKeys(slot).length === 1)
      ? total(...targets.map(slot => slot.remainingEconomicAmount)) : null]];
  }));
  const planned = Object.fromEntries((Object.keys(monthGoalPosts) as MonthGoalPost[]).flatMap(key => {
    const parts = key === "leisure" ? [...classified.leisure ?? [], ...classified["household-restaurants"] ?? []] : classified[key];
    return parts?.length ? [[key, total(...parts)]] : [];
  }));
  return { remaining, planned };
}

export function projectForecastGoals({ month, settings: raw, prediction, reference, cards, observed, margin, partial, controlled, history, completeMonths,
  goalPlan, includeUnset = true }: {
  month: string; settings?: MonthDecisionSettings; prediction?: RemainingMonthPrediction | null; reference?: MonthReferencePlan;
  cards: readonly GoalCard[]; observed: readonly EconomicReferenceEntry[]; margin: string | null; partial: boolean;
  controlled: readonly string[]; history?: readonly EconomicReferenceEntry[]; completeMonths?: readonly string[];
  goalPlan?: PlanGoalFacts; includeUnset?: boolean;
}): MonthGoalReport {
  const settings = parseMonthDecisionSettings(raw);
  const result: MonthGoalReport = { end: goalReading("end", settings.goal, margin, { partial }) };
  const categories = [...prediction?.essential ?? [], ...prediction?.optional ?? []];
  for (const key of Object.keys(monthGoalPosts) as MonthGoalPost[]) {
    const target = settings.categoryTargets[key] ?? null;
    if (target === null && (!includeUnset || key === "household-restaurants")) continue;
    const referenceKey = key === "leisure" ? "household-restaurants" : key;
    const category = categories.find(row => row.key === referenceKey);
    const additionalLeisure = key === "leisure" ? categories.find(row => row.key === monthlyLeisureKey) : undefined;
    const historical = [...reference?.necessary ?? [], ...reference?.flexible ?? []].find(row => row.key === referenceKey);
    const observedOther = additionalLeisure?.observedEconomic ?? (key === "leisure"
      ? sumEconomic(observed.filter(row => !matchesForecastCategory(referenceKey, row) && matchesLeisureSubcategory(row.subcategory))) : zero);
    let booked = zero, declared = zero, pending = zero, withinPlannedPending = zero, known = true;
    for (const card of cards) {
      if (card.observedMatch) continue;
      if (category && card.needsRealityConfirmation && card.status === "PLANNED")
        withinPlannedPending = total(withinPlannedPending, ...card.costItems.filter(line => line.baselineKey === referenceKey).map(plannedLineGross))!;
      if (additionalLeisure && card.needsRealityConfirmation && card.status === "PLANNED")
        withinPlannedPending = total(withinPlannedPending, ...card.costItems.filter(line => forecastHistorySlot(line, card.context) === monthlyLeisureKey).map(plannedLineGross))!;
      if (goalPostForCard(card) !== key) continue;
      const amounts = card.costItems.filter(line => !line.baselineKey && costItemCashTreatment(line) !== "ECONOMIC_ONLY"
        && !(additionalLeisure && forecastHistorySlot(line, card.context) === monthlyLeisureKey)).map(plannedLineGross);
      if (card.context.project?.unpricedComponents?.length) known = false;
      if (card.status === "DECLARED_REALIZED") declared = total(declared, ...amounts)!;
      else if (card.needsRealityConfirmation) pending = total(pending, ...amounts)!;
      else booked = total(booked, ...amounts)!;
    }
    const observedBase = category?.observedEconomic ?? sumEconomic(observed.filter(row => matchesForecastCategory(referenceKey, row)));
    const controlledBase = controlled.includes(referenceKey);
    const base = controlledBase ? total(observedBase, goalPlan?.remaining[referenceKey] ?? null)
      : category?.projectedMonth.central ?? historical?.central ?? null;
    const plannedPlan = goalPlan?.planned[key] === undefined ? zero : goalPlan.planned[key];
    const extras = total(additionalLeisure?.projectedMonth.central ?? observedOther, declared, pending, booked, plannedPlan);
    const paid = total(observedBase, observedOther)!;
    const comparable = history && completeMonths ? goalComparable(key, history, month, completeMonths) : undefined;
    const comparableReference = key !== "leisure" && historical?.low != null && historical.central != null && historical.high != null
      ? { low: historical.low, central: historical.central, high: historical.high } : undefined;
    result[key] = goalReading(key, target, total(base, extras), {
      observed: paid, confirmedByUser: total(category?.declaredRealizedEconomic ?? zero, additionalLeisure?.declaredRealizedEconomic ?? zero, declared)!,
      planned: total(difference(total(category?.plannedEconomic ?? zero, additionalLeisure?.plannedEconomic ?? zero), withinPlannedPending), booked, plannedPlan ?? zero)!,
      reserved: total(pending, withinPlannedPending)!,
      estimated: controlledBase ? goalPlan?.remaining[referenceKey] ?? undefined
        : additionalLeisure ? total(category?.remainingForecastEconomic.central ?? zero, additionalLeisure.remainingForecastEconomic.central)! : category?.remainingForecastEconomic.central,
      comparable: (key === "leisure" ? undefined : category?.monthlyHistory) ?? comparable ?? comparableReference,
      partial: partial || !known || base === null || plannedPlan === null,
    });
  }
  return result;
}

export function projectGoalTrialFromScenario(month: string, scenario: MonthScenario, settings: MonthDecisionSettings | undefined,
  reference: MonthReferencePlan | undefined, expenses: readonly PlannedExpense[], asOf: string,
  observed: readonly EconomicReferenceEntry[], controlled: readonly string[], margin: string | null, goalPlan?: PlanGoalFacts, includeUnset = true) {
  const matches = new Set(scenario.observationMatches.map(match => match.plannedExpenseId));
  const prediction = scenario.economicPlan?.narrative.prediction;
  return projectForecastGoals({ month, settings, prediction, reference, controlled, margin,
    observed: observed.filter(row => row.date.startsWith(month) && row.date <= asOf),
    cards: expenses.map(card => ({ ...card, observedMatch: matches.has(card.id), needsRealityConfirmation: needsRealityConfirmation(card, asOf) })),
    partial: !!prediction?.currentImportsMissing || margin === null, goalPlan, includeUnset });
}

export function projectJulyGoalReadings(journey: BudgetJourney, settings: MonthDecisionSettings, actual: boolean, partial: boolean): MonthGoalReport {
  const result: MonthGoalReport = { end: goalReading("end", settings.goal, journey.amounts.margin, { actual, partial }) };
  for (const key of ["groceries", "tobacco-vape", "leisure"] as const) {
    const evidence = journey.evidence?.[key];
    result[key] = goalReading(key, settings.categoryTargets[key] ?? null, journey.amounts[key] ?? null, {
      observed: total(evidence?.paid ?? zero, evidence?.laterPaid ?? zero)!,
      planned: evidence?.planned ?? undefined, reserved: evidence?.pending ?? undefined, estimated: evidence?.estimated ?? undefined,
      actual, partial,
    });
  }
  return result;
}
