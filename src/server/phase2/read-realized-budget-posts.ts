import "server-only";

import { selectEconomicComponentsForScope } from "@/analytics/context";
import { projectHistorySpendingComponents } from "@/analytics/history-v2";
import { addMoney, compareMoney, isZeroMoney, parseMoney, type Money } from "@/core/money";
import { addMonths, parseInstant, parseLocalDate, parseYearMonth, type YearMonth } from "@/core/time";
import { realizedVariablePosts, type RealizedBudgetDetails, type RealizedCommute, type RealizedPostDetail, type RealizedPostOperation, type RealizedVariablePost } from "@/domain/phase2/realized-budget-posts";
import { calendarMetadata } from "@/app/mois-a-venir/calendar-metadata";
import { getBootstrapSession } from "@/server/bootstrap/context";
import { createCanonicalReadClient } from "@/server/canonical/client";
import { createAuthorizedRuntimeContext } from "@/server/canonical/context";
import { CanonicalRepository } from "@/server/canonical/repository";
import { optionalCanonicalString } from "@/server/canonical/record";
import { BadgeLibrary } from "@/server/commerce/badge-library";
import { getCanonicalCommerceClient } from "@/server/commerce/canonical";
import { classifyLeisureObservation } from "./forecast-leisure-detail";
import { monthlyFuelKey } from "./forecast-monthly-history";
import type { EconomicReferenceEntry } from "./month-reference";
import { matchesForecastCategory } from "./remaining-month-forecast";
import { readRealizedCommute, readRealizedOutingContexts } from "./realized-budget-context";
import { indexHistoricalExpenseCategories, realizedPostForKnownCategory, resolveRealizedExpenseCategory } from "./realized-expense-categorization";
import { parseRealizedReview, realizedEventAttendees } from "./planner/realized-review";
import { readRealizedMerchantVisuals, realizedBundledMerchant } from "./realized-budget-merchants";

const zero = parseMoney("0");
const visibleWithoutActivity: ReadonlySet<RealizedVariablePost> = new Set(["groceries", "tobacco-vape", "restaurants", "activities"]);
type RealizedComponent = {
  observation: EconomicReferenceEntry;
  amount: Money;
  fixed: boolean;
  constrained: boolean;
  optional: boolean;
  operation?: Omit<RealizedPostOperation, "amount">;
  momentId?: string;
  componentKey?: string;
  post?: RealizedVariablePost;
};

function variablePost({ observation, constrained, optional, post }: RealizedComponent): RealizedVariablePost {
  if (post) return post;
  const { subcategory, preciseType } = observation;
  if (matchesForecastCategory("groceries", observation)) return "groceries";
  if (matchesForecastCategory("tobacco-vape", observation)) return "tobacco-vape";
  if (matchesForecastCategory(monthlyFuelKey, observation) || /réparation.*(?:auto|voiture|véhicule)|(?:entretien|pièces).*auto/iu.test(subcategory)) return "vehicle";
  if (/permis|ornikar|code de la route|leçons? de conduite/iu.test(subcategory)) return "license";
  if (matchesForecastCategory("adrien-work-meals", observation) || matchesForecastCategory("adrien-work-coffee", observation)) return "work-adrien";
  if (matchesForecastCategory("manon-work-meals", observation) || subcategory === "Café au travail" && observation.person === "Manon") return "work-manon";
  if (preciseType === "Repas du midi au travail" || subcategory === "Café au travail") return "work-other";
  const knownPost = realizedPostForKnownCategory(subcategory || preciseType || "");
  if (knownPost) return knownPost;
  const leisure = classifyLeisureObservation(observation);
  if (leisure === "clothing" || subcategory === "Vêtements") return "clothing";
  if (leisure === "restaurant" || leisure === "takeaway") return "restaurants";
  if (leisure === "activity" || leisure === "bar" || leisure === "night") return "activities";
  if (!subcategory) return "uncategorized";
  if (optional || leisure) return "other";
  return constrained ? "daily" : "other";
}

export function projectRealizedBudgetPosts(components: readonly RealizedComponent[], groceryBenefits?: Money, commute?: RealizedCommute,
  month?: YearMonth): RealizedBudgetDetails {
  let total = zero;
  let fixed = zero;
  const groups = new Map<RealizedVariablePost, { amount: Money; items: Map<string, Money> }>();
  const operationsByPost = new Map<RealizedVariablePost | "fixed", Map<string, RealizedPostOperation>>();
  for (const component of components) {
    total = addMoney(total, component.amount);
    if (isZeroMoney(component.amount)) continue;
    const key = component.fixed ? "fixed" : variablePost(component);
    if (component.operation) {
      const operations = operationsByPost.get(key) ?? new Map<string, RealizedPostOperation>();
      const prior = operations.get(component.operation.id);
      const deduction = component.operation.deduction ?? prior?.deduction;
      operations.set(component.operation.id, { ...component.operation, ...(deduction ? { deduction } : {}),
        amount: addMoney(prior?.amount ?? zero, component.amount) });
      operationsByPost.set(key, operations);
    }
    if (key === "fixed") {
      fixed = addMoney(fixed, component.amount);
      continue;
    }
    const group = groups.get(key) ?? { amount: zero, items: new Map<string, Money>() };
    const label = component.observation.subcategory || component.observation.preciseType || "Sans catégorie";
    group.amount = addMoney(group.amount, component.amount);
    group.items.set(label, addMoney(group.items.get(label) ?? zero, component.amount));
    groups.set(key, group);
  }
  function detailFor(key: RealizedVariablePost | "fixed"): RealizedPostDetail | undefined {
    const paymentGroups = Map.groupBy(operationsByPost.get(key)?.values() ?? [], payment =>
      payment.outing?.id ?? (payment.illustration === "coffee" ? "coffee" : payment.id));
    const operations = [...paymentGroups.values()].map(payments => {
      const payment = payments[0]!;
      if (payment.illustration === "coffee") return {
        id: "coffee", label: "Cafés au travail", illustration: "coffee" as const, paymentCount: payments.length,
        amount: payments.reduce((sum, item) => addMoney(sum, item.amount), zero),
      };
      if (!payment.outing) return payment;
      const deduction = payments.find(item => item.deduction)?.deduction;
      const eventPayments = new Map((payment.outing.payments ?? []).map(item => [item.id, item]));
      for (const { id, label, date, amount } of payments) {
        if (!eventPayments.has(id)) eventPayments.set(id, { id, label, date, amount });
      }
      const outing = { ...payment.outing,
        payments: [...eventPayments.values()].sort((a, b) => (a.date ?? "").localeCompare(b.date ?? "")) };
      return { ...payment, id: outing.id, outing, month, paymentCount: payments.length, ...(deduction ? { deduction } : {}),
        amount: payments.reduce((sum, item) => addMoney(sum, item.amount), zero) };
    }).sort((a, b) => (b.outing?.date ?? b.date ?? "").localeCompare(a.outing?.date ?? a.date ?? ""));
    const largest = key === "groceries" ? operations.reduce<RealizedPostOperation | undefined>((top, operation) =>
      compareMoney(operation.amount, top?.amount ?? zero) > 0 ? operation : top, undefined) : undefined;
    const mealBenefits = key === "groceries" ? groceryBenefits : undefined;
    const commuteCard = key === "work-manon" ? commute : undefined;
    return operations.length || mealBenefits !== undefined || commuteCard
      ? { operations, largest, mealBenefits, ...(commuteCard ? { commute: commuteCard } : {}) } : undefined;
  }
  const posts = realizedVariablePosts.flatMap(key => {
    const group = groups.get(key);
    const detail = detailFor(key);
    if (!group && !detail && !visibleWithoutActivity.has(key)) return [];
    return [{ key, amount: group?.amount ?? zero,
      contributors: [...(group?.items ?? [])].sort((a, b) => Math.abs(Number(b[1])) - Math.abs(Number(a[1])))
        .slice(0, 3).map(([label, amount]) => ({ id: label, label, amount })),
      ...(detail ? { detail } : {}) }];
  });
  return { total, fixed, posts, fixedDetail: detailFor("fixed") };
}

export async function readRealizedBudgetPosts(month: YearMonth, labels: Promise<{ labels: Readonly<Record<string, string>> }>) {
  const { session, context: bootstrap } = await getBootstrapSession();
  const period = bootstrap.periods.find(item => item.month === month + "-01");
  if (!period?.isClosed || period.financeStatus !== "complete") return undefined;
  const authorized = createAuthorizedRuntimeContext(bootstrap, parseInstant(new Date().toISOString()));
  const client = createCanonicalReadClient();
  const repository = new CanonicalRepository(client, authorized);
  let commerceClient: ReturnType<typeof getCanonicalCommerceClient> | undefined;
  const library = new BadgeLibrary(session.supabase, session.user.id,
    () => commerceClient ??= getCanonicalCommerceClient(authorized.householdId));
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
  const monthComponents = facts.then(rows => selectEconomicComponentsForScope(rows, scope));
  const sourceOperations = monthComponents.then(rows => repository.loadOperationsByIds(
    rows.flatMap(row => row.sourceOperation.kind === "resolved" ? [row.sourceOperation.id] : [])));
  const merchantVisuals = Promise.all([monthComponents, sourceOperations]).then(([rows, operations]) =>
    readRealizedMerchantVisuals(library, [
      ...rows.flatMap(row => row.merchant.kind === "resolved" ? [row.merchant.id] : []),
      ...operations.flatMap(row => optionalCanonicalString(row, ["merchant_id"]) ?? []),
    ]));
  const [components, classifications, subcategories, operations, observedGroceryBenefits, commute, visuals] = await Promise.all([
    monthComponents,
    repository.loadEconomicComponentClassifications(range),
    labels,
    sourceOperations,
    groceryBenefits,
    authorized.persons.some(person => /^Manon(?:\s|$)/u.test(person.displayName))
      ? readRealizedCommute(repository, month).catch(() => undefined) : undefined,
    merchantVisuals,
  ]);
  if (!components.length || !Object.keys(subcategories.labels).length) return undefined;
  const byOperation = new Map(operations.map(row => [String(row.operation_id), row]));
  const people = new Map(authorized.persons.map(person => [person.personId, person.displayName.split(/\s+/u)[0]!]));
  const projected = projectHistorySpendingComponents(components, classifications);
  const entries = components.flatMap<RealizedComponent>((fact, index) => {
    if (fact.economicTiming.kind !== "known" && fact.economicTiming.kind !== "partial") return [];
    const segments = fact.economicTiming.segments.filter(segment => segment.economicMonth === month);
    if (!segments.length) return [];
    const classification = projected[index]!;
    const operationId = fact.sourceOperation.kind === "resolved" ? fact.sourceOperation.id : fact.canonicalComponentKey;
    const operation = byOperation.get(operationId);
    const subcategory = fact.subcategory.kind === "resolved" ? subcategories.labels[fact.subcategory.id] ?? "" : "";
    const record = operation ?? {};
    const merchant = optionalCanonicalString(record, ["marchand"]);
    const bankLabel = optionalCanonicalString(record, ["libelle_bancaire"]);
    const preciseType = optionalCanonicalString(record, ["type_precis"]);
    const merchantId = fact.merchant.kind === "resolved" ? fact.merchant.id : optionalCanonicalString(record, ["merchant_id"]);
    const visual = merchantId ? visuals.get(merchantId) : undefined;
    const fallback = !merchantId ? realizedBundledMerchant(merchant ?? "", bankLabel ?? "") : undefined;
    const brand = (!merchantId || visual && visual.identity.kind === "commercial" && !visual.identity.policy)
      ? calendarMetadata(merchant ?? bankLabel ?? "").brandKey : undefined;
    const label = visual?.identity.displayName || fallback?.label || merchant
      || optionalCanonicalString(record, ["description_precise", "libelle_bancaire"]) || subcategory;
    const segment = segments.length === 1 ? segments[0] : undefined;
    const date = segment?.periodStart && segment.periodStart === segment.periodEnd ? segment.periodStart : undefined;
    const person = fact.person.kind === "resolved" ? people.get(fact.person.id) ?? null : null;
    const amount = segments.reduce((sum, segment) => addMoney(sum, segment.amount), zero);
    const fixed = classification.behavior === "FIXED";
    const optional = classification.necessity === "OPTIONAL";
    const observation = { amount, operationId, date: range.start, person, merchant: merchant ?? null, nature: fixed ? "Fixe" : classification.behavior === "VARIABLE" ? "Variable" : null,
      importance: optional ? "Optionnelle" : null, preciseType: preciseType ?? null, subcategory };
    const leisure = classifyLeisureObservation(observation);
    return [{ amount, fixed, optional, constrained: classification.necessity === "CONSTRAINED" || classification.necessity === "INDISPENSABLE",
      operation: operation ? {
        id: operationId, label: label || "Achat", date,
        subtitle: preciseType ?? (subcategory && subcategory !== label ? subcategory : undefined),
        image: visual?.image || fallback?.image || (brand ? `/brands/${brand}.svg` : undefined),
        illustration: subcategory === "Café au travail" ? "coffee" : leisure === "bar" || leisure === "night" ? leisure : undefined,
      } : undefined,
      momentId: fact.moment.kind === "resolved" ? fact.moment.id : undefined,
      componentKey: fact.canonicalComponentKey,
      observation,
    }];
  });
  const missing = entries.filter(entry => !entry.fixed && !entry.observation.subcategory);
  const closedMonths = bootstrap.periods.filter(item => item.isClosed && item.financeStatus === "complete")
    .map(item => item.month.slice(0, 7)).sort();
  const knownMonths = new Set(closedMonths);
  const merchantIds = missing.flatMap(entry => {
    const id = optionalCanonicalString(byOperation.get(entry.observation.operationId) ?? {}, ["merchant_id"]);
    return id ? [id] : [];
  });
  const merchantRead = async () => {
    const merchantRows = await repository.loadEntityRows("merchants", "merchant_id", [...new Set(merchantIds)]);
    const keys = [...new Set(merchantRows.flatMap(row => {
      const key = optionalCanonicalString(row, ["activity_key"]);
      return key ? [key] : [];
    }))];
    const activities = await repository.loadEntityRows("merchantActivities", "activity_key", keys);
    const activityLabels = new Map(activities.map(row => [String(row.activity_key), String(row.label ?? "")]));
    return new Map(merchantRows.map(row => [String(row.merchant_id), activityLabels.get(String(row.activity_key))]));
  };
  const outingSources = entries.flatMap(entry => {
    if (entry.fixed || !entry.operation) return [];
    const post = variablePost(entry);
    return post === "activities" || post === "restaurants" || post === "uncategorized"
      ? [{ operationId: entry.operation.id, momentId: entry.momentId }] : [];
  });
  const purchaseKeys = [...new Set(missing.flatMap(entry => entry.componentKey ?? []))];
  const purchaseRead = async () => {
    const categories = new Map<string, Set<string>>();
    for (let start = 0; start < purchaseKeys.length; start += 100) {
      const { data, error } = await client.from("purchase_event_memberships")
        .select("canonical_component_key, purchase:purchase_events!purchase_event_memberships_event_household_fk!inner(subcategory_id)")
        .eq("household_id", authorized.householdId).eq("membership_kind", "CONSUMPTION_COMPONENT")
        .eq("purchase.purchase_visibility", "DEFAULT").in("canonical_component_key", purchaseKeys.slice(start, start + 100));
      if (error) return new Map<string, string>();
      for (const row of data ?? []) {
        const purchase = Array.isArray(row.purchase) ? row.purchase[0] : row.purchase;
        const label = subcategories.labels[String(purchase?.subcategory_id)];
        if (!label) continue;
        const key = String(row.canonical_component_key);
        const set = categories.get(key) ?? new Set<string>();
        set.add(label);
        categories.set(key, set);
      }
    }
    return new Map([...categories].flatMap(([key, set]) => set.size === 1 ? [[key, [...set][0]!] as const] : []));
  };
  const review = repository.loadRealizedReview(authorized.householdId, month).then(parseRealizedReview).catch(() => undefined);
  const [outings, historical, purchaseCategories, merchantActivities] = await Promise.all([
    readRealizedOutingContexts(repository, outingSources, people, true, async eventMonth => new Map(realizedEventAttendees(
      eventMonth === month ? await review : await repository.loadRealizedReview(authorized.householdId, eventMonth)
        .then(parseRealizedReview).catch(() => undefined),
    )), authorized.householdId).catch(() => undefined),
    missing.length ? repository.loadHistoricalExpenseCategoryRows({
      start: parseLocalDate((closedMonths[0] ?? month) + "-01"),
      endExclusive: parseLocalDate(addMonths(parseYearMonth(closedMonths.at(-1) ?? month), 1) + "-01"),
    }).then(rows => indexHistoricalExpenseCategories(rows.flatMap(row => {
      const merchant = optionalCanonicalString(row, ["marchand"]);
      const subcategory = subcategories.labels[String(row.subcategory_id)];
      return merchant && subcategory && knownMonths.has(String(row.date_bancaire).slice(0, 7)) ? [{ merchant, subcategory }] : [];
    }))).catch(() => new Map<string, string>()) : new Map<string, string>(),
    purchaseRead().catch(() => new Map<string, string>()),
    merchantRead().catch(() => new Map<string, string>()),
  ]);
  const reviewedByOperation = Map.groupBy(((await review)?.cards ?? []).flatMap(card =>
    card.operationIds.map(operationId => ({ operationId, card }))), item => item.operationId);
  return projectRealizedBudgetPosts(entries.map(entry => {
    const record = byOperation.get(entry.observation.operationId) ?? {};
    const reviewed = reviewedByOperation.get(entry.observation.operationId);
    const card = reviewed?.length === 1 ? reviewed[0]?.card : undefined;
    const outing = outings?.get(entry.observation.operationId);
    const hint = !entry.fixed ? resolveRealizedExpenseCategory({
      subcategory: entry.observation.subcategory,
      sourceSubcategory: entry.componentKey?.startsWith("operation:") && record.operation_mixte !== true
        ? subcategories.labels[String(record.subcategory_id)] : undefined,
      purchaseSubcategory: purchaseCategories.get(entry.componentKey ?? ""),
      linkedActivity: outing?.activityType,
      linkedActivityInferred: outing?.inferred,
      reviewedActivity: card?.activity,
      merchant: entry.observation.merchant ?? "",
      bankLabel: optionalCanonicalString(record, ["libelle_bancaire"]) ?? "",
      description: optionalCanonicalString(record, ["description_precise"]),
      merchantActivity: merchantActivities.get(String(record.merchant_id)),
      mixed: record.operation_mixte === true,
    }, historical) : undefined;
    const resolved = hint ? { ...entry, post: hint.post, observation: { ...entry.observation, subcategory: hint.label } } : entry;
    const post = entry.fixed ? "fixed" : variablePost(resolved);
    const context = post === "activities" || post === "restaurants"
      ? (outing && (!outing.inferred || hint?.deduction) ? outing : undefined)
        ?? (card ? { id: "review:" + card.id, title: card.label } : undefined) : undefined;
    if (!entry.operation || (!context && !hint)) return resolved;
    return { ...resolved, operation: { ...entry.operation, outing: context, deduction: hint?.deduction,
      subtitle: hint?.label ?? entry.operation.subtitle, illustration: hint?.illustration ?? entry.operation.illustration } };
  }), observedGroceryBenefits, commute, month);
}
