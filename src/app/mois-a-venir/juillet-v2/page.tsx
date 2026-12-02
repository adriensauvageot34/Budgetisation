import { plannerDigest } from "@/domain/phase2/planner/json";
import { forecastCalendarDay, forecastFocusHref, forecastPaymentHref, readForecastFocus, returnToForecast } from "../forecast-links";
import { ForecastTiming } from "../forecast-connections";
import Link from "next/link";
import type { ReactNode } from "react";
import { notFound } from "next/navigation";
import { withProductAuthentication } from "@/app/product-query";
import { AppToolbarContent } from "@/components/layout/app-toolbar";
import { julyPilotLabels } from "@/domain/phase2/planner/july-pilot";
import { JULY_COMPOSER_EDIT_HREF, JULY_COMPOSER_MONTH, JULY_PILOT_DATE, JULY_V2_HREF, realizedComposerHref } from "@/domain/phase2/planner/realized-month-entry";
import { getBootstrapSession } from "@/server/bootstrap/context";
import { difference, essentialStageKeys, total, type BudgetJourney, type ForecastDecision } from "@/server/phase2/forecast-budget-presentation";
import { plannerComposerEnabled } from "@/server/phase2/planner/cutover";
import { julyBankBridge, julyEvidence, julyForecastCash, presentJulyBudgetJourney, type readJulyBudget } from "@/server/phase2/planner/july-budget";
import { readJulyPlanning } from "@/server/phase2/planner/read-july-planning";
import { projectJulyGoalReadings } from "@/server/phase2/month-goals";
import { readMonthGoalSettings } from "@/server/phase2/read-month-goals";
import { defaultMonthDecisionSettings } from "@/domain/phase2/month-decision-contract";
import { summarizeCardTracking } from "@/server/phase2/card-tracking";
import { savingsEuros, type SavingsMonthEntry } from "@/domain/phase2/savings-goals";
import { monthLabel } from "../composer/display";
import { composerCalendarHref, composerKanbanHref, novemberForecastSimulationHref, novemberForecastSimulationLabel } from "../month-entry";
import { JulyEditLink } from "../composer/july-edit-link";
import { budgetModules, day, ForecastBudgetSummary, ForecastComparison, forecastMoney } from "../forecast-budget";
import { forecastModulation } from "../forecast-modulation";
import { ForecastBreakdown } from "../forecast-breakdown";
import { ForecastPost, ForecastPostOperations } from "../forecast-post";
import { ForecastDashboard, ForecastFacts, ForecastLines, type ForecastModule } from "../forecast-dashboard";
import { BenefitPostFunding, forecastBenefitWallets } from "../forecast-benefit-wallets";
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
  const params = await searchParams ?? {};
  const basis = params.base === "estimation" ? "estimate" : "realized";
  const initialFocus = readForecastFocus(params);
  const [planning, storedGoals] = await Promise.all([
    observed ? withProductAuthentication(() => readJulyPlanning(context, session.supabase, [], [], basis, true)) : null,
    readMonthGoalSettings(session.supabase, context.household.householdId, JULY_COMPOSER_MONTH),
  ]);
  const { board, pilot, budget, savingsEntries = [], bankSpending = null, trackedCards = [] } = planning ?? {};
  const tracking = summarizeCardTracking(trackedCards);
  const journey = budget && presentJulyBudgetJourney(budget);
  const actual = budget?.basis === "realized";
  const bridge = budget && julyBankBridge(budget);
  const goals = journey ? { month: JULY_COMPOSER_MONTH, mode: actual ? "read" as const : "trial" as const,
    report: projectJulyGoalReadings(journey, actual || storedGoals.updatedAt !== null && storedGoals.updatedAt.slice(0, 10) <= JULY_PILOT_DATE
      ? storedGoals.settings : defaultMonthDecisionSettings(), actual, july?.financeStatus !== "complete" || !actual && tracking.unpriced > 0) } : undefined;

  return <div className={material.page + " " + styles.workspace}>
    <h1 className="sr-only">Prévisions · Juillet 2026</h1>
    <AppToolbarContent className={composerStyles.compactToolbar}>
      <nav aria-label="Vues de Composer" className={composerStyles.reconstructionModes}>
        {board && <Link href={composerCalendarHref(JULY_COMPOSER_MONTH)} className={composerStyles.reconstructionLink}>Calendrier</Link>}
        {composerEnabled && board && <Link href={composerKanbanHref(JULY_COMPOSER_MONTH)} className={composerStyles.reconstructionLink}>Cartes</Link>}
        {composerEnabled && <JulyEditLink className={composerStyles.reconstructionLink}>Édition</JulyEditLink>}
        <span className={composerStyles.reconstructionLink} aria-current="page">Prévisions</span>
      </nav>
    </AppToolbarContent>
    {budget && board && pilot && journey ? <ForecastDashboard key={budget.basis} trialAction={actual ? undefined : previewJulyMoves} initialFocus={initialFocus}
      trialScope={actual ? undefined : plannerDigest({ month: JULY_COMPOSER_MONTH, household: context.household.householdId, user: context.user.id })}
      datedEntries={julyDates(budget).flatMap(item => item.date ? [{ id: item.id, label: item.label, date: item.date, value: forecastMoney(item.amount) }] : [])} columns={julyModules(budget, journey, pilot.cashAtCutoff, savingsEntries, composerEnabled, goals, bridge, planning?.mealWallets)}
      header={<ForecastBudgetSummary month={JULY_COMPOSER_MONTH} cutoff={JULY_PILOT_DATE} journey={journey} decision={julyDecision(budget, tracking.unpriced)} current simulation
        cash={julyForecastCash(budget, pilot.cashAtCutoff)} tracking={tracking} spending={budget.totalExpenses} bankSpending={bankSpending}
        bankMovement={bridge ? { net: bridge.net, adjustment: bridge.adjustment } : undefined}
        laterSpending={actual ? difference(budget.totalExpenses.central, budget.recordedExpenses) : undefined} goals={goals}
        actions={<div className={styles.controls}>
          {july?.financeStatus === "complete" && <Link href={actual ? JULY_V2_HREF + "?base=estimation" : JULY_V2_HREF} className={styles.headerLink} prefetch={false}>
            {actual ? "Rejouer les estimations" : "Revoir les montants réels"}</Link>}
          <Link href="/historique/2026-07?view=balance" className={styles.headerLink}>Voir le bilan réel</Link>
          <Link href={novemberForecastSimulationHref} className={styles.headerLink}>{novemberForecastSimulationLabel}</Link>
        </div>} />} />
      : <p className={material.glassSecondary + " p-5"}>Les données de juillet ne sont pas disponibles pour cette simulation.</p>}
  </div>;
}

type JulyBudget = ReturnType<typeof readJulyBudget>;
type JulyBankBridge = NonNullable<ReturnType<typeof julyBankBridge>>;
const signedEuros = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR", signDisplay: "exceptZero" });
const signedMoney = (value: string) => signedEuros.format(Number(value));

function julyBankModule(bridge: JulyBankBridge): ForecastModule {
  const other = Number(bridge.other) !== 0;
  const incomplete = Number(bridge.unreconciled) !== 0;
  const label = other || incomplete ? "Virements et autres écarts" : "Virements nets à ajouter";
  const origin = forecastFocusHref(JULY_COMPOSER_MONTH, { row: "bank-transfers" });
  return {
    id: "bank-bridge", title: "Du budget au compte courant", icon: "overview", variant: "plan",
    rows: [{ id: "bank-transfers", label, readout: <span className={styles.bankBridgeReadout} data-july-bank-bridge>
      <span><span>Budget après épargne</span><strong>{signedMoney(bridge.margin)}</strong></span>
      <span data-positive={Number(bridge.adjustment) > 0 || undefined}><span>{label}</span><strong>{signedMoney(bridge.adjustment)}</strong></span>
      <span><span>Variation du compte</span><strong>{signedMoney(bridge.net)}</strong></span>
    </span>, detail: <>
      <ForecastFacts rows={[
        ...(bridge.breakdown ? [
          ["Virements reçus sur le compte", signedMoney(bridge.breakdown.incoming)],
          ["Virements sortis du compte", signedMoney(bridge.breakdown.outgoing)],
        ] as const : []),
        ["Ensemble des virements · net", signedMoney(bridge.transfers)],
        ["Épargne déjà déduite dans le budget", forecastMoney(bridge.savings)],
        ["Virements nets à ajouter", signedMoney(bridge.transferAdjustment)],
        ...(other ? [["Autres mouvements bancaires", signedMoney(bridge.other)] as const] : []),
        ...(incomplete ? [["Écart entre les sources", signedMoney(bridge.unreconciled)] as const] : []),
      ]} />
      <p>Le calcul reprend les virements du compte et réintègre l’épargne déjà déduite dans le budget pour éviter de la compter deux fois. Il reste à connaître le solde de départ pour retrouver le solde final.</p>
      {bridge.breakdown && bridge.breakdown.lines.length > 0 && <div className={styles.bankBridgeLineList}>
        <ForecastLines rows={bridge.breakdown.lines.map(item => ({
          id: item.id, label: item.label, note: day(item.date), value: signedMoney(item.amount),
        }))} />
        <Link prefetch={false} href={returnToForecast(realizedComposerHref(JULY_COMPOSER_MONTH) + "&view=bilan", origin)}>Voir les opérations bancaires de juillet</Link>
      </div>}
    </> }],
  };
}

function julyDecision(budget: JulyBudget, unpriced: number): ForecastDecision {
  const variable = julyEvidence(budget.rows);
  return {
    essentialRemaining: total(budget.fixedPlanned, julyEvidence(budget.rows.filter(row => row.essential)).estimated ?? null),
    commitments: { planned: variable.planned, pending: variable.pending },
    reserved: total(budget.fixedPending, variable.pending ?? null),
    savings: budget.savings,
    restaurantEstimate: budget.rows.find(row => row.key === "household-restaurants")?.balance?.central ?? null,
    unpriced, bankEnd: null,
  };
}

function julyDates(budget: JulyBudget) {
  const variable = budget.basis === "realized"
    ? budget.planned.filter(item => item.category !== "fixed").map(item => ({ ...item, note: "Débit confirmé" }))
    : budget.plannedCalendar.map(item => ({ ...item, note: "Carte prévue" }));
  return [
    ...budget.fixedCalendar.filter(item => item.status === "planned").map(item => ({ ...item, note: "Charge fixe" })),
    ...variable,
  ].sort((a, b) => (a.date ?? "9999").localeCompare(b.date ?? "9999"));
}

function julyModules(budget: JulyBudget, journey: BudgetJourney, cashAtCutoff: string | null, savingsEntries: readonly SavingsMonthEntry[],
  composerEnabled: boolean, goals?: Parameters<typeof budgetModules>[5], bridge?: JulyBankBridge | null,
  mealWallets?: Awaited<ReturnType<typeof readJulyPlanning>>["mealWallets"]): [ForecastModule[], ForecastModule[]] {
  const actual = budget.basis === "realized";
  const originFor = (row: string, item?: string) => forecastFocusHref(JULY_COMPOSER_MONTH, { row, item }) + (actual ? "" : "&base=estimation");
  const expenseRows = (essential: boolean) => budget.rows.filter(row => row.essential === essential).map(row => ({
    id: row.key, label: row.label, value: forecastMoney(row.total.central),
    evidence: julyEvidence([row], budget.basis), evidenceTotal: row.total.central,
    detail: <VariableCard row={row} basis={budget.basis} planned={budget.planned.filter(item => item.category === row.key)} />,
  }));
  const essentialRows = expenseRows(true);
  const essentialDetail = (key: typeof essentialStageKeys[number]) => essentialRows.find(row => row.id === key)?.detail
    ?? <p>Estimation à confirmer pour ce mois.</p>;
  const groupedDetail = (id: "vehicle" | "work-adrien" | "work-manon" | "leisure", keys: readonly JulyBudget["rows"][number]["key"][], children?: ReactNode) =>
    <ForecastPost amount={journey.amounts[id] ?? null} evidence={journey.evidence?.[id] ?? {}}
      focus={actual ? ["Dépenses réelles du mois", journey.amounts[id] ?? null] : undefined}>
      {mealWallets && id !== "vehicle" && <BenefitPostFunding wallets={mealWallets.wallets} post={id} />}
      <ForecastPostOperations title="Opérations de ce poste" rows={julyPostOperations(
        budget.rows.filter(row => keys.includes(row.key)),
        id === "leisure" && !actual ? [] : budget.planned.filter(line => line.category !== "fixed" && keys.includes(line.category)), actual)} />
      {children}
    </ForecastPost>;
  const salaries = budget.receipts.filter(item => item.category?.includes("Salaire"));
  const salaryTotal = salaries.length ? total(...salaries.map(item => item.amount)) : null;
  const plannedCards = budget.plannedCards.filter(item => !essentialRows.some(row => row.id === item.category)).map(item => {
    const owner = item.owner;
    const lines = budget.planned.filter(line => line.owner === owner);
    const canMove = !actual && item.date !== null && item.amount !== null && lines.every(line => line.category === item.category)
      && new Set(lines.map(line => line.date)).size === 1
      && lines.every(line => line.amount !== null && line.category !== "fixed");
    const pleasure = item.category === "household-restaurants" || item.category === "leisure";
    const origin = originFor(pleasure ? "leisure" : "projects", canMove ? owner : item.id);
    const edit = composerEnabled && !actual ? returnToForecast(JULY_COMPOSER_EDIT_HREF + "&carte=" + encodeURIComponent(owner), origin) : undefined;
    const optional = canMove && pleasure;
    return { id: canMove ? owner : item.id, label: item.label,
      value: item.amount !== null ? forecastMoney(item.amount) : Number(item.knownAmount) > 0 ? "Au moins " + forecastMoney(item.knownAmount) : "À chiffrer",
      date: item.date, category: item.category, optional,
      note: day(item.date) + (actual ? " · Débit confirmé" : " · Prévu"),
      detail: actual ? <Link href={returnToForecast(realizedComposerHref(JULY_COMPOSER_MONTH, owner) + "&view=bilan", origin)}
        prefetch={false}>Voir la carte du mois réalisé</Link> : <>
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
    projects: actual ? "Montants rapprochés avec la banque" : "Autres cartes qui s’ajoutent au budget",
    savings: actual ? "Sommes affectées aux cagnottes en juillet" : "Réservations retenues dans la simulation",
  }, {
    resources: <><ForecastFacts rows={[[ "Encaissé au 15", forecastMoney(budget.confirmedIncome) ],
      [ actual ? "Encaissé après le 15" : "Encore attendu", forecastMoney(budget.plannedIncome) ], [ "Solde bancaire au 15", forecastMoney(cashAtCutoff) ],
      ...(salaryTotal !== null ? [["Salaires du mois", forecastMoney(salaryTotal)] as const] : [])]} />
      <ForecastLines rows={budget.receipts.map(item => ({ id: item.id, label: item.label, value: forecastMoney(item.amount),
        note: [actual ? item.status === "confirmed" ? "Encaissé au 15" : "Encaissé après le 15" : julyPilotLabels[item.status],
          item.category, day(item.date)].filter(Boolean).join(" · ") }))} /></>,
    fixed: <ForecastPost amount={budget.fixedTotal} evidence={journey.evidence?.fixed ?? {}}
      focus={[actual ? "Charges débitées après le 15" : "Charges encore à payer", budget.fixedPlanned]}
      context={Number(budget.fixedPending) > 0 ? "Les débits à vérifier sont déjà réservés." : undefined}>
      <ForecastPostOperations title="Échéances du mois" rows={budget.fixedCalendar.map(item => ({
        id: item.id, label: item.label, date: item.date, amount: item.amount,
        href: item.date ? forecastCalendarDay(item.date, originFor("fixed"), item.id) : undefined,
        status: item.status === "planned" ? actual ? "laterPaid" : "due" : item.status === "pending" ? "pending" : "paid",
      }))} />
    </ForecastPost>,
    groceries: <>{mealWallets && <BenefitPostFunding wallets={mealWallets.wallets} post="groceries" />}{essentialDetail("groceries")}</>,
    "tobacco-vape": essentialDetail("tobacco-vape"),
    vehicle: groupedDetail("vehicle", ["fuel", "vehicle-maintenance"], <>
      <ForecastFacts rows={budget.rows.filter(row => row.key === "fuel" || row.key === "vehicle-maintenance")
        .map(row => [row.label, forecastMoney(row.total.central)] as const)} />
      {budget.mobilityUsage && <p>Trajets de travail de Manon · {forecastMoney(budget.mobilityUsage.low)} à {forecastMoney(budget.mobilityUsage.high)} d’essence consommée. Les pleins figurent dans leur propre enveloppe.</p>}
    </>),
    license: essentialRows.find(row => row.id === "license")?.detail,
    "work-adrien": groupedDetail("work-adrien", ["adrien-work-meals", "adrien-work-coffee"]),
    "work-manon": groupedDetail("work-manon", ["manon-work-meals"]),
    leisure: groupedDetail("leisure", ["household-restaurants", "leisure"], !actual && pleasureCards.length > 0
      ? <ForecastBreakdown useFocus rows={pleasureCards} /> : undefined),
    savings: <>
      {savingsEntries.length ? <ForecastLines rows={savingsEntries.map(entry => ({ id: entry.id, label: entry.label,
        value: forecastMoney(savingsEuros(entry.cents)), note: entry.accounted ? "Déjà compté dans le budget"
          : entry.status === "saved" ? "Mis de côté" : entry.status === "purchased" ? "Achat affecté" : "Réservé pour juillet" }))} />
        : <p>Aucun versement de juillet n’est affecté à une cagnotte. Le montant cible d’un voyage et les virements sans affectation restent distincts des versements mensuels.</p>}
      <Link href="/cagnottes?project=travel">Voir les cagnottes Voyage</Link>
    </>,
    optional: <ForecastPost amount={journey.amounts.optional} evidence={journey.evidence?.optional ?? {}}
      focus={actual ? ["Autres achats débités au 15", journey.amounts.optional] : undefined}>
      <ForecastPostOperations title="Autres dépenses" rows={julyPostOperations(budget.rows.filter(row => row.key === "other"), [])} />
    </ForecastPost>,
    projects: <>
      {!actual && otherCards.length > 0 && <p>Montants des autres cartes, y compris celles dont la date reste à préciser.</p>}
      <ForecastBreakdown useFocus rows={otherCards} />
      {!actual && composerEnabled && <Link href={JULY_COMPOSER_EDIT_HREF}>Ajuster dans Composer</Link>}
    </>,
  }, true, actual ? { projects: "Autres achats après le 15" } : undefined, goals);

  const variations = budget.rows.flatMap(row => {
    const reference = row.habitualRange;
    const gap = difference(row.total.central, reference?.central ?? null);
    return reference && gap !== null && Math.abs(Number(gap)) >= 15 ? [{ row, reference, gap }] : [];
  }).sort((a, b) => Math.abs(Number(b.gap)) - Math.abs(Number(a.gap))).slice(0, 2);
  const dates = julyDates(budget);
  return [bridge ? [...left, julyBankModule(bridge)] : left, [
    ...(actual ? [{
      id: "realized", title: "Juillet réel, vu du 15", icon: "overview", variant: "plan", rows: [],
      outlook: <ForecastFacts rows={[
        ["Dépenses débitées au 15", forecastMoney(budget.recordedExpenses)],
        ["Dépenses débitées du 16 au 31", forecastMoney(difference(budget.totalExpenses.central, budget.recordedExpenses))],
        ["Dépenses réelles du mois", forecastMoney(budget.totalExpenses.central)],
      ]} />,
    } satisfies ForecastModule] : []),
    ...(mealWallets ? [forecastBenefitWallets({ ...mealWallets, readOnly: true })] : []),
    ...(!actual ? [modulation] : []),
    ...(variations.length ? [{ id: "changes", title: "Écarts au repère habituel", icon: "categories", variant: "attention",
      rows: variations.map(({ row, reference, gap }) => ({ id: row.key, label: row.label,
        value: (Number(gap) > 0 ? "+" : "") + forecastMoney(gap),
        detail: <><ForecastComparison reference={reference} projected={row.total.central} realized={actual} /><VariableCard row={row} basis={budget.basis} planned={budget.planned.filter(item => item.category === row.key)} /></>,
      })) } satisfies ForecastModule] : []),
    { id: "deadlines", title: actual ? "Prélèvements et achats du 16 au 31" : "Prochaines échéances", icon: "events", variant: "timeline",
      calendar: { month: JULY_COMPOSER_MONTH, cutoff: JULY_PILOT_DATE, dates: dates.map(item => item.date) },
      rows: dates.length ? [...dates.slice(0, 3).map(item => ({ id: item.id, label: item.label, value: forecastMoney(item.amount), dateLabel: day(item.date), date: item.date, note: item.note,
        detail: actual && item.date ? <Link href={forecastPaymentHref(item.date, item.id, originFor(item.id)) ?? realizedComposerHref(JULY_COMPOSER_MONTH) + "&view=bilan"}
          prefetch={false}>Voir l’opération dans les cartes réalisées</Link>
          : <ForecastTiming id={item.id} date={item.date} dateKind={item.note === "Charge fixe" ? "fixed" : "card"}
            origin={originFor(item.id)} item={item.id} /> })),
        ...(dates.length > 3 ? [{ id: "all-dates", label: "Toutes les échéances", value: String(dates.length),
          detail: <ForecastLines rows={dates.map(item => ({ id: item.id, label: item.label, value: forecastMoney(item.amount), note: day(item.date) + " · " + item.note }))} /> }] : [])]
        : [{ id: "no-date", label: "Aucune échéance à venir renseignée" }] },
  ]];
}

function VariableCard({ row, planned, basis }: {
  row: JulyBudget["rows"][number];
  planned: JulyBudget["planned"];
  basis: JulyBudget["basis"];
}) {
  const actual = basis === "realized";
  const remaining = row.balance?.central ?? null;
  const focus = actual ? ["Dépenses réelles du mois", row.total.central] as const : remaining === "0.00" && Number(row.priced) > 0
    ? ["Déjà prévu pour la suite", row.priced] as const : ["Encore estimé", remaining] as const;
  return <ForecastPost amount={row.total.central} focus={focus} evidence={julyEvidence([row], basis)} benchmark={row.habitualRange ?? undefined} context={<>
    {!actual && row.priced !== "0.00" && <span>Sur les cartes · <strong>{forecastMoney(row.covered)}</strong> couverts par l’enveloppe
      {row.additional !== "0.00" && <> · <strong>{forecastMoney(row.additional)}</strong> en plus</>}</span>}
    {row.unpriced > 0 && <span>{row.unpriced} {row.unpriced === 1 ? "montant à chiffrer" : "montants à chiffrer"}</span>}
    {row.partialEstimate && <span>Repère calculé sur les mois avec des pleins observés.</span>}
  </>}>
    <ForecastPostOperations title="Achats du poste" rows={julyPostOperations([row], planned, actual)} />
  </ForecastPost>;
}

function julyPostOperations(rows: JulyBudget["rows"], planned: JulyBudget["planned"], actual = false) {
  return [
    ...planned.map(item => ({ ...item, status: actual ? "laterPaid" as const : "planned" as const })),
    ...rows.flatMap(row => row.pendingItems.map(item => ({ ...item, status: "pending" as const }))),
    ...rows.flatMap(row => row.recordedItems.map(item => ({ ...item, status: "paid" as const }))),
  ];
}
