import { plannerDigest } from "@/domain/phase2/planner/json";
import { forecastCalendarDay, forecastFocusHref, readForecastFocus, returnToForecast } from "../forecast-links";
import { ForecastTiming } from "../forecast-connections";
import Link from "next/link";
import type { ReactNode } from "react";
import { notFound } from "next/navigation";
import { withProductAuthentication } from "@/app/product-query";
import { AppToolbarContent } from "@/components/layout/app-toolbar";
import { julyPilotLabels } from "@/domain/phase2/planner/july-pilot";
import { JULY_COMPOSER_EDIT_HREF, JULY_COMPOSER_HREF, JULY_COMPOSER_MONTH, JULY_PILOT_DATE } from "@/domain/phase2/planner/realized-month-entry";
import { getBootstrapSession } from "@/server/bootstrap/context";
import { difference, essentialStageKeys, total, type BudgetJourney, type ForecastDecision } from "@/server/phase2/forecast-budget-presentation";
import { plannerComposerEnabled } from "@/server/phase2/planner/cutover";
import { julyEvidence, julyForecastCash, presentJulyBudgetJourney, type readJulyBudget } from "@/server/phase2/planner/july-budget";
import type { RealizedCard } from "@/server/phase2/planner/realized-month";
import { readJulyPlanning } from "@/server/phase2/planner/read-july-planning";
import { monthLabel } from "../composer/display";
import { detailedRealizedCards } from "../composer/realized-card-view";
import { composerCalendarHref, novemberForecastSimulationHref, novemberForecastSimulationLabel } from "../month-entry";
import { JulyEditLink } from "../composer/july-edit-link";
import { budgetModules, day, ForecastBudgetSummary, ForecastComparison, forecastMoney } from "../forecast-budget";
import { forecastModulation } from "../forecast-modulation";
import { ForecastBreakdown } from "../forecast-breakdown";
import { ForecastPost, ForecastPostOperations } from "../forecast-post";
import { ForecastDashboard, ForecastFacts, ForecastLines, type ForecastModule } from "../forecast-dashboard";
import { categoryDecisionCapabilities } from "@/domain/phase2/month-choice-contract";
import { ForecastDateTrial } from "../forecast-decision";
import { previewJulyMoves } from "./trial";
import styles from "../forecast-dashboard.module.css";
import material from "../month-material.module.css";
import composerStyles from "../composer/composer.module.css";

export const metadata = { title: "Prévisions de juillet 2026" };
export const dynamic = "force-dynamic";

export default async function JulyV2Page({ searchParams }: { searchParams?: Promise<Record<string, string | string[] | undefined>> } = {}) {
  const { context, session } = await withProductAuthentication(getBootstrapSession);
  if (!context.household) notFound();
  const july = context.periods.find(period => period.month === JULY_COMPOSER_MONTH + "-01");
  const observed = july?.financeStatus === "complete" || july?.financeStatus === "partial";
  const composerEnabled = plannerComposerEnabled();
  const initialFocus = readForecastFocus(await searchParams ?? {});
  const planning = observed ? await withProductAuthentication(() => readJulyPlanning(context, session.supabase)) : null;
  const { board, pilot, budget } = planning ?? {};
  const displayed = board?.cards.flatMap(detailedRealizedCards).map(({ card }) => card) ?? [];
  const pendingCards = displayed.filter(card => card.pilotStatus === "pending");
  const unpricedCards = budget?.hasSavedDraft ? budget.rows.reduce((sum, row) => sum + row.unpriced, 0)
    : displayed.filter(card => card.pilotStatus === "planned" && card.amount === null).length;
  const journey = budget && presentJulyBudgetJourney(budget);

  return <div className={material.page + " " + styles.workspace}>
    <h1 className="sr-only">Prévisions · Juillet 2026</h1>
    <AppToolbarContent className={composerStyles.compactToolbar}>
      <nav aria-label="Vues de Composer" className={composerStyles.reconstructionModes}>
        {board && <Link href={composerCalendarHref(JULY_COMPOSER_MONTH)} className={composerStyles.reconstructionLink}>Calendrier</Link>}
        {composerEnabled && board && <Link href={JULY_COMPOSER_HREF} className={composerStyles.reconstructionLink}>Au 15 juillet</Link>}
        {composerEnabled && <JulyEditLink className={composerStyles.reconstructionLink}>Édition</JulyEditLink>}
        <span className={composerStyles.reconstructionLink} aria-current="page">Prévisions</span>
      </nav>
    </AppToolbarContent>
    {budget && board && pilot && journey ? <ForecastDashboard trialAction={previewJulyMoves} initialFocus={initialFocus}
      trialScope={plannerDigest({ month: JULY_COMPOSER_MONTH, household: context.household.householdId, user: context.user.id })}
      datedEntries={julyDates(budget).flatMap(item => item.date ? [{ id: item.id, label: item.label, date: item.date, value: forecastMoney(item.amount) }] : [])} columns={julyModules(budget, journey, pilot.cashAtCutoff, pendingCards, unpricedCards, composerEnabled)}
      header={<ForecastBudgetSummary month={JULY_COMPOSER_MONTH} cutoff={JULY_PILOT_DATE} journey={journey} decision={julyDecision(budget, unpricedCards)} current simulation
        cash={julyForecastCash(budget, pilot.cashAtCutoff)}
        nextAction={pendingCards.length ? { id: "pending", label: "Vérifier les dépenses réservées" }
          : { id: "projects", label: "Comparer les achats et sorties prévus" }}
        warning={budget.hasSavedDraft ? "Cartes du brouillon Composer incluses" : undefined}
        actions={<div className={styles.controls}>
          <Link href="/historique/2026-07?view=balance" className={styles.headerLink}>Voir le bilan réel</Link>
          <Link href={novemberForecastSimulationHref} className={styles.headerLink}>{novemberForecastSimulationLabel}</Link>
        </div>} />} />
      : <p className={material.glassSecondary + " p-5"}>Les données de juillet ne sont pas disponibles pour cette simulation.</p>}
  </div>;
}

type JulyBudget = ReturnType<typeof readJulyBudget>;

function julyDecision(budget: JulyBudget, unpriced: number): ForecastDecision {
  const variable = julyEvidence(budget.rows);
  return {
    essentialRemaining: total(budget.fixedPlanned, julyEvidence(budget.rows.filter(row => row.essential)).estimated),
    commitments: { planned: variable.planned, pending: variable.pending },
    reserved: total(budget.fixedPending, variable.pending ?? null),
    savings: "0.00",
    restaurantEstimate: budget.rows.find(row => row.key === "household-restaurants")?.balance?.central ?? null,
    unpriced, bankEnd: null,
  };
}

function julyDates(budget: JulyBudget) {
  return [
    ...budget.fixedCalendar.filter(item => item.status === "planned").map(item => ({ ...item, note: "Charge fixe" })),
    ...budget.plannedCalendar.map(item => ({ ...item, note: "Carte prévue" })),
  ].sort((a, b) => (a.date ?? "9999").localeCompare(b.date ?? "9999"));
}

function julyModules(budget: JulyBudget, journey: BudgetJourney, cashAtCutoff: string | null, pendingCards: readonly RealizedCard[],
  unpricedCards: number, composerEnabled: boolean): [ForecastModule[], ForecastModule[]] {
  const expenseRows = (essential: boolean) => budget.rows.filter(row => row.essential === essential).map(row => ({
    id: row.key, label: row.label, value: forecastMoney(row.total.central),
    evidence: julyEvidence([row]), evidenceTotal: row.total.central,
    detail: <VariableCard row={row} planned={budget.planned.filter(item => item.category === row.key)} />,
  }));
  const essentialRows = expenseRows(true);
  const essentialDetail = (key: typeof essentialStageKeys[number]) => essentialRows.find(row => row.id === key)?.detail
    ?? <p>Estimation à confirmer pour ce mois.</p>;
  const groupedDetail = (id: "vehicle" | "work-adrien" | "work-manon" | "leisure", keys: readonly JulyBudget["rows"][number]["key"][], children?: ReactNode) =>
    <ForecastPost amount={journey.amounts[id] ?? null} evidence={journey.evidence?.[id] ?? {}}>
      <ForecastPostOperations title="Opérations de ce poste" rows={julyPostOperations(
        budget.rows.filter(row => keys.includes(row.key)),
        id === "leisure" ? [] : budget.planned.filter(line => line.category !== "fixed" && keys.includes(line.category)))} />
      {children}
    </ForecastPost>;
  const salaries = budget.receipts.filter(item => item.category?.includes("Salaire"));
  const salaryTotal = salaries.length ? total(...salaries.map(item => item.amount)) : null;
  const plannedCards = budget.plannedCards.filter(item => !essentialRows.some(row => row.id === item.category)).map(item => {
    const owner = item.owner;
    const lines = budget.planned.filter(line => line.owner === owner);
    const canMove = item.date !== null && item.amount !== null && lines.every(line => line.category === item.category)
      && new Set(lines.map(line => line.date)).size === 1
      && lines.every(line => line.amount !== null && line.category !== "fixed");
    const pleasure = item.category === "household-restaurants" || item.category === "leisure";
    const origin = forecastFocusHref(JULY_COMPOSER_MONTH, { row: pleasure ? "leisure" : "projects", item: canMove ? owner : item.id });
    const edit = composerEnabled ? returnToForecast(JULY_COMPOSER_EDIT_HREF + "&carte=" + encodeURIComponent(owner), origin) : undefined;
    const optional = canMove && pleasure;
    return { id: canMove ? owner : item.id, label: item.label,
      value: item.amount !== null ? forecastMoney(item.amount) : Number(item.knownAmount) > 0 ? "Au moins " + forecastMoney(item.knownAmount) : "À chiffrer",
      date: item.date, category: item.category, optional,
      note: day(item.date) + " · Prévu",
      detail: <>
        <ForecastTiming id={owner} date={item.date} dateKind="card" origin={origin} item={owner} />
        {canMove ? <ForecastDateTrial id={owner} label={item.label} month={JULY_COMPOSER_MONTH}
          cutoff="2026-07-16" date={item.date} composerHref={edit} /> : <p>Vérifie les montants et les dates de cette carte.</p>}
        {edit && <Link href={edit} prefetch={false}>Ouvrir cette carte dans Édition</Link>}
      </> };
  }).sort((a, b) => Number(b.date === null) - Number(a.date === null));
  const otherCards = plannedCards.filter(card => card.category === "other");
  const pleasureCards = plannedCards.filter(card => card.category === "leisure" || card.category === "household-restaurants");
  const adjustable = (essential: boolean) => budget.rows.filter(row => row.essential === essential
    && categoryDecisionCapabilities(row.key)?.adjustability === "ADJUSTABLE")
    .map(row => ({ key: row.key, label: row.label, available: row.balance?.central ?? null }));
  const modulation = forecastModulation({
    daily: adjustable(true), optional: adjustable(false), activities: plannedCards.filter(card => card.optional),
    optionalDetails: <ForecastBreakdown rows={expenseRows(false)} />, activityDestination: "leisure",
    groceryCard: budget.plannedCards.find(card => card.category === "groceries")?.id, groceryDestination: "groceries",
    purchaseHref: composerEnabled ? JULY_COMPOSER_EDIT_HREF : undefined,
  });
  const left = budgetModules(journey, {
    resources: salaryTotal === null ? undefined : "Salaires · " + forecastMoney(salaryTotal),
    vehicle: "Pleins et réparations",
    "work-adrien": "Repas et cafés au travail",
    "work-manon": "Repas au travail",
    optional: "Dépenses hors travail, voiture et sorties",
    projects: "Autres cartes qui s’ajoutent au budget",
    savings: "Réservations retenues dans la simulation",
  }, {
    resources: <><ForecastFacts rows={[[ "Encaissé au 15", forecastMoney(budget.confirmedIncome) ],
      [ "Encore attendu", forecastMoney(budget.plannedIncome) ], [ "Solde bancaire au 15", forecastMoney(cashAtCutoff) ],
      ...(salaryTotal !== null ? [["Salaires du mois", forecastMoney(salaryTotal)] as const] : [])]} />
      <ForecastLines rows={budget.receipts.map(item => ({ id: item.id, label: item.label, value: forecastMoney(item.amount),
        note: [julyPilotLabels[item.status], item.category, day(item.date)].filter(Boolean).join(" · ") }))} /></>,
    fixed: <ForecastPost amount={budget.fixedTotal} evidence={journey.evidence?.fixed ?? {}}
      focus={["Charges encore à payer", budget.fixedPlanned]}
      context={Number(budget.fixedPending) > 0 ? "Les débits à vérifier sont déjà réservés." : undefined}>
      <ForecastPostOperations title="Échéances du mois" rows={budget.fixedCalendar.map(item => ({
        id: item.id, label: item.label, date: item.date, amount: item.amount,
        href: item.date ? forecastCalendarDay(item.date, forecastFocusHref(JULY_COMPOSER_MONTH, { row: "fixed" }), item.id) : undefined,
        status: item.status === "planned" ? "due" : item.status === "pending" ? "pending" : "paid",
      }))} />
    </ForecastPost>,
    groceries: essentialDetail("groceries"),
    "tobacco-vape": essentialDetail("tobacco-vape"),
    vehicle: groupedDetail("vehicle", ["fuel", "vehicle-maintenance"], <>
      <ForecastFacts rows={budget.rows.filter(row => row.key === "fuel" || row.key === "vehicle-maintenance")
        .map(row => [row.label, forecastMoney(row.total.central)] as const)} />
      {budget.mobilityUsage && <p>Trajets de travail de Manon · {forecastMoney(budget.mobilityUsage.low)} à {forecastMoney(budget.mobilityUsage.high)} d’essence consommée. Les pleins figurent dans leur propre enveloppe.</p>}
    </>),
    license: essentialRows.find(row => row.id === "license")?.detail,
    "work-adrien": groupedDetail("work-adrien", ["adrien-work-meals", "adrien-work-coffee"]),
    "work-manon": groupedDetail("work-manon", ["manon-work-meals"]),
    leisure: groupedDetail("leisure", ["household-restaurants", "leisure"], pleasureCards.length > 0
      ? <ForecastBreakdown useFocus rows={pleasureCards} /> : undefined),
    savings: <><p>Aucune réservation de juillet n’est reliée à cette simulation. L’épargne déjà mise de côté relève du suivi dans Cagnottes.</p>
      <Link href="/cagnottes">Voir les cagnottes</Link></>,
    optional: <ForecastPost amount={journey.amounts.optional} evidence={journey.evidence?.optional ?? {}}>
      <ForecastPostOperations title="Autres dépenses" rows={julyPostOperations(budget.rows.filter(row => row.key === "other"), [])} />
    </ForecastPost>,
    projects: <>
      {otherCards.length > 0 && <p>Montants des autres cartes, y compris celles dont la date reste à préciser.</p>}
      <ForecastBreakdown useFocus rows={otherCards} />
      {composerEnabled && <Link href={JULY_COMPOSER_EDIT_HREF}>Ajuster dans Composer</Link>}
    </>,
  }, true);

  const evidenceRows = [
    ...(pendingCards.length ? [{ id: "pending", label: "Cartes passées à vérifier", value: String(pendingCards.length),
      note: budget.pending.length ? forecastMoney(total(...budget.pending.map(item => item.amount))) + " réservés dans la projection" : "Montants à confirmer",
      detail: <><ForecastLines rows={budget.pending.map(item => ({ id: item.id, label: item.label, value: forecastMoney(item.amount),
        note: item.family + " · " + day(item.date) })).concat(pendingCards.filter(card => !card.payments.some(payment => payment.flow === "expense")).map(card => ({
        id: card.id, label: card.label, value: "À confirmer", note: day(card.date ?? null),
      })))} />
        {composerEnabled && <Link href={JULY_COMPOSER_HREF + "&statut=pending"}>Ouvrir les cartes à valider</Link>}</> }] : []),
    ...(unpricedCards ? [{ id: "unpriced", label: "Montants à chiffrer dans Composer", value: String(unpricedCards),
      detail: <Link href={JULY_COMPOSER_HREF + "&statut=planned"}>Voir les cartes prévues</Link> }] : []),
  ];
  const variations = budget.rows.flatMap(row => {
    const reference = row.habitualRange;
    const gap = difference(row.total.central, reference?.central ?? null);
    return reference && gap !== null && Math.abs(Number(gap)) >= 15 ? [{ row, reference, gap }] : [];
  }).sort((a, b) => Math.abs(Number(b.gap)) - Math.abs(Number(a.gap))).slice(0, 2);
  const dates = julyDates(budget);
  return [left, [
    modulation,
    { id: "verification", title: "À vérifier", icon: "events", variant: "attention",
      rows: evidenceRows.length ? evidenceRows : [{ id: "clear", label: "Aucun paiement signalé" }] },
    ...(variations.length ? [{ id: "changes", title: "Écarts au repère habituel", icon: "categories", variant: "attention",
      rows: variations.map(({ row, reference, gap }) => ({ id: row.key, label: row.label,
        value: (Number(gap) > 0 ? "+" : "") + forecastMoney(gap),
        detail: <><ForecastComparison reference={reference} projected={row.total.central} /><VariableCard row={row} planned={budget.planned.filter(item => item.category === row.key)} /></>,
      })) } satisfies ForecastModule] : []),
    { id: "deadlines", title: "Prochaines échéances", icon: "events", variant: "timeline",
      calendar: { month: JULY_COMPOSER_MONTH, cutoff: JULY_PILOT_DATE, dates: dates.map(item => item.date) },
      rows: dates.length ? [...dates.slice(0, 3).map(item => ({ id: item.id, label: item.label, value: forecastMoney(item.amount), dateLabel: day(item.date), date: item.date, note: item.note,
        detail: <ForecastTiming id={item.id} date={item.date} dateKind={item.note === "Charge fixe" ? "fixed" : "card"}
          origin={forecastFocusHref(JULY_COMPOSER_MONTH, { row: item.id })} item={item.id} /> })),
        ...(dates.length > 3 ? [{ id: "all-dates", label: "Toutes les échéances", value: String(dates.length),
          detail: <ForecastLines rows={dates.map(item => ({ id: item.id, label: item.label, value: forecastMoney(item.amount), note: day(item.date) + " · " + item.note }))} /> }] : [])]
        : [{ id: "no-date", label: "Aucune échéance à venir renseignée" }] },
  ]];
}

function VariableCard({ row, planned }: {
  row: JulyBudget["rows"][number];
  planned: JulyBudget["planned"];
}) {
  const remaining = row.balance?.central ?? null;
  const focus = remaining === "0.00" && Number(row.priced) > 0
    ? ["Déjà prévu pour la suite", row.priced] as const : ["Encore estimé", remaining] as const;
  return <ForecastPost amount={row.total.central} focus={focus} evidence={julyEvidence([row])} benchmark={row.habitualRange ?? undefined} context={<>
    {row.priced !== "0.00" && <span>Sur les cartes · <strong>{forecastMoney(row.covered)}</strong> couverts par l’enveloppe
      {row.additional !== "0.00" && <> · <strong>{forecastMoney(row.additional)}</strong> en plus</>}</span>}
    {row.unpriced > 0 && <span>{row.unpriced} {row.unpriced === 1 ? "montant à chiffrer" : "montants à chiffrer"}</span>}
    {row.partialEstimate && <span>Repère calculé sur les mois avec des pleins observés.</span>}
  </>}>
    <ForecastPostOperations title="Achats du poste" rows={julyPostOperations([row], planned)} />
  </ForecastPost>;
}

function julyPostOperations(rows: JulyBudget["rows"], planned: JulyBudget["planned"]) {
  return [
    ...planned.map(item => ({ ...item, status: "planned" as const })),
    ...rows.flatMap(row => row.pendingItems.map(item => ({ ...item, status: "pending" as const }))),
    ...rows.flatMap(row => row.recordedItems.map(item => ({ ...item, status: "paid" as const }))),
  ];
}
