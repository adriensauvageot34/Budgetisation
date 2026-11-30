import { plannerDigest } from "@/domain/phase2/planner/json";
import { forecastCalendarDay, forecastFocusHref, readForecastFocus, returnToForecast } from "../forecast-links";
import { ForecastTiming } from "../forecast-connections";
import Link from "next/link";
import { notFound } from "next/navigation";
import { withProductAuthentication } from "@/app/product-query";
import { AppToolbarContent } from "@/components/layout/app-toolbar";
import { julyPilotLabels } from "@/domain/phase2/planner/july-pilot";
import { JULY_COMPOSER_EDIT_HREF, JULY_COMPOSER_HREF, JULY_COMPOSER_MONTH, JULY_PILOT_DATE } from "@/domain/phase2/planner/realized-month-entry";
import { getBootstrapSession } from "@/server/bootstrap/context";
import { difference, essentialStageKeys, splitEssential, total, type BudgetJourney, type ForecastDecision } from "@/server/phase2/forecast-budget-presentation";
import { plannerComposerEnabled } from "@/server/phase2/planner/cutover";
import { julyBudgetWindow, julyForecastCash, type readJulyBudget } from "@/server/phase2/planner/july-budget";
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
  const journey = budget && julyJourney(budget);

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
        cash={julyForecastCash(budget, pilot.cashAtCutoff)} remaining={julyBudgetWindow(budget)}
        salaries={total(...budget.receipts.filter(item => item.category?.includes("Salaire")).map(item => item.amount))}
        nextAction={pendingCards.length ? { id: "pending", label: "Vérifier les dépenses réservées" }
          : { id: "projects", label: "Comparer les achats et sorties prévus" }}
        warning={budget.hasSavedDraft ? "Cartes du brouillon Composer incluses" : undefined}
        actions={<Link href={novemberForecastSimulationHref} className={styles.headerLink}>{novemberForecastSimulationLabel}</Link>} />} />
      : <p className={material.glassSecondary + " p-5"}>Les données de juillet ne sont pas disponibles pour cette simulation.</p>}
  </div>;
}

type JulyBudget = ReturnType<typeof readJulyBudget>;

function julyEvidence(rows: JulyBudget["rows"]) {
  const estimates = rows.filter(row => row.balance !== null);
  return { paid: total(...rows.map(row => row.recorded)), planned: total(...rows.map(row => row.priced)),
    pending: total(...rows.map(row => row.reserved)),
    estimated: estimates.length ? total(...estimates.map(row => row.balance!.central)) : null };
}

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

function julyJourney(budget: JulyBudget): BudgetJourney {
  const stageAmount = (row: JulyBudget["rows"][number]) => difference(row.total.central, row.additional);
  const costs = (essential: boolean) => total(...budget.rows.filter(row => row.essential === essential).map(stageAmount));
  const categoryAmount = (key: typeof essentialStageKeys[number]) => {
    const row = budget.rows.find(item => item.key === key);
    return row ? stageAmount(row) : null;
  };
  return {
    amounts: { resources: budget.projectedIncome, fixed: budget.fixedTotal,
      ...splitEssential(costs(true), categoryAmount("groceries"), categoryAmount("tobacco-vape")),
      optional: costs(false), savings: "0.00", projects: total(...budget.rows.map(row => row.additional)), margin: budget.final.central },
    range: { quiet: budget.final.high, usual: budget.final.central, expensive: budget.final.low },
    observed: budget.recordedExpenses,
    evidence: {
      fixed: { paid: budget.fixedConfirmed, pending: budget.fixedPending, due: budget.fixedPlanned },
      groceries: julyEvidence(budget.rows.filter(row => row.key === "groceries")),
      "tobacco-vape": julyEvidence(budget.rows.filter(row => row.key === "tobacco-vape")),
      essential: julyEvidence(budget.rows.filter(row => row.essential && !essentialStageKeys.some(key => key === row.key))),
      optional: julyEvidence(budget.rows.filter(row => !row.essential)),
    },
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
  const decision = julyDecision(budget, unpricedCards);
  const plannedCards = budget.plannedCalendar.map(item => {
    const owner = item.id.slice(0, item.id.lastIndexOf(":"));
    const lines = budget.planned.filter(line => line.owner === owner);
    const canMove = item.amount !== null && new Set(lines.map(line => line.date)).size === 1
      && lines.every(line => line.amount !== null && line.category !== "fixed");
    const origin = forecastFocusHref(JULY_COMPOSER_MONTH, { row: "projects", item: canMove ? owner : item.id });
    const edit = composerEnabled ? returnToForecast(JULY_COMPOSER_EDIT_HREF + "&carte=" + encodeURIComponent(owner), origin) : undefined;
    const leisure = /\b(kayak|cinéma|bowling|spectacle|festival|concert|parc d.attractions)\b/iu.test(item.label);
    const optional = canMove && lines.every(line => line.category === "household-restaurants" || line.category === "other" && leisure);
    return { id: canMove ? owner : item.id, label: item.label, value: item.amount === null ? "À chiffrer" : forecastMoney(item.amount),
      date: item.date, category: item.category, optional,
      note: day(item.date) + " · Prévu",
      detail: <>
        <ForecastTiming id={owner} date={item.date} dateKind="card" origin={origin} item={owner} />
        {canMove ? <ForecastDateTrial id={owner} label={item.label} month={JULY_COMPOSER_MONTH}
          cutoff="2026-07-16" date={item.date} composerHref={edit} /> : <p>Vérifie les montants et les dates de cette carte.</p>}
        {edit && <Link href={edit} prefetch={false}>Ouvrir cette carte dans Édition</Link>}
      </> };
  });
  const adjustable = (essential: boolean) => budget.rows.filter(row => row.essential === essential
    && categoryDecisionCapabilities(row.key)?.adjustability === "ADJUSTABLE")
    .map(row => ({ key: row.key, label: row.label, available: row.balance?.central ?? null }));
  const modulation = forecastModulation({
    daily: adjustable(true), optional: adjustable(false), activities: plannedCards.filter(card => card.optional),
    optionalDetails: <ForecastBreakdown rows={expenseRows(false)} />,
    groceryCard: plannedCards.find(card => card.category === "groceries")?.id,
    purchaseHref: composerEnabled ? JULY_COMPOSER_EDIT_HREF : undefined,
  });
  const left = budgetModules(journey, decision, {
    resources: forecastMoney(budget.confirmedIncome) + " encaissés · " + forecastMoney(budget.plannedIncome) + " attendus",
    essential: "Carburant et autres postes indispensables",
    optional: "Repas, sorties et autres postes",
    projects: journey.amounts.projects && Number(journey.amounts.projects) !== 0 ? forecastMoney(journey.amounts.projects) + " en plus des enveloppes" : undefined,
    margin: "Marge sur les recettes hors transferts",
  }, {
    resources: <><ForecastFacts rows={[[ "Encaissé au 15", forecastMoney(budget.confirmedIncome) ],
      [ "Encore attendu", forecastMoney(budget.plannedIncome) ], [ "Solde bancaire au 15", forecastMoney(cashAtCutoff) ]]} />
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
    essential: <><p>Repères établis à partir de l’historique jusqu’en {monthLabel(budget.trainingThrough)}.</p>
      <ForecastBreakdown rows={essentialRows.filter(row => !essentialStageKeys.some(key => row.id === key))} />
      {budget.mobilityUsage && <p>Trajets de travail de Manon · {forecastMoney(budget.mobilityUsage.low)} à {forecastMoney(budget.mobilityUsage.high)} d’essence consommée. Les pleins figurent dans leur propre enveloppe.</p>}
    </>,
    savings: <p>Aucune réservation de cagnotte dans la simulation de juillet.</p>,
    projects: <><ForecastFacts rows={[[ "Couvert par les enveloppes", forecastMoney(total(...budget.rows.map(row => row.covered))) ],
      [ "Supplément sur le mois", forecastMoney(journey.amounts.projects) ]]} />
      <ForecastBreakdown useFocus rows={plannedCards} />
      {composerEnabled && <Link href={JULY_COMPOSER_EDIT_HREF}>Ajuster dans Composer</Link>}
    </>,
  }, {
    groceries: budget.rows.find(row => row.key === "groceries")?.total.central ?? null,
    "tobacco-vape": budget.rows.find(row => row.key === "tobacco-vape")?.total.central ?? null,
    essential: total(...budget.rows.filter(row => row.essential && !essentialStageKeys.some(key => row.key === key)).map(row => row.total.central)),
    optional: julyEvidence(budget.rows.filter(row => !row.essential)).estimated,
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
    <ForecastPostOperations title="Achats du poste" rows={[
      ...planned.map(item => ({ ...item, status: "planned" as const })),
      ...row.pendingItems.map(item => ({ ...item, status: "pending" as const })),
      ...row.recordedItems.map(item => ({ ...item, status: "paid" as const })),
    ]} />
  </ForecastPost>;
}
