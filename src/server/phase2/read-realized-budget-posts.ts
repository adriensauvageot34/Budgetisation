import "server-only";

import { selectEconomicComponentsForScope } from "@/analytics/context";
import { projectHistorySpendingComponents } from "@/analytics/history-v2";
import { addMoney, compareMoney, isZeroMoney, parseMoney, type Money } from "@/core/money";
import { addMonths, parseInstant, parseLocalDate, type YearMonth } from "@/core/time";
import { realizedVariablePosts, type RealizedBudgetDetails, type RealizedPostOperation, type RealizedVariablePost } from "@/domain/phase2/realized-budget-posts";
import { getBootstrapContext } from "@/server/bootstrap/context";
import { createCanonicalReadClient } from "@/server/canonical/client";
import { createAuthorizedRuntimeContext } from "@/server/canonical/context";
import { CanonicalRepository } from "@/server/canonical/repository";
import { classifyLeisureObservation } from "./forecast-leisure-detail";
import { monthlyFuelKey } from "./forecast-monthly-history";
import type { EconomicReferenceEntry } from "./month-reference";
import { matchesForecastCategory } from "./remaining-month-forecast";

const zero = parseMoney("0");
const visibleWithoutActivity: ReadonlySet<RealizedVariablePost> = new Set(["groceries", "tobacco-vape", "restaurants", "activities"]);
type RealizedComponent = {
  observation: EconomicReferenceEntry;
  amount: Money;
  fixed: boolean;
  constrained: boolean;
  optional: boolean;
  operation?: Omit<RealizedPostOperation, "amount">;
};

function variablePost({ observation, constrained, optional }: RealizedComponent): RealizedVariablePost {
  const { subcategory, preciseType } = observation;
  if (matchesForecastCategory("groceries", observation)) return "groceries";
  if (matchesForecastCategory("tobacco-vape", observation)) return "tobacco-vape";
  if (matchesForecastCategory(monthlyFuelKey, observation) || /réparation.*(?:auto|voiture|véhicule)|(?:entretien|pièces).*auto/iu.test(subcategory)) return "vehicle";
  if (/permis|ornikar|leçons? de conduite/iu.test(subcategory)) return "license";
  if (matchesForecastCategory("adrien-work-meals", observation) || matchesForecastCategory("adrien-work-coffee", observation)) return "work-adrien";
  if (matchesForecastCategory("manon-work-meals", observation) || subcategory === "Café au travail" && observation.person === "Manon") return "work-manon";
  if (preciseType === "Repas du midi au travail" || subcategory === "Café au travail") return "work-other";
  const leisure = classifyLeisureObservation(observation);
  if (leisure === "restaurant" || leisure === "takeaway") return "restaurants";
  if (leisure === "activity" || leisure === "bar" || leisure === "night") return "activities";
  if (!subcategory) return "uncategorized";
  if (optional || leisure) return "other";
  return constrained ? "daily" : "other";
}

export function projectRealizedBudgetPosts(components: readonly RealizedComponent[], groceryBenefits?: Money): RealizedBudgetDetails {
  let total = zero;
  let fixed = zero;
  const groups = new Map<RealizedVariablePost, { amount: Money; items: Map<string, Money> }>();
  const operationsByPost = new Map<RealizedVariablePost, Map<string, RealizedPostOperation>>();
  for (const component of components) {
    total = addMoney(total, component.amount);
    if (component.fixed) {
      fixed = addMoney(fixed, component.amount);
      continue;
    }
    if (isZeroMoney(component.amount)) continue;
    const key = variablePost(component);
    const group = groups.get(key) ?? { amount: zero, items: new Map<string, Money>() };
    const label = component.observation.subcategory || "Sans catégorie";
    group.amount = addMoney(group.amount, component.amount);
    group.items.set(label, addMoney(group.items.get(label) ?? zero, component.amount));
    groups.set(key, group);
    if (component.operation && (key === "groceries" || key === "tobacco-vape")) {
      const operations = operationsByPost.get(key) ?? new Map<string, RealizedPostOperation>();
      const prior = operations.get(component.operation.id);
      operations.set(component.operation.id, { ...component.operation, amount: addMoney(prior?.amount ?? zero, component.amount) });
      operationsByPost.set(key, operations);
    }
  }
  const posts = realizedVariablePosts.flatMap(key => {
    const group = groups.get(key);
    if (!group && !visibleWithoutActivity.has(key)) return [];
    const operations = [...(operationsByPost.get(key)?.values() ?? [])].filter(operation => compareMoney(operation.amount, zero) > 0)
      .sort((a, b) => (b.date ?? "").localeCompare(a.date ?? ""));
    const largest = operations.reduce<RealizedPostOperation | undefined>((top, operation) =>
      top && compareMoney(top.amount, operation.amount) >= 0 ? top : operation, undefined);
    const mealBenefits = key === "groceries" ? groceryBenefits : undefined;
    return [{ key, amount: group?.amount ?? zero,
      contributors: [...(group?.items ?? [])].sort((a, b) => Math.abs(Number(b[1])) - Math.abs(Number(a[1])))
        .slice(0, 3).map(([label, amount]) => ({ id: label, label, amount })),
      ...(operations.length || mealBenefits !== undefined ? { detail: { operations, largest, mealBenefits } } : {}) }];
  });
  return { total, fixed, posts };
}

export async function readRealizedBudgetPosts(month: YearMonth, labels: Promise<{ labels: Readonly<Record<string, string>> }>) {
  const bootstrap = await getBootstrapContext();
  const period = bootstrap.periods.find(item => item.month === month + "-01");
  if (!period?.isClosed || period.financeStatus !== "complete") return undefined;
  const authorized = createAuthorizedRuntimeContext(bootstrap, parseInstant(new Date().toISOString()));
  const client = createCanonicalReadClient();
  const repository = new CanonicalRepository(client, authorized);
  const range = { start: parseLocalDate(month + "-01"), endExclusive: parseLocalDate(addMonths(month, 1) + "-01") };
  const scope = { subject: { kind: "household" as const }, time: { kind: "month" as const, month } };
  const facts = repository.loadEconomicFacts(range);
  const groceryBenefits = labels.then(async presentation => {
    const ids = Object.keys(presentation.labels).filter(id => presentation.labels[id] === "Courses alimentaires");
    if (!ids.length) return undefined;
    const { data, error } = await client.from("benefit_wallet_ledger_entries")
      .select("amount, purchase:purchase_events!benefit_wallet_ledger_event_scope_fk!inner(subcategory_id), wallet:benefit_wallets!benefit_wallet_ledger_wallet_scope_fk!inner(provider)")
      .eq("household_id", authorized.householdId).eq("currency", "EUR").eq("entry_kind", "PURCHASE_DEBIT")
      .gte("event_date", range.start).lt("event_date", range.endExclusive)
      .in("purchase.subcategory_id", ids).in("wallet.provider", ["SWILE", "EDENRED"]);
    if (error || !data?.length) return undefined;
    return data.reduce((sum, row) => addMoney(sum, parseMoney(String(row.amount))), zero);
  }).catch(() => undefined);
  const [components, classifications, subcategories, operations, observedGroceryBenefits] = await Promise.all([
    facts.then(rows => selectEconomicComponentsForScope(rows, scope)),
    repository.loadEconomicComponentClassifications(range),
    labels,
    facts.then(rows => repository.loadOperationsByIds(rows.flatMap(row => row.sourceOperation.kind === "resolved" ? [row.sourceOperation.id] : []))),
    groceryBenefits,
  ]);
  if (!components.length || !Object.keys(subcategories.labels).length) return undefined;
  const byOperation = new Map(operations.map(row => [String(row.operation_id), row]));
  const people = new Map(authorized.persons.map(person => [person.personId, person.displayName.split(/\s+/u)[0]!]));
  const projected = projectHistorySpendingComponents(components, classifications);
  return projectRealizedBudgetPosts(components.flatMap((fact, index) => {
    if (fact.economicTiming.kind !== "known" && fact.economicTiming.kind !== "partial") return [];
    const segments = fact.economicTiming.segments.filter(segment => segment.economicMonth === month);
    if (!segments.length) return [];
    const classification = projected[index]!;
    const operationId = fact.sourceOperation.kind === "resolved" ? fact.sourceOperation.id : fact.canonicalComponentKey;
    const operation = byOperation.get(operationId);
    const subcategory = fact.subcategory.kind === "resolved" ? subcategories.labels[fact.subcategory.id] ?? "" : "";
    const merchant = typeof operation?.marchand === "string" ? operation.marchand.trim() : null;
    const segment = segments.length === 1 ? segments[0] : undefined;
    const date = segment?.periodStart && segment.periodStart === segment.periodEnd ? segment.periodStart : undefined;
    const person = fact.person.kind === "resolved" ? people.get(fact.person.id) ?? null : null;
    const amount = segments.reduce((sum, segment) => addMoney(sum, segment.amount), zero);
    const fixed = classification.behavior === "FIXED";
    const optional = classification.necessity === "OPTIONAL";
    return [{ amount, fixed, optional, constrained: classification.necessity === "CONSTRAINED" || classification.necessity === "INDISPENSABLE",
      operation: operation ? { id: operationId, label: merchant || subcategory || "Achat", date } : undefined,
      observation: { amount, operationId, date: range.start, person, merchant, nature: fixed ? "Fixe" : classification.behavior === "VARIABLE" ? "Variable" : null,
        importance: optional ? "Optionnelle" : null, preciseType: typeof operation?.type_precis === "string" ? operation.type_precis.trim() : null,
        subcategory },
    }];
  }), observedGroceryBenefits);
}
