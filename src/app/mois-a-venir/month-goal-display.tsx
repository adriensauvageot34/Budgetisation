import { Target } from "lucide-react";
import Link from "next/link";
import { monthGoalPosts, type MonthGoalReading, type MonthGoalReport } from "@/domain/phase2/month-goal-tracking";
import styles from "./month-goals.module.css";
import { forecastFocusHref } from "./forecast-links";
import { monthLabel } from "./composer/display";

const money = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR", maximumFractionDigits: 2 });
export const goalMoney = (value: string | null) => value === null ? "À confirmer" : money.format(Number(value));

export function goalGapLabel(reading: MonthGoalReading) {
  if (reading.headroom === null) return "Écart à confirmer";
  const gap = Number(reading.headroom);
  if (gap === 0) return "Au niveau de l’objectif";
  if (reading.key === "end") return gap < 0 ? money.format(-gap) + " à retrouver" : money.format(gap) + " au-delà du minimum";
  return gap < 0 ? money.format(-gap) + " au-dessus" : money.format(gap) + " sous l’objectif";
}

export function MonthGoalBadge({ goal, showProjected = false }: { goal: MonthGoalReading; showProjected?: boolean }) {
  if (goal.target === null) return null;
  return <span className={styles.badge} data-month-goal={goal.key} data-over={Number(goal.headroom) < 0 || undefined}>
    <Target size={12} aria-hidden />{showProjected && goal.projected !== null && <span>{goal.partial ? "≈ " : ""}{goalMoney(goal.projected)} prévus</span>}
    Objectif {goalMoney(goal.target)} <b>{goal.partial && goal.headroom !== null ? "≈ " : ""}{goalGapLabel(goal)}</b>
  </span>;
}

export function MonthGoalReview({ report, action, title = "Objectifs du mois" }: { report: MonthGoalReport; action?: React.ReactNode; title?: string }) {
  const rows = Object.values(report).filter(row => row?.target != null);
  if (!rows.length) return null;
  return <details className={styles.summary} data-month-goal-review>
    <summary>{title} · {rows.length}</summary>
    <div className={styles.review}>{rows.map(row => <div key={row.key}>
      <strong>{row.key === "end" ? "Reste en fin de mois" : monthGoalPosts[row.key]}</strong>
      <span>{row.projected === null ? "Montant à confirmer" : (row.partial ? "Observé partiel " : "Réalisé ") + goalMoney(row.projected)}</span>
      <MonthGoalBadge goal={row} />
      {row.contributors?.map(part => <small key={part.label}>{part.label} · {goalMoney(part.amount)}</small>)}
    </div>)}</div>
    {action}
  </details>;
}

export function MonthGoalHistory({ months, currentMonth }: { months: readonly { month: string; report: MonthGoalReport }[]; currentMonth: string }) {
  return <details className={styles.summary + " " + styles.history} data-month-goal-history>
    <summary>Objectifs mensuels</summary>
    <div>{months.length ? months.map(({ month, report }) => <MonthGoalReview key={month} report={report} title={monthLabel(month)}
      action={<Link href={`/historique/${month}?view=balance`}>Voir le bilan</Link>} />)
      : <small>Aucun objectif enregistré sur les mois clôturés.</small>}
    <Link href={forecastFocusHref(currentMonth, { row: "groceries" })}>Fixer un objectif pour {monthLabel(currentMonth)}</Link></div>
  </details>;
}
