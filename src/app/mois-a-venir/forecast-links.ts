import { isForecastDate } from "@/domain/phase2/forecast-trial";
import { isArchivedRealizedMonth, isImportedRealizedMonth, JULY_COMPOSER_MONTH,
  JULY_PILOT_DATE, JULY_V2_HREF, realizedComposerHref } from "@/domain/phase2/planner/realized-month-entry";
import { composerCalendarHref } from "./month-entry";
import { realizedOperationCardId } from "./composer/realized-card-view";

export type ForecastFocus = { row: string; item?: string };
type Params = Readonly<Record<string, string | string[] | undefined>>;
const identifier = /^[\w:.\-]{1,180}$/u;
const monthKey = /^\d{4}-(0[1-9]|1[0-2])$/u;

export function readForecastFocus(params: Params): ForecastFocus | undefined {
  const row = params.poste;
  const item = params.fiche;
  if (typeof row !== "string" || !identifier.test(row)) return undefined;
  return { row, ...(typeof item === "string" && identifier.test(item) ? { item } : {}) };
}

export function forecastFocusHref(month: string, focus: ForecastFocus, replay = false) {
  const query = new URLSearchParams({ poste: focus.row });
  if (focus.item) query.set("fiche", focus.item);
  if (month === JULY_COMPOSER_MONTH) return JULY_V2_HREF + "?" + query;
  query.set("month", month);
  query.set("vue", "previsions");
  if (replay) query.set("simulation", "juillet-2026");
  return "/mois-a-venir?" + query;
}

export function readForecastReturn(value: unknown) {
  if (typeof value !== "string" || !value.startsWith("/") || value.startsWith("//") || value.length > 550) return undefined;
  const separator = value.indexOf("?");
  if (separator < 0) return undefined;
  const path = value.slice(0, separator);
  if (path !== JULY_V2_HREF && path !== "/mois-a-venir") return undefined;
  const query = new URLSearchParams(value.slice(separator + 1));
  const focus = readForecastFocus(Object.fromEntries(query));
  if (!focus) return undefined;
  if (path === JULY_V2_HREF) return forecastFocusHref(JULY_COMPOSER_MONTH, focus) + (query.get("base") === "estimation" ? "&base=estimation" : "");
  const month = query.get("month");
  if (!month || !monthKey.test(month)) return undefined;
  return forecastFocusHref(month, focus, month === "2026-11" && query.get("simulation") === "juillet-2026");
}

export function returnToForecast(href: string, origin: string) {
  return href + (href.includes("?") ? "&" : "?") + new URLSearchParams({ retour: origin });
}

export function forecastCalendarDay(date: string, origin: string, item?: string, proposedDate?: string) {
  const params = new URLSearchParams({ jour: date });
  if (item) params.set("carte", item);
  if (isForecastDate(proposedDate)) params.set("date-proposee", proposedDate);
  return returnToForecast(composerCalendarHref(date.slice(0, 7)) + "&" + params, origin);
}

export function forecastGoalHref(month: string, goalId: string, origin: string, reservation?: string) {
  const query = new URLSearchParams({ goal: goalId, month });
  if (reservation) query.set("report", reservation);
  return returnToForecast("/cagnottes?" + query, origin);
}

export function forecastPaymentHref(date: string, operationId: string, origin: string) {
  const month = date.slice(0, 7);
  if (!isArchivedRealizedMonth(month) && !isImportedRealizedMonth(month) && month !== JULY_COMPOSER_MONTH) return undefined;
  const href = realizedComposerHref(month, realizedOperationCardId(operationId));
  return returnToForecast(href + (month === JULY_COMPOSER_MONTH && date > JULY_PILOT_DATE ? "&view=bilan" : ""), origin);
}
