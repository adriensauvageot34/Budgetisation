"use client";

import { useContext, useId, useOptimistic, useRef, useState, useTransition } from "react";
import { ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { monthLabel } from "./composer/display";
import { isImportedRealizedMonth, JULY_COMPOSER_MONTH, JULY_V2_HREF, ARCHIVED_REALIZED_MONTHS, IMPORTED_REALIZED_MONTHS } from "@/domain/phase2/planner/realized-month-entry";
import { ComposerMonthNavigationContext } from "./composer/month-navigation-guard";
import { composerKanbanHref, forecastWindowMonths, isWorkspaceMonth, monthPlanningHref, workspacePeriodHref } from "./month-entry";
import material from "./month-material.module.css";
import styles from "./forecast-dashboard.module.css";

const yearMonthPattern = /^\d{4}-(0[1-9]|1[0-2])$/u;
const periods = [...new Set([...ARCHIVED_REALIZED_MONTHS, JULY_COMPOSER_MONTH, ...IMPORTED_REALIZED_MONTHS, ...forecastWindowMonths])].sort();
const shortMonth = new Intl.DateTimeFormat("fr-FR", { month: "long", timeZone: "UTC" });

export function MonthPicker() {
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams();
  const month = pathname === JULY_V2_HREF ? JULY_COMPOSER_MONTH : search.get("month") ?? "";
  const period = yearMonthPattern.test(month) ? month : "";
  const [selection, selectPeriod] = useOptimistic(period);
  const [pending, startTransition] = useTransition();
  const guard = useContext(ComposerMonthNavigationContext);
  const noticeId = useId();
  const [notice, setNotice] = useState<{ period: string; message: string } | null>(null);
  const noticeMessage = pathname === "/mois-a-venir/composer" && notice?.period === period ? notice.message : null;
  const outsideRange = yearMonthPattern.test(period) && !isWorkspaceMonth(period);
  const menu = useRef<HTMLDetailsElement>(null);
  const { previous, next } = {
    previous: periods.findLast(value => value < selection),
    next: periods.find(value => value > selection),
  };
  function choose(nextPeriod: string, forecast = false) {
    if (menu.current) menu.current.open = false;
    const destination = search.get("view") === "kanban" && isWorkspaceMonth(nextPeriod) ? composerKanbanHref(nextPeriod)
      : forecast && forecastWindowMonths.includes(nextPeriod)
      ? monthPlanningHref(nextPeriod, "previsions") : workspacePeriodHref(nextPeriod, pathname);
    const href = destination.startsWith("/mois-a-venir/composer/bilan?") && pathname === "/mois-a-venir/composer/bilan" && search.get("charges") === "toutes"
      ? `${destination}&charges=toutes` : destination;
    setNotice(null);
    const navigate = () => startTransition(() => {
      selectPeriod(nextPeriod);
      router.push(href);
    });
    if (pathname === "/mois-a-venir/composer" && guard?.current) {
      const message = guard.current(navigate);
      if (message) setNotice({ period, message });
    } else {
      navigate();
    }
  }
  const options = <>
      <option value="" disabled hidden>Période</option>
      <optgroup label="Mois réalisés">
        {ARCHIVED_REALIZED_MONTHS.map(month => <option key={month} value={month}>{monthLabel(month)}</option>)}
      </optgroup>
      <optgroup label="Simulation">
        <option value={JULY_COMPOSER_MONTH}>Juillet 2026</option>
      </optgroup>
      <optgroup label="Imports bancaires partiels">
        {IMPORTED_REALIZED_MONTHS.map(month => <option key={month} value={month}>{monthLabel(month)}</option>)}
      </optgroup>
      <optgroup label="Prévisions">
        {forecastWindowMonths.filter(month => !isImportedRealizedMonth(month)).map(month => <option key={month} value={month}>{monthLabel(month)}</option>)}
      </optgroup>
      {outsideRange && <option value={period} disabled hidden>{monthLabel(period)}</option>}
  </>;
  return <>
    <select aria-label="Choisir une période" aria-describedby={noticeMessage ? noticeId : undefined}
      value={selection} aria-busy={pending} data-period-standard onChange={event => choose(event.currentTarget.value)}
      className={`${material.field} w-full min-w-0 px-3 py-1.5 text-sm font-semibold capitalize sm:w-56`}>{options}</select>
    <details ref={menu} className={styles.periodCompact} data-period-compact name="forecast-header"
      onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false; }}
      onKeyDown={event => {
        if (event.key !== "Escape" || !event.currentTarget.open) return;
        event.currentTarget.open = false;
        event.currentTarget.querySelector("summary")?.focus();
      }}>
      <summary aria-label={selection ? "Changer de mois · " + monthLabel(selection) : "Changer de mois"}>
        {selection ? shortMonth.format(new Date(selection + "-01T12:00:00Z")) : "Mois"}<ChevronDown size={13} aria-hidden />
      </summary>
      <div className={styles.periodPanel}>
        <button type="button" aria-label="Mois précédent" disabled={!previous || pending} onClick={() => previous && choose(previous, true)}><ChevronLeft size={17} aria-hidden /></button>
        <select aria-label="Choisir un mois" value={selection} aria-busy={pending} onChange={event => choose(event.currentTarget.value, true)}>{options}</select>
        <button type="button" aria-label="Mois suivant" disabled={!next || pending} onClick={() => next && choose(next, true)}><ChevronRight size={17} aria-hidden /></button>
      </div>
    </details>
    {noticeMessage && <p id={noticeId} role="alert" className="max-w-64 text-xs font-medium text-amber-900">{noticeMessage}</p>}
  </>;
}
