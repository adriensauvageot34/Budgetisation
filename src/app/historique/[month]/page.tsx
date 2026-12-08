import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { addDays, parseLocalDate, parseYearMonth, yearMonthOf, type YearMonth } from "@/core/time";
import type {
  MonthCalendarReadModel,
  MonthQuickOverviewReadModel,
  WeekReadModel,
} from "@/query-api";
import { queryResourceKeys } from "@/query-api";
import { executeAuthenticatedQueries } from "@/server/query/runtime";
import { queryResultToState, withProductAuthentication } from "@/app/product-query";
import { readHistoryBalance } from "@/app/history-balance-data";
import { AppToolbarContent } from "@/components/layout/app-toolbar";
import { MonthGoalReview } from "@/app/mois-a-venir/month-goal-display";
import { readMonthGoalReview } from "@/server/phase2/read-month-goals";
import type { MonthGoalReport } from "@/domain/phase2/month-goal-tracking";
import { HistoryV2Page, parseHistoryCalendarFilters, parseHistoryOverlaySearch, type HistoryV2InitialState } from "@/features/history-v2";
import { composerBalanceHref, isWorkspaceMonth } from "@/app/mois-a-venir/month-entry";

export const metadata: Metadata = { title: "Historique" };
export const dynamic = "force-dynamic";

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export default async function HistoryMonthRoute({
  params,
  searchParams,
}: {
  readonly params: Promise<{ readonly month: string }>;
  readonly searchParams: Promise<Readonly<Record<string, string | string[] | undefined>>>;
}) {
  const { month: rawMonth } = await params;
  const rawSearch = await searchParams;
  let month: YearMonth;
  try {
    month = parseYearMonth(rawMonth);
  } catch {
    notFound();
  }
  const rawView = first(rawSearch.view);
  if (rawView === "balance" && isWorkspaceMonth(month)) {
    const destination = new URLSearchParams();
    for (const [key, values] of Object.entries(rawSearch)) {
      if (key === "view" || key === "month" || values === undefined) continue;
      for (const value of Array.isArray(values) ? values : [values]) destination.append(key, value);
    }
    const suffix = destination.toString();
    redirect(composerBalanceHref(month) + (suffix ? "&" + suffix : ""));
  }
  if (rawView !== undefined && rawView !== "balance") {
    const canonical = new URLSearchParams();
    for (const [key, rawValue] of Object.entries(rawSearch)) {
      if (key === "view" || rawValue === undefined) continue;
      for (const value of Array.isArray(rawValue) ? rawValue : [rawValue]) canonical.append(key, value);
    }
    const suffix = canonical.toString();
    redirect(`/historique/${month}${suffix.length === 0 ? "" : `?${suffix}`}`);
  }
  const view = rawView === "balance" ? "balance" : "calendar";
  let weekStart;
  try {
    const week = view === "calendar" ? first(rawSearch.week) : undefined;
    weekStart = week === undefined ? undefined : parseLocalDate(week);
  } catch {
    notFound();
  }
  const referenceMonth = weekStart === undefined ? month : yearMonthOf(addDays(weekStart, 3));
  const scopeMonth = view === "calendar" ? referenceMonth : month;
  const scope = { subject: { kind: "household" as const }, time: { kind: "month" as const, month: scopeMonth } };
  let initialState: HistoryV2InitialState;
  let goals: MonthGoalReport = {};
  if (view === "calendar") {
    const resource = weekStart === undefined
      ? queryResourceKeys.historyMonthCalendar
      : queryResourceKeys.historyWeek;
    const results = await withProductAuthentication(() => executeAuthenticatedQueries([
      { resource, scope, params: weekStart === undefined ? {} : { weekStart } },
      { resource: queryResourceKeys.historyMonthOverview, scope, params: {} },
    ]));
    const overview = queryResultToState<MonthQuickOverviewReadModel>(results[1]!);
    initialState = weekStart === undefined
      ? { kind: "calendar", state: queryResultToState<MonthCalendarReadModel>(results[0]!), overview }
      : { kind: "week", weekStart, state: queryResultToState<WeekReadModel>(results[0]!), overview };
  } else {
    [initialState, goals] = await Promise.all([readHistoryBalance(month), readMonthGoalReview(month).catch(() => ({}))]);
  }

  return <>{Object.keys(goals).length > 0 && <AppToolbarContent><MonthGoalReview report={goals} benchmarks /></AppToolbarContent>}
    <HistoryV2Page month={scopeMonth} view={view} filters={parseHistoryCalendarFilters(rawSearch)} initialState={initialState} initialOverlay={parseHistoryOverlaySearch(rawSearch)} /></>;
}
