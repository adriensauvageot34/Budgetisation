import "server-only";
import Big from "big.js";
import type { ForecastBudgetStep, ForecastEdits } from "@/domain/phase2/forecast-trial";
import type { ForecastRange } from "./month-forecast";
import { plannedLineGross } from "@/domain/phase2/planned-money";
import type { PlannedExpenseScenarioEntry } from "./planned-expenses";
import type { MonthEconomicPlan, MonthScenario } from "./month-scenario";
import type { MonthReferencePlan } from "./month-reference";
import { forecastHistorySlot, isForecastFuelUsage, leisureForecastKeys, monthlyEssentialKey, monthlyFuelKey, MONTHLY_FORECAST_FIRST_TARGET } from "./forecast-monthly-history";

export const essentialStageKeys = ["groceries", "tobacco-vape"] as const;
export const forecastWorkKeys = {
  "work-adrien": ["adrien-work-meals", "adrien-work-coffee"],
  "work-manon": ["manon-work-meals"],
} as const;
const constraintDetails = ["vehicle", "license"] as const;
const lifestyleDetails = ["work-adrien", "work-manon", "leisure"] as const;
const budgetSteps = ["resources", "fixed", "savings", ...essentialStageKeys, ...constraintDetails, "essential", "work-adrien", "work-manon", "optional", "leisure"] as const;
const forecastStages = [...budgetSteps, "projects", "margin"] as const;
export type ForecastStage = typeof forecastStages[number];
const groupRanges: Partial<Record<ForecastStage, readonly string[]>> = {
  groceries: ["groceries"], "tobacco-vape": ["tobacco-vape"], vehicle: ["manon-work-mobility", monthlyFuelKey],
  "work-adrien": forecastWorkKeys["work-adrien"], "work-manon": forecastWorkKeys["work-manon"],
  essential: [monthlyEssentialKey], leisure: leisureForecastKeys,
};

export function forecastStageForCategory(key: string) {
  return Object.entries(groupRanges).find(([, keys]) => keys.includes(key))?.[0] ?? key;
}
type Amounts = Record<Exclude<ForecastStage, typeof constraintDetails[number] | typeof lifestyleDetails[number]>, string | null>
  & Partial<Record<typeof constraintDetails[number] | typeof lifestyleDetails[number], string | null>>;
export type ForecastEvidence = { paid?: string | null; bank?: string | null; laterPaid?: string | null; planned?: string | null; pending?: string | null; due?: string | null; estimated?: string | null };
export type ForecastDecision = {
  essentialRemaining: string | null;
  commitments: ForecastEvidence;
  reserved: string | null;
  savings: string | null;
  restaurantEstimate: string | null;
  unpriced: number;
  bankEnd: string | null;
};
type DecisionCard = { grossCost: string; status: string; needsRealityConfirmation: boolean; observedMatch?: unknown;
  id?: string;
  costItems?: PlannedExpenseScenarioEntry["costItems"];
  context: { project?: { unpricedComponents?: readonly unknown[] }; repair?: unknown; savingsFunding?: { useReservation?: boolean } } };
export type BudgetJourney = {
  amounts: Amounts;
  evidence?: Partial<Record<ForecastStage, ForecastEvidence>>;
  postRanges?: Partial<Record<ForecastStage, ForecastRange>>;
  observed: string | null;
  range: { quiet: string; usual: string; expensive: string } | null;
};

export const total = (...values: readonly (string | null)[]) =>
  values.some(value => value === null) ? null : values.reduce((sum, value) => sum.plus(value!), new Big(0)).toFixed(2);
export const difference = (known: string | null, subtract: string | number | null) =>
  known === null || subtract === null ? null : new Big(known).minus(subtract).toFixed(2);

export function forecastLeisureEvidence(journey: BudgetJourney): ForecastEvidence {
  const leisure = journey.evidence?.leisure ?? {};
  const projects = journey.evidence?.projects ?? {};
  const keys = new Set([...Object.keys(leisure), ...Object.keys(projects)] as (keyof ForecastEvidence)[]);
  return Object.fromEntries([...keys].map(key => {
    const amounts = [leisure[key], projects[key]].filter((value): value is string => value != null);
    return [key, amounts.length ? total(...amounts) : null];
  }));
}

export function forecastLeisureRange(amounts: Amounts, ranges: BudgetJourney["postRanges"]): ForecastRange {
  const bound = (key: keyof ForecastRange) => total(ranges?.leisure?.[key] ?? (amounts.leisure === undefined ? "0.00" : amounts.leisure),
    ranges?.projects?.[key] ?? amounts.projects);
  return { low: bound("low"), central: bound("central"), high: bound("high") };
}

export function forecastEngaged(evidence: ForecastEvidence | undefined) {
  if (!evidence) return null;
  const { paid, bank, planned, pending, due } = evidence;
  return { bank, paid: difference(paid ?? "0.00", bank ?? "0.00"), planned, pending, due };
}

export function splitEssential(essential: string | null, groceries: string | null, tobacco: string | null) {
  return { groceries, "tobacco-vape": tobacco, essential: difference(essential, total(groceries ?? "0.00", tobacco ?? "0.00")) };
}

export function forecastFixedEvidence(items: MonthScenario["planningReference"]["certainOutflows"]["items"]): ForecastEvidence {
  const paid = items.filter(item => item.state === "OBSERVED");
  const pending = items.filter(item => item.state === "OVERDUE_UNOBSERVED" || item.state === "PENDING_OBSERVATION");
  const expected = items.filter(item => !paid.includes(item) && !pending.includes(item) && item.state !== "CANCELLED");
  return { paid: total(...paid.map(item => item.observedAmount ?? item.amount)), bank: total(...paid.map(item => item.observedAmount ?? item.amount)),
    pending: total(...pending.map(item => item.amount)), due: items.length ? total(...expected.map(item => item.amount)) : null };
}

export function categoryForecastEvidence(categories: NonNullable<MonthEconomicPlan["narrative"]["prediction"]>["essential"], cards: readonly DecisionCard[] = []): ForecastEvidence {
  if (!categories.length) return {};
  const keys = new Set(categories.map(category => category.key));
  const overdue = total(...cards.filter(card => !card.observedMatch && card.needsRealityConfirmation)
    .flatMap(card => (card.costItems ?? []).filter(item => keys.has(forecastHistorySlot(item, card.context) ?? "")).map(plannedLineGross)));
  return {
    planned: difference(total(...categories.map(category => category.plannedEconomic)), overdue),
    pending: total(overdue, ...categories.map(category => category.declaredRealizedEconomic)),
    paid: total(...categories.map(category => category.observedEconomic)),
    bank: total(...categories.map(category => category.bankConfirmed ?? "0.00")),
    estimated: total(...categories.map(category => category.remainingForecastEconomic.central)),
  };
}

export function presentForecastDecision(scenario: MonthScenario, reference: MonthReferencePlan | undefined, cards: readonly DecisionCard[]): ForecastDecision {
  const plan = scenario.economicPlan;
  const prediction = scenario.spendingPrediction ?? plan?.narrative.prediction;
  const fixed = forecastFixedEvidence(scenario.planningReference.certainOutflows.items);
  const outstanding = cards.filter(card => !card.observedMatch);
  const overdue = total(...outstanding.filter(card => card.needsRealityConfirmation).map(card => card.grossCost));
  const declared = plan?.plannedExpenses.declaredRealizedGross
    ?? total(...outstanding.filter(card => card.status === "DECLARED_REALIZED").map(card => card.grossCost));
  const planned = plan?.plannedExpenses.plannedGross
    ?? total(...outstanding.filter(card => card.status === "PLANNED").map(card => card.grossCost));
  const remaining = prediction?.essentialRemaining.central ?? reference?.necessaryTotal.central ?? null;
  return {
    essentialRemaining: total(fixed.due ?? (plan ? "0.00" : null), remaining),
    commitments: { planned: difference(planned, overdue), pending: total(overdue, declared) },
    reserved: total(overdue, declared, fixed.pending ?? null),
    savings: plan?.savingsAllocations.total ?? total(...scenario.inputs.declaredOutflows.map(item => item.amount)),
    restaurantEstimate: prediction
      ? prediction.optional.find(category => category.key === "household-restaurants")?.futureExpectedEconomic.central ?? null
      : reference?.flexible.find(category => category.key === "household-restaurants")?.central ?? null,
    unpriced: outstanding.filter(card => card.context.project?.unpricedComponents?.length).length,
    bankEnd: plan?.bankCash.endOfMonth.central ?? null,
  };
}

export function presentBudgetJourney(scenario: MonthScenario, reference?: MonthReferencePlan, cards: readonly DecisionCard[] = []): BudgetJourney {
  const plan = scenario.economicPlan;
  const prediction = scenario.spendingPrediction ?? plan?.narrative.prediction;
  const fixed = scenario.planningReference.certainOutflows;
  const withCommitments = !!prediction && scenario.targetMonth >= MONTHLY_FORECAST_FIRST_TARGET;
  const rangeValue = (row: NonNullable<typeof prediction>["essential"][number]) =>
    withCommitments ? row.projectedMonth : row.baselineProvision;
  const essential = prediction?.essentialProvision.central ?? plan?.necessaryVariables.total.central ?? reference?.necessaryTotal.central ?? null;
  const essentialAmount = (key: typeof essentialStageKeys[number]) => {
    if (prediction) return prediction.essential.find(category => category.key === key)?.baselineProvision.central ?? null;
    return reference?.necessary.find(category => category.key === key)?.central ?? null;
  };
  const optional = prediction?.optionalProvision.central ?? plan?.flexibleVariables.total.central ?? reference?.flexibleTotal.central ?? null;
  const grouped = (keys: readonly string[], constrained = false) => {
    const predictions = (constrained ? prediction?.essential : prediction?.optional)?.filter(row => keys.includes(row.key));
    const values = predictions?.map(row => rangeValue(row).central)
      ?? (constrained ? reference?.necessary : reference?.flexible)?.filter(row => keys.includes(row.key)).map(row => row.central) ?? [];
    const amount = values.length ? total(...values) : null;
    return { amount, evidence: predictions ? categoryForecastEvidence(predictions, cards) : { estimated: amount } };
  };
  const adrien = grouped(forecastWorkKeys["work-adrien"]);
  const manon = grouped(forecastWorkKeys["work-manon"]);
  const leisure = grouped(leisureForecastKeys);
  const vehicle = grouped(["manon-work-mobility", monthlyFuelKey], true);
  const projectOverage = (categories: NonNullable<typeof prediction>["essential"] = [], bound: keyof ForecastRange = "central") =>
    withCommitments ? total(...categories.map(row => difference(row.projectedMonth[bound], row.baselineProvision[bound])))! : "0.00";
  const remainder = difference(total(optional, projectOverage(prediction?.optional)), total(adrien.amount ?? "0.00", manon.amount ?? "0.00", leisure.amount ?? "0.00"));
  const essentials = splitEssential(difference(essential, vehicle.amount ?? "0.00"), essentialAmount("groceries"), essentialAmount("tobacco-vape"));
  const repairs = cards.filter(card => card.context.repair && !card.observedMatch);
  const repairsCost = total(...repairs.map(card => card.grossCost))!;
  const project = difference(plan?.plannedExpenses.netImpact.central ?? prediction?.projectImpact.central ?? null,
    total(repairsCost, projectOverage(prediction?.essential), projectOverage(prediction?.optional)));
  const fixedAmount = plan?.certainOutflows.total ?? (fixed.items.length ? fixed.total : null);
  const fixedEvidence = forecastFixedEvidence(fixed.items);
  const observed = prediction ? total(fixedEvidence.paid ?? null, prediction.importedEssential, prediction.importedOptional) : null;
  const final = plan?.narrative.final;
  const categoryEvidence = (key: typeof essentialStageKeys[number]): ForecastEvidence => prediction
    ? categoryForecastEvidence(prediction.essential.filter(category => category.key === key), cards)
    : { estimated: essentialAmount(key) };
  const postRanges: BudgetJourney["postRanges"] = prediction?.monthlyHistoryPeriod ? Object.fromEntries(Object.entries(groupRanges).flatMap(([stage, keys]) => {
    const categories = [...prediction.essential, ...prediction.optional].filter(row => keys.includes(row.key));
    if (!categories.length) return [];
    const extra = stage === "vehicle" ? repairsCost : "0.00";
    return [[stage, {
      low: total(extra, ...categories.map(row => rangeValue(row).low))!,
      central: total(extra, ...categories.map(row => rangeValue(row).central))!,
      high: total(extra, ...categories.map(row => rangeValue(row).high))!,
    }]];
  })) : undefined;
  const projectCommitments = withCommitments ? forecastProjectCommitments(prediction, cards, project) : undefined;
  if (postRanges && prediction) {
    postRanges.resources = scenario.planningReference.resourceRange;
    postRanges.projects = Object.fromEntries((["low", "central", "high"] as const).map(bound => [
      bound, difference(prediction.projectImpact[bound], total(repairsCost,
        projectOverage(prediction.essential, bound), projectOverage(prediction.optional, bound))),
    ])) as ForecastRange;
  }
  const savings = plan?.savingsAllocations.total ?? total(...scenario.inputs.declaredOutflows.map(item => item.amount));
  const futureIncome = prediction?.temporalMode === "FUTURE_MONTH" ? scenario.planningReference.resourceRange : undefined;
  const resourceShift = (bound: "low" | "high") => futureIncome
    ? difference(futureIncome[bound], futureIncome.central) : "0.00";
  return {
    amounts: { resources: plan?.economicResources ?? null, fixed: fixedAmount,
      ...essentials,
      ...(withCommitments ? {
        groceries: postRanges?.groceries?.central ?? essentials.groceries,
        "tobacco-vape": postRanges?.["tobacco-vape"]?.central ?? essentials["tobacco-vape"],
        essential: postRanges?.essential?.central ?? essentials.essential,
      } : {}),
      ...(vehicle.amount !== null || repairs.length ? { vehicle: total(vehicle.amount ?? "0.00", repairsCost) } : {}),
      ...(adrien.amount !== null ? { "work-adrien": adrien.amount } : {}),
      ...(manon.amount !== null ? { "work-manon": manon.amount } : {}),
      ...(leisure.amount !== null ? { leisure: leisure.amount } : {}),
      savings,
      optional: remainder, projects: project, margin: final?.central ?? null },
    observed,
    postRanges,
    evidence: {
      fixed: fixedEvidence,
      savings: { pending: savings },
      groceries: categoryEvidence("groceries"),
      "tobacco-vape": categoryEvidence("tobacco-vape"),
      essential: prediction ? categoryForecastEvidence(prediction.essential.filter(row => row.key === monthlyEssentialKey), cards) : { estimated: essentials.essential },
      vehicle: { ...vehicle.evidence,
        planned: total(vehicle.evidence.planned ?? "0.00", ...repairs.filter(card => card.status === "PLANNED" && !card.needsRealityConfirmation).map(card => card.grossCost)),
        pending: total(vehicle.evidence.pending ?? "0.00", ...repairs.filter(card => card.status !== "PLANNED" || card.needsRealityConfirmation).map(card => card.grossCost)) },
      "work-adrien": adrien.evidence, "work-manon": manon.evidence, leisure: leisure.evidence,
      optional: { estimated: remainder },
      projects: projectCommitments,
    },
    range: final ? { quiet: total(final.lowConsumption, resourceShift("high")) ?? final.lowConsumption, usual: final.central,
      expensive: total(final.highConsumption, resourceShift("low")) ?? final.highConsumption } : null,
  };
}

function forecastProjectCommitments(prediction: NonNullable<MonthEconomicPlan["narrative"]["prediction"]>,
  cards: readonly DecisionCard[], amount: string | null): ForecastEvidence {
  if (amount === null) return {};
  const assigned = new Set([...prediction.essential, ...prediction.optional].map(row => row.key));
  const matched = new Set(prediction.reconciliation.map(row => row.plannedExpenseId));
  const pending = total(...cards.filter(card => !card.context.repair && !card.observedMatch && (!card.id || !matched.has(card.id))
    && (card.status !== "PLANNED" || card.needsRealityConfirmation))
    .flatMap(card => (card.costItems ?? []).filter(item => !assigned.has(forecastHistorySlot(item, card.context) ?? "")
      && !(assigned.has(monthlyFuelKey) && isForecastFuelUsage(item))).map(plannedLineGross)))!;
  const boundedPending = Big(pending).lt(amount) ? pending : amount;
  return { planned: difference(amount, boundedPending), pending: boundedPending };
}

export function forecastDeviations(scenario: MonthScenario) {
  const prediction = scenario.spendingPrediction ?? scenario.economicPlan?.narrative.prediction;
  return prediction ? [...prediction.essential, ...prediction.optional]
    .filter(category => category.usualAtThisPoint !== null && Number(category.observedEconomic) !== 0)
    .map(category => ({ category, gap: difference(category.observedEconomic, category.usualAtThisPoint) }))
    .filter(item => Math.abs(Number(item.gap)) >= 15)
    .sort((a, b) => Math.abs(Number(b.gap)) - Math.abs(Number(a.gap))).slice(0, 2) : [];
}

export function presentMinimumMonth(scenario: MonthScenario, cards: readonly DecisionCard[]) {
  const prediction = scenario.spendingPrediction ?? scenario.economicPlan?.narrative.prediction;
  const history = prediction?.monthlyHistoryPeriod;
  const fixed = scenario.planningReference.certainOutflows;
  if (scenario.targetMonth < MONTHLY_FORECAST_FIRST_TARGET || !history || !fixed.items.length
    || !prediction.essential.some(row => row.key === "groceries" && row.monthlyHistory)
    || !prediction.essential.some(row => row.key === "tobacco-vape" && row.monthlyHistory)) return null;
  const rows = prediction.essential.flatMap(row => row.minimumMonth === undefined ? [] : [{
    key: row.key, label: row.label, amount: row.minimumMonth,
  }]);
  const matched = new Set(scenario.observationMatches.map(row => row.plannedExpenseId));
  const repairs = cards.filter(card => card.context.repair && !card.observedMatch && (!card.id || !matched.has(card.id)));
  const repairTotal = total(...repairs.map(card => card.grossCost))!;
  const constraints = total(...rows.map(row => row.amount), repairTotal)!;
  return {
    fixed: fixed.total, constraints, amount: total(fixed.total, constraints)!, rows, repairTotal, history,
  };
}

/** Read the same monthly provisions used in the projection, in spending order. */
export function forecastBudgetReading(amounts: Amounts, edits: ForecastEdits = {}, ranges: BudgetJourney["postRanges"] = {}) {
  const { savings } = amounts;
  const leisure = forecastLeisureRange(amounts, ranges);
  const repair = edits.purchaseKind === "repair" && amounts.vehicle !== undefined ? edits.purchase : undefined;
  const baseCosts = { ...amounts, leisure: total(amounts.leisure === undefined ? "0.00" : amounts.leisure, amounts.projects) };
  const costs = { ...baseCosts, ...(repair ? { vehicle: total(amounts.vehicle ?? "0.00", repair) } : {}),
    leisure: total(baseCosts.leisure, repair ? "0.00" : edits.purchase ?? "0.00"),
    savings: total(savings, edits.savings ?? "0.00") };
  let remaining = costs.resources;
  let low = remaining === null ? null : ranges.resources?.low ?? remaining;
  let high = remaining === null ? null : ranges.resources?.high ?? remaining;
  let awaitingEssential = false;
  return budgetSteps.filter(id => id in costs).map((id): ForecastBudgetStep & { id: typeof id } => {
    const amount = costs[id] ?? null;
    // If a named subcategory is unavailable, its cost stays in the essential aggregate.
    // The intermediate remainder is unknown until that aggregate has been deducted.
    if (amount === null && essentialStageKeys.some(key => key === id)) {
      awaitingEssential = true;
      return { id, amount, remaining: null };
    }
    if (id !== "resources") {
      remaining = difference(remaining, amount);
      const base = baseCosts[id] ?? amount;
      const delta = difference(amount, base);
      const range = id === "leisure" ? leisure : ranges[id];
      low = difference(low, total(range?.high ?? base, delta));
      high = difference(high, total(range?.low ?? base, delta));
    }
    if (id === "essential") awaitingEssential = false;
    const remainingRange = !awaitingEssential && low !== null && high !== null ? [low, high] as const : undefined;
    return { id, amount, remaining: awaitingEssential ? null : remaining, remainingRange };
  });
}
