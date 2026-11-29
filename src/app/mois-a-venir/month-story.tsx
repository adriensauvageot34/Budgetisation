import type { LinkedSavingsPurchases } from "@/server/phase2/month-inputs";
import { savingsMoney } from "@/domain/phase2/savings-goals";
import type { MonthScenario } from "@/server/phase2/month-scenario";
import type { MonthForecastSnapshot } from "@/server/phase2/month-forecast-snapshot";
import { economicObservationIdentity, economicObservations } from "@/server/phase2/planned-observation-reconciliation";
import { matchesForecastCategory } from "@/server/phase2/remaining-month-forecast";
import type { EconomicReferenceEntry, StatisticalComponent } from "@/server/phase2/month-reference";
import type { ReactNode } from "react";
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
import { ForecastBreakdown } from "./forecast-breakdown";
import { ForecastPost, ForecastPostOperations, type ForecastPostOperation } from "./forecast-post";
import { budgetModules, day, ForecastBudgetSummary, ForecastTryPurchase, forecastMoney } from "./forecast-budget";
import { categoryForecastEvidence, difference, essentialStageKeys, presentBudgetJourney, presentForecastDecision } from "@/server/phase2/forecast-budget-presentation";
import { composerCalendarHref } from "./month-entry";
import { monthLabel } from "./composer/display";
import Link from "next/link";
import { ForecastDateTrial, type ForecastTrialAction } from "./forecast-decision";
import { previewForecastMoves } from "./actions";
import { canMoveForecastExpense, monthCashPath } from "@/server/phase2/forecast-move";
import { total } from "@/server/phase2/forecast-budget-presentation";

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

export function MonthStory({ scenario, reference, targetMonth, plannedExpenses, persons, places, vehicle, prices, wallets, today, settings: rawSettings, memory = [], applied, draft, composerHref, readOnly = false, replayTrial, simulation, header, linkedSavingsPurchases = [], observedEntries = [] }: {
  scenario: MonthScenario; reference: MonthForecastSnapshot["referencePlan"]; targetMonth: string;
  settings?: MonthDecisionSettings; memory?: readonly ForecastCheckpoint[]; applied?: ReactNode;
  draft?: { composerHref: string; rootCount: number };
  composerHref?: string;
  readOnly?: boolean; replayTrial?: ForecastTrialAction; simulation?: boolean; header?: ReactNode; linkedSavingsPurchases?: LinkedSavingsPurchases; observedEntries?: readonly EconomicReferenceEntry[];
  plannedExpenses: readonly PlannedExpenseCard[]; persons: readonly { personId: string; displayName: string }[];
  places: readonly PlannedPlaceOption[]; vehicle: PlannedVehicleEstimate | null;
  prices: readonly import("@/domain/phase2/planned-contract").PlannedPriceSuggestion[]; today: string;
  wallets: readonly import("@/domain/phase2/planned-contract").PlannedWalletOption[];
}) {
  const plan = scenario.economicPlan;
  const prediction = plan?.narrative.prediction;
  const current = !readOnly && today.startsWith(targetMonth);
  const { certainOutflows, resources, balance } = scenario.planningReference;
  const decision = plan ? projectMonthDecision(plan, parseMonthDecisionSettings(rawSettings), targetMonth, today, plannedExpenses, memory) : null;
  const journey = presentBudgetJourney(scenario, reference, plannedExpenses);
  const forecastDecision = presentForecastDecision(scenario, reference, plannedExpenses);
  const references = new Map([...(reference?.necessary ?? []), ...(reference?.flexible ?? [])].map(part => [part.key, part]));
  const categories = (optional: boolean): ForecastRow[] => prediction && decision
    ? (optional ? prediction.optional : prediction.essential).map(category => {
      const display = decision.visible.categoryDisplay[category.key]!;
      const repere = references.get(category.key);
      const evidence = categoryForecastEvidence([category], plannedExpenses);
      const remaining = category.remainingForecastEconomic.central;
      const focus = Number(remaining) === 0 && Number(evidence.planned) > 0
        ? ["Déjà prévu pour la suite", evidence.planned ?? null] as const : ["Encore estimé", remaining] as const;
      const payments = current ? economicObservations(observedEntries.filter(item => item.date.startsWith(targetMonth) && item.date <= today
        && matchesForecastCategory(category.key, item))).sort((a, b) => b.date.localeCompare(a.date)) : [];
      return {
        id: category.key, label: category.label, value: forecastMoney(category.projectedMonth.central),
        evidence, evidenceTotal: category.projectedMonth.central,
        detail: <ForecastPost amount={category.projectedMonth.central} focus={focus} evidence={evidence} benchmark={repere}
          context={prediction.currentImportsMissing ? "Imports partiels" : undefined}>
          <ForecastPostOperations title="Achats observés" rows={payments.map(item => ({
            id: economicObservationIdentity(item), label: item.merchant || item.subcategory || "Achat observé",
            date: item.date, amount: item.amount, status: "paid",
          }))} />
          <ForecastBreakdown rows={[{ id: "estimate-method", label: "Comment l’estimation est calculée",
            detail: <RemainingForecastMethod category={category} display={display}
              control={readOnly ? undefined : decision.categoryControls.find(candidate => candidate.key === category.key)}
              importsMissing={prediction.currentImportsMissing} /> }]} />
        </ForecastPost>,
      };
    }) : (optional ? reference?.flexible ?? [] : reference?.necessary ?? []).map(statisticalRow);

  const essentialRows = categories(false), optionalRows = categories(true);
  const essentialDetail = (key: typeof essentialStageKeys[number]) => essentialRows.find(row => row.id === key)?.detail
    ?? <p>Estimation à confirmer pour ce mois.</p>;
  const fixed = journey.evidence?.fixed ?? {};
  const chargeOperations: ForecastPostOperation[] = certainOutflows.items.filter(item => item.state !== "CANCELLED").map(item => {
    const status = item.state === "OBSERVED" ? "paid"
      : item.state === "OVERDUE_UNOBSERVED" || item.state === "PENDING_OBSERVATION" ? "pending" : "due";
    return { id: item.key, label: item.label, date: item.date, amount: status === "paid" ? item.observedAmount ?? item.amount : item.amount,
      status, estimatedDate: status === "due" && item.dateCertainty === "HISTORICAL_ESTIMATE" };
  });
  const resourceRows: ForecastRow[] = resources.map(resource => ({
    id: resource.key, label: resource.label, value: forecastMoney(resource.amount),
    note: resource.pocket === "MEAL_BENEFIT" ? "Titres-restaurant" : undefined,
    detail: <ResourceEditor resource={resource} targetMonth={targetMonth} controls={false} readOnly={readOnly}
      walletObservation={resource.key === "benefit:swile" ? scenario.benefitWallets.SWILE.latestObservation
        : resource.key === "benefit:edenred" ? scenario.benefitWallets.EDENRED.latestObservation : null} />,
  }));
  const cardRows = plannedExpenses.map(card => ({
    id: card.id, label: card.title, value: forecastMoney(card.grossCost),
    note: [day(card.plannedDate), card.observedMatch ? "Observé" : card.status === "DECLARED_REALIZED" ? "Réalisé déclaré"
      : card.needsRealityConfirmation ? "À vérifier" : "Prévu",
      card.detail && (Number(card.detail.additionalImpact) === 0 ? "Couvert par l’enveloppe" : "+" + forecastMoney(card.detail.additionalImpact) + " sur le budget")].filter(Boolean).join(" · "),
    detail: <>
      <ForecastFacts rows={[[ "Prix de la carte", forecastMoney(card.grossCost) ],
        ...(card.detail ? [[ "Inclus dans l’estimation", forecastMoney(card.detail.includedBaseline) ],
          [ "À prendre sur la marge", forecastMoney(card.detail.additionalImpact) ]] as const : [])]} />
      {(!readOnly || replayTrial) && canMoveForecastExpense(card, today, !!card.observedMatch) ?
        <ForecastDateTrial id={card.id} label={card.title} month={targetMonth} cutoff={today} date={card.plannedDate}
          composerHref={!readOnly && composerHref ? composerHref + "&carte=" + encodeURIComponent(card.id) : undefined} />
        : <p>{card.observedMatch ? "Achat rapproché d’une opération observée."
          : card.needsRealityConfirmation ? "Vérifie d’abord si la dépense a eu lieu. Son montant reste réservé."
          : "Le report se prépare depuis le détail de la carte."}</p>}
    </>,
  }));

  const left = budgetModules(journey, forecastDecision, {
    resources: "Revenus du mois et titres-restaurant",
    fixed: current ? "Débits observés et échéances à venir" : "Loyer, abonnements et autres échéances",
    groceries: essentialRows.find(row => row.id === "groceries")?.note,
    "tobacco-vape": essentialRows.find(row => row.id === "tobacco-vape")?.note,
    essential: "Autres dépenses indispensables estimées",
    savings: "Argent mis de côté pour des projets",
    optional: "Habitudes et activités estimées",
    projects: plan && Number(plan.plannedExpenses.absorbedByBaseline.central) > 0
      ? forecastMoney(plan.plannedExpenses.absorbedByBaseline.central) + " déjà couverts par les enveloppes" : undefined,
    margin: "Ressources restantes après les dépenses et les réservations",
  }, {
    resources: <><ForecastBreakdown rows={resourceRows} /><BankStockCard balance={balance} readOnly={readOnly} /></>,
    fixed: <ForecastPost amount={journey.amounts.fixed} evidence={fixed} focus={["Charges encore à payer", fixed.due ?? null]}
      context={Number(fixed.pending) > 0 ? "Les débits à vérifier sont déjà réservés." : undefined}>
      <ForecastPostOperations title="Échéances du mois" rows={chargeOperations} />
    </ForecastPost>,
    groceries: essentialDetail("groceries"),
    "tobacco-vape": essentialDetail("tobacco-vape"),
    essential: <ForecastBreakdown rows={essentialRows.filter(row => !essentialStageKeys.some(key => row.id === key))} />,
    savings: <>
      {linkedSavingsPurchases.length > 0 && <ForecastBreakdown rows={linkedSavingsPurchases.map(item => ({
        id: item.goalId, label: item.label, value: savingsMoney(item.boughtCents) + " achetés",
        note: savingsMoney(item.reservedCents) + " encore réservés ce mois",
        detail: <Link href={"/cagnottes?month=" + targetMonth + "&goal=" + item.goalId}>Voir les achats liés à cette cagnotte</Link>,
      }))} />}
      {plan ? <MonthSavingsSection savings={plan.savingsAllocations} targetMonth={targetMonth} controls={false} readOnly={readOnly} />
      : <ForecastLines rows={scenario.inputs.declaredOutflows.map(item => ({ id: item.id, label: item.label, value: forecastMoney(item.amount), note: day(item.dueDate ?? null) }))} />}</>,
    optional: <ForecastBreakdown rows={optionalRows} />,
    projects: <>
      {plan && <ForecastFacts rows={[[ "Montant brut des cartes prises en compte", forecastMoney(plan.plannedExpenses.grossCost) ],
        [ "Couvert par les enveloppes", forecastMoney(plan.plannedExpenses.absorbedByBaseline.central) ],
        [ "Effet sur la marge", forecastMoney(difference("0.00", plan.plannedExpenses.netImpact.central)) ]]} />}
      <ForecastBreakdown rows={cardRows} />
      {draft && <p>Le brouillon Composer contient {draft.rootCount} carte{draft.rootCount === 1 ? "" : "s"}. <Link href={draft.composerHref}>Reprendre le brouillon</Link></p>}
    </>,
    margin: <><ForecastTryPurchase journey={journey} decision={forecastDecision} composerHref={composerHref} />
      {plan ? <><p>{decision?.jointExplanation}</p>
        <p>Solde bancaire estimé en fin de mois <strong>{forecastMoney(plan.bankCash.endOfMonth.central)}</strong></p>
      </> : !readOnly ? <MonthControlLink section="update">Compléter les ressources</MonthControlLink>
        : <p>Les montants manquants sont indiqués à l’étape « Ressources du mois ».</p>}
    </>,
  }, prediction ? {
    groceries: prediction.essential.find(category => category.key === "groceries")?.projectedMonth.central ?? null,
    "tobacco-vape": prediction.essential.find(category => category.key === "tobacco-vape")?.projectedMonth.central ?? null,
    essential: total(...prediction.essential.filter(category => !essentialStageKeys.some(key => category.key === key)).map(category => category.projectedMonth.central)),
    optional: total(...prediction.optional.map(category => category.remainingForecastEconomic.central)),
  } : {});

  const deadlines = certainOutflows.items.filter(item => item.state !== "OBSERVED")
    .filter(item => !current || !item.date || item.date >= today)
    .toSorted((a, b) => (a.date ?? "9999").localeCompare(b.date ?? "9999"));
  const pendingCards = plannedExpenses.filter(card => card.needsRealityConfirmation);
  const pendingFixed = certainOutflows.items.filter(item => item.state === "OVERDUE_UNOBSERVED" || item.state === "PENDING_OBSERVATION");
  const right: ForecastModule[] = [];
  if (current && (pendingCards.length || pendingFixed.length)) {
    right.push({ id: "verification", title: "À vérifier", icon: "events", variant: "attention", rows: [
      { id: "pending", label: "Paiements et cartes à confirmer", value: String(pendingCards.length + pendingFixed.length),
        note: "Prévisions déjà réservées selon les données disponibles",
        detail: <ForecastLines rows={[
          ...pendingFixed.map(item => ({ id: item.key, label: item.label, value: forecastMoney(item.amount), note: day(item.date) + " · débit attendu" })),
          ...cardRows.filter(row => pendingCards.some(card => card.id === row.id)),
        ]} /> },
    ] });
  }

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
  ].toSorted((a, b) => (a.date ?? "9999").localeCompare(b.date ?? "9999"));
  right.push({ id: "deadlines", title: current ? "Prochaines échéances" : "Échéances du mois", icon: "events", variant: "timeline",
    calendar: { month: targetMonth, cutoff: today, dates: moments.map(item => item.date) }, rows: [
    ...moments.slice(0, 3).map(item => ({ id: item.id, label: item.label, value: forecastMoney(item.amount),
      dateLabel: day(item.date), date: item.date, note: item.note,
      detail: <p>{item.note} · {day(item.date)} · {forecastMoney(item.amount)}</p> })),
    ...(moments.length > 3 ? [{ id: "all-dates", label: "Toutes les échéances", value: String(moments.length),
      detail: <ForecastLines rows={moments.map(item => ({ id: item.id, label: item.label, value: forecastMoney(item.amount), note: day(item.date) + " · " + item.note }))} /> }]
      : moments.length === 0 ? [{ id: "no-date", label: "Aucune échéance à venir renseignée" }] : []),
  ] });

  if (applied || !readOnly || cardRows.length) right.push({
    id: "projects", anchor: "planned-expense-title", title: applied ? "Mon Plan appliqué" : "Engagements et cartes prévues", icon: "categories", variant: "attention",
    rows: [
      ...(draft ? [{ id: "draft", label: "Brouillon Composer", value: String(draft.rootCount), note: "À appliquer pour l’intégrer à la projection",
        detail: <Link href={draft.composerHref}>Reprendre le brouillon dans Composer</Link> }] : []),
      applied ? { id: "plan", label: "Décisions et dépenses du Plan", detail: applied }
        : { id: "planned", label: cardRows.length ? "Cartes enregistrées" : "Préparer une dépense", value: cardRows.length ? String(cardRows.length) : undefined,
          detail: readOnly ? <ForecastLines rows={cardRows} /> : <PlannedExpensesControl targetMonth={targetMonth} expenses={plannedExpenses} persons={persons}
            places={places} vehicle={vehicle} prices={prices} wallets={wallets} funding={plan?.plannedFunding} observationCandidates={plan?.observationCandidates} /> },
    ],
  });
  const forecastHighlights = !current ? [essentialRows.filter(row => !essentialStageKeys.some(key => row.id === key)), optionalRows].flatMap(rows => rows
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

  const missing = resources.filter(resource => resource.amount === null).map(resource => resource.label);
  const nextAction = missing.length ? { id: "resources", label: "Voir les ressources à renseigner" }
    : current && (pendingCards.length || pendingFixed.length) ? { id: "pending", label: "Vérifier les dépenses réservées" }
    : cardRows.length ? { id: "projects", label: "Comparer les achats et sorties prévus" }
    : { id: "margin", label: "Tester un nouvel achat" };
  return <ForecastDashboard key={targetMonth + today} columns={[left, right]} trialAction={readOnly ? replayTrial : previewForecastMoves.bind(null, targetMonth)} plannedRow={readOnly ? undefined : applied ? "plan" : "planned"}
    header={<ForecastBudgetSummary month={monthLabel(targetMonth)} cutoff={today} journey={journey} decision={forecastDecision} current={current} simulation={simulation}
      cash={monthCashPath(scenario)} resources={missing} nextAction={nextAction}
      warning={!plan ? "Ressources à confirmer" : current && prediction?.currentImportsMissing ? "Imports partiels" : undefined}
      actions={header} />} />;
}
