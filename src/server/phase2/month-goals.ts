import "server-only";
import Big from "big.js";
import { additionalMonthGoalPosts, isAdditionalMonthGoalPost, monthGoalPosts, type AdditionalMonthGoalPost, type MonthGoalKey, type MonthGoalPost, type MonthGoalRange, type MonthGoalReading, type MonthGoalReport } from "@/domain/phase2/month-goal-tracking";
import { parseMonthDecisionSettings, readCategoryTargets, type MonthDecisionSettings } from "@/domain/phase2/month-decision-contract";
import { costItemCashTreatment, plannedLineGross } from "@/domain/phase2/planned-money";
import { difference, presentBudgetJourney, total, type BudgetJourney } from "./forecast-budget-presentation";
import { matchesForecastCategory, type MonthPredictionEvidence, type RemainingMonthPrediction } from "./remaining-month-forecast";
import { referenceQuantile, type EconomicReferenceEntry, type MonthReferencePlan } from "./month-reference";
import type { PlannedExpense } from "./planned-expenses";
import type { MonthScenario } from "./month-scenario";
import type { PlanScenarioPreview } from "@/domain/phase2/planner/compiler-contract";
import { plannedContextGoal } from "./forecast-plan-contexts";
import { slotReferenceKeys } from "./planner/plan-slot-resolver";
import { forecastHistorySlot, historicalMonthRange, monthlyLeisureKey } from "./forecast-monthly-history";
import { realizedPostForObservation } from "./realized-expense-categorization";
import { projectForecastLeisureDetail, type ForecastLeisureDetail } from "./forecast-leisure-detail";
import { projectPlannedExpenseCards } from "./planned-expense-cards";
import { allocationDecimal } from "@/domain/phase2/month-allocation";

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
  if (isAdditionalMonthGoalPost(key)) return realizedPostForObservation(row) === key;
  return key === "leisure"
    ? matchesForecastCategory("household-restaurants", row) || matchesForecastCategory(monthlyLeisureKey, row)
      || matchesLeisureSubcategory(row.subcategory)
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
  const range = row.estimatedRange;
  const estimatedRange = range && {
    low: total(range.low, addition)!, central: total(range.central, addition)!, high: total(range.high, addition)!,
  };
  return goalReading(row.key, row.target, projected, { ...row,
    ...(row.key !== "end" ? { planned: total(row.planned ?? zero, addition)!, estimatedRange } : {}) });
}

const economicIdentity = (item: EconomicReferenceEntry) => item.purchaseEventId ? "purchase:" + item.purchaseEventId
  : item.canonicalComponentKey ?? "operation:" + item.operationId;

function sumEconomic(items: readonly EconomicReferenceEntry[]) {
  const unique = new Map(items.map(item => [economicIdentity(item), item.amount]));
  return total(...unique.values())!;
}

type GoalMonthHistory = {
  month: string;
  entries: readonly EconomicReferenceEntry[];
  closedMonths: readonly string[];
  bankCompleteMonths: readonly string[];
};

function realizedGoalComparable(key: MonthGoalPost, history: GoalMonthHistory, matches: (row: EconomicReferenceEntry) => boolean) {
  const eligible = history.closedMonths.filter(month => month !== history.month);
  const entries = history.entries.filter(matches);
  const incomplete = new Set(entries.filter(row => row.amountStatus === "PARTIAL").map(row => row.date.slice(0, 7)));
  const complete = eligible.filter(month => !incomplete.has(month));
  const unique = [...new Map(entries.map(row => [economicIdentity(row), row])).values()];
  const zeroMonths = key === "tobacco-vape" ? history.bankCompleteMonths : [];
  const prior = historicalMonthRange(unique, complete.filter(month => month < history.month), zeroMonths);
  const sample = prior ?? historicalMonthRange(unique, complete, zeroMonths);
  if (!sample) return undefined;
  return { low: sample.low, central: sample.central, high: sample.high, mean: sample.mean, retrospective: !prior };
}

export function projectRealizedGoalPosts(settings: MonthDecisionSettings, entries: readonly EconomicReferenceEntry[], partial: boolean,
  margin: string | null = null, includeUnset = false, history?: GoalMonthHistory): MonthGoalReport {
  const rows: MonthGoalReport = {};
  const targets = readCategoryTargets(settings);
  for (const key of Object.keys(monthGoalPosts) as MonthGoalPost[]) {
    const target = targets[key] ?? null;
    if (!includeUnset && target === null) continue;
    if (includeUnset && key === "household-restaurants" && target === null) continue;
    const matches = (row: EconomicReferenceEntry) => matchesMonthGoalPost(key, row);
    const related = entries.filter(matches);
    const observed = includeUnset && (partial || key === "work-manon") && !related.length ? null : sumEconomic(related);
    const contributors = target !== null && observed !== null && new Big(observed).gt(target)
      ? [...Map.groupBy(related, row => row.merchant || row.subcategory)].map(([label, costs]) => ({ label, amount: sumEconomic(costs) }))
        .sort((a, b) => new Big(b.amount).cmp(a.amount)).slice(0, 2) : undefined;
    rows[key] = goalReading(key, target, observed, { observed: observed ?? undefined, contributors,
      initialTarget: settings.allocation?.opening.targets[key] === undefined
        ? undefined : allocationDecimal(settings.allocation.opening.targets[key]),
      comparable: history && realizedGoalComparable(key, history, matches),
      partial: partial || related.some(r => r.amountStatus === "PARTIAL"), actual: true });
  }
  if (includeUnset || settings.goal !== null) rows.end = goalReading("end", settings.goal, margin, {
    actual: true, partial, initialTarget: settings.allocation?.opening.targets.end === undefined
      ? undefined : allocationDecimal(settings.allocation.opening.targets.end),
  });
  return rows;
}

export function withRealizedBudgetGoalAmounts(report: MonthGoalReport, posts: readonly {
  key: string; amount: { status: string; value?: string }; noClassifiedExpense?: true;
  rest?: { status: string; value?: string };
}[], basis?: "income" | "expenses"): MonthGoalReport {
  const result = { ...report };
  for (const post of posts) {
    if (!isAdditionalMonthGoalPost(post.key)) continue;
    const reading = report[post.key];
    if (!reading) continue;
    const amount = post.noClassifiedExpense ? null : post.amount.value ?? null;
    result[post.key] = goalReading(post.key, reading.target, amount, {
      actual: true, partial: post.amount.status !== "KNOWN", observed: amount ?? undefined,
      comparable: reading.comparable, initialTarget: reading.initialTarget,
    });
  }
  const end = report.end, rest = posts.find(post => post.key === "total")?.rest;
  if (end?.target != null && basis === "income" && rest?.value !== undefined) {
    result.end = goalReading("end", end.target, rest.value, {
      actual: true, partial: rest.status !== "KNOWN", initialTarget: end.initialTarget,
    });
  }
  return result;
}

function estimatedGoalRange(base: MonthGoalRange | undefined, extra: MonthGoalRange | undefined, fixed: string | null) {
  if (!base || fixed === null) return undefined;
  return {
    low: total(base.low, extra?.low ?? zero, fixed)!,
    central: total(base.central, extra?.central ?? zero, fixed)!,
    high: total(base.high, extra?.high ?? zero, fixed)!,
  };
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

type ActivityGoalReference = {
  leisure: readonly ForecastLeisureDetail[];
  closedMonths: readonly string[];
};

function activityGoal(month: string, target: string | null, observed: readonly EconomicReferenceEntry[],
  history: readonly EconomicReferenceEntry[], reference: ActivityGoalReference, partial: boolean) {
  const activities = reference.leisure.filter(row => row.type === "bar" || row.type === "night" || row.type === "activity");
  const related = observed.filter(row => matchesMonthGoalPost("activities", row));
  const paid = sumEconomic(related);
  const planned = total(...activities.map(row => row.planned ?? zero))!;
  const reserved = total(...activities.map(row => row.reserved ?? zero))!;
  const committed = new Big(total(paid, planned, reserved)!);
  const historyRows = history.filter(row => matchesMonthGoalPost("activities", row));
  const unique = [...new Map(historyRows.map(row => [economicIdentity(row), row])).values()];
  const sample = historicalMonthRange(unique, reference.closedMonths.filter(key => key < month));
  const estimate = (value: string) => committed.gt(value) ? committed.toFixed(2) : value;
  const range = sample && { low: estimate(sample.low), central: estimate(sample.central), high: estimate(sample.high) };
  return goalReading("activities", target, range?.central ?? (committed.gt(0) ? committed.toFixed(2) : null), {
    observed: paid, planned, reserved, comparable: sample ?? undefined, estimatedRange: range ?? undefined,
    estimated: range ? difference(range.central, committed.toFixed(2))! : undefined,
    partial: partial || !range || related.some(row => row.amountStatus === "PARTIAL")
      || activities.some(row => row.unpriced > 0),
  });
}

function additionalGoal(key: Exclude<AdditionalMonthGoalPost, "activities">, target: string | null, journey: BudgetJourney,
  prediction: RemainingMonthPrediction | null | undefined, partial: boolean) {
  const projected = journey.amounts[key] ?? null;
  const range = journey.postRanges?.[key];
  const evidence = journey.evidence?.[key];
  const commuteFuel = key === "work-manon" ? prediction?.fuelUse?.commute : undefined;
  return goalReading(key, target, projected, {
    observed: evidence ? total(evidence.paid ?? zero, evidence.laterPaid ?? zero)! : undefined,
    planned: evidence?.planned ?? undefined, reserved: evidence?.pending ?? undefined, estimated: evidence?.estimated ?? undefined,
    estimatedRange: range?.low != null && range.central != null && range.high != null
      ? { low: range.low, central: range.central, high: range.high } : undefined,
    commuteFuel: commuteFuel ?? undefined,
    partial: partial || projected === null,
  });
}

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
  goalPlan, journey, activityReference, includeUnset = true }: {
  month: string; settings?: MonthDecisionSettings; prediction?: RemainingMonthPrediction | null; reference?: MonthReferencePlan;
  cards: readonly GoalCard[]; observed: readonly EconomicReferenceEntry[]; margin: string | null; partial: boolean;
  controlled: readonly string[]; history?: readonly EconomicReferenceEntry[]; completeMonths?: readonly string[];
  goalPlan?: PlanGoalFacts; includeUnset?: boolean;
  journey?: BudgetJourney; activityReference?: ActivityGoalReference;
}): MonthGoalReport {
  const settings = parseMonthDecisionSettings(raw);
  const targets = readCategoryTargets(settings);
  const result: MonthGoalReport = { end: goalReading("end", settings.goal, margin, { partial }) };
  const categories = [...prediction?.essential ?? [], ...prediction?.optional ?? []];
  for (const key of Object.keys(monthGoalPosts) as MonthGoalPost[]) {
    const target = targets[key] ?? null;
    if (target === null && (!includeUnset || key === "household-restaurants")) continue;
    if (isAdditionalMonthGoalPost(key)) continue;
    const referenceKey = key === "leisure" ? "household-restaurants" : key;
    const category = categories.find(row => row.key === referenceKey);
    const additionalLeisure = key === "leisure" ? categories.find(row => row.key === monthlyLeisureKey) : undefined;
    const historical = [...reference?.necessary ?? [], ...reference?.flexible ?? []].find(row => row.key === referenceKey);
    const observedOther = additionalLeisure?.observedEconomic ?? (key === "leisure"
      ? sumEconomic(observed.filter(row => !matchesForecastCategory(referenceKey, row) && matchesMonthGoalPost(key, row))) : zero);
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
    const extras = total(declared, pending, booked, plannedPlan);
    const projected = total(base, additionalLeisure?.projectedMonth.central ?? observedOther, extras);
    const candidateRange = controlledBase ? (base === null ? undefined : { low: base, central: base, high: base }) : category?.projectedMonth;
    const baseRange = controlledBase || category ? candidateRange
      : historical?.low != null && historical.central != null && historical.high != null
        ? { low: historical.low, central: historical.central, high: historical.high } : undefined;
    const fixedExtras = total(extras, additionalLeisure ? zero : observedOther);
    const estimatedRange = baseRange?.low != null && baseRange.high != null
      ? estimatedGoalRange(baseRange, additionalLeisure?.projectedMonth, fixedExtras) : undefined;
    const paid = total(observedBase, observedOther)!;
    const comparable = history && completeMonths ? goalComparable(key, history, month, completeMonths) : undefined;
    const comparableReference = key !== "leisure" && historical?.low != null && historical.central != null && historical.high != null
      ? { low: historical.low, central: historical.central, high: historical.high } : undefined;
    result[key] = goalReading(key, target, projected, {
      observed: paid, confirmedByUser: total(category?.declaredRealizedEconomic ?? zero, additionalLeisure?.declaredRealizedEconomic ?? zero, declared)!,
      planned: total(difference(total(category?.plannedEconomic ?? zero, additionalLeisure?.plannedEconomic ?? zero), withinPlannedPending), booked, plannedPlan ?? zero)!,
      reserved: total(pending, withinPlannedPending)!,
      estimated: controlledBase ? goalPlan?.remaining[referenceKey] ?? undefined
        : additionalLeisure ? total(category?.remainingForecastEconomic.central ?? zero, additionalLeisure.remainingForecastEconomic.central)! : category?.remainingForecastEconomic.central,
      comparable: (key === "leisure" ? undefined : category?.monthlyHistory) ?? comparable ?? comparableReference,
      estimatedRange,
      partial: partial || !known || base === null || plannedPlan === null,
    });
  }
  for (const key of Object.keys(additionalMonthGoalPosts) as AdditionalMonthGoalPost[]) {
    const target = targets[key] ?? null;
    if (target === null && !includeUnset) continue;
    if (key === "activities" && activityReference) result[key] = activityGoal(month, target, observed, history ?? [], activityReference, partial);
    else if (key !== "activities" && journey) result[key] = additionalGoal(key, target, journey, prediction, partial);
  }
  return result;
}

export function projectGoalTrialFromScenario(month: string, scenario: MonthScenario, settings: MonthDecisionSettings | undefined,
  reference: MonthReferencePlan | undefined, expenses: readonly PlannedExpense[], asOf: string,
  observed: readonly EconomicReferenceEntry[], controlled: readonly string[], margin: string | null, goalPlan?: PlanGoalFacts, includeUnset = true,
  evidence?: MonthPredictionEvidence) {
  const cards = projectPlannedExpenseCards(expenses, asOf, scenario.observationMatches);
  const prediction = scenario.spendingPrediction ?? scenario.economicPlan?.narrative.prediction;
  const journey = presentBudgetJourney(scenario, reference, cards);
  return projectForecastGoals({ month, settings, prediction, reference, controlled, margin,
    observed: observed.filter(row => row.date.startsWith(month) && row.date <= asOf),
    cards, journey, history: evidence?.history.economicEntries, completeMonths: evidence?.completeMonths,
    activityReference: evidence && { leisure: projectForecastLeisureDetail(evidence, month, asOf, observed, cards),
      closedMonths: evidence.history.closedMonths ?? evidence.completeMonths ?? [] },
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
