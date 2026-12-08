"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { Target } from "lucide-react";
import { useRouter } from "next/navigation";
import { type MonthGoalReading, type MonthGoalTrial } from "@/domain/phase2/month-goal-tracking";
import { forecastExtraAmount } from "@/domain/phase2/forecast-extra";
import { previewGoalOuting, saveTrackedMonthGoal, tryTrackedMonthGoal } from "./month-goal-actions";
import { ForecastJump, useForecastTrialResult } from "./forecast-decision";
import { MonthGoalComparison } from "@/components/layout/month-goal-comparison";
import { goalMoney, goalGapLabel } from "./month-goal-display";
import styles from "./month-goals.module.css";

export function ForecastGoalComparison({ reading }: { reading: MonthGoalReading }) {
  const trial = useForecastTrialResult()?.goals?.[reading.key];
  return <MonthGoalComparison reading={trial?.target === reading.target ? trial : reading} />;
}

export function MonthGoalEditor({ month, label, reading, mode, actionRow, compact = false }: {
  month: string; label: string; reading: MonthGoalReading; mode: "edit" | "trial" | "read";
  actionRow?: string; compact?: boolean;
}) {
  const router = useRouter();
  const appliedTrial = useForecastTrialResult();
  const [pending, start] = useTransition();
  const [amount, setAmount] = useState(reading.target ?? "");
  const [message, setMessage] = useState("");
  const [trial, setTrial] = useState<MonthGoalReading>();
  const active = appliedTrial?.goals?.[reading.key];
  const current = trial ?? (active?.target === reading.target ? active : undefined) ?? reading;
  const isEnd = current.key === "end";
  const facts = [
    [current.actual ? "Observé" : "Observé dans les imports", current.observed],
    ["Confirmé par vous", current.confirmedByUser], ["Sur des cartes prévues", current.planned],
    ["Réservé, à vérifier", current.reserved], ["Encore estimé", current.estimated],
  ].filter((entry): entry is [string, string] => typeof entry[1] === "string" && Number(entry[1]) !== 0);

  function apply(value: string | null) {
    start(async () => {
      setMessage("");
      if (mode === "trial") {
        const result = value === null ? undefined : await tryTrackedMonthGoal(reading, value);
        setTrial(result ?? undefined);
        if (value !== null && !result) setMessage("Vérifie le montant saisi.");
        if (value === null) setAmount("");
        return;
      }
      const result = await saveTrackedMonthGoal(month, reading.key, value);
      setMessage(result.ok ? "Objectif enregistré." : result.message);
      if (result.ok) {
        if (value === null) setAmount("");
        router.refresh();
      }
    });
  }

  return <section className={styles.goal} data-month-goal-editor={current.key} data-compact={compact || undefined} aria-label={label}>
    <strong className={styles.title}><Target size={15} aria-hidden />{label}</strong>
    {!compact && (current.target !== null || mode === "trial") && <dl className={styles.totals}>
      <div><dt>{isEnd ? "Budget après épargne" : reading.actual ? "Dépensé" : "Prévu sur le mois"}</dt><dd>{goalMoney(current.projected)}</dd></div>
      {current.target !== null && <div><dt>{isEnd ? "Minimum à garder" : "Objectif"}</dt><dd>{goalMoney(current.target)}</dd></div>}
      {current.target !== null && <div data-over={Number(current.headroom) < 0 || undefined}><dt>{current.partial ? "Écart provisoire" : "Écart à l’objectif"}</dt><dd>{goalGapLabel(current)}</dd></div>}
    </dl>}
    {!compact && current.target !== null && !current.actual && facts.length > 0 && <dl className={styles.facts}>
      {facts.map(([text, value]) => <div key={text}><dt>{text}</dt><dd>{goalMoney(value)}</dd></div>)}
    </dl>}
    {current.target !== null && !current.actual && current.remainingAllowance != null && <small>
      {Number(current.remainingAllowance) < 0
        ? "Les montants observés et engagés dépassent déjà l’objectif."
        : <>{goalMoney(current.remainingAllowance)} restent dans l’objectif après les montants observés et engagés.</>}
    </small>}
    {current.partial && current.target !== null && <small>Comparaison provisoire · montants ou imports à compléter.</small>}
    {current.commuteFuel && <small>
      Trajets domicile-travail de Manon · {goalMoney(current.commuteFuel.low)} à {goalMoney(current.commuteFuel.high)} de carburant estimé, compris dans Voiture.
    </small>}
    {reading.comparable && mode !== "read" && <div className={styles.reference}>
      <small>Repère habituel {goalMoney(reading.comparable.low)} à {goalMoney(reading.comparable.high)}</small>
      <button type="button" onClick={() => setAmount(reading.comparable!.central)}>Choisir {goalMoney(reading.comparable.central)}</button>
    </div>}
    {mode !== "read" && <form className={styles.form} onSubmit={event => {
      event.preventDefault();
      if (amount.trim() && !pending) apply(amount);
    }}>
      <label>{isEnd ? "Montant à garder" : "Montant cible"} <span><input inputMode="decimal" value={amount} maxLength={12}
        onChange={event => setAmount(event.target.value)} /> €</span></label>
      <button type="submit" disabled={pending || !amount.trim()}>{mode === "trial" ? "Comparer" : "Enregistrer"}</button>
      {(mode === "trial" ? trial : reading.target !== null) && <button type="button" disabled={pending} onClick={() => apply(null)}>Retirer</button>}
    </form>}
    {mode === "trial" && <small>Essai rétrospectif · objectif temporaire.</small>}
    {message && <small role="status">{message}</small>}
    {actionRow && Number(current.headroom) < 0 && <div className={styles.reference}>
      <ForecastJump row={actionRow}>Voir ce qui peut bouger</ForecastJump>
    </div>}
  </section>;
}

export function MonthGoalOuting({ leisure, end, composerHref, savings }: {
  leisure: MonthGoalReading; end: MonthGoalReading; composerHref?: string; savings: string | null;
}) {
  const active = useForecastTrialResult();
  const [input, setInput] = useState("");
  const [pending, start] = useTransition();
  const [test, setTest] = useState<{ amount: string; basis: string; result: MonthGoalTrial | null }>();
  const cost = forecastExtraAmount(input);
  const basis = [leisure.projected, leisure.target, end.target, active ? active.after : end.projected, active?.goals?.leisure?.projected].join("|");
  const adjustedSavings = active?.budgetAfter?.find(step => step.id === "savings")?.amount ?? savings;
  const result = test?.amount === cost && test?.basis === basis ? test?.result : undefined;
  return <section className={styles.goal} data-month-goal-outing aria-label="Tester une sortie en plus">
    <strong className={styles.title}>Tester une sortie en plus</strong>
    <form className={styles.form} onSubmit={event => {
      event.preventDefault();
      if (!cost || pending) return;
      start(async () => {
        try {
          const decision = await previewGoalOuting({ ...(active?.goals?.leisure ?? leisure), target: leisure.target },
            { ...end, projected: active ? active.after : end.projected }, cost);
          setTest({ amount: cost, basis, result: decision });
        } catch { setTest({ amount: cost, basis, result: null }); }
      });
    }}>
      <label>Prix de la sortie <span><input inputMode="decimal" value={input} maxLength={10} placeholder="35"
        onChange={event => setInput(event.target.value)} /> €</span></label>
      <button type="submit" disabled={!cost || pending}>Voir l’effet</button>
    </form>
    {result === null && <small role="status">L’essai est indisponible. Réessaie dans un instant.</small>}
    {result && <div className={styles.trial} aria-live="polite">
      <p><b>Loisirs · {goalMoney(result.leisure.projected)} prévus</b>{result.leisure.target !== null && <> · {goalGapLabel(result.leisure)}</>}</p>
      <p><b>Fin de mois · {goalMoney(result.end.projected)}</b>{result.end.target !== null && <> · {goalGapLabel(result.end)}</>}</p>
      {Number(adjustedSavings) > 0 && <small>Épargne de {goalMoney(adjustedSavings)} déjà comptée dans ce calcul.</small>}
      {(result.leisure.partial || result.end.partial) && <small>Les montants incomplets peuvent faire évoluer cet essai.</small>}
      {composerHref && cost && <Link href={composerHref + "&extra=outing&montant=" + encodeURIComponent(cost)} prefetch={false}>Reprendre cette sortie dans Composer</Link>}
      {(Number(result.leisure.headroom) < 0 || Number(result.end.headroom) < 0) && <div className={styles.reference}>
        <ForecastJump row="modulation-estimates">Voir les montants ajustables</ForecastJump>
        <ForecastJump row="modulation-activities">Voir les sorties à reporter</ForecastJump>
      </div>}
    </div>}
  </section>;
}
