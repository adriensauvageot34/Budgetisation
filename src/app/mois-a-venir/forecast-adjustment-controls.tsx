"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { forecastExtraAmount } from "@/domain/phase2/forecast-extra";
import { useForecastTrial } from "./forecast-decision";
import styles from "./forecast-dashboard.module.css";

const euros = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR", maximumFractionDigits: 2 });
const money = (value: string) => euros.format(Number(value));

export type ForecastAdjustablePost = { key: string; label: string; available: string | null };

export function ForecastAppliedEdits({ labels }: { labels: Record<string, string> }) {
  const trial = useForecastTrial();
  if (!trial?.result) return null;
  const { reductions = [], purchase, savings } = trial.edits;
  if (!reductions.length && !purchase && !savings) return null;
  return <ul className={styles.modulationApplied} aria-label="Montants de l’essai">
    {reductions.map(row => <li key={row.key}>{labels[row.key] ?? row.key} <strong>−{money(row.amount)}</strong></li>)}
    {purchase && <li>Achat en plus <strong>+{money(purchase)}</strong></li>}
    {savings && <li>Réservation de cagnotte <strong>+{money(savings)}</strong></li>}
  </ul>;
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
    {available === "0.00" ? "Tout ce qui reste est déjà sur des cartes ou réservé." : "Reste estimé à confirmer."}
  </p>;
  const edit = (apply: boolean) => {
    const others = (trial.edits.reductions ?? []).filter(row => row.key !== post.key);
    trial.edit({ ...trial.edits, reductions: apply && amount ? [...others, { key: post.key, amount, ...(groceries && keep ? { keep } : {}) }] : others });
  };
  return <form className={styles.modulationInput} onSubmit={(event: FormEvent) => {
    event.preventDefault();
    if (amount && (!groceries || keep)) edit(true);
  }}>
    <small>{money(available)} encore estimés. Les montants engagés restent comptés.</small>
    {groceries && <label>Minimum à garder sur ce reste
      <span><input inputMode="decimal" value={minimum} maxLength={10} onChange={event => setMinimum(event.target.value)} /> €</span>
    </label>}
    <label>Réduire le reste de
      <span><input inputMode="decimal" value={reduction} maxLength={10} onChange={event => setReduction(event.target.value)} /> €</span>
    </label>
    <div>
      <button type="submit" disabled={!amount || groceries && !keep || trial.busy}>Tester la réduction</button>
      {current && <button type="button" disabled={trial.busy} onClick={() => edit(false)}>Retirer −{money(current.amount)}</button>}
    </div>
    {trial.error && <small role="alert">{trial.error}</small>}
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
    if (amount) trial.edit({ ...trial.edits, [kind]: amount });
  }}>
    <label>{kind === "purchase" ? "Montant de l’activité ou de l’achat" : "Montant à réserver ce mois"}
      <span><input data-forecast-extra-input inputMode="decimal" value={input} maxLength={10}
        onChange={event => setInput(event.target.value)} /> €</span>
    </label>
    <div>
      <button type="submit" disabled={!amount || trial.busy}>Comparer le budget</button>
      {applied && <button type="button" disabled={trial.busy} onClick={() => trial.edit({ ...trial.edits, [kind]: undefined })}>Retirer {money(applied)}</button>}
    </div>
    <small>{applied ? money(applied) + " dans l’essai de fin de mois." : "Essai avant enregistrement."}</small>
    {composerHref && applied && <Link href={composerHref + "&extra=outing&montant=" + encodeURIComponent(applied)} prefetch={false}>Reprendre dans Composer</Link>}
    {trial.error && <small role="alert">{trial.error}</small>}
  </form>;
}
