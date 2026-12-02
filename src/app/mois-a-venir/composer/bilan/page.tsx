import Link from "next/link";
import { redirect } from "next/navigation";
import { readBalanceDailySeries, readHistoryBalance } from "@/app/history-balance-data";
import { AppToolbarContent } from "@/components/layout/app-toolbar";
import { parseYearMonth } from "@/core/time";
import { ARCHIVED_REALIZED_MONTHS, JULY_COMPOSER_HREF, realizedComposerHref } from "@/domain/phase2/planner/realized-month-entry";
import { parseHistoryOverlaySearch } from "@/features/history-v2";
import { ComposerBalanceDashboard } from "@/features/history-v2/balance-dashboard";
import { readAuthenticatedSubcategoryPresentation } from "@/server/query/runtime";
import { withProductAuthentication } from "@/app/product-query";
import { composerCalendarHref, forecastWindowMonths } from "../../month-entry";
import styles from "../composer.module.css";
import balanceStyles from "@/features/history-v2/balance-dashboard.module.css";
import { readMonthGoalReview } from "@/server/phase2/read-month-goals";
import { MonthGoalReview } from "../../month-goal-display";
import { readForecastReview } from "@/server/phase2/forecast-review";
import { nextForecastMonth } from "@/domain/phase2/forecast-trial";
import { forecastFocusHref } from "../../forecast-links";
import { day, forecastMoney } from "../../forecast-budget";

export const dynamic = "force-dynamic";
export const metadata = { title: "Bilan du mois · Composer" };

export default async function ComposerBalancePage({
  searchParams,
}: {
  searchParams: Promise<Readonly<Record<string, string | string[] | undefined>>>;
}) {
  const search = await searchParams;
  const archivedMonth = ARCHIVED_REALIZED_MONTHS.find(month => month === search.month);
  if (archivedMonth === undefined) {
    redirect(typeof search.month === "string" && forecastWindowMonths.includes(search.month)
      ? composerCalendarHref(search.month)
      : JULY_COMPOSER_HREF);
  }
  const month = parseYearMonth(archivedMonth);
  const dailySeries = readBalanceDailySeries(month);
  const [initialState, subcategories, goals, review] = await Promise.all([
    readHistoryBalance(month),
    withProductAuthentication(readAuthenticatedSubcategoryPresentation),
    readMonthGoalReview(month).catch(() => ({})),
    withProductAuthentication(() => readForecastReview(month)).catch(() => undefined),
  ]);
  const button = styles.reconstructionLink;

  return <>
    <AppToolbarContent className={styles.compactToolbar}>
      <MonthGoalReview report={goals} />
      <nav aria-label="Vues de Composer" className={styles.reconstructionModes}>
        <Link className={button} href={realizedComposerHref(month)}>Cartes</Link>
        <Link className={button} href={composerCalendarHref(month)}>Calendrier</Link>
        <h1 className={button + " " + balanceStyles.balanceTitle} aria-current="page">Bilan du mois</h1>
      </nav>
    </AppToolbarContent>
    <ComposerBalanceDashboard key={month} month={month} initialState={initialState}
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
