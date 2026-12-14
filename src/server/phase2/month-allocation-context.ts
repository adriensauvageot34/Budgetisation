import "server-only";

import Big from "big.js";
import { createCanonicalReadClient } from "@/server/canonical/client";
import { getBootstrapSession } from "@/server/bootstrap/context";
import { forecastWindowMonths } from "@/app/mois-a-venir/month-entry";
import { plannerDigest } from "@/domain/phase2/planner/json";
import { savingsGoalRef } from "@/domain/phase2/savings-goals";
import { allocationPosts, allocationReference, allocationTargets, seedAllocation, type AllocationDraft, type AllocationFacts,
  type AllocationSource, type SavedAllocation } from "@/domain/phase2/month-allocation";
import { allocationCashReading, type AllocationInsights } from "@/domain/phase2/month-allocation-insights";
import { objectiveSavingsReservations, readMonthInputs } from "./month-inputs";
import { readSavingsGoalSummaries } from "./savings-goals";
import { objectiveActivityFacts } from "./objective-activity-facts";
import { readConsumableReferences, readConsumableTickets } from "./objective-consumables";
import { loadGlobalV2PersonaEditorialReadModel } from "@/server/query/global-v2-production-loader";
import { emptyActivityPlan, type ActivityPlan, type ConsumableStock, type InventoryKey } from "@/domain/phase2/month-activity-plan";
import { parseMonthDecisionSettings } from "@/domain/phase2/month-decision-contract";
import { readPlanningMonthForecast } from "./month-planning-read";
import { createMonthSourceCache } from "./month-source-cache";
import { readMonthPredictionEvidence } from "./month-prediction-evidence";
import { planningDate } from "./planning-date";
import { monthlyEffectiveSimulation } from "./planner/monthly-simulation-runtime";
import { readPlannedExpenses, type PlannedExpense } from "./planned-expenses";
import { projectPlannedExpenseCards } from "./planned-expense-cards";
import { categoryForecastEvidence, forecastBudgetReading, forecastDeviations, forecastEngaged, forecastLeisureEvidence, forecastLeisureRange, forecastWorkKeys, presentBudgetJourney, presentMinimumMonth, type ForecastEvidence } from "./forecast-budget-presentation";
import { readCancelledPlanCards } from "./planner/repository";
import { isForecastDate } from "@/domain/phase2/forecast-trial";
import { summarizeCardTracking, trackPlannedCards } from "./card-tracking";
import { bankExpenseTotal, estimatedMonthSpending } from "./forecast-spending-summary";
import { monthlyFuelKey, monthlyLeisureKey } from "./forecast-monthly-history";
import { matchesMonthGoalPost, planGoalFacts, projectForecastGoals } from "./month-goals";
import { projectForecastLeisureDetail } from "./forecast-leisure-detail";
import { matchesForecastCategory, type MonthPredictionEvidence } from "./remaining-month-forecast";
import { monthCashPath } from "./forecast-move";
import { forecastCards } from "./mobile-forecast-cards";
import { mobileCardFields } from "./mobile-outing-persistence";
import { readPlannedContextOptions } from "./planned-context";
import { forecastPlanContexts } from "./forecast-plan-contexts";
import { projectMobileBudgetHome } from "./mobile-budget-home";
import { plannedBudgetCharges } from "@/domain/phase2/planned-budget-funding";
import { addCalendarDays } from "./forecast-opportunities";

const cents = (value: string | null | undefined) => value == null ? 0 : Number(new Big(value).times(100).round(0).toString());
const committed = (e?: ForecastEvidence) => Math.max(0, cents(e?.paid) + cents(e?.laterPaid) + cents(e?.planned) + cents(e?.pending));

export async function allocationContext(auth: Awaited<ReturnType<typeof getBootstrapSession>>, month: string, withTickets = false,
  withMobileHome = false, recentPayment = false) {
  const { context, session } = auth;
  const household = context.household;
  if (!household || !forecastWindowMonths.includes(month)) throw new TypeError("ALLOCATION_MONTH_INVALID");
  const { householdId, timezone } = household, { supabase } = session;
  const today = planningDate(timezone);
  const recent = recentPayment && month >= addCalendarDays(today, -14).slice(0, 7);
  if ((!recent && month < today.slice(0, 7)) || context.periods.some(period => period.month === month + "-01" && period.isClosed))
    throw new TypeError("ALLOCATION_MONTH_CLOSED");
  const client = createCanonicalReadClient();
  const cache = createMonthSourceCache(supabase, context, month);
  const [direct, stored, expenses, savingsGoals, profiles, templates, references] = await Promise.all([
    readPlanningMonthForecast(client, householdId, month,
      readMonthPredictionEvidence(client, householdId, month, false, { asOfDate: today, timezone, cache }), "full", cache),
    readMonthInputs(supabase, householdId, month, {}),
    readPlannedExpenses(supabase, householdId, month),
    readSavingsGoalSummaries(supabase, householdId),
    loadGlobalV2PersonaEditorialReadModel().catch(() => undefined),
    allocationTemplates(auth, month).catch(() => []),
    readConsumableReferences(client, householdId, context.persons, today).catch(() => ({})),
  ]);
  const effective = await monthlyEffectiveSimulation(supabase, householdId, month,
    { forecast: direct, monthInputs: stored.inputs, externalIntents: expenses, asOfDate: today });
  const reading = await buildAllocationReading(effective.expenses, withTickets, withMobileHome);
  return { ...reading, previewExpenses: (rows: readonly PlannedExpense[]) => buildAllocationReading(rows, false, false) };

  async function buildAllocationReading(rows: readonly PlannedExpense[], includeTickets: boolean, includeHome: boolean) {
    const forecast = effective.forecast;
    const evaluation = effective.evaluate(effective.inputs, rows);
    const scenario = evaluation.scenario, plan = scenario.economicPlan;
    const prediction = scenario.spendingPrediction ?? plan?.narrative.prediction;
    const cards = projectPlannedExpenseCards(rows, today, scenario.observationMatches);
    const evidence = forecast.predictionEvidence;
    const observed = evidence?.currentEconomicEntries.filter(row => row.date.startsWith(month) && row.date <= today) ?? [];
    const journey = presentBudgetJourney(scenario, forecast.referencePlan, cards);
    const namedFunding = new Map(cards.flatMap(card => {
      if (!card.context.budgetFunding || card.observedMatch || card.status !== "PLANNED" && !card.context.mobilePayment) return [];
      const charges = plannedBudgetCharges(card.context.budgetFunding, card.costItems);
      return charges ? [[card.id, charges] as const] : [];
    }));
    // Keep the existing scenario for the economic total. Reuse its engagement projection
    // without these cards before attributing their explicit per-line funding once.
    const baseline = namedFunding.size
      ? effective.evaluate(effective.inputs, rows.filter(card => !namedFunding.has(card.id))) : evaluation;
    const baselineScenario = baseline.scenario;
    const baselinePrediction = baselineScenario.spendingPrediction ?? baselineScenario.economicPlan?.narrative.prediction;
    const baselineCards = cards.filter(card => !namedFunding.has(card.id));
    const baselineJourney = namedFunding.size ? presentBudgetJourney(baselineScenario, forecast.referencePlan, baselineCards) : journey;
    const assigned = (key: typeof allocationPosts[number]) => [...namedFunding.values()].reduce((sum, charges) => sum + (charges.get(key) ?? 0), 0);
    const goalsFor = (useBaseline: boolean) => {
      const goalCards = useBaseline ? baselineCards : cards;
      const goalJourney = useBaseline ? baselineJourney : journey;
      const goalPrediction = useBaseline ? baselinePrediction : prediction;
      const preview = useBaseline ? baseline.preview : evaluation.preview;
      return projectForecastGoals({ month, settings: stored.inputs.decision,
        prediction: goalPrediction, reference: forecast.referencePlan, cards: goalCards,
        observed, margin: goalJourney.amounts.margin, controlled: effective.ownership.categoryKeys, partial: !!goalPrediction?.currentImportsMissing,
        goalPlan: preview ? planGoalFacts(preview) : undefined, journey: goalJourney,
        history: evidence?.history.economicEntries, completeMonths: evidence?.completeMonths,
        activityReference: { closedMonths: evidence?.history.closedMonths ?? evidence?.completeMonths ?? [],
          leisure: projectForecastLeisureDetail(evidence, month, today, observed, goalCards) },
      });
    };
    const goals = goalsFor(false);
    const baselineGoals = namedFunding.size ? goalsFor(true) : goals;
    const restaurantCategories = prediction?.optional.filter(row => row.key === "household-restaurants") ?? [];
    const restaurant = restaurantCategories[0];
    const restaurantCommitted = committed(categoryForecastEvidence(baselinePrediction?.optional.filter(row => row.key === "household-restaurants") ?? [], baselineCards));
    const activity = goals.activities;
    const nonRestaurantCommitted = Math.max(0, committed(baselineJourney.evidence?.leisure) - restaurantCommitted);
    const activitiesCommitted = Math.min(nonRestaurantCommitted,
      Math.max(0, cents(baselineGoals.activities?.observed) + cents(baselineGoals.activities?.planned) + cents(baselineGoals.activities?.reserved)));
    // Split the leisure provision once. Charges outside it stay in the protected remainder.
    const leisure = Math.max(0, cents(journey.amounts.leisure));
    const restaurants = Math.min(leisure, cents(restaurant?.projectedMonth.central ?? goals["household-restaurants"]?.projected));
    const activities = Math.min(leisure - restaurants, cents(activity?.projected));
    const minimum = presentMinimumMonth(scenario, cards);
    const groceryFloor = cents(minimum?.rows.find(row => row.key === "groceries")?.amount);
    const baselinePosts = Object.fromEntries(allocationPosts.map(key => {
      if (key === "household-restaurants") return [key, { estimate: restaurants, engaged: restaurantCommitted + assigned(key), floor: 0,
        low: restaurant && cents(restaurant.projectedMonth.low), high: restaurant && cents(restaurant.projectedMonth.high) }];
      if (key === "activities") return [key, { estimate: activities, engaged: activitiesCommitted + assigned(key), floor: 0,
        low: activity?.estimatedRange && cents(activity.estimatedRange.low), high: activity?.estimatedRange && cents(activity.estimatedRange.high) }];
      if (key === "other-leisure") return [key, { estimate: leisure - restaurants - activities,
        engaged: nonRestaurantCommitted - activitiesCommitted + assigned(key), floor: 0 }];
      const reading = goals[key], range = journey.postRanges?.[key];
      return [key, { estimate: Math.max(0, cents(journey.amounts[key])),
        engaged: committed(baselineJourney.evidence?.[key]) + assigned(key),
        floor: key === "groceries" ? groceryFloor : key === "vehicle" ? cents(prediction?.fuelUse?.commute?.low) : 0,
        low: range?.low == null ? undefined : cents(range.low), high: range?.high == null ? undefined : cents(range.high),
        ...(reading?.estimatedRange && !range ? { low: cents(reading.estimatedRange.low), high: cents(reading.estimatedRange.high) } : {}),
      }];
    })) as AllocationFacts["posts"];
    const owned = new Set(effective.ownership.categoryKeys);
    const ownershipKeys: Partial<Record<typeof allocationPosts[number], readonly string[]>> = {
      ...forecastWorkKeys, vehicle: [monthlyFuelKey, "manon-work-mobility"], activities: [monthlyLeisureKey], "other-leisure": [monthlyLeisureKey],
    };
    const posts = Object.fromEntries(allocationPosts.map(key => {
      const row = baselinePosts[key];
      return [key, (ownershipKeys[key] ?? [key]).some(ref => owned.has(ref))
        ? { ...row, floor: Math.max(row.floor, row.estimate) } : row];
    })) as AllocationFacts["posts"];
    const saved = stored.inputs.decision!.allocation;
    const objectiveIds = new Set(objectiveSavingsReservations(saved).map(row => row.id));
    const savingsItems = plan?.savingsAllocations.items ?? [];
    const projectedSavings = savingsItems.filter(item => objectiveIds.has(item.id)).reduce((sum, item) => sum + cents(item.amount), 0);
    const fixed = cents(journey.amounts.fixed), totalSavings = cents(journey.amounts.savings);
    const savings = Math.max(0, totalSavings - projectedSavings);
    const central = evaluation.economicKnown && journey.amounts.resources !== null && journey.amounts.margin !== null
      ? cents(journey.amounts.resources) : null;
    const low = scenario.planningReference.resourceRange?.low;
    const prudent = central === null || low == null ? null : Math.min(central, cents(low));
    const protectedOther = central === null ? 0 : Math.max(0,
      central - cents(journey.amounts.margin) - fixed - totalSavings - allocationPosts.reduce((sum, key) => sum + posts[key].estimate, 0));
    const sources: AllocationSource[] = [];
    for (const card of cards) {
      if (card.context.cancelledAt || card.context.noExpense || card.context.savingsFunding || card.context.project?.unpricedComponents?.length
        || !(card.familyKey === "outing" || card.familyKey === "activity" || card.familyKey === "food" && card.subtypeKey === "restaurant")) continue;
      const covered = cents(card.observedMatch?.observedEconomic ?? card.grossCost);
      if (covered > 0) sources.push({ id: "card:" + card.id, label: card.title, covered, engaged: covered, kind: "outing" });
    }
    const reservations = Map.groupBy(savingsItems.filter(item => !objectiveIds.has(item.id)), item => item.annualGoalRef ?? item.id);
    for (const [id, items] of reservations) {
      const covered = items.reduce((sum, item) => sum + cents(item.amount), 0);
      if (covered > 0) sources.push({ id: id.startsWith(savingsGoalRef) ? id : "saving:" + id,
        label: items[0]!.label, covered, engaged: covered, kind: "savings" });
    }
    const trackedCards = cards.filter(card => !card.context.cancelledAt && !card.context.noExpense)
      .map(card => ({ id: "card:" + card.id, label: card.title,
        cents: Math.max(0, cents(card.grossCost)), date: card.plannedDate }));
    const partialReasons = [
      ...(prediction?.currentImportsMissing ? ["Le relevé courant ne couvre pas toutes les opérations de ce mois."] : []),
      ...(plan?.resources.some(item => item.amount === null) ? ["Des revenus attendus restent à chiffrer."] : []),
      ...(cards.some(card => !!card.context.project?.unpricedComponents?.length)
        ? ["Des postes de cartes enregistrées restent à chiffrer."] : []),
    ];
    const facts: AllocationFacts = { central, prudent, fixed, savings, protectedOther, posts, sources, trackedCards,
      activityPlan: { ...objectiveActivityFacts(evidence, prediction, observed, savingsGoals, profiles), references },
      partial: partialReasons.length > 0 };
    const settings = stored.inputs.decision!;
    const defaults: ActivityPlan["products"] = {};
    const inheritedStock: ConsumableStock = {};
    const purchaseHistory: NonNullable<NonNullable<AllocationFacts["activityPlan"]>["purchaseHistory"]> = {};
    for (const template of templates) {
      for (const [key, row] of Object.entries(template.stock ?? {})) {
        const product = key as InventoryKey;
        if (row && !inheritedStock[product]) inheritedStock[product] = row;
      }
      for (const [key, row] of Object.entries(template.products ?? {})) {
        const product = key as InventoryKey;
        if (!row) continue;
        if (row.receipts?.length) purchaseHistory[product] = [...(purchaseHistory[product] ?? []), ...row.receipts].slice(0, 24);
        if (defaults[product]) continue;
        const { included: _coveredLastMonth, receipts: _pastPurchases, ...reference } = row;
        defaults[product] = { ...reference, state: row.state === "buy" ? "soon" : row.state };
      }
    }
    const draft = saved ?? seedAllocation(facts, settings.categoryTargets, settings.goal);
    const products = { ...defaults, ...draft.activityPlan?.products };
    const extra = settings.conditionalIncome === undefined ? draft.activityPlan?.extra : settings.conditionalIncome ?? undefined;
    const readyDraft = Object.keys(products).length || draft.activityPlan || extra
      ? { ...draft, activityPlan: { ...emptyActivityPlan(), ...draft.activityPlan, products, extra } } : draft;
    // Compare the values used to draft and validate the month.
    const revisionFor = (updatedAt: string | null) =>
      plannerDigest([month, updatedAt, JSON.parse(JSON.stringify(facts)), JSON.parse(JSON.stringify(defaults)), inheritedStock, purchaseHistory]);
    const revision = revisionFor(stored.updatedAt);
    const cashPath = monthCashPath(scenario);
    const payday = plan?.bankCash.incomeOccurrences.filter(item => item.state === "EXPECTED" && item.date && item.date >= today)
      .map(item => item.date!).sort()[0] ?? null;
    const insights: AllocationInsights = { today, history: allocationObservedHistory(evidence, today),
      cash: allocationCashReading(cashPath, today, payday) };
    const tickets = includeTickets ? await readConsumableTickets(client, observed) : [];
    const bankBalance = plan?.bankCash.currentRealBankBalance ?? scenario.planningReference.balance;
    const planCards = includeHome && evaluation.preview && effective.semanticState ? forecastPlanContexts(evaluation.preview, effective.semanticState) : [];
    // Only the authenticated monthly reader needs the detailed forecast. Keep unknown values null.
    async function mobileForecast(board = false) {
      const amount = (value?: string | null) => value == null ? null : cents(value);
      const spending = estimatedMonthSpending(scenario, forecast, cards, today);
      const tracked = trackPlannedCards(month, today, cards, planCards);
      const tracking = summarizeCardTracking(tracked);
      async function boardRows() {
        const [all, retired] = await Promise.all([
          readPlannedExpenses(supabase, householdId, month, { includeCancelled: true }),
          readCancelledPlanCards(supabase, householdId, month),
        ]);
        const reference = new Map(rows.map(row => [row.id, row]));
        const cancelled = all.filter(row => row.context.cancelledAt && !reference.has(row.id));
        const versions = new Map([...rows, ...cancelled].map(row => [row.id, row.updatedAt]));
        const current = [...tracked, ...trackPlannedCards(month, today,
          projectPlannedExpenseCards(cancelled, today, []), [])];
        const ids = new Set(current.map(card => card.id));
        return [
          ...current.map(card => {
            const source = reference.get(card.id);
            const independent = !planCards.some(plan => plan.id === card.id) && card.lane !== "evidence"
              && !source?.context.agenda && !source?.context.mobilePayment;
            const candidates = independent && (card.lane === "overdue" || card.lane === "human")
              ? scenario.economicPlan?.observationCandidates[card.id] ?? [] : [];
            return { id: card.id, title: card.label, date: card.date, amount: amount(card.amount),
              lane: card.lane, missing: card.missing, proof: card.proof,
              version: independent ? versions.get(card.id) : undefined,
              editableFields: independent && source ? mobileCardFields(source, people) : undefined,
              candidates: candidates.slice(0, 3).map(row => ({ key: row.kind + ":" + row.id,
                date: row.date, label: row.label, amount: amount(row.amount) })) };
          }),
          ...retired.filter(row => !ids.has(row.id)).map(row => ({
            id: row.id, title: row.label, date: isForecastDate(row.date) ? row.date : null, amount: null, lane: "lost" as const })),
        ];
      }
      const steps = forecastBudgetReading(journey.amounts, {}, journey.postRanges).map(step => {
        const leisure = step.id === "leisure";
        const range = leisure ? forecastLeisureRange(journey.amounts, journey.postRanges) : journey.postRanges?.[step.id];
        const proof = leisure ? forecastLeisureEvidence(journey) : journey.evidence?.[step.id];
        const engaged = forecastEngaged(proof);
        return { key: step.id, estimate: amount(step.amount), low: amount(range?.low), high: amount(range?.high),
          after: amount(step.remaining), afterLow: amount(step.remainingRange?.[0]), afterHigh: amount(step.remainingRange?.[1]),
          bank: amount(engaged?.bank), paid: amount(engaged?.paid),
          planned: amount(engaged?.planned), pending: amount(engaged?.pending), due: amount(engaged?.due),
          estimated: amount(proof?.estimated) };
      });
      const people = context.persons.filter(person => person.status === "active");
      const options = board ? await readPlannedContextOptions(client, householdId, people).catch(() => null) : null;
      const entries = await forecastCards({
        cards, plans: planCards, entries: mobileHome?.calendarEntries ?? [], people, today, month, timezone,
        fields: new Map(effective.semanticState?.contexts.map(row => [row.contextOccurrenceId, row.fields] as const) ?? []),
        places: async () => options?.places ?? (await readPlannedContextOptions(client, householdId, people)).places,
      });
      return {
        cards: entries,
        ...(board ? { board: await boardRows(), guestsEnabled: true,
          placeNames: [...new Set((options?.places ?? []).map(place => place.name))].slice(0, 120), participantNames: people.map(row => row.displayName)
          .filter((name, _, names) => names.indexOf(name) === names.lastIndexOf(name)) } : {}),
        steps, spending: { low: amount(spending.low), high: amount(spending.high), estimate: amount(spending.central),
          human: amount(tracking.humanAmount), bank: amount(bankExpenseTotal(evidence, month, today)) },
        tight: minimum && { amount: amount(minimum.amount), fixed: amount(minimum.fixed), repairs: amount(minimum.repairTotal),
          rows: minimum.rows.map(row => ({ label: row.label, amount: amount(row.amount) })) },
        deviations: month === today.slice(0, 7) ? forecastDeviations(scenario).map(({ category, gap }) => ({
          label: category.label, gap: amount(gap), observed: amount(category.observedEconomic), usual: amount(category.usualAtThisPoint),
        })) : [],
      };
    }
    const mobileHome = includeHome ? projectMobileBudgetHome({
      month, today, timezone, cards, fixed: plan?.certainOutflows.items ?? [], coverage: evidence?.coverageBySource,
      createdAtById: new Map(rows.map(row => [row.id, row.createdAt])),
      lastBankBalance: [
        bankBalance.status === "KNOWN" && bankBalance.asOfDate ? { amount: bankBalance.amount, asOfDate: bankBalance.asOfDate } : null,
        stored.inputs.openingBalance, evidence?.manualBankBalanceObservation,
      ]
        .filter((row): row is NonNullable<typeof row> => !!row && row.asOfDate <= today)
        .sort((a, b) => b.asOfDate.localeCompare(a.asOfDate))[0],
      planCards,
      linkedCards: new Set([
        ...(evaluation.preview?.compiled.contexts.flatMap(row => row.externalIntentId ? [row.externalIntentId] : []) ?? []),
        ...(evaluation.preview?.compiled.journeys.flatMap(row => row.externalExpenseId ? [row.externalExpenseId] : []) ?? []),
      ]),
    }) : undefined;
    return { facts: { ...facts, activityPlan: { ...facts.activityPlan!, purchaseHistory, tickets } },
      revision, revisionFor, saved, draft: readyDraft, insights, templates: templates.filter(row => row.envelopes !== undefined),
      stock: { ...inheritedStock, ...settings.consumableStock }, stored, supabase, householdId, userId: session.user.id,
      today, owned, assertCurrent: effective.assertCurrent, cardScope: includeHome ? effective : undefined,
      cashPath, bankBalance,
      nextFixed: plan?.certainOutflows.items.filter(row => row.date && row.date >= today && row.state !== "OBSERVED" && row.state !== "CANCELLED")
        .sort((a, b) => a.date!.localeCompare(b.date!)).find(row => cents(row.amount) >= 5000) ?? null,
      savingsGoals, mobileHome, mobileForecast: includeHome ? mobileForecast : undefined, partialReasons,
      range: journey.range };
  }
}

function allocationObservedHistory(evidence: MonthPredictionEvidence | undefined, today: string): AllocationInsights["history"] {
  if (!evidence) return {};
  const closed = new Set((evidence.history.closedMonths ?? evidence.completeMonths ?? [])
    .filter(month => month < today.slice(0, 7)));
  const groups = Map.groupBy(evidence.history.economicEntries.filter(row => closed.has(row.date.slice(0, 7))), row => row.date.slice(0, 7));
  const months = [...groups.keys()].sort().reverse();
  return Object.fromEntries(allocationPosts.map(key => {
    const samples = [];
    for (const month of months) {
      const entries = groups.get(month)!.filter(row => {
        if (key === "other-leisure") return matchesForecastCategory(monthlyLeisureKey, row) && !matchesMonthGoalPost("activities", row);
        if (key === "work-adrien" || key === "work-manon")
          return forecastWorkKeys[key].some(category => matchesForecastCategory(category, row));
        return matchesMonthGoalPost(key, row);
      });
      if (!entries.length || entries.some(row => row.amountStatus === "PARTIAL")) continue;
      const unique = new Map(entries.map(row => [row.purchaseEventId ?? row.canonicalComponentKey ?? row.operationId, row.amount]));
      const amount = new Big(0);
      samples.push({ month, cents: cents([...unique.values()].reduce((sum, value) => sum.plus(value), amount).toFixed(2)) });
      if (samples.length === 3) break;
    }
    return [key, samples.reverse()];
  }));
}

export async function allocationTemplates(auth: Awaited<ReturnType<typeof getBootstrapSession>>, month: string) {
  const household = auth.context.household;
  const previous = forecastWindowMonths.filter(key => key < month).map(key => key + "-01");
  if (!household || !previous.length) return [];
  const { data, error } = await auth.session.supabase.from("phase2_month_inputs").select("target_month,payload")
    .eq("household_id", household.householdId).in("target_month", previous).order("target_month", { ascending: false });
  if (error) throw error;
  return (data ?? []).flatMap(row => {
    const { allocation, consumableStock } = parseMonthDecisionSettings(row.payload?.decision);
    return allocation || consumableStock ? [{ month: row.target_month.slice(0, 7), minimum: allocation?.minimum, envelopes: allocation?.envelopes,
      products: allocation?.activityPlan?.products, stock: consumableStock }] : [];
  });
}

export function savedAllocation(facts: AllocationFacts, draft: AllocationDraft, existing: SavedAllocation | undefined, today: string): SavedAllocation {
  const targets = allocationTargets(facts, draft);
  return { ...draft, targets, opening: existing?.opening ?? { date: today, targets }, updatedOn: today,
    reference: allocationReference(facts) };
}
