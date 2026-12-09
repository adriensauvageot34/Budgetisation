import type { ForecastPlanContext } from "@/server/phase2/forecast-plan-contexts";
import { projectForecastGoals, type PlanGoalFacts } from "@/server/phase2/month-goals";
import { savingsGoalRef } from "@/domain/phase2/savings-goals";
import type { ForecastSavingsProject } from "@/server/phase2/forecast-savings";
import type { ForecastSavingsPayment } from "@/server/phase2/savings-goals";
import { forecastCalendarDay, forecastFocusHref, forecastGoalHref, forecastPaymentHref, returnToForecast, type ForecastFocus } from "./forecast-links";
import { ForecastFundingChoice, ForecastTiming } from "./forecast-connections";
import { ForecastProject, ForecastProjectPayments } from "./forecast-project";
import connectionStyles from "./forecast-connections.module.css";
import type { LinkedSavingsPurchases } from "@/server/phase2/month-inputs";
import { savingsMoney } from "@/domain/phase2/savings-goals";
import type { MonthScenario } from "@/server/phase2/month-scenario";
import type { MonthForecastSnapshot } from "@/server/phase2/month-forecast-snapshot";
import { economicObservationIdentity, economicObservations } from "@/server/phase2/planned-observation-reconciliation";
import { matchesForecastCategory } from "@/server/phase2/remaining-month-forecast";
import type { EconomicReferenceEntry, StatisticalComponent } from "@/server/phase2/month-reference";
import type { ReactNode } from "react";
import { ForecastGoalComparison, MonthGoalProgress } from "./month-goal-controls";
import { ResourceEditor } from "./resource-editor";
import { PlannedExpensesControl } from "./planned-expenses-control";
import type { PlannedExpenseCard } from "./planned-expenses-projection";
import type { PlannedPlaceOption } from "@/domain/phase2/planned-places";
import type { PlannedVehicleEstimate } from "@/server/phase2/planned-context";
import { RemainingForecastMethod } from "./month-narrative-cards";
import { parseMonthDecisionSettings, type MonthDecisionSettings } from "@/domain/phase2/month-decision-contract";
import { projectMonthDecision } from "@/server/phase2/month-decision-projection";
import type { ForecastCheckpoint } from "@/server/phase2/forecast-memory";
import { MonthSavingsSection } from "./month-savings-section";
import { BankStockCard } from "./bank-stock-card";
import { MonthControlLink } from "./month-control-center";
import { ForecastDashboard, ForecastFacts, ForecastLines, type ForecastModule, type ForecastRow } from "./forecast-dashboard";
import { BenefitPostFunding, ForecastBenefitWallets } from "./forecast-benefit-wallets";
import { ForecastBreakdown } from "./forecast-breakdown";
import { ForecastPost, ForecastPostOperations, type ForecastPostOperation } from "./forecast-post";
import { budgetModules, day, ForecastBudgetSummary, ForecastTryPurchase, forecastMoney } from "./forecast-budget";
import { categoryForecastEvidence, difference, essentialStageKeys, forecastWorkKeys, presentBudgetJourney, presentForecastDecision, presentMinimumMonth } from "@/server/phase2/forecast-budget-presentation";
import { leisureForecastKeys, monthlyFuelKey } from "@/server/phase2/forecast-monthly-history";
import { composerCalendarHref } from "./month-entry";
import { monthLabel } from "./composer/display";
import Link from "next/link";
import { ForecastDateTrial, ForecastJump, type ForecastTrialAction } from "./forecast-decision";
import { previewForecastMoves } from "./actions";
import { canMoveForecastExpense, monthCashPath } from "@/server/phase2/forecast-move";
import { total } from "@/server/phase2/forecast-budget-presentation";
import { forecastModulation } from "./forecast-modulation";
import { forecastAdjustableRemainder } from "@/server/phase2/forecast-adjustments";
import { readGroceryRhythm } from "@/server/phase2/grocery-rhythm";
import { ForecastGroceryRemainder } from "./forecast-adjustment-controls";
import { summarizeCardTracking, trackPlannedCards } from "@/server/phase2/card-tracking";
import { bankExpenseTotal, estimatedMonthSpending } from "@/server/phase2/forecast-spending-summary";
import { projectForecastLeisureDetail } from "@/server/phase2/forecast-leisure-detail";
import { isAdditionalMonthGoalPost } from "@/domain/phase2/month-goal-tracking";
import { goalsHref } from "@/domain/phase2/month-allocation";
import { ForecastLeisureTiles } from "./forecast-leisure-detail";
import styles from "./forecast-dashboard.module.css";

const wholeEuros = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR", maximumFractionDigits: 0 });
const exactEuros = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR" });
const money = (value: string | number | null, exact = false) => value === null ? "À confirmer" : (exact ? exactEuros : wholeEuros).format(Number(value));
export const statisticalLabels: Readonly<Record<string, string>> = {
  groceries: "Courses", "tobacco-vape": "Tabac & vape", "manon-work-mobility": "Trajets travail · Manon",
  "adrien-work-meals": "Repas travail · Adrien", "manon-work-meals": "Repas travail · Manon",
  "adrien-work-coffee": "Café travail · Adrien", "household-restaurants": "Restaurants du foyer",
};
const methodLabels: Record<string, string> = {
  MONTHLY_P25_MEDIAN_P75_12M: "Fourchette issue des 12 derniers mois (quartiles et médiane).",
  MONTHLY_P25_MEDIAN_P75: "Fourchette issue des mois de référence (quartiles et médiane).",
  WORKDAY_SCENARIO_OBSERVED_UNIT_COST: "Estimation à partir du coût observé par repas et des jours travaillés.",
  CANONICAL_MOBILITY_WORKDAY_SCENARIO: "Trajets domicile–travail et détour déjeuner, avec cinq jours sur site par semaine.",
  DECLARED_ATTRIBUTION_ONSITE_DAYS_X_DAILY_DISTRIBUTION: "Estimation à partir des jours sur site et des dépenses quotidiennes observées.",
};
const noteLabels: Record<string, string> = {
  "manon-work-meals": "Le montant central est le milieu de la fourchette de scénarios.",
  "manon-work-mobility": "Le montant correspond à l’essence consommée par les trajets.",
  "adrien-work-coffee": "L’attribution à Adrien est déclarée.",
};
const approximate = (value: string | number | null) => value === null ? money(null) : "≈ " + money(value);
function fuelRangeLabel(range: { low: string; central: string; high: string } | null) {
  if (!range) return "À confirmer";
  const center = forecastMoney(range.central);
  return range.low === range.high ? center : `${center} · ${forecastMoney(range.low)} à ${forecastMoney(range.high)}`;
}

function statisticalRow(part: StatisticalComponent): ForecastRow {
  const hasBounds = part.low !== null && part.high !== null;
  const amount = part.central === null ? null : String(part.central);
  return { id: part.key, label: statisticalLabels[part.key] ?? "Autre dépense",
    value: approximate(part.central),
    note: hasBounds ? "Fourchette estimée · " + money(part.low) + " à " + money(part.high) : undefined,
    evidence: { estimated: amount }, evidenceTotal: amount,
    detail: <ForecastPost amount={amount} focus={["Encore estimé", amount]} evidence={{ estimated: amount }} benchmark={part}>
      <ForecastBreakdown rows={[{ id: "estimate-method", label: "Comment l’estimation est calculée", detail: <>
        <p>{methodLabels[part.method] ?? "Estimation issue des références publiées."} {part.observationCount} observations.</p>
        {part.note && noteLabels[part.key] && <p>{noteLabels[part.key]}</p>}
        {part.provenance.length > 0 && <p>{part.provenance.join(" · ")}</p>}
      </> }]} />
    </ForecastPost>,
  };
}

export function MonthStory({ scenario, reference, targetMonth, plannedExpenses, persons, places, vehicle, prices, wallets, today, settings: rawSettings, memory = [], applied, draft, composerHref, readOnly = false, replayTrial, simulation, coverage, choicesToReview = 0, linkedSavingsPurchases = [], savingsPayments = [], savingsProjects = [], initialFocus, trialScope, planCards = [], draftCards, observedEntries = [], controlledCategories = [], predictionEvidence, calibration, goalPlan }: {
  goalPlan?: PlanGoalFacts;
  controlledCategories?: readonly string[];
  planCards?: readonly ForecastPlanContext[];
  draftCards?: readonly ForecastPlanContext[];
  predictionEvidence?: MonthForecastSnapshot["predictionEvidence"];
  calibration?: MonthForecastSnapshot["calibration"];
  initialFocus?: ForecastFocus; trialScope?: string; savingsProjects?: readonly ForecastSavingsProject[]; savingsPayments?: readonly ForecastSavingsPayment[];
  scenario: MonthScenario; reference: MonthForecastSnapshot["referencePlan"]; targetMonth: string;
  settings?: MonthDecisionSettings; memory?: readonly ForecastCheckpoint[]; applied?: ReactNode;
  draft?: { composerHref: string; rootCount: number };
  composerHref?: string;
  readOnly?: boolean; replayTrial?: ForecastTrialAction; simulation?: boolean; coverage?: ReactNode; choicesToReview?: number;
  linkedSavingsPurchases?: LinkedSavingsPurchases; observedEntries?: readonly EconomicReferenceEntry[];
  plannedExpenses: readonly PlannedExpenseCard[]; persons: readonly { personId: string; displayName: string }[];
  places: readonly PlannedPlaceOption[]; vehicle: PlannedVehicleEstimate | null;
  prices: readonly import("@/domain/phase2/planned-contract").PlannedPriceSuggestion[]; today: string;
  wallets: readonly import("@/domain/phase2/planned-contract").PlannedWalletOption[];
}) {
  const originFor = (row: string, item?: string) => forecastFocusHref(targetMonth, { row, item });
  const plan = scenario.economicPlan;
  const activeGoals = savingsProjects.filter(goal => goal.eligible)
    .toSorted((a, b) => Number(b.reserved > 0) - Number(a.reserved > 0));
  const confirmedLinks = (card: PlannedExpenseCard) => card.observedMatch?.observedRef.kind === "OPERATION"
    ? savingsPayments.filter(payment => payment.operationId === card.observedMatch?.observedRef.id) : [];
  const prediction = scenario.spendingPrediction ?? plan?.narrative.prediction;
  const modulating = !readOnly || Boolean(replayTrial);
  const current = !readOnly && today.startsWith(targetMonth);
  const { certainOutflows, resources, balance } = scenario.planningReference;
  const decision = plan ? projectMonthDecision(plan, parseMonthDecisionSettings(rawSettings), targetMonth, today, plannedExpenses, memory) : null;
  const journey = presentBudgetJourney(scenario, reference, plannedExpenses);
  const minimum = presentMinimumMonth(scenario, plannedExpenses);
  const forecastDecision = presentForecastDecision(scenario, reference, plannedExpenses);
  const tracking = summarizeCardTracking(trackPlannedCards(targetMonth, today, plannedExpenses, draftCards ?? planCards));
  const leisureDetail = projectForecastLeisureDetail(predictionEvidence, targetMonth, today, observedEntries, plannedExpenses, planCards);
  const monthGoals = { month: targetMonth, report: projectForecastGoals({
    month: targetMonth, settings: rawSettings, prediction, reference, cards: plannedExpenses,
    observed: observedEntries.filter(row => row.date.startsWith(targetMonth) && row.date <= today),
    margin: journey.amounts.margin, partial: !!prediction?.currentImportsMissing || tracking.unpriced > 0,
    controlled: controlledCategories, history: predictionEvidence?.history.economicEntries,
    completeMonths: predictionEvidence?.completeMonths,
    goalPlan, journey,
    activityReference: { leisure: leisureDetail,
      closedMonths: predictionEvidence?.history.closedMonths ?? predictionEvidence?.completeMonths ?? [] },
  }), mode: !readOnly ? "edit" as const : simulation ? "trial" as const : "read" as const, composerHref };
  const spending = estimatedMonthSpending(scenario, { referencePlan: reference, predictionEvidence, calibration }, plannedExpenses, today);
  const references = new Map([...(reference?.necessary ?? []), ...(reference?.flexible ?? [])].map(part => [part.key, part]));
  const categories = (optional: boolean): ForecastRow[] => prediction
    ? (optional ? prediction.optional : prediction.essential).map(category => {
      const display = decision?.visible.categoryDisplay[category.key];
      const historical = category.monthlyHistory;
      const repere = historical ?? references.get(category.key);
      const evidence = categoryForecastEvidence([category], plannedExpenses);
      const remaining = category.remainingForecastEconomic.central;
      const focus = Number(remaining) === 0 && Number(evidence.planned) > 0
        ? ["Déjà prévu pour la suite", evidence.planned ?? null] as const : ["Encore estimé", remaining] as const;
      const sourceCards = plannedExpenses.filter(card => card.costItems.some(item => item.baselineKey === category.key)).slice(0, 2);
      const payments = current ? economicObservations(observedEntries.filter(item => item.date.startsWith(targetMonth) && item.date <= today
        && matchesForecastCategory(category.key, item))).sort((a, b) => b.date.localeCompare(a.date)) : [];
      return {
        id: category.key, label: category.label, value: forecastMoney(category.projectedMonth.central),
        evidence, evidenceTotal: category.projectedMonth.central,
        note: historical ? `Habituel · ${forecastMoney(historical.low)} à ${forecastMoney(historical.high)}` : undefined,
        detail: <ForecastPost amount={category.projectedMonth.central} focus={focus} evidence={evidence} benchmark={repere}
          context={prediction.currentImportsMissing ? "Imports partiels" : undefined}>
          <ForecastPostOperations title="Achats observés" rows={payments.map(item => ({
            id: economicObservationIdentity(item), label: item.merchant || item.subcategory || "Achat observé",
            date: item.date, amount: item.amount, status: "paid",
          }))} />
          {sourceCards.length > 0 && <div className={connectionStyles.goalLinks}>{sourceCards.map(card =>
            <ForecastJump key={card.id} row="projects" item={card.id}>Voir {card.title}</ForecastJump>)}</div>}
          {historical && <div>
            <ForecastFacts rows={[
              ["Fourchette prévue ce mois", `${forecastMoney(category.projectedMonth.low)} à ${forecastMoney(category.projectedMonth.high)}`],
              [current ? "Médiane des mois observés" : "Moyenne des mois observés", forecastMoney(current ? historical.central : historical.mean)],
              ...(category.minimumMonth ? [["Budget serré pour ce mois", forecastMoney(category.minimumMonth)] as const] : []),
              [`Plus bas observé · ${monthLabel(historical.minimumObservedMonth)}`, forecastMoney(historical.minimumObserved)],
            ]} />
            <small>{historical.months.length} mois avec des données utilisables. La fourchette habituelle contient la moitié centrale des montants observés.</small>
          </div>}
          {display && <ForecastBreakdown rows={[{ id: "estimate-method", label: "Comment l’estimation est calculée",
            detail: <RemainingForecastMethod category={category} display={display}
              control={readOnly ? undefined : decision?.categoryControls.find(candidate => candidate.key === category.key)}
              importsMissing={prediction.currentImportsMissing} /> }]} />}
        </ForecastPost>,
      };
    }) : (optional ? reference?.flexible ?? [] : reference?.necessary ?? []).map(statisticalRow);

  const essentialRows = categories(false), optionalRows = categories(true);
  const fuelUse = prediction?.fuelUse;
  const groceries = prediction?.essential.find(category => category.key === "groceries");
  const groceryRhythm = predictionEvidence && groceries
    ? readGroceryRhythm(predictionEvidence, targetMonth, today, !groceries.coverage.sufficientForExpiration) : null;
  const essentialDetail = (key: string) => essentialRows.find(row => row.id === key)?.detail
    ?? <p>Estimation à confirmer pour ce mois.</p>;
  const optionalDetail = (keys: readonly string[]) => {
    const rows = optionalRows.filter(row => keys.includes(row.id));
    return rows.length === 1 ? rows[0]!.detail : <ForecastBreakdown rows={rows} />;
  };
  const presentedOptionalKeys = new Set<string>([...forecastWorkKeys["work-adrien"], ...forecastWorkKeys["work-manon"], ...leisureForecastKeys]);
  const fixed = journey.evidence?.fixed ?? {};
  const chargeOperations: ForecastPostOperation[] = certainOutflows.items.filter(item => item.state !== "CANCELLED").map(item => {
    const status = item.state === "OBSERVED" ? "paid"
      : item.state === "OVERDUE_UNOBSERVED" || item.state === "PENDING_OBSERVATION" ? "pending" : "due";
    return { id: item.key, label: item.label, date: item.date, amount: status === "paid" ? item.observedAmount ?? item.amount : item.amount,
      status, estimatedDate: status === "due" && item.dateCertainty === "HISTORICAL_ESTIMATE",
      href: item.date ? forecastCalendarDay(item.date, originFor("fixed"), item.key) : undefined };
  });
  const resourceRow = (resource: typeof resources[number]): ForecastRow => ({
    id: resource.key, label: resource.label, value: forecastMoney(resource.amount),
    note: resource.pocket === "MEAL_BENEFIT" ? "Chargement du mois" : undefined,
    detail: <ResourceEditor resource={resource} targetMonth={targetMonth} controls={false} readOnly={readOnly}
      walletObservation={resource.key === "benefit:swile" ? scenario.benefitWallets.SWILE.latestObservation
        : resource.key === "benefit:edenred" ? scenario.benefitWallets.EDENRED.latestObservation : null} />,
  });
  const resourceRows = resources.filter(resource => resource.pocket !== "MEAL_BENEFIT").map(resourceRow);
  const benefitResources = resources.filter(resource => resource.pocket === "MEAL_BENEFIT");
  const benefitLoadings = benefitResources.map(resourceRow);
  const cardRows = plannedExpenses.map(card => {
    const origin = originFor("projects", card.id);
    const edit = composerHref && returnToForecast(composerHref + "&carte=" + encodeURIComponent(card.id), origin);
    const matched = card.observedMatch;
    const linked = confirmedLinks(card);
    const intendedGoal = card.context.savingsFunding && savingsProjects.find(goal => goal.id === card.context.savingsFunding?.goalId);
    const covered = plan?.savingsPurchaseCoverage?.[card.id];
    const canTry = (!readOnly || replayTrial) && canMoveForecastExpense(card, today, !!matched);
    const candidates = card.needsRealityConfirmation ? plan?.observationCandidates[card.id]?.slice(0, 3) ?? [] : [];
    const knownPrice = card.costItems.length > 0 && !card.context.project?.unpricedComponents?.length;
    return {
      id: card.id, label: card.title, value: knownPrice || matched ? forecastMoney(card.grossCost) : "À chiffrer",
      note: linked[0] ? savingsProjects.find(goal => goal.id === linked[0]?.goalId)?.label ?? "Cagnotte liée"
        : intendedGoal ? "Cagnotte · " + intendedGoal.label
          : matched ? "Observé" : card.needsRealityConfirmation ? "À vérifier" : day(card.plannedDate) + " · Prévu",
      detail: <>
        <div className={connectionStyles.cardLayout}>
          <div>
            <ForecastFacts rows={[[matched ? "Montant observé" : "Prix de la carte", knownPrice || matched ? forecastMoney(card.grossCost) : "À chiffrer"],
              ...(card.detail ? [[ "Inclus dans l’estimation", forecastMoney(card.detail.includedBaseline) ],
                [ "Effet supplémentaire sur le budget", forecastMoney(card.detail.additionalImpact) ]] as const : [])]} />
            {edit && !readOnly && !matched && <Link href={edit} prefetch={false}>Ouvrir cette carte dans Édition</Link>}
          </div>
          <ForecastTiming id={card.id} date={card.plannedDate} dateKind="card" origin={origin} item={card.id} />
        </div>
        {card.context.repair?.appointmentDate && <p>Rendez-vous au garage · {day(card.context.repair.appointmentDate)}</p>}
        {card.context.repair?.deposit && <p>Acompte · {day(card.context.repair.deposit.date)} · {forecastMoney(card.costItems.find(item => item.id === card.context.repair?.deposit?.costItemId)?.unitAmount ?? null)}</p>}
        {intendedGoal && <>
          <Link href={forecastGoalHref(targetMonth, intendedGoal.id, origin)} prefetch={false}>Voir la cagnotte · {intendedGoal.label}</Link>
          {!matched && <ForecastFacts rows={[
            ["Couvert par une réservation du mois", forecastMoney(covered ?? "0.00")],
            ["En plus des réservations", forecastMoney(difference(card.grossCost, covered ?? "0.00"))],
          ]} />}
          {matched?.observedRef.kind === "OPERATION" && linked.length === 0 && <p>Débit retrouvé. Ouvrez la cagnotte pour le rattacher comme achat réalisé.</p>}
        </>}
        {candidates.length > 0 && <div className={connectionStyles.comparison}>
          {candidates.map(candidate => {
            const href = candidate.kind === "OPERATION" ? forecastPaymentHref(candidate.date, candidate.id, origin) : undefined;
            return <div key={candidate.kind + candidate.id}><span>Paiement à vérifier · {day(candidate.date)}</span>
              <strong>{candidate.label} · {forecastMoney(candidate.amount)}</strong>
              <small>Écart avec la carte · {forecastMoney(knownPrice ? difference(candidate.amount, card.grossCost) : null)}</small>
              {href && <Link href={href} prefetch={false}>Examiner l’opération dans Cartes</Link>}</div>;
          })}
        </div>}
        {linked.map(payment => <ForecastProjectPayments key={payment.goalId} month={targetMonth}
          projectId={payment.goalId} payments={[payment]} origin={origin} />)}
        {linked.map(payment => <Link key={"goal:" + payment.goalId} href={forecastGoalHref(targetMonth, payment.goalId, origin)} prefetch={false}>Ouvrir la cagnotte liée</Link>)}
        {canTry && <ForecastDateTrial id={card.id} label={card.title} month={targetMonth} cutoff={today}
          date={card.plannedDate} composerHref={readOnly ? undefined : edit} />}
        {!readOnly && !matched && card.status === "PLANNED" && !card.needsRealityConfirmation && knownPrice && <ForecastFundingChoice month={targetMonth} cardId={card.id} origin={origin} />}
      </>,
    };
  });
  const adjustableCards = new Set(plannedExpenses.filter(card =>
    canMoveForecastExpense(card, today, !!card.observedMatch) &&
    (card.familyKey === "outing" || card.familyKey === "activity"
      || card.familyKey === "food" && ["restaurant", "fast_food"].includes(card.subtypeKey ?? "")
      || card.familyKey === "purchase" && ["clothing", "beauty", "tech", "gift"].includes(card.subtypeKey ?? "")))
    .map(card => card.id));
  const adjustable = (essential: boolean) => (essential ? prediction?.essential ?? [] : prediction?.optional ?? []).flatMap(category => {
    const control = decision?.categoryControls.find(row => row.key === category.key);
    return !controlledCategories.includes(category.key) && control?.capabilities.adjustability === "ADJUSTABLE" && control.capabilities.strategies.includes("REDUCE_AMOUNT")
      ? [{ key: category.key, label: category.label, available: forecastAdjustableRemainder(category) }] : [];
  });
  const groceryCard = plannedExpenses.find(card => card.status === "PLANNED" && !card.observedMatch
    && !card.needsRealityConfirmation && card.costItems.some(item => item.baselineKey === "groceries"));

  cardRows.push(...planCards.map(card => {
    const origin = originFor("projects", card.id);
    const edit = composerHref && returnToForecast(composerHref + "&carte=" + encodeURIComponent(card.id), origin);
    return { id: card.id, label: card.label, value: forecastMoney(card.amount), note: "Plan appliqué",
      detail: <div className={connectionStyles.cardLayout}>
        <div><ForecastFacts rows={[["Coût du poste dans le Plan", forecastMoney(card.amount)]]} />
          {edit && <Link href={edit} prefetch={false}>Ouvrir cette carte dans Édition</Link>}</div>
        <ForecastTiming id={card.id} date={card.date} dateKind="card" origin={origin} item={"plan-context-" + card.id} />
      </div> };
  }));
  const goalIds = new Set([...savingsProjects.filter(goal => goal.reserved > 0 || goal.recurring || goal.eligible && goal.fundingDate?.startsWith(targetMonth + "-")).map(goal => goal.id),
    ...linkedSavingsPurchases.map(goal => goal.goalId),
    ...plannedExpenses.flatMap(card => card.context.savingsFunding ? [card.context.savingsFunding.goalId] : [])]);
  const goalRows: ForecastRow[] = [...goalIds].flatMap(id => {
    const project = savingsProjects.find(goal => goal.id === id);
    const trace = linkedSavingsPurchases.find(goal => goal.goalId === id);
    const origin = originFor("savings", id);
    const payments = savingsPayments.filter(payment => payment.goalId === id);
    const linkedCards = plannedExpenses.filter(card => card.context.savingsFunding?.goalId === id || confirmedLinks(card).some(payment => payment.goalId === id))
      .map(card => ({ id: card.id, label: card.title }));
    if (project) return [{ id, label: project.label, value: savingsMoney(project.reserved + (project.recurring?.toReserve ?? 0)),
      note: project.recurring ? savingsMoney(project.recurring.target) + " par mois"
        : project.fundingDate ? "Échéance · " + day(project.fundingDate) : undefined,
      detail: <ForecastProject project={project} payments={payments} month={targetMonth} origin={origin} cards={linkedCards} canMove={!readOnly}
        assignedToPurchases={total(...linkedCards.map(card => plan?.savingsPurchaseCoverage?.[card.id] ?? "0.00")) ?? undefined} /> }];
    return trace ? [{ id, label: trace.label, value: savingsMoney(trace.boughtCents) + " achetés",
      note: savingsMoney(trace.reservedCents) + " encore réservés ce mois",
      detail: <><ForecastProjectPayments payments={payments} projectId={id} month={targetMonth} origin={origin} cards={linkedCards} />
        <Link href={forecastGoalHref(targetMonth, id, origin)} prefetch={false}>Ouvrir la cagnotte</Link></> }] : [];
  });

  const salaryRows = resources.filter(row => row.key.startsWith("income:"));
  const salaries = salaryRows.length ? total(...salaryRows.map(row => row.amount)) : null;
  const readingMode = readOnly ? "legacy" : current ? "current" : "future";
  const savedDraft = draft && draft.rootCount > 0 ? draft : undefined;
  const showEmptyCardActions = !readOnly && !applied && cardRows.length === 0;
  const plannedControl = <PlannedExpensesControl targetMonth={targetMonth} expenses={plannedExpenses} persons={persons}
    places={places} vehicle={vehicle} prices={prices} wallets={wallets} funding={plan?.plannedFunding}
    observationCandidates={plan?.observationCandidates} showAdd={!readOnly && !!plan} />;
  const purchaseRows = cardRows.filter(row => !plannedExpenses.some(card => card.id === row.id && card.context.repair));
  const left = budgetModules(journey, {
    resources: salaries === null ? "Revenus et titres-restaurant" : "Salaires estimés · " + forecastMoney(salaries),
    fixed: current ? "Débits observés et échéances à venir" : "Loyer, abonnements et autres échéances",
    groceries: essentialRows.find(row => row.id === "groceries")?.note,
    "tobacco-vape": essentialRows.find(row => row.id === "tobacco-vape")?.note,
    vehicle: fuelUse ? "Carburant du mois" : "Trajets de Manon · historique des pleins insuffisant",
    "work-adrien": "Repas et cafés au travail",
    "work-manon": "Repas au travail",
    leisure: "Habitudes et cartes du mois",
    essential: "Autres dépenses indispensables estimées",
    savings: savingsProjects.some(goal => goal.recurring) ? "Versement mensuel Voyage inclus" : "Argent mis de côté pour des projets",
    optional: "Habitudes et activités estimées",
    margin: "Ressources restantes après les dépenses et les réservations",
  }, {
    resources: <>
      {resourceRows.length > 0 && <ForecastBreakdown rows={resourceRows} />}
      <ForecastBenefitWallets wallets={scenario.benefitWallets} readOnly={readOnly} loadings={benefitLoadings}
        personNames={predictionEvidence?.personNamesById ?? Object.fromEntries(persons.map(person => [person.personId, person.displayName]))} />
      {benefitResources.some(row => row.amount === null) && <p>
        La marge utilise les ressources chiffrées. Renseignez les chargements du mois pour compléter le calcul des titres-restaurant.
      </p>}
      <BankStockCard balance={balance} readOnly={readOnly} />
      {coverage && <div className={styles.resourceCoverage}>
        <small>{simulation ? "Point de simulation au" : current ? "Point au" : "Référence au"} <time dateTime={today}>{day(today)}</time></small>
        {coverage}
      </div>}
    </>,
    fixed: <ForecastPost amount={journey.amounts.fixed} evidence={fixed} focus={["Charges encore à payer", fixed.due ?? null]}
      context={Number(fixed.pending) > 0 ? "Les débits à vérifier sont déjà réservés." : undefined}>
      <ForecastPostOperations title="Échéances du mois" rows={chargeOperations} />
    </ForecastPost>,
    groceries: <>
      {groceryRhythm && <div>
        <ForecastFacts rows={[
          ["Passages observés", String(groceryRhythm.visits)],
          ["Panier typique", groceryRhythm.basket === null ? "À confirmer" : forecastMoney(groceryRhythm.basket)],
          ...(groceryRhythm.usualVisits === null ? [] : [["Passages habituels à cette date", String(groceryRhythm.usualVisits)] as [string, string]]),
          ...(groceryRhythm.usualBasket === null ? [] : [["Panier typique de référence", forecastMoney(groceryRhythm.usualBasket)] as [string, string]]),
        ]} />
        {groceryRhythm.bankOnly && <small>Comparaison des paniers payés entièrement par le compte bancaire.</small>}
        {groceryRhythm.partial && <small>Imports partiels. Le nombre de passages observés peut encore augmenter.</small>}
        {groceryRhythm.explanation && <p>{groceryRhythm.explanation}</p>}
      </div>}
      <BenefitPostFunding wallets={scenario.benefitWallets} post="groceries" />
      {essentialDetail("groceries")}
      {!readOnly && groceries && !controlledCategories.includes("groceries") &&
        <ForecastGroceryRemainder month={targetMonth} amount={groceries.futureExpectedEconomic.central} />}
      {!readOnly && controlledCategories.includes("groceries") && composerHref && <Link href={composerHref}>Modifier l’enveloppe de courses dans Édition</Link>}
    </>,
    "tobacco-vape": essentialDetail("tobacco-vape"),
    vehicle: <>
      {fuelUse ? <>
        <ForecastFacts rows={[
          ["Manon · Domicile–travail", fuelRangeLabel(fuelUse.commute)],
          ["Autres trajets · part estimée", fuelRangeLabel(fuelUse.other)],
        ]} />
        <p>{fuelUse.commute
          ? `Le domicile–travail combine ${fuelUse.observedDays} jours suivis ce mois et ${fuelUse.assumedDays} jours prévus ou supposés sur site. L’estimation utilise ${fuelUse.sampleDays} jours avec un aller-retour GPS.`
          : "Il manque des allers-retours GPS chiffrés pour répartir le carburant."}
          {" "}La part des autres trajets est déduite de l’enveloppe des pleins. Un plein peut servir sur plusieurs mois.</p>
        <ForecastBreakdown rows={[{ id: monthlyFuelKey, label: "Pleins et historique bancaire", detail: essentialDetail(monthlyFuelKey) }]} />
      </> : essentialDetail("manon-work-mobility")}
      <ForecastBreakdown rows={cardRows.filter(row => plannedExpenses.some(card => card.id === row.id && card.context.repair))} useFocus />
      {modulating && <ForecastJump row="repair-trial">Tester un devis de réparation</ForecastJump>}</>,
    essential: <ForecastBreakdown rows={essentialRows.filter(row => ![...essentialStageKeys, "manon-work-mobility", monthlyFuelKey].includes(row.id))} />,
    "work-adrien": <><BenefitPostFunding wallets={scenario.benefitWallets} post="work-adrien" />{optionalDetail(forecastWorkKeys["work-adrien"])}</>,
    "work-manon": <><BenefitPostFunding wallets={scenario.benefitWallets} post="work-manon" />{optionalDetail(forecastWorkKeys["work-manon"])}</>,
    leisureRanges: leisureDetail.length > 0 ? <ForecastLeisureTiles rows={leisureDetail} /> : undefined,
    leisure: <>
      <BenefitPostFunding wallets={scenario.benefitWallets} post="leisure" />
      {optionalDetail(leisureForecastKeys)}
    </>,
    savings: <>
      {!readOnly && <Link href={returnToForecast("/cagnottes?month=" + targetMonth, originFor("savings"))} prefetch={false}>Gérer les réservations de ce mois dans Cagnottes</Link>}
      {goalRows.length > 0 && <ForecastBreakdown rows={goalRows} useFocus />}
      {plan && (goalRows.length === 0 || plan.savingsAllocations.items.some(item => !item.annualGoalRef?.startsWith(savingsGoalRef))) &&
        <MonthSavingsSection savings={{ ...plan.savingsAllocations, total: goalRows.length === 0 ? plan.savingsAllocations.total
            : total(...plan.savingsAllocations.items.filter(item => !item.annualGoalRef?.startsWith(savingsGoalRef)).map(item => item.amount)),
          items: plan.savingsAllocations.items.filter(item => !item.annualGoalRef?.startsWith(savingsGoalRef) || goalRows.length === 0) }}
          targetMonth={targetMonth} controls={false} readOnly={readOnly} />}
      {!plan && goalRows.length === 0 && <ForecastLines rows={scenario.inputs.declaredOutflows.map(item => ({
        id: item.id, label: item.label, value: forecastMoney(item.amount), note: day(item.dueDate ?? null),
      }))} />}
    </>,
    optional: <ForecastBreakdown rows={optionalRows.filter(row => !presentedOptionalKeys.has(row.id))} />,
    projects: (purchaseRows.length > 0 || savedDraft || showEmptyCardActions && (plan || composerHref)) ? <>
      {purchaseRows.length > 0 && <>
        <h3>Cartes du mois</h3>
        <ForecastBreakdown rows={purchaseRows} useFocus />
      </>}
      {savedDraft && <p>Le brouillon Composer contient {savedDraft.rootCount} carte{savedDraft.rootCount === 1 ? "" : "s"}. <Link href={savedDraft.composerHref}>Reprendre le brouillon</Link></p>}
      {showEmptyCardActions && <>
        {plannedControl}
        {!plan && composerHref && !savedDraft && <Link href={composerHref} prefetch={false}>Préparer une dépense dans Composer</Link>}
      </>}
    </> : undefined,
    margin: <><ForecastTryPurchase journey={journey} decision={forecastDecision} composerHref={composerHref} />
      {plan ? <><p>{decision?.jointExplanation}</p>
        <p>Solde bancaire estimé en fin de mois <strong>{forecastMoney(plan.bankCash.endOfMonth.central)}</strong></p>
      </> : !readOnly ? <MonthControlLink section="update">Compléter les ressources</MonthControlLink>
        : <p>Les montants manquants sont indiqués à l’étape « Ressources du mois ».</p>}
    </>,
  }, modulating, undefined, monthGoals, readingMode);

  const deadlines = certainOutflows.items.filter(item => item.state !== "OBSERVED")
    .filter(item => !current || !item.date || item.date >= today)
    .toSorted((a, b) => (a.date ?? "9999").localeCompare(b.date ?? "9999"));
  const daily = adjustable(true);
  const right: ForecastModule[] = [];
  const spendingGoals = Object.values(monthGoals.report).filter(goal => goal && goal.key !== "end" && (!readOnly || goal.target !== null));
  if (spendingGoals.length) right.push({
    id: "month-goals", title: "Objectifs du mois", icon: "overview", variant: "attention",
    rows: spendingGoals.map(goal => ({
      id: "goal-" + goal.key, label: goal.key,
      goalGroup: isAdditionalMonthGoalPost(goal.key) ? "additional" : "main",
      readout: <ForecastGoalComparison key={goal.key} reading={goal} />,
      detail: <>
        <MonthGoalProgress reading={goal} />
        {!readOnly && <Link href={goalsHref(targetMonth)}>Régler dans Objectifs</Link>}
      </>,
    })),
  });
  if (minimum) right.push({
    id: "month-minimum", title: "Budget serré", icon: "housing", variant: "attention",
    rows: [{
      id: "minimum-total", label: "Minimum estimé pour le mois", value: forecastMoney(minimum.amount),
      note: `${forecastMoney(minimum.fixed)} fixes + ${forecastMoney(minimum.constraints)} de charges contraintes`,
      detail: <>
        <ForecastFacts rows={[
          ["Charges fixes du mois", forecastMoney(minimum.fixed)],
          ...minimum.rows.map(row => [row.label, forecastMoney(row.amount)] as const),
          ...(Number(minimum.repairTotal) > 0 ? [["Réparations prévues", forecastMoney(minimum.repairTotal)] as const] : []),
        ]} />
        <p>Les montants des mois les plus économes servent de repère. Les dépenses contraintes observées et les cartes déjà comptées dans ces postes restent couvertes, même si elles dépassent ce repère.</p>
        <small>{monthLabel(minimum.history.start)} à {monthLabel(minimum.history.end)} · Hors épargne et dépenses facultatives</small>
      </>,
    }],
  });
  if (modulating) right.push(forecastModulation({
    daily: daily.some(row => row.key === "groceries") ? daily : [{ key: "groceries", label: "Courses alimentaires", available: null }, ...daily],
    optional: adjustable(false), activities: cardRows.filter(card => adjustableCards.has(card.id)), groceryCard: groceryCard?.id,
    optionalDetails: <ForecastBreakdown rows={optionalRows} />,
    reviewChoices: choicesToReview > 0
      ? <MonthControlLink section="choices">{choicesToReview} choix à examiner</MonthControlLink> : undefined,
    savingsHref: !readOnly ? returnToForecast("/cagnottes?month=" + targetMonth, originFor("modulation-savings")) : undefined,
    purchaseHref: !readOnly && composerHref ? returnToForecast(composerHref, originFor("margin")) : undefined,
    month: targetMonth, earliest: today, savingsProtected: plan?.savingsAllocations.protectedTotal,
  }));
  const changes = decision?.change;
  const deviations = current && prediction ? [...prediction.essential, ...prediction.optional]
    .filter(category => category.usualAtThisPoint !== null && Number(category.observedEconomic) !== 0)
    .map(category => ({ category, gap: difference(category.observedEconomic, category.usualAtThisPoint) }))
    .filter(item => Math.abs(Number(item.gap)) >= 15)
    .sort((a, b) => Math.abs(Number(b.gap)) - Math.abs(Number(a.gap))).slice(0, 2) : [];
  if (current && (deviations.length || changes?.visibleDelta)) {
    right.push({ id: "changes", title: "Ce qui a changé", icon: "categories", variant: "attention", rows: [
      ...(changes?.visibleDelta ? [{ id: "variation", label: "Depuis la dernière estimation", value: (changes.visibleDelta > 0 ? "+" : "") + forecastMoney(changes.visibleDelta),
        detail: <ForecastLines rows={changes.visibleChanges.filter(item => item.visible !== 0).map(item => ({
          id: item.key, label: item.label, value: (item.visible > 0 ? "+" : "") + forecastMoney(item.visible), note: "Effet sur la marge",
        }))} /> }] : []),
      ...deviations.map(({ category, gap }) => ({
        id: category.key, label: category.label, value: (Number(gap) > 0 ? "+" : "") + forecastMoney(gap), note: "Écart des achats observés au même stade",
        detail: <ForecastFacts rows={[[ "Déjà observé", forecastMoney(category.observedEconomic) ],
          [ "Habituel à cette date", forecastMoney(category.usualAtThisPoint) ], [ "Projeté sur le mois", forecastMoney(category.projectedMonth.central) ]]} />,
      })),
    ] });
  }
  const moments = [
    ...deadlines.map(item => ({ id: item.key, label: item.label, date: item.date, amount: item.amount,
      note: item.dateCertainty === "HISTORICAL_ESTIMATE" ? "Date estimée" : "Charge fixe" })),
    ...plannedExpenses.filter(card => card.status === "PLANNED" && !card.observedMatch && !card.needsRealityConfirmation)
      .map(card => ({ id: card.id, label: card.title, date: card.plannedDate, amount: card.grossCost, note: "Carte prévue" })),
    ...planCards.filter(card => card.date).map(card => ({ id: card.id, label: card.label, date: card.date, amount: card.amount, note: "Carte du Plan" })),
  ].toSorted((a, b) => (a.date ?? "9999").localeCompare(b.date ?? "9999"));
  const deadlineModule: ForecastModule = { id: "deadlines", title: current ? "Prochaines échéances" : "Échéances du mois", icon: "events", variant: "timeline",
    calendar: { month: targetMonth, cutoff: today, dates: moments.map(item => item.date) }, rows: [
    ...moments.slice(0, 3).map(item => ({ id: item.id, label: item.label, value: forecastMoney(item.amount),
      dateLabel: day(item.date), date: item.date, note: item.note,
      detail: <><ForecastTiming id={item.id} date={item.date} dateKind={item.note === "Charge fixe" || item.note === "Date estimée" ? "fixed" : "card"}
        origin={originFor(item.id)} item={item.id} />
        {cardRows.some(card => card.id === item.id) && <ForecastJump row="projects" item={item.id}>Voir la fiche dans Prévisions</ForecastJump>}</> })),
    ...(moments.length > 3 ? [{ id: "all-dates", label: "Toutes les échéances", value: String(moments.length),
      detail: <ForecastLines rows={moments.map(item => ({ id: item.id, label: item.label, value: forecastMoney(item.amount), note: day(item.date) + " · " + item.note }))} /> }]
      : moments.length === 0 ? [{ id: "no-date", label: "Aucune échéance à venir renseignée" }] : []),
  ] };

  if (applied || savedDraft || cardRows.length) right.push({
    id: "projects", anchor: "planned-expense-title", title: applied ? "Mon Plan appliqué" : "Engagements et cartes prévues", icon: "categories", variant: "attention",
    rows: [
      ...(savedDraft ? [{ id: "draft", label: "Brouillon Composer", value: String(savedDraft.rootCount), note: "À appliquer pour l’intégrer à la projection",
        detail: <Link href={savedDraft.composerHref}>Reprendre le brouillon dans Composer</Link> }] : []),
      ...(applied ? [{ id: "plan", label: "Décisions et dépenses du Plan", detail: applied }]
        : cardRows.length ? [{ id: "planned", label: "Cartes enregistrées", value: String(cardRows.length),
          detail: readOnly ? <ForecastLines rows={cardRows} /> : plannedControl }] : []),
    ],
  });
  const forecastHighlights = !current && !prediction?.monthlyHistoryPeriod ? [essentialRows.filter(row => !essentialStageKeys.some(key => row.id === key)), optionalRows].flatMap(rows => rows
    .filter(row => references.get(row.id)?.central != null)
    .sort((a, b) => Number(references.get(b.id)?.central) - Number(references.get(a.id)?.central)).slice(0, 1)) : [];
  if (forecastHighlights.length) right.push({
    id: "reference", title: "Repères pour les dépenses variables", icon: "groceries", variant: "attention",
    rows: forecastHighlights.map(row => {
      const usual = references.get(row.id);
      return { ...row, note: usual?.low != null && usual.high != null && usual.low !== usual.high
        ? "Habituel · " + forecastMoney(usual.low) + " à " + forecastMoney(usual.high) : row.note };
    }),
  });
  if (!current) right.push({ id: "known-plan", title: "À préciser", icon: "categories", variant: "attention", rows: [
    ...(resources.some(resource => resource.amount === null) ? [{
      id: "missing-income", label: "Ressources à compléter", value: String(resources.filter(resource => resource.amount === null).length),
      detail: <ForecastLines rows={resourceRows.filter(row => row.value === forecastMoney(null)).map(row => ({ ...row, value: forecastMoney(null), detail: undefined }))} />,
    }] : []),
    { id: "calendar", label: "Dates du mois dans Calendrier", detail: <Link href={composerCalendarHref(targetMonth)} prefetch={false}>Ouvrir le calendrier du mois</Link> },
  ] });

  right.push(deadlineModule);

  const missing = resources.filter(resource => resource.amount === null).map(resource => resource.label);
  const focus = showEmptyCardActions && initialFocus?.row === "planned" ? { ...initialFocus, row: "projects" } : initialFocus;
  return <ForecastDashboard key={targetMonth + today} columns={[left, right]} initialFocus={focus} trialScope={trialScope}
    datedEntries={moments.flatMap(item => item.date ? [{ id: item.id, label: item.label, date: item.date, value: forecastMoney(item.amount),
      estimated: item.note === "Date estimée" }] : [])}
    fundingGoals={activeGoals.map(goal => ({ id: goal.id, label: goal.label }))} trialAction={readOnly ? replayTrial : previewForecastMoves.bind(null, targetMonth)}
    plannedRow={readOnly ? undefined : applied ? "plan" : showEmptyCardActions ? "projects" : "planned"}
    header={<ForecastBudgetSummary month={targetMonth} cutoff={today} journey={journey} decision={forecastDecision} simulation={simulation} archived={readOnly}
      cash={monthCashPath(scenario)} lastBankBalance={predictionEvidence?.manualBankBalanceObservation} resources={missing} tracking={tracking} spending={spending} bankSpending={bankExpenseTotal(predictionEvidence, targetMonth, today)}
      goals={monthGoals} />} />;
}
