import { isArchivedRealizedMonth, isImportedRealizedMonth, JULY_COMPOSER_MONTH, realizedComposerHref } from "@/domain/phase2/planner/realized-month-entry";
import { addDays, addMonths, parseLocalDate, parseYearMonth } from "@/core/time";
import type { BootstrapAnalysisPeriod } from "@/server/bootstrap/types";
import { goalsHref } from "@/domain/phase2/month-allocation";

const forecastStart = parseYearMonth("2026-08");
const forecastEnd = parseYearMonth("2027-12");
export const forecastWindowMonths: readonly string[] = (() => {
  const months: string[] = [];
  for (let month = forecastStart; month <= forecastEnd; month = addMonths(month, 1)) months.push(month);
  return months;
})();

export function monthPlanningHref(month: string, view?: "bilan" | "previsions") {
  return `/mois-a-venir?month=${month}${view ? `&vue=${view}` : ""}`;
}


export function composerCalendarHref(month: string) {
  return `/mois-a-venir/composer/calendrier?month=${month}`;
}

export function composerKanbanHref(month: string, simulation = false, archived = false) {
  return `/mois-a-venir/composer?month=${month}&view=kanban${simulation ? "&simulation=juillet-2026" : archived ? "&point=archive" : ""}`;
}

export function composerBalanceHref(month: string) {
  return `/mois-a-venir/composer/bilan?month=${month}`;
}

export const globalAnalysisHref = "/analyse-globale";

export function isWorkspaceMonth(month: string) {
  return isArchivedRealizedMonth(month) || month === JULY_COMPOSER_MONTH || forecastWindowMonths.includes(month);
}

export function globalAnalysisEntryHref(month = "") {
  return isWorkspaceMonth(month) ? `${globalAnalysisHref}?month=${month}` : globalAnalysisHref;
}

export function workspacePeriodHref(period: string, pathname: string, currentMonth?: string) {
  if (pathname === "/consommables" && isWorkspaceMonth(period)) return pathname + "?month=" + period;
  if (pathname === "/objectifs" && isWorkspaceMonth(period)) return goalsHref(period);
  const realized = isArchivedRealizedMonth(period) || period === JULY_COMPOSER_MONTH;
  if (pathname === "/mois-a-venir/composer/bilan" && (currentMonth === undefined
    ? realized : isWorkspaceMonth(period) && period < currentMonth)) return composerBalanceHref(period);
  if (pathname === "/mois-a-venir/composer/calendrier" && isWorkspaceMonth(period)) {
    return composerCalendarHref(period);
  }
  if (realized || isImportedRealizedMonth(period)) return realizedComposerHref(period);
  return monthPlanningHref(period);
}

export function showsArchivedForecast(targetMonth: string, currentMonth: string, view: unknown): boolean {
  return targetMonth < currentMonth && forecastWindowMonths.includes(targetMonth) && view === "previsions";
}

export function archivedForecastCutoff(month: string) {
  return addDays(parseLocalDate(`${month}-01`), -1);
}

const forecastDateLabel = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "long", timeZone: "UTC" });
export function officialForecastLabel({ targetMonth, currentMonth, today }: Pick<MonthEntry, "targetMonth" | "currentMonth" | "today">) {
  const archived = showsArchivedForecast(targetMonth, currentMonth, "previsions");
  const date = archived ? archivedForecastCutoff(targetMonth) : today;
  return (archived ? "Voir la prévision archivée du " : "Voir les prévisions au ") + forecastDateLabel.format(new Date(date + "T12:00:00Z"));
}

export function monthEntry(today: string, requestedMonth: unknown, periods: readonly BootstrapAnalysisPeriod[]) {
  const currentMonth = today.slice(0, 7);
  const targetMonth = typeof requestedMonth === "string" && /^\d{4}-(0[1-9]|1[0-2])$/u.test(requestedMonth)
    ? requestedMonth
    : currentMonth;
  const lastComplete = periods.reduce<string | null>((latest, period) => {
    if (!period.isClosed || period.financeStatus !== "complete") return latest;
    const month = period.month.slice(0, 7);
    return latest === null || month > latest ? month : latest;
  }, null);
  const financeStatus = periods.find(period => period.month.slice(0, 7) === targetMonth)?.financeStatus;
  const realizedMonth = financeStatus === "complete" || financeStatus === "partial" ? targetMonth : lastComplete;

  return {
    today, currentMonth, targetMonth, lastComplete, financeStatus, realizedMonth,
    realizedHref: realizedMonth === JULY_COMPOSER_MONTH || realizedMonth && (isArchivedRealizedMonth(realizedMonth) || isImportedRealizedMonth(realizedMonth))
      ? realizedComposerHref(realizedMonth) : realizedMonth ? `/historique/${realizedMonth}` : null,
  };
}

export type MonthEntry = ReturnType<typeof monthEntry>;
