import { Target } from "lucide-react";
import Link from "next/link";
import { monthGoalPosts, type MonthGoalReading, type MonthGoalReport } from "@/domain/phase2/month-goal-tracking";
import styles from "./month-goals.module.css";
import { forecastFocusHref } from "./forecast-links";
import { monthLabel } from "./composer/display";
import { MonthGoalComparison, goalMoney, goalGapLabel } from "@/components/layout/month-goal-comparison";
export { goalMoney, goalGapLabel };

export function MonthGoalBadge({ goal, showProjected = false }: { goal: MonthGoalReading; showProjected?: boolean }) {
  if (goal.target === null) return null;
  return <span className={styles.badge} data-month-goal={goal.key} data-over={Number(goal.headroom) < 0 || undefined}>
    <Target size={12} aria-hidden />{showProjected && goal.projected !== null && <span>{goal.partial ? "≈ " : ""}{goalMoney(goal.projected)} prévus</span>}
    Objectif {goalMoney(goal.target)} <b>{goal.partial && goal.headroom !== null ? "≈ " : ""}{goalGapLabel(goal)}</b>
  </span>;
}

export function MonthGoalReview({ report, action, title = "Objectifs du mois", benchmarks = false }: {
  report: MonthGoalReport; action?: React.ReactNode; title?: string; benchmarks?: boolean;
}) {
  const rows = Object.values(report).filter(row => row && (row.target !== null || benchmarks && row.key !== "end"));
  if (!rows.length) return null;
  return <details className={styles.summary} data-month-goal-review>
    <summary>{title} · {rows.length}</summary>
    {benchmarks ? <div className={styles.benchmarks}>{rows.map(row => <MonthGoalComparison key={row.key} reading={row} />)}</div>
      : <div className={styles.review}>{rows.map(row => <div key={row.key}>
      <strong>{row.key === "end" ? "Reste en fin de mois" : monthGoalPosts[row.key]}</strong>
      <span>{row.projected === null ? "Montant à confirmer" : (row.partial ? "Observé partiel " : "Réalisé ") + goalMoney(row.projected)}</span>
      <MonthGoalBadge goal={row} />
      {row.contributors?.map(part => <small key={part.label}>{part.label} · {goalMoney(part.amount)}</small>)}
    </div>)}</div>}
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
