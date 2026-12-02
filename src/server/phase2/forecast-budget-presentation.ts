import "server-only";
import Big from "big.js";
import type { ForecastBudgetStep, ForecastEdits } from "@/domain/phase2/forecast-trial";
import { plannedLineGross } from "@/domain/phase2/planned-money";
import type { PlannedExpenseScenarioEntry } from "./planned-expenses";
import type { MonthEconomicPlan, MonthScenario } from "./month-scenario";
import type { MonthReferencePlan } from "./month-reference";

export const essentialStageKeys = ["groceries", "tobacco-vape"] as const;
export const forecastWorkKeys = {
  "work-adrien": ["adrien-work-meals", "adrien-work-coffee"],
  "work-manon": ["manon-work-meals"],
} as const;
const constraintDetails = ["vehicle", "license"] as const;
const lifestyleDetails = ["work-adrien", "work-manon", "leisure"] as const;
const budgetSteps = ["resources", "fixed", "savings", ...essentialStageKeys, ...constraintDetails, "essential", ...lifestyleDetails, "optional", "projects"] as const;
const forecastStages = [...budgetSteps, "margin"] as const;
export type ForecastStage = typeof forecastStages[number];
type Amounts = Record<Exclude<ForecastStage, typeof constraintDetails[number] | typeof lifestyleDetails[number]>, string | null>
  & Partial<Record<typeof constraintDetails[number] | typeof lifestyleDetails[number], string | null>>;
export type ForecastEvidence = { paid?: string | null; laterPaid?: string | null; planned?: string | null; pending?: string | null; due?: string | null; estimated?: string | null };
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
  costItems?: PlannedExpenseScenarioEntry["costItems"];
  context: { project?: { unpricedComponents?: readonly unknown[] }; repair?: unknown } };
export type BudgetJourney = {
  amounts: Amounts;
  evidence?: Partial<Record<ForecastStage, ForecastEvidence>>;
  observed: string | null;
  range: { quiet: string; usual: string; expensive: string } | null;
};

export const total = (...values: readonly (string | null)[]) =>
  values.some(value => value === null) ? null : values.reduce((sum, value) => sum.plus(value!), new Big(0)).toFixed(2);
export const difference = (known: string | null, subtract: string | number | null) =>
  known === null || subtract === null ? null : new Big(known).minus(subtract).toFixed(2);

export function splitEssential(essential: string | null, groceries: string | null, tobacco: string | null) {
  return { groceries, "tobacco-vape": tobacco, essential: difference(essential, total(groceries ?? "0.00", tobacco ?? "0.00")) };
}

export function forecastFixedEvidence(items: MonthScenario["planningReference"]["certainOutflows"]["items"]): ForecastEvidence {
  const paid = items.filter(item => item.state === "OBSERVED");
  const pending = items.filter(item => item.state === "OVERDUE_UNOBSERVED" || item.state === "PENDING_OBSERVATION");
  const expected = items.filter(item => !paid.includes(item) && !pending.includes(item) && item.state !== "CANCELLED");
  return { paid: total(...paid.map(item => item.observedAmount ?? item.amount)),
    pending: total(...pending.map(item => item.amount)), due: items.length ? total(...expected.map(item => item.amount)) : null };
}

export function categoryForecastEvidence(categories: NonNullable<MonthEconomicPlan["narrative"]["prediction"]>["essential"], cards: readonly DecisionCard[] = []): ForecastEvidence {
  if (!categories.length) return {};
  const keys = new Set(categories.map(category => category.key));
  const overdue = total(...cards.filter(card => !card.observedMatch && card.needsRealityConfirmation)
    .flatMap(card => (card.costItems ?? []).filter(item => item.baselineKey && keys.has(item.baselineKey)).map(plannedLineGross)));
  return {
    planned: difference(total(...categories.map(category => category.plannedEconomic)), overdue),
    pending: total(overdue, ...categories.map(category => category.declaredRealizedEconomic)),
    paid: total(...categories.map(category => category.observedEconomic)),
    estimated: total(...categories.map(category => category.remainingForecastEconomic.central)),
  };
}

export function presentForecastDecision(scenario: MonthScenario, reference: MonthReferencePlan | undefined, cards: readonly DecisionCard[]): ForecastDecision {
  const plan = scenario.economicPlan;
  const prediction = plan?.narrative.prediction;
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
  const prediction = plan?.narrative.prediction;
  const fixed = scenario.planningReference.certainOutflows;
  const essential = plan?.necessaryVariables.total.central ?? reference?.necessaryTotal.central ?? null;
  const essentialAmount = (key: typeof essentialStageKeys[number]) => {
    if (plan && prediction) return prediction.essential.find(category => category.key === key)?.baselineProvision.central ?? null;
    return reference?.necessary.find(category => category.key === key)?.central ?? null;
  };
  const optional = plan?.flexibleVariables.total.central ?? reference?.flexibleTotal.central ?? null;
  const grouped = (keys: readonly string[], constrained = false) => {
    const predictions = (constrained ? prediction?.essential : prediction?.optional)?.filter(row => keys.includes(row.key));
    const values = predictions?.map(row => row.baselineProvision.central)
      ?? (constrained ? reference?.necessary : reference?.flexible)?.filter(row => keys.includes(row.key)).map(row => row.central) ?? [];
    const amount = values.length ? total(...values) : null;
    return { amount, evidence: predictions ? categoryForecastEvidence(predictions, cards) : { estimated: amount } };
  };
  const adrien = grouped(forecastWorkKeys["work-adrien"]);
  const manon = grouped(forecastWorkKeys["work-manon"]);
  const leisure = grouped(["household-restaurants"]);
  const vehicle = grouped(["manon-work-mobility"], true);
  const remainder = difference(optional, total(adrien.amount ?? "0.00", manon.amount ?? "0.00", leisure.amount ?? "0.00"));
  const essentials = splitEssential(difference(essential, vehicle.amount ?? "0.00"), essentialAmount("groceries"), essentialAmount("tobacco-vape"));
  const repairs = cards.filter(card => card.context.repair && !card.observedMatch);
  const repairsCost = total(...repairs.map(card => card.grossCost))!;
  const project = difference(plan?.plannedExpenses.netImpact.central ?? null, repairsCost);
  const fixedAmount = plan?.certainOutflows.total ?? (fixed.items.length ? fixed.total : null);
  const fixedEvidence = forecastFixedEvidence(fixed.items);
  const observed = prediction ? total(fixedEvidence.paid ?? null, prediction.importedEssential, prediction.importedOptional) : null;
  const final = plan?.narrative.final;
  const categoryEvidence = (key: typeof essentialStageKeys[number]): ForecastEvidence => prediction
    ? categoryForecastEvidence(prediction.essential.filter(category => category.key === key), cards)
    : { estimated: essentialAmount(key) };
  return {
    amounts: { resources: plan?.economicResources ?? null, fixed: fixedAmount,
      ...essentials, ...(vehicle.amount !== null || repairs.length ? { vehicle: total(vehicle.amount ?? "0.00", repairsCost) } : {}),
      ...(adrien.amount !== null ? { "work-adrien": adrien.amount } : {}),
      ...(manon.amount !== null ? { "work-manon": manon.amount } : {}),
      ...(leisure.amount !== null ? { leisure: leisure.amount } : {}),
      savings: plan?.savingsAllocations.total ?? total(...scenario.inputs.declaredOutflows.map(item => item.amount)),
      optional: remainder, projects: project, margin: final?.central ?? null },
    observed,
    evidence: {
      fixed: fixedEvidence,
      groceries: categoryEvidence("groceries"),
      "tobacco-vape": categoryEvidence("tobacco-vape"),
      essential: { estimated: essentials.essential },
      vehicle: { ...vehicle.evidence,
        planned: total(vehicle.evidence.planned ?? "0.00", ...repairs.filter(card => card.status === "PLANNED" && !card.needsRealityConfirmation).map(card => card.grossCost)),
        pending: total(vehicle.evidence.pending ?? "0.00", ...repairs.filter(card => card.status !== "PLANNED" || card.needsRealityConfirmation).map(card => card.grossCost)) },
      "work-adrien": adrien.evidence, "work-manon": manon.evidence, leisure: leisure.evidence,
      optional: { estimated: remainder },
    },
    range: final ? { quiet: final.lowConsumption, usual: final.central, expensive: final.highConsumption } : null,
  };
}

/** Read the same monthly provisions used in the projection, in spending order. */
export function forecastBudgetReading(amounts: Amounts, edits: ForecastEdits = {}) {
  const { projects, savings } = amounts;
  const repair = edits.purchaseKind === "repair" && amounts.vehicle !== undefined ? edits.purchase : undefined;
  const costs = { ...amounts, ...(repair ? { vehicle: total(amounts.vehicle ?? "0.00", repair) } : {}),
    projects: total(projects, repair ? "0.00" : edits.purchase ?? "0.00"),
    savings: total(savings, edits.savings ?? "0.00") };
  let remaining = costs.resources;
  let awaitingEssential = false;
  return budgetSteps.filter(id => id in costs).map((id): ForecastBudgetStep & { id: typeof id } => {
    const amount = costs[id] ?? null;
    // If a named subcategory is unavailable, its cost stays in the essential aggregate.
    // The intermediate remainder is unknown until that aggregate has been deducted.
    if (amount === null && essentialStageKeys.some(key => key === id)) {
      awaitingEssential = true;
      return { id, amount, remaining: null };
    }
    if (id !== "resources") remaining = difference(remaining, amount);
    if (id === "essential") awaitingEssential = false;
    return { id, amount, remaining: awaitingEssential ? null : remaining };
  });
}
