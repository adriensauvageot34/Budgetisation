import "server-only";
import { emptyActivityFacts, type ProductKey } from "@/domain/phase2/month-activity-plan";
import { monthlyTravelSavings, type SavingsGoal } from "@/domain/phase2/savings-goals";
import type { PersonaEditorialModel } from "@/query-api/global-v2/persona-editorial";
import { referenceQuantile, type EconomicReferenceEntry, type MobilityReferenceLeg } from "./month-reference";
import { matchesForecastCategory, type MonthPredictionEvidence, type RemainingMonthPrediction } from "./remaining-month-forecast";

const cents = (value: string) => Math.round(Number(value) * 100);
const median = (values: number[]) => values.length ? Math.round(referenceQuantile(values, .5)) : undefined;
const uniquePurchases = (rows: readonly EconomicReferenceEntry[]) => [...new Map(rows.map(row =>
  [row.purchaseEventId ?? row.canonicalComponentKey ?? row.operationId, row])).values()];
export const countedWorkMeals = (rows: readonly EconomicReferenceEntry[], person: "adrien" | "manon") =>
  uniquePurchases(rows.filter(row => matchesForecastCategory(person + "-work-meals", row)))
    .reduce((count, row) => count + (row.occurrenceCount ?? 1), 0);
const products: Partial<Record<ProductKey, RegExp>> = {
  wax: /cire coiffante|cire.*cheveux/iu,
  mascara: /mascara/iu,
  detergent: /lessive/iu,
  tablets: /pastilles.*vaisselle|tablettes.*vaisselle/iu,
};
const home = /domicile|maison|chez nous/iu;
const fontes = /font[eè]s/iu;
const servian = /servian/iu;
function journeyPrice(legs: readonly MobilityReferenceLeg[], stops: RegExp[]) {
  const sections = stops.slice(1).map((destination, index) => median(legs
    .filter(leg => stops[index]!.test(leg.origin) && destination.test(leg.destination) && cents(leg.fuelCost) > 0)
    .map(leg => cents(leg.fuelCost))));
  return sections.some(value => value === undefined) ? undefined : sections.reduce<number>((total, value) => total + value!, 0);
}

export function objectiveActivityFacts(evidence: MonthPredictionEvidence | undefined, prediction: RemainingMonthPrediction | null | undefined,
  observed: readonly EconomicReferenceEntry[], goals: readonly SavingsGoal[], editorial?: PersonaEditorialModel) {
  const facts = emptyActivityFacts();
  facts.savings = goals.filter(goal => !goal.abandoned && !goal.purchasedComplete)
    .sort((a, b) => Number(b.templateKey === monthlyTravelSavings.templateKey) - Number(a.templateKey === monthlyTravelSavings.templateKey))
    .map(goal => ({ id: goal.goalId, label: goal.label, travel: goal.project === "travel" }));
  const history = uniquePurchases((evidence?.history.economicEntries ?? []).filter(row => row.amountStatus !== "PARTIAL"));
  const legs = evidence?.history.mobilityLegs ?? [];
  const family = editorial?.persons[1].socialLife;
  facts.prices.fontes = family?.fatherRoundTripFuelCost != null ? cents(family.fatherRoundTripFuelCost) : journeyPrice(legs, [home, fontes, home]);
  facts.prices.servian = family?.motherRoundTripFuelCost != null ? cents(family.motherRoundTripFuelCost) : journeyPrice(legs, [home, servian, home]);
  facts.prices.loop = journeyPrice(legs, [home, fontes, servian, home]) ?? journeyPrice(legs, [home, servian, fontes, home]);
  for (const person of ["adrien", "manon"] as const) {
    const key = person + "-work-meals", provider = person === "adrien" ? "SWILE" : "EDENRED";
    const rows = history.filter(row => matchesForecastCategory(key, row) && cents(row.amount) > 0);
    facts.prices[person] = median(rows.map(row => Math.round(cents(row.amount) / Math.max(1, row.occurrenceCount ?? 1))));
    const withFunding = rows.filter(row => row.fundingComplete && row.funding);
    const category = [...(prediction?.essential ?? []), ...(prediction?.optional ?? [])].find(row => row.key === key);
    facts.meals[person] = {
      used: countedWorkMeals(observed, person),
      included: category ? cents(category.futureExpectedEconomic.central) : 0,
      wallet: median(withFunding.map(row => Math.round(cents(row.funding?.[provider] ?? "0") / Math.max(1, row.occurrenceCount ?? 1)))),
    };
  }
  for (const key of Object.keys(products) as ProductKey[]) {
    const pattern = products[key]!;
    const latest = [...history, ...observed].filter(row => [row.need, row.preciseType].some(label => label && pattern.test(label))
      && row.amountStatus !== "PARTIAL" && cents(row.amount) > 0).sort((a, b) => b.date.localeCompare(a.date))[0];
    if (latest) {
      facts.prices[key] = Math.round(cents(latest.amount) / Math.max(1, latest.occurrenceCount ?? 1));
      facts.recentPurchases[key] = latest.date;
    }
  }
  const wax = editorial?.persons[0].recurringHabits.stylingWax.price;
  if (facts.prices.wax === undefined && wax != null) facts.prices.wax = cents(wax);
  const mascara = editorial?.persons[1].personalUniverses.products.find(row => /mascara/iu.test(row.label));
  if (facts.prices.mascara === undefined && mascara?.typicalPrice != null) facts.prices.mascara = cents(mascara.typicalPrice);
  return facts;
}
