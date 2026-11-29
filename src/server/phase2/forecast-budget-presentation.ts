import "server-only";
import Big from "big.js";
import type { MonthScenario } from "./month-scenario";
import type { MonthReferencePlan } from "./month-reference";

export const essentialStageKeys = ["groceries", "tobacco-vape"] as const;
export const forecastStages = ["resources", "fixed", ...essentialStageKeys, "essential", "savings", "optional", "projects", "margin"] as const;
export type ForecastStage = typeof forecastStages[number];
type Amounts = Record<ForecastStage, string | null>;
export type BudgetJourney = {
  amounts: Amounts;
  observed: string | null;
  essentialToCover: string | null;
  projectedSpending: string | null;
  spendingPartial?: boolean;
  range: { quiet: string; usual: string; expensive: string } | null;
};

export const total = (...values: readonly (string | null)[]) =>
  values.some(value => value === null) ? null : values.reduce((sum, value) => sum.plus(value!), new Big(0)).toFixed(2);
export const difference = (known: string | null, subtract: string | number | null) =>
  known === null || subtract === null ? null : new Big(known).minus(subtract).toFixed(2);

export function splitEssential(essential: string | null, groceries: string | null, tobacco: string | null) {
  return { groceries, "tobacco-vape": tobacco, essential: difference(essential, total(groceries ?? "0.00", tobacco ?? "0.00")) };
}

export function presentBudgetJourney(scenario: MonthScenario, reference?: MonthReferencePlan): BudgetJourney {
  const plan = scenario.economicPlan;
  const prediction = plan?.narrative.prediction;
  const fixed = scenario.planningReference.certainOutflows;
  const essential = plan?.necessaryVariables.total.central ?? reference?.necessaryTotal.central ?? null;
  const essentialAmount = (key: typeof essentialStageKeys[number]) => {
    if (plan && prediction) return prediction.essential.find(category => category.key === key)?.baselineProvision.central ?? null;
    return reference?.necessary.find(category => category.key === key)?.central ?? null;
  };
  const optional = plan?.flexibleVariables.total.central ?? reference?.flexibleTotal.central ?? null;
  const project = plan?.plannedExpenses.netImpact.central ?? null;
  const fixedAmount = plan?.certainOutflows.total ?? (fixed.items.length ? fixed.total : null);
  const observedFixed = total(...fixed.items.filter(item => item.state === "OBSERVED").map(item => item.amount));
  const observed = prediction ? total(observedFixed, prediction.importedEssential, prediction.importedOptional) : null;
  const essentialToCover = total(difference(fixedAmount, observedFixed), difference(essential, prediction?.importedEssential ?? "0.00"));
  const final = plan?.narrative.final;
  const expenses = [fixedAmount, essential, optional, project];
  return {
    amounts: { resources: plan?.economicResources ?? null, fixed: fixedAmount,
      ...splitEssential(essential, essentialAmount("groceries"), essentialAmount("tobacco-vape")), savings: plan?.savingsAllocations.total ?? total(...scenario.inputs.declaredOutflows.map(item => item.amount)),
      optional, projects: project, margin: final?.central ?? null },
    observed, essentialToCover, projectedSpending: expenses.every(value => value === null) ? null : total(...expenses.filter(value => value !== null)),
    spendingPartial: expenses.some(value => value === null),
    range: final ? { quiet: final.lowConsumption, usual: final.central, expensive: final.highConsumption } : null,
  };
}

/** Draw only balances supported by the underlying amounts. */
export function budgetStagePositions(amounts: Amounts) {
  const partial = amounts.resources === null || amounts.margin === null;
  let remainder: string | null = "0.00";
  return forecastStages.map(id => {
    const amount = amounts[id];
    if (partial && (id === "resources" || id === "margin")) return { id, amount, span: undefined };
    // An unavailable subcategory has no mark. The remaining provision still accounts for the known aggregate.
    if (amount === null && essentialStageKeys.some(key => key === id)) return { id, amount, span: undefined };
    const endpoint = id === "resources" || id === "margin";
    const start = endpoint ? "0.00" : remainder;
    const end = endpoint ? amount : difference(remainder, amount);
    if (!partial || end !== null) remainder = end;
    return { id, amount, span: start === null || end === null ? undefined : { start: Number(start), end: Number(end) } };
  });
}
