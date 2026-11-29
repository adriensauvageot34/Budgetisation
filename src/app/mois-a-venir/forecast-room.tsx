"use client";

import { useContext, useEffect, useId, useState } from "react";
import { ChevronDown, Sparkles } from "lucide-react";
import Link from "next/link";
import { forecastExtraAmount, forecastExtraLabels, type ForecastExtraKind } from "@/domain/phase2/forecast-extra";
import { ClayIcon } from "@/components/layout/clay-icon";
import { ForecastLayoutMotion } from "./forecast-dashboard";
import type { previewForecastExtra } from "./forecast-extra-action";
import styles from "./forecast-dashboard.module.css";

const money = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR", maximumFractionDigits: 2 });
const labelOf = (amount: string | null) => amount === null ? "À confirmer" : money.format(Number(amount));

type Preview = (amount: string) => ReturnType<typeof previewForecastExtra>;

export function ForecastRoom({ margin, bankEnd, warning, range, composerHref, previewAction }: {
  margin: string | null; bankEnd: string | null; warning?: string;
  range: readonly [string, string] | null; composerHref?: string; previewAction: Preview;
}) {
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<ForecastExtraKind>("clothing");
  const [input, setInput] = useState("");
  const [result, setResult] = useState<{ amount: string; basis: string; margin: string | null; bank: string | null }>();
  const [failure, setFailure] = useState<string>();
  const id = useId();
  const basis = [margin, bankEnd].join("|");
  const changeLayout = useContext(ForecastLayoutMotion);
  const cost = forecastExtraAmount(input);
  useEffect(() => {
    if (!open || cost === null) return;
    let cancelled = false;
    const task = window.setTimeout(() => {
      void previewAction(cost).then(value => {
        if (!cancelled) { setResult({ amount: cost, basis, ...value }); setFailure(undefined); }
      }).catch(() => { if (!cancelled) setFailure(cost); });
    }, 240);
    return () => { cancelled = true; window.clearTimeout(task); };
  }, [basis, cost, open, previewAction]);

  const negative = margin !== null && Number(margin) < 0;
  const closing = result?.amount === cost && result.basis === basis && failure !== cost ? result : undefined;
  const resultNegative = closing?.margin != null && Number(closing.margin) < 0;
  const roomHref = composerHref && cost !== null
    ? composerHref + "&extra=" + encodeURIComponent(kind) + "&montant=" + encodeURIComponent(cost) : undefined;
  return <section className={styles.room} data-forecast-room data-room-open={open || undefined}
    data-room-state={margin === null ? "unknown" : negative ? "negative" : "positive"}>
    <button type="button" className={styles.roomTrigger} aria-expanded={open} aria-controls={id}
      onClick={() => changeLayout(() => setOpen(value => !value))}>
      <ClayIcon name="purchase" className={styles.roomIcon} size={72} />
      <span className={styles.roomHeadline}>
        <span>{margin === null ? "Pour vos nouvelles envies" : negative ? "À trouver pour équilibrer le mois" : "Encore libre pour de nouveaux achats"}</span>
        <strong data-budget-amount="lead">{margin === null ? "Marge à confirmer" : labelOf(negative ? margin.slice(1) : margin)}</strong>
        <small>{warning ?? "Budget de fin de mois estimé"}</small>
      </span>
      <span className={styles.tryLabel}><Sparkles size={14} aria-hidden />{open ? "Fermer" : "Tester un achat"}<ChevronDown size={14} aria-hidden /></span>
    </button>
    {open && <div className={styles.roomSimulation} id={id} data-budget-reveal>
      <div className={styles.roomInput}>
        <div className={styles.extraChoices} role="group" aria-label="Type de dépense">
          {(Object.keys(forecastExtraLabels) as ForecastExtraKind[]).map(key =>
            <button type="button" key={key} aria-pressed={kind === key} onClick={() => setKind(key)}>{forecastExtraLabels[key]}</button>)}
        </div>
        <label>Montant de l’achat <span><input autoFocus inputMode="decimal" value={input} placeholder="80" maxLength={10}
          onChange={event => { setInput(event.target.value); setFailure(undefined); }} /> €</span></label>
        <small>Achat en supplément, payé depuis le compte.</small>
      </div>
      <div className={styles.roomAnswer}>
        <div aria-live="polite">
          {input.trim() && cost === null ? <small>Saisis un montant positif avec deux décimales au maximum.</small>
            : failure && failure === cost ? <small>Calcul indisponible. Modifie le montant pour réessayer.</small>
            : cost !== null && !closing ? <small>Calcul en cours…</small>
            : closing?.margin != null ? <>
              <strong>{labelOf(resultNegative ? closing.margin.slice(1) : closing.margin)}</strong>
              <small>{resultNegative ? "à trouver après cet achat" : "encore libres après cet achat"}</small>
              {closing.bank !== null && <small>Solde bancaire projeté après l’achat · {labelOf(closing.bank)}</small>}
            </> : <small>{margin === null ? "Le reste libre dépend des montants à confirmer." : "Saisis un montant pour voir ce qu’il resterait."}</small>}
        </div>
        {roomHref && <Link href={roomHref} prefetch={false}>Reprendre dans Composer</Link>}
      </div>
    </div>}
    <p className={styles.roomFoot}>
      {range && range[0] !== range[1] && <span>Selon le scénario · {labelOf(range[0])} à {labelOf(range[1])}</span>}
      <span>{bankEnd !== null ? "Solde bancaire projeté · " + labelOf(bankEnd) : "Solde bancaire distinct de la marge"}</span>
    </p>
  </section>;
}
