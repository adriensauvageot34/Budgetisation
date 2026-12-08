import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getBootstrapSession } from "@/server/bootstrap/context";
import { planningDate } from "@/server/phase2/planning-date";
import { readBankMonthBalance, readSavingsStatementMonth } from "@/server/phase2/bank-statements";
import { readBalanceDailySeries, readHistoryBalance } from "@/app/history-balance-data";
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
import { withRealizedBudgetGoalAmounts } from "@/server/phase2/month-goals";
import { readForecastReview } from "@/server/phase2/forecast-review";
import { nextForecastMonth } from "@/domain/phase2/forecast-trial";
import { forecastFocusHref } from "../../forecast-links";
import { day, forecastMoney } from "../../forecast-budget";
import { monthLabel } from "../../composer/display";
import { realizedBudgetReading } from "@/features/history-v2/realized-budget-reading";
import { readRealizedBudgetPosts } from "@/server/phase2/read-realized-budget-posts";
import { createCanonicalReadClient } from "@/server/canonical/client";
import { readSavingsMonthEntries } from "@/server/phase2/savings-goals";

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
  const currentMonth = planningDate(context.household.timezone).slice(0, 7);
  if (monthKey >= currentMonth) redirect(composerCalendarHref(monthKey));
  const month = parseYearMonth(monthKey);
  const followingMonth = nextForecastMonth(month);
  const dailySeries = readBalanceDailySeries(month);
  const subcategoryPresentation = withProductAuthentication(readAuthenticatedSubcategoryPresentation);
  const [initialState, subcategories, goals, review, bank, budgetPosts, savings, livret] = await Promise.all([
    readHistoryBalance(month),
    subcategoryPresentation,
    readMonthGoalReview(month).catch(() => ({})),
    withProductAuthentication(() => readForecastReview(month)).catch(() => undefined),
    readBankMonthBalance(context.household.householdId, month, subcategoryPresentation).catch(() => null),
    readRealizedBudgetPosts(month, subcategoryPresentation).catch(() => undefined),
    readSavingsMonthEntries(createCanonicalReadClient(), context.household.householdId, month)
      .then(entries => entries.filter(entry => entry.status === "saved" && entry.cents > 0)
        .map(({ id, label, cents, accounted }) => ({ id, label, cents, accounted }))).catch(() => []),
    readSavingsStatementMonth(context.household.householdId, month).catch(() => undefined),
  ]);
  const button = styles.reconstructionLink;
  const budgetReading = realizedBudgetReading(
    initialState.summary.status === "success" ? initialState.summary.response.data : undefined,
    initialState.spendingNature.status === "success" ? initialState.spendingNature.response.data : undefined,
    bank,
    budgetPosts,
    { allocations: savings, livretNet: livret?.net },
  );

  return <ComposerBalanceDashboard key={month} month={month} initialState={initialState} budgetReading={budgetReading} savings={savings}
    livret={livret} goals={withRealizedBudgetGoalAmounts(goals, budgetReading.rows)}
    goalsAction={followingMonth >= currentMonth && forecastWindowMonths.includes(followingMonth) && <Link
      href={forecastFocusHref(followingMonth, { row: "goal-groceries" })} prefetch={false}>
      Ouvrir les objectifs de {monthLabel(followingMonth).toLocaleLowerCase("fr-FR")} <span aria-hidden>→</span>
    </Link>}
    toolbarClassName={styles.compactToolbar}
    toolbarActions={<>
      <nav aria-label="Vues de Composer" className={styles.reconstructionModes}>
        <Link className={button} href={realizedComposerHref(month)}>Cartes</Link>
        <Link className={button} href={composerCalendarHref(month)}>Calendrier</Link>
        <h1 className={button + " " + balanceStyles.balanceTitle} aria-current="page">Bilan du mois</h1>
      </nav>
    </>}
    subcategoryLabels={subcategories.labels}
    initialDetail={parseHistoryOverlaySearch(search)} dailySeries={dailySeries} includeFixed={search.charges === "toutes"}
    forecastReview={review && <div className={balanceStyles.forecastReview}>
        <p><small>Estimation du {day(review.date)}</small></p>
        <p>{!review.rows.length ? "Imports insuffisants pour comparer les postes prévus."
          : review.partial ? "Comparaison des postes couverts par des imports complets." : "Écarts par rapport à l’estimation conservée."}</p>
          <dl>{review.rows.slice(0, 4).map(row => <div key={row.key}>
            <dt>{row.label}</dt><dd>{forecastMoney(row.planned)} prévus · {forecastMoney(row.actual)} constatés · <b>{Number(row.gap) > 0 ? "+" : ""}{forecastMoney(row.gap)}</b></dd>
            {Number(row.gap) > 0 && row.largest && <small>Plus gros achat constaté · {row.largest.label} · {forecastMoney(row.largest.amount)}</small>}
            {forecastWindowMonths.includes(nextForecastMonth(month)) && ["groceries", "tobacco-vape", "household-restaurants"].includes(row.key) &&
              <Link href={forecastFocusHref(nextForecastMonth(month), { row: row.key === "household-restaurants" ? "leisure" : row.key })}>Revoir l’objectif du mois suivant</Link>}
          </div>)}</dl>
      </div>} />;
}
