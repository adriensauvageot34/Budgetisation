import { monthGoalPosts, type MonthGoalReading } from "@/domain/phase2/month-goal-tracking";
import styles from "./month-goal-comparison.module.css";

const money = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR", maximumFractionDigits: 2 });
export const goalMoney = (value: string | null) => value === null ? "À confirmer" : money.format(Number(value));

export type MonthGoalGroup = "main" | "additional";

export function MonthGoalGroups({ selected, onSelect }: {
  selected: MonthGoalGroup; onSelect: (group: MonthGoalGroup) => void;
}) {
  return <div className={styles.groups} role="group" aria-label="Postes suivis">
    <button type="button" aria-pressed={selected === "main"} onClick={() => onSelect("main")}>Courses, tabac et loisirs</button>
    <button type="button" aria-pressed={selected === "additional"} onClick={() => onSelect("additional")}>Voiture, travail et activités</button>
  </div>;
}

export function goalGapLabel(reading: MonthGoalReading) {
  if (reading.headroom === null) return "Écart à confirmer";
  const gap = Number(reading.headroom);
  if (gap === 0) return "Au niveau de l’objectif";
  if (reading.key === "end") return gap < 0 ? money.format(-gap) + " à retrouver" : money.format(gap) + " au-delà du minimum";
  return gap < 0 ? money.format(-gap) + " au-dessus" : money.format(gap) + " sous l’objectif";
}

export function MonthGoalComparison({ reading }: { readonly reading: MonthGoalReading }) {
  const { actual, key, projected, target, headroom, partial } = reading;
  const range = actual ? reading.comparable : reading.estimatedRange;
  const reference = actual ? reading.comparable?.mean ?? range?.central : undefined;
  const values = [projected, target, range?.low, range?.high, reference]
    .filter((value): value is string => value != null).map(Number);
  const min = Math.min(...values), max = Math.max(...values);
  const position = (value: string) => max === min ? 50 : 4 + 92 * (Number(value) - min) / (max - min);
  const amountLabel = actual ? partial ? "Observé partiel" : "Dépensé" : "Estimation centrale";
  const tone = headroom === null || partial ? "neutral" : Number(headroom) < 0 ? "over" : "under";
  const goalLabel = key === "end" ? "Minimum à garder" : "Objectif";
  const scope = key === "work-manon" ? "Carburant des trajets compté dans Voiture" :
    key === "activities" ? "Compris dans le budget loisirs" : undefined;
  const rangeLabel = actual ? reading.comparable?.retrospective ? "Fourchette rétrospective" : "Fourchette habituelle" : "Fourchette estimée";
  const targetPosition = !actual && target !== null && range && range.low !== range.high
    ? Number(target) < Number(range.low) ? "Sous la fourchette" : Number(target) > Number(range.high) ? "Au-dessus de la fourchette" : "Dans la fourchette"
    : undefined;
  return <span className={styles.comparison} data-goal-comparison={key} data-goal-mode={actual ? "actual" : "forecast"}>
    <span className={styles.heading}>
      <strong>{key === "end" ? "Reste en fin de mois" : monthGoalPosts[key]}</strong>
      <span>{projected === null ? "Montant à confirmer" : <><i className={styles.markKey} aria-hidden="true" />{amountLabel} <b>{goalMoney(projected)}</b></>}</span>
    </span>
    {values.length >= 2 && <span className={styles.scale} aria-hidden="true">
      {range && <span className={styles.band} style={{ left: position(range.low) + "%", width: (position(range.high) - position(range.low)) + "%" }} />}
      {reference != null && <span className={styles.reference} style={{ left: position(reference) + "%" }} />}
      {target !== null && <span className={styles.target} style={{ left: position(target) + "%" }} />}
      {projected !== null && <span className={styles.mark} style={{ left: position(projected) + "%" }} />}
    </span>}
    {key !== "end" && <span className={styles.context}>
      {range ? <>
        <span><i className={styles.bandKey} aria-hidden="true" />{rangeLabel} <b>{goalMoney(range.low)}{range.low !== range.high && <> – {goalMoney(range.high)}</>}</b></span>
        {reference != null && <span><i className={styles.referenceKey} aria-hidden="true" />{reading.comparable?.mean ? "Moyenne" : "Médiane"} <b>{goalMoney(reference)}</b></span>}
      </> : <span>{actual ? "Historique insuffisant pour un repère" : "Fourchette à confirmer"}</span>}
    </span>}
    {scope && <span className={styles.context}>{scope}</span>}
    <span className={styles.footer}>
      {target === null ? <span>{actual ? "Aucun objectif fixé" : "Fixer un objectif"}</span> : <>
        <span><i className={styles.targetKey} aria-hidden="true" />{actual && reading.initialTarget && reading.initialTarget !== target
          ? "Objectif révisé" : goalLabel} <b>{goalMoney(target)}</b></span>
        {actual && reading.initialTarget && reading.initialTarget !== target &&
          <span>Au départ <b>{goalMoney(reading.initialTarget)}</b></span>}
        {targetPosition && <span className={styles.position}>{targetPosition}</span>}
        <span className={styles.status} data-goal-state={tone}>{partial && headroom !== null ? "Provisoire · " : ""}{goalGapLabel(reading)}</span>
      </>}
    </span>
  </span>;
}
