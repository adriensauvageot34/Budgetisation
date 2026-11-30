"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { forecastExtraAmount } from "@/domain/phase2/forecast-extra";
import { forecastDateLabel, useForecastTrial } from "./forecast-decision";
import styles from "./forecast-dashboard.module.css";

const euros = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR", maximumFractionDigits: 2 });
const money = (value: string) => euros.format(Number(value));

export type ForecastAdjustablePost = { key: string; label: string; available: string | null };

export function ForecastAppliedEdits({ labels, activities }: { labels: Record<string, string>; activities: Record<string, string> }) {
  const trial = useForecastTrial();
  if (!trial?.result) return null;
  const { reductions = [], purchase, savings } = trial.edits;
  const removeAmount = (key: "purchase" | "savings") => trial.edit({ ...trial.edits, [key]: undefined });
  const cancel = (label: string, action: () => void) => <button type="button" aria-label={label} disabled={trial.busy} onClick={action}>×</button>;
  return <div className={styles.modulationReceipt} aria-label="Choix dans l’essai">
    <strong>Dans ton essai</strong>
    <ul className={styles.modulationApplied}>
      {reductions.map(row => <li key={row.key} data-effect="reduce">{labels[row.key] ?? row.key} <b>−{money(row.amount)}</b>
        {cancel("Retirer la réduction · " + (labels[row.key] ?? row.key),
          () => trial.edit({ ...trial.edits, reductions: reductions.filter(item => item.key !== row.key) }))}</li>)}
      {trial.moves.map(row => <li key={row.id} data-effect="move">{activities[row.id] ?? "Report"} <b>→ {forecastDateLabel(row.date)}</b>
        {cancel("Retirer le report · " + (activities[row.id] ?? forecastDateLabel(row.date)),
          () => trial.submit(trial.moves.filter(item => item.id !== row.id)))}</li>)}
      {purchase && <li data-effect="add">Achat en plus <b>+{money(purchase)}</b>{cancel("Retirer l’achat en plus", () => removeAmount("purchase"))}</li>}
      {savings && <li data-effect="add">Cagnotte <b>+{money(savings)}</b>{cancel("Retirer la réservation de cagnotte", () => removeAmount("savings"))}</li>}
    </ul>
    {trial.error && <small role="alert">{trial.error}</small>}
  </div>;
}

export function ForecastReductionControl({ post }: { post: ForecastAdjustablePost }) {
  const trial = useForecastTrial();
  const current = trial?.edits.reductions?.find(row => row.key === post.key);
  const [reduction, setReduction] = useState(current?.amount ?? "");
  const [minimum, setMinimum] = useState(current?.keep ?? "");
  const groceries = post.key === "groceries";
  const amount = forecastExtraAmount(reduction);
  const normalizedMinimum = minimum.trim().replace(",", ".");
  const keep = /^0(?:\.0{1,2})?$/u.test(normalizedMinimum) ? "0" : forecastExtraAmount(minimum);
  const available = post.available;
  if (available === null || Number(available) <= 0 || !trial?.available) return <p>
    {available === "0.00" ? (groceries ? "Les courses restantes sont déjà prévues ou réservées." : "Aucune estimation à réduire pour ce poste.") : "Reste estimé à confirmer."}
  </p>;
  const submit = (value: string | null) => {
    const others = (trial.edits.reductions ?? []).filter(row => row.key !== post.key);
    trial.edit({ ...trial.edits, reductions: value ? [...others, { key: post.key, amount: value, ...(groceries && keep ? { keep } : {}) }] : others });
  };
  const tooHigh = amount !== null && (!groceries || keep !== null) && Math.round(Number(amount) * 100) + Math.round(Number(keep ?? 0) * 100) > Math.round(Number(available) * 100);
  return <form className={styles.modulationInput} onSubmit={(event: FormEvent) => {
    event.preventDefault();
    if (amount && (!groceries || keep) && !tooHigh && !trial.busy) submit(amount);
  }}>
    <small>{money(available)} encore estimés. Les montants engagés restent comptés.</small>
    {groceries && <label>À garder pour les courses restantes
      <span><input inputMode="decimal" value={minimum} maxLength={10} onChange={event => setMinimum(event.target.value)} /> €</span>
    </label>}
    {!groceries && Number(available) >= 10 && <div className={styles.quickAmounts} role="group" aria-label="Réductions rapides">
      {[10, 25].filter(value => value <= Number(available)).map(value => <button key={value} type="button" disabled={trial.busy}
        onClick={() => { setReduction(String(value)); submit(String(value)); }}>Tester −{value} €</button>)}
    </div>}
    <label>Réduire le reste de
      <span><input inputMode="decimal" value={reduction} maxLength={10} onChange={event => setReduction(event.target.value)} /> €</span>
    </label>
    <div>
      <button type="submit" disabled={!amount || groceries && !keep || tooHigh || trial.busy}>Tester la réduction</button>
      {current && <button type="button" disabled={trial.busy} onClick={() => submit(null)}>Retirer −{money(current.amount)}</button>}
    </div>
    {tooHigh ? <small role="status">{groceries ? "La réduction et le minimum à garder dépassent le reste estimé." : "La réduction dépasse le reste estimé."}</small>
      : trial.error && !trial.result && <small role="alert">{trial.error}</small>}
  </form>;
}

export function ForecastAdditionControl({ kind, composerHref }: { kind: "purchase" | "savings"; composerHref?: string }) {
  const trial = useForecastTrial();
  const applied = trial?.edits[kind];
  const [input, setInput] = useState(applied ?? "");
  const amount = forecastExtraAmount(input);
  if (!trial?.available) return null;
  return <form className={styles.modulationInput} onSubmit={event => {
    event.preventDefault();
    if (amount && !trial.busy) trial.edit({ ...trial.edits, [kind]: amount });
  }}>
    <label>{kind === "purchase" ? "Montant de l’activité ou de l’achat" : "Montant à réserver ce mois"}
      <span><input data-forecast-extra-input inputMode="decimal" value={input} maxLength={10}
        onChange={event => setInput(event.target.value)} /> €</span>
    </label>
    <div>
      <button type="submit" disabled={!amount || trial.busy}>Voir l’effet sur le mois</button>
      {applied && <button type="button" disabled={trial.busy} onClick={() => trial.edit({ ...trial.edits, [kind]: undefined })}>Retirer {money(applied)}</button>}
    </div>
    <small>{applied ? money(applied) + " dans l’essai de fin de mois." : "Essai avant enregistrement."}</small>
    {composerHref && applied && <Link href={composerHref + "&extra=outing&montant=" + encodeURIComponent(applied)} prefetch={false}>Reprendre dans Composer</Link>}
    {trial.error && !trial.result && <small role="alert">{trial.error}</small>}
  </form>;
}
