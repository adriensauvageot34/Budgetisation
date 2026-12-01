import Link from "next/link";
import { AppToolbarContent } from "@/components/layout/app-toolbar";
import { monthLabel } from "./composer/display";
import { composerCalendarHref, composerKanbanHref, forecastWindowMonths } from "./month-entry";
import styles from "./composer/composer.module.css";

export function MonthNavigation({ targetMonth, simulation, archived }: { targetMonth: string; simulation?: boolean; archived?: boolean }) {
  return <>
    <h1 className="sr-only">{monthLabel(targetMonth)}</h1>
    {forecastWindowMonths.includes(targetMonth) && <AppToolbarContent className={styles.compactToolbar}>
      <nav aria-label="Vues de Composer" className={styles.reconstructionModes}>
        <Link className={styles.reconstructionLink} href={composerKanbanHref(targetMonth, simulation, archived)} prefetch={false}>Cartes</Link>
        <Link className={styles.reconstructionLink} href={composerCalendarHref(targetMonth)}>Calendrier</Link>
        <span className={styles.reconstructionLink} aria-current="page">Prévisions</span>
      </nav>
    </AppToolbarContent>}
  </>;
}
