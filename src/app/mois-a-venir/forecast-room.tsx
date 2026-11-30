"use client";

import { useEffect, useState } from "react";
import { useForecastTrialResult } from "./forecast-decision";
import Link from "next/link";
import { forecastExtraAmount, forecastExtraLabels, type ForecastExtraKind } from "@/domain/phase2/forecast-extra";
import type { previewForecastExtra } from "./forecast-extra-action";
import styles from "./forecast-dashboard.module.css";

const money = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR", maximumFractionDigits: 2 });
const labelOf = (amount: string | null) => amount === null ? "À confirmer" : money.format(Number(amount));

type Preview = typeof previewForecastExtra;

export function ForecastRoom({ margin: baseMargin, bankEnd: baseBankEnd, range, composerHref, previewAction }: {
  margin: string | null; bankEnd: string | null;
  range: readonly [string, string] | null; composerHref?: string; previewAction: Preview;
}) {
  const trial = useForecastTrialResult();
  const margin = trial ? trial.after : baseMargin;
  const lastCashPoint = trial?.cashAfter.points.at(-1);
  const bankEnd = trial ? trial.cashAfter.missing.length ? null : lastCashPoint?.amount ?? trial.cashAfter.opening : baseBankEnd;
  const [kind, setKind] = useState<ForecastExtraKind>("clothing");
  const [input, setInput] = useState("");
  const [result, setResult] = useState<{ amount: string; basis: string; margin: string | null; bank: string | null }>();
  const [failure, setFailure] = useState<string>();
  const basis = [margin, bankEnd].join("|");
  const cost = forecastExtraAmount(input);
  useEffect(() => {
    if (cost === null) return;
    let cancelled = false;
    const task = window.setTimeout(() => {
      void previewAction(margin, bankEnd, cost).then(value => {
        if (!cancelled) { setResult({ amount: cost, basis, ...value }); setFailure(undefined); }
      }).catch(() => { if (!cancelled) setFailure(cost); });
    }, 240);
    return () => { cancelled = true; window.clearTimeout(task); };
  }, [bankEnd, basis, cost, margin, previewAction]);

  const negative = margin !== null && Number(margin) < 0;
  const closing = result?.amount === cost && result.basis === basis && failure !== cost ? result : undefined;
  const resultNegative = closing?.margin != null && Number(closing.margin) < 0;
  const bankNegative = closing?.bank != null && Number(closing.bank) < 0;
  const roomHref = composerHref && cost !== null
    ? composerHref + "&extra=" + encodeURIComponent(kind) + "&montant=" + encodeURIComponent(cost) : undefined;
  return <section className={styles.room} data-forecast-room
    data-room-state={margin === null ? "unknown" : negative ? "negative" : "positive"}>
    <div className={styles.roomSimulation}>
      <div className={styles.roomInput}>
        <div className={styles.extraChoices} role="group" aria-label="Type de dépense">
          {(Object.keys(forecastExtraLabels) as ForecastExtraKind[]).map(key =>
            <button type="button" key={key} aria-pressed={kind === key} onClick={() => setKind(key)}>{forecastExtraLabels[key]}</button>)}
        </div>
        <label>Montant de l’achat <span><input data-forecast-extra-input inputMode="decimal" value={input} placeholder="80" maxLength={10}
          onChange={event => { setInput(event.target.value); setFailure(undefined); }} /> €</span></label>
        <small>Achat en supplément, payé depuis le compte.</small>
      </div>
      <div className={styles.roomAnswer}>
        <div aria-live="polite">
          {input.trim() && cost === null ? <small>Saisis un montant positif avec deux décimales au maximum.</small>
            : failure && failure === cost ? <small>Calcul indisponible. Modifie le montant pour réessayer.</small>
            : cost !== null && !closing ? <small>Calcul en cours…</small>
            : closing ? <>
              <strong>{resultNegative || bankNegative ? "Ça dépasse la prévision" : closing.margin === null ? "Marge à confirmer" : closing.bank === null ? "Compte à vérifier" : "Dans le budget estimé"}</strong>
              {closing.margin !== null && <small>{resultNegative
                ? "Il manquerait " + labelOf(closing.margin.slice(1)) + " au budget."
                : "Marge du budget après l’achat · " + labelOf(closing.margin)}</small>}
              <small>{closing.bank === null ? "Solde du compte après l’achat inconnu."
                : "Solde bancaire prévu après l’achat · " + labelOf(closing.bank)}</small>
            </> : <>
              {margin !== null && Number(margin) <= 0 && <strong>0 € de marge pour un achat en plus</strong>}
              <small>{margin === null ? "Le reste libre dépend des montants à confirmer." : "Saisis un montant pour voir son effet."}</small>
            </>}
        </div>
        {roomHref && <Link href={roomHref} prefetch={false}>Reprendre dans Composer</Link>}
      </div>
    </div>
    <p className={styles.roomFoot}>
      {!trial && range && range[0] !== range[1] && <span>Selon le scénario · {labelOf(range[0])} à {labelOf(range[1])}</span>}
      {bankEnd !== null && <span>Solde bancaire prévu avant l’achat · {labelOf(bankEnd)}</span>}
    </p>
  </section>;
}
