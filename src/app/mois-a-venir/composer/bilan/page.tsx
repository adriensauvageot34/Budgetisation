import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getBootstrapSession } from "@/server/bootstrap/context";
import { planningDate } from "@/server/phase2/planning-date";
import { readBankMonthBalance } from "@/server/phase2/bank-statements";
import { savingsMoney } from "@/domain/phase2/savings-goals";
import { readBalanceDailySeries, readHistoryBalance } from "@/app/history-balance-data";
import { AppToolbarContent } from "@/components/layout/app-toolbar";
import { parseYearMonth } from "@/core/time";
import { realizedComposerHref } from "@/domain/phase2/planner/realized-month-entry";
import { parseHistoryOverlaySearch } from "@/features/history-v2";
import { ComposerBalanceDashboard } from "@/features/history-v2/balance-dashboard";
import { readAuthenticatedSubcategoryPresentation } from "@/server/query/runtime";
import { withProductAuthentication } from "@/app/product-query";
import { composerCalendarHref, forecastWindowMonths, isWorkspaceMonth } from "../../month-entry";
import styles from "../composer.module.css";
import balanceStyles from "@/features/history-v2/balance-dashboard.module.css";
import { readMonthGoalReview } from "@/server/phase2/read-month-goals";
import { MonthGoalReview } from "../../month-goal-display";
import { readForecastReview } from "@/server/phase2/forecast-review";
import { nextForecastMonth } from "@/domain/phase2/forecast-trial";
import { forecastFocusHref } from "../../forecast-links";
import { day, forecastMoney } from "../../forecast-budget";
import { realizedBudgetReading } from "@/features/history-v2/realized-budget-reading";
import { readRealizedBudgetPosts } from "@/server/phase2/read-realized-budget-posts";

export const dynamic = "force-dynamic";
export const metadata = { title: "Bilan du mois · Composer" };

export default async function ComposerBalancePage({
  searchParams,
}: {
  searchParams: Promise<Readonly<Record<string, string | string[] | undefined>>>;
}) {
  const search = await searchParams;
  const monthKey = typeof search.month === "string" ? search.month : "";
  if (!isWorkspaceMonth(monthKey)) redirect("/mois-a-venir");
  const { context } = await withProductAuthentication(getBootstrapSession);
  if (!context.household) notFound();
  if (monthKey >= planningDate(context.household.timezone).slice(0, 7)) redirect(composerCalendarHref(monthKey));
  const month = parseYearMonth(monthKey);
  const dailySeries = readBalanceDailySeries(month);
  const subcategoryPresentation = withProductAuthentication(readAuthenticatedSubcategoryPresentation);
  const [initialState, subcategories, goals, review, bank, budgetPosts] = await Promise.all([
    readHistoryBalance(month),
    subcategoryPresentation,
    readMonthGoalReview(month).catch(() => ({})),
    withProductAuthentication(() => readForecastReview(month)).catch(() => undefined),
    readBankMonthBalance(context.household.householdId, month).catch(() => null),
    readRealizedBudgetPosts(month, subcategoryPresentation).catch(() => undefined),
  ]);
  const button = styles.reconstructionLink;
  const budgetReading = realizedBudgetReading(
    initialState.summary.status === "success" ? initialState.summary.response.data : undefined,
    initialState.spendingNature.status === "success" ? initialState.spendingNature.response.data : undefined,
    initialState.overview.status === "success" ? initialState.overview.response.data : undefined,
    bank,
    budgetPosts,
  );

  return <>
    <AppToolbarContent className={styles.compactToolbar}>
      {bank && <dl className={styles.realizedTotals} aria-label="Soldes des comptes courants">
        <div><dt>Début du mois</dt><dd>{savingsMoney(bank.opening)}</dd></div>
        <div><dt>Variation bancaire</dt><dd>{bank.variation > 0 ? "+" : ""}{savingsMoney(bank.variation)}</dd></div>
        <div><dt>Fin du mois</dt><dd>{savingsMoney(bank.closing)}</dd></div>
      </dl>}
      <MonthGoalReview report={goals} />
      <nav aria-label="Vues de Composer" className={styles.reconstructionModes}>
        <Link className={button} href={realizedComposerHref(month)}>Cartes</Link>
        <Link className={button} href={composerCalendarHref(month)}>Calendrier</Link>
        <h1 className={button + " " + balanceStyles.balanceTitle} aria-current="page">Bilan du mois</h1>
      </nav>
    </AppToolbarContent>
    <ComposerBalanceDashboard key={month} month={month} initialState={initialState} budgetReading={budgetReading}
      subcategoryLabels={subcategories.labels} categoryBySubcategory={subcategories.categories}
      initialDetail={parseHistoryOverlaySearch(search)} dailySeries={dailySeries} includeFixed={search.charges === "toutes"}
      forecastReview={<details className={balanceStyles.forecastReview}>
        <summary><strong>Prévu et réel</strong> <small>{review ? "Estimation du " + day(review.date) : review === null ? "Sans estimation conservée" : "Comparaison indisponible"}</small></summary>
        {review && <><p>{!review.rows.length ? "Imports insuffisants pour comparer les postes prévus."
          : review.partial ? "Comparaison des postes couverts par des imports complets." : "Écarts par rapport à l’estimation conservée."}</p>
          <dl>{review.rows.slice(0, 4).map(row => <div key={row.key}>
            <dt>{row.label}</dt><dd>{forecastMoney(row.planned)} prévus · {forecastMoney(row.actual)} constatés · <b>{Number(row.gap) > 0 ? "+" : ""}{forecastMoney(row.gap)}</b></dd>
            {Number(row.gap) > 0 && row.largest && <small>Plus gros achat constaté · {row.largest.label} · {forecastMoney(row.largest.amount)}</small>}
            {forecastWindowMonths.includes(nextForecastMonth(month)) && ["groceries", "tobacco-vape", "household-restaurants"].includes(row.key) &&
              <Link href={forecastFocusHref(nextForecastMonth(month), { row: row.key === "household-restaurants" ? "leisure" : row.key })}>Revoir l’objectif du mois suivant</Link>}
          </div>)}</dl></>}
        {!review && <p>{review === null ? "Conservez l’estimation dans Prévisions pour pouvoir la comparer au bilan." : "La comparaison n’a pas pu être chargée."}</p>}
      </details>} />
  </>;
}
