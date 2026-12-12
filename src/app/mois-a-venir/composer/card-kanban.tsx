import Link from "next/link";
import { CalendarCheck2, CalendarClock, CalendarDays, CalendarX2, CircleCheckBig, ClipboardPenLine, ShieldCheck } from "lucide-react";
import { AppToolbarContent } from "@/components/layout/app-toolbar";
import { cardLanes, type CardLane, type TrackedCard } from "@/server/phase2/card-tracking";
import { forecastMoney } from "../forecast-budget";
import { monthGoalPosts, type MonthGoalPost } from "@/domain/phase2/month-goal-tracking";
import { forecastFocusHref } from "../forecast-links";
import { composerBalanceHref, composerCalendarHref, monthPlanningHref } from "../month-entry";
import { realizedComposerHref } from "@/domain/phase2/planner/realized-month-entry";
import { monthLabel, plannedDayLabel } from "./display";
import composer from "./composer.module.css";
import styles from "./card-kanban.module.css";
import { KanbanReceipt, KanbanTriage } from "./kanban-triage";

const lanes = {
  incomplete: { label: "À compléter", icon: ClipboardPenLine, hint: "Date, lieu ou prix à préciser" },
  ready: { label: "Prévues", icon: CalendarCheck2, hint: "Prêtes pour une date à venir" },
  overdue: { label: "Date passée", icon: CalendarClock, hint: "Réalisation à confirmer" },
  human: { label: "Validées par vous", icon: CircleCheckBig, hint: "Réalisation déclarée" },
  evidence: { label: "Rapprochées", icon: ShieldCheck, hint: "Preuve disponible" },
  lost: { label: "Perdues", icon: CalendarX2, hint: "Annulées ou non réalisées" },
} satisfies Record<CardLane, { label: string; icon: typeof CalendarDays; hint: string }>;

export function CardKanban({ month, cutoff, cards, targets = {} }: { month: string; cutoff: string; cards: readonly TrackedCard[];
  targets?: Partial<Record<MonthGoalPost, string>>;
}) {
  const grouped = Map.groupBy(cards, card => card.lane);
  const past = month < cutoff.slice(0, 7);
  const forecast = past ? monthPlanningHref(month, "bilan") : monthPlanningHref(month, "previsions");
  return <section className={styles.board} data-card-kanban aria-labelledby="card-kanban-title">
    <AppToolbarContent className={composer.compactToolbar}>
      <nav className={composer.reconstructionModes} aria-label="Vues de Composer">
        <Link className={composer.reconstructionLink} href={composerCalendarHref(month)}>Calendrier</Link>
        {past
          ? <Link className={composer.reconstructionLink} href={composerBalanceHref(month)}>Bilan du mois</Link>
          : <Link className={composer.reconstructionLink} href={forecast}>Prévisions</Link>}
        <Link className={composer.reconstructionLink} href={realizedComposerHref(month)}>Vue détaillée</Link>
        <span className={composer.reconstructionLink} aria-current="page">Kanban</span>
      </nav>
    </AppToolbarContent>
    <header className={styles.title}>
      <h1 id="card-kanban-title">Suivi des cartes <span>{monthLabel(month)}</span></h1>
      <p><CalendarDays size={15} aria-hidden /> Point au {plannedDayLabel(cutoff)}</p>
    </header>
    <KanbanReceipt forecast={forecast}>
    <div className={styles.lanes}>
      {cardLanes.map(laneId => {
        const lane = lanes[laneId];
        const ordered = (grouped.get(laneId) ?? []).toSorted((a, b) => {
          const date = (a.date ?? "9999").localeCompare(b.date ?? "9999");
          return (laneId === "evidence" || laneId === "human" || laneId === "overdue" ? -date : date)
            || a.label.localeCompare(b.label, "fr");
        });
        return <section key={laneId} className={styles.lane} data-card-lane={laneId} aria-labelledby={`lane-${laneId}`}>
          <header><h2 id={`lane-${laneId}`}><lane.icon size={17} aria-hidden />{lane.label}</h2><b>{ordered.length}</b><p>{lane.hint}</p></header>
          {ordered.length ? <ul aria-label={lane.label} tabIndex={0}>
            {ordered.map(card => {
              const content = <>
                <span className={styles.meta}>{card.date ? <time dateTime={card.date}>{plannedDayLabel(card.date)}</time> : <span>Sans date</span>}
                  {card.amount !== null && <strong>{forecastMoney(card.amount)}</strong>}</span>
                <span className={styles.cardLabel}>{card.label}</span>
                {(card.proof || (card.lane === "incomplete" || card.lane === "overdue") && card.missing.length > 0) &&
                  <span className={styles.tags}>{card.proof ? <span>{card.proof}</span> : card.missing.map(field => <span key={field}>{field} à préciser</span>)}</span>}
              </>;
              const goal = card.goalPost;
              return <li key={card.id}>{card.href ? <Link href={card.href} prefetch={false}>{content}</Link> : <div>{content}</div>}
                {card.agenda && <Link className={styles.goalLink} href={`/agenda?carte=${card.id}`} prefetch={false}>
                  <CalendarDays size={14} aria-hidden /> {card.agenda === "pending" ? "Agenda à synchroniser" : "Google Agenda"}
                </Link>}
                {card.triage && <KanbanTriage month={month} cutoff={cutoff} card={card} />}
                {goal && targets[goal] != null && card.lane !== "lost" && <Link className={styles.goalLink} data-card-goal={goal}
                  href={forecastFocusHref(month, { row: goal })} prefetch={false}>
                  {monthGoalPosts[goal]} · objectif {forecastMoney(targets[goal])}
                </Link>}
              </li>;
            })}
          </ul> : <p className={styles.empty}>Aucune carte</p>}
        </section>;
      })}
    </div>
    </KanbanReceipt>
  </section>;
}
