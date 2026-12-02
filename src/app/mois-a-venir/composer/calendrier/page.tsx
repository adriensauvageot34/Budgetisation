import { readForecastReturn } from "../../forecast-links";
import { readMonthGoalSettings } from "@/server/phase2/read-month-goals";
import { isForecastDate } from "@/domain/phase2/forecast-trial";
import Link from "next/link";
import Image from "next/image";
import { notFound, redirect } from "next/navigation";
import { withProductAuthentication } from "@/app/product-query";
import { AppToolbarContent } from "@/components/layout/app-toolbar";
import { getAuthenticatedBootstrapClient } from "@/server/bootstrap/auth";
import { getBootstrapContextFromHousehold, getBootstrapHousehold } from "@/server/bootstrap/context";
import { planningDate } from "@/server/phase2/planning-date";
import { ARCHIVED_REALIZED_MONTHS, JULY_COMPOSER_MONTH } from "@/domain/phase2/planner/realized-month-entry";
import { composerBalanceHref, composerCalendarHref, composerKanbanHref, forecastWindowMonths, monthPlanningHref } from "../../month-entry";
import { monthLabel } from "../display";
import { ComposerCalendar } from "./calendar";
import { readComposerCalendar } from "./calendar-data";
import { createMonthSourceCache, type MonthSourceCache } from "@/server/phase2/month-source-cache";
import styles from "../composer.module.css";
import clay from "./calendar.module.css";

const months = [...ARCHIVED_REALIZED_MONTHS, JULY_COMPOSER_MONTH, ...forecastWindowMonths];
export const dynamic = "force-dynamic";
export const metadata = { title: "Calendrier de Composer" };

export default async function ComposerCalendarPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const [session, params] = await Promise.all([withProductAuthentication(getAuthenticatedBootstrapClient), searchParams]);
  const household = await getBootstrapHousehold(session);
  if (!household) notFound();
  const now = planningDate(household.timezone);
  const month = typeof params.month === "string" ? params.month : months.includes(now.slice(0, 7)) ? now.slice(0, 7) : JULY_COMPOSER_MONTH;
  if (!months.includes(month)) redirect(composerCalendarHref(JULY_COMPOSER_MONTH));
  if (params.month !== month) redirect(composerCalendarHref(month));
  const mode = month < now.slice(0, 7) ? "realized" : "forecast";
  const calendarRead = withProductAuthentication(async () => {
    if (mode === "forecast") {
      // Published forecasts already use their own snapshot. Bootstrap the cache
      // scope only if this calendar has to resolve a forecast from live sources.
      const cache: MonthSourceCache = { async read(source, readLive) {
        const context = await getBootstrapContextFromHousehold(session, household);
        return createMonthSourceCache(session.supabase, context, month).read(source, readLive);
      } };
      return readComposerCalendar({ mode, household, supabase: session.supabase, cache }, month);
    }
    const context = await getBootstrapContextFromHousehold(session, household);
    return readComposerCalendar({ mode, context, cache: createMonthSourceCache(session.supabase, context, month) }, month);
  });
  const [calendar, goals] = await Promise.all([calendarRead, readMonthGoalSettings(session.supabase, household.householdId, month).catch(() => undefined)]);
  const button = styles.reconstructionLink;
  const returnHref = readForecastReturn(params.retour);
  const proposedDate = returnHref && isForecastDate(params["date-proposee"]) ? params["date-proposee"] : undefined;
  return <div className={clay.workspace}>
    <h1 className="sr-only">Calendrier · {monthLabel(month)}</h1>
    <AppToolbarContent className={styles.compactToolbar}>
      {returnHref && <Link className={button} href={returnHref} prefetch={false}>Revenir à la fiche Prévisions</Link>}
      <nav aria-label="Vues de Composer" className={styles.reconstructionModes}>
        <Link className={button} href={composerKanbanHref(month)} prefetch={false}>Cartes</Link>
        <span className={`${button} ${clay.activeView}`} aria-current="page">
          <Image src="/analyse-globale/clay/events.webp" alt="" width={22} height={22} unoptimized />Calendrier
        </span>
        {mode === "realized" ? <Link className={button} href={composerBalanceHref(month)}>Bilan du mois</Link>
          : <Link className={button} href={monthPlanningHref(month)}>Prévisions</Link>}
      </nav>
    </AppToolbarContent>
    <ComposerCalendar key={month} calendar={calendar} month={month} today={now} targets={goals?.settings.categoryTargets}
      initialDay={isForecastDate(params.jour) ? params.jour : undefined}
      initialItem={typeof params.carte === "string" ? params.carte : undefined} proposedDate={proposedDate} />
  </div>;
}
