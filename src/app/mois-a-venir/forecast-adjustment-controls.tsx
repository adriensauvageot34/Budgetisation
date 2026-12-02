"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { saveForecastGroceryRemainder } from "./actions";
import { registerForecastPurchase } from "./planned-expenses-actions";
import { forecastExtraAmount } from "@/domain/phase2/forecast-extra";
import { forecastDateLabel, useForecastTrial } from "./forecast-decision";
import styles from "./forecast-dashboard.module.css";

const euros = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR", maximumFractionDigits: 2 });
const money = (value: string) => euros.format(Number(value));
const clearPurchaseDates = { purchaseDate: undefined, alternativeDate: undefined, purchaseKind: undefined, deposit: undefined, depositDate: undefined };

export type ForecastAdjustablePost = { key: string; label: string; available: string | null };

export function ForecastAppliedEdits({ labels, activities }: { labels: Record<string, string>; activities: Record<string, string> }) {
  const trial = useForecastTrial();
  if (!trial?.result) return null;
  const { reductions = [], purchase, savings } = trial.edits;
  const removeAmount = (key: "purchase" | "savings") => trial.edit({ ...trial.edits, [key]: undefined,
    ...(key === "purchase" ? clearPurchaseDates : {}) });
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
      {trial.edits.groceriesRemaining !== undefined && <li data-effect="reduce">Courses encore à prévoir <b>{money(trial.edits.groceriesRemaining)}</b>
        {cancel("Retirer le reste de courses à l’essai", () => trial.edit({ ...trial.edits, groceriesRemaining: undefined }))}</li>}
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

export function ForecastGroceryRemainder({ month, amount }: { month: string; amount: string }) {
  const trial = useForecastTrial();
  const router = useRouter();
  const [input, setInput] = useState(amount);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const normalized = /^0(?:[.,]0{1,2})?$/u.test(input.trim()) ? "0.00" : forecastExtraAmount(input);
  const tested = normalized !== null && trial?.edits.groceriesRemaining === normalized && trial.result?.ok;
  if (!trial?.available) return null;
  return <form className={styles.modulationInput} onSubmit={event => {
    event.preventDefault();
    if (normalized !== null && !trial.busy) { setMessage(""); trial.edit({ ...trial.edits, groceriesRemaining: normalized }); }
  }}>
    <label>Courses encore à prévoir, en plus des cartes
      <span><input inputMode="decimal" value={input} maxLength={10} onChange={event => setInput(event.target.value)} /> €</span>
    </label>
    <small>Les dépenses constatées et les cartes déjà prévues restent dans le budget.</small>
    <div><button type="submit" disabled={normalized === null || saving || trial.busy}>Tester ce reste</button>
      {tested && <button type="button" disabled={saving || trial.busy} onClick={async () => {
        setSaving(true);
        try {
          const result = await saveForecastGroceryRemainder(month, normalized);
          setMessage(result.message);
          if (result.ok) { trial.edit({ ...trial.edits, groceriesRemaining: undefined }); router.refresh(); }
        } catch { setMessage("L’enregistrement a échoué. Le montant saisi est conservé."); }
        finally { setSaving(false); }
      }}>Enregistrer pour ce mois</button>}</div>
    {message && <small role="status">{message}</small>}
    {trial.error && <small role="alert">{trial.error}</small>}
  </form>;
}

export function ForecastAdditionControl({ kind, composerHref, repair = false, month, earliest, savingsProtected }: {
  kind: "purchase" | "savings"; composerHref?: string; repair?: boolean; month?: string; earliest?: string; savingsProtected?: string;
}) {
  const trial = useForecastTrial();
  const applied = kind === "purchase" && (trial?.edits.purchaseKind === "repair") !== repair ? undefined : trial?.edits[kind];
  const [input, setInput] = useState(applied ?? "");
  const [date, setDate] = useState(applied && kind === "purchase" ? trial?.edits.purchaseDate ?? "" : "");
  const [alternative, setAlternative] = useState(applied && repair ? trial?.edits.alternativeDate ?? "" : "");
  const [appointment, setAppointment] = useState("");
  const [deposit, setDeposit] = useState(applied && repair ? trial?.edits.deposit ?? "" : "");
  const [depositDate, setDepositDate] = useState(applied && repair ? trial?.edits.depositDate ?? "" : "");
  const [selectedDate, setSelectedDate] = useState("");
  const [requestId, setRequestId] = useState("");
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState("");
  const [saved, setSaved] = useState<string>();
  const router = useRouter();
  const amount = forecastExtraAmount(input);
  if (!trial?.available) return null;
  const last = month ? new Date(Number(month.slice(0, 4)), Number(month.slice(5)), 0).getDate() : 0;
  const min = month && (!earliest || earliest < month + "-01") ? month + "-01" : earliest;
  const max = month ? month + "-" + last : undefined;
  const dates = kind === "purchase" ? { purchaseDate: date || undefined, alternativeDate: repair && alternative ? alternative : undefined,
    purchaseKind: repair ? "repair" as const : undefined, deposit: repair && deposit ? deposit : undefined,
    depositDate: repair && deposit ? depositDate || undefined : undefined } : {};
  const tested = applied && trial.result?.ok ? trial.result : null;
  return <form className={styles.modulationInput} onSubmit={event => {
    event.preventDefault();
    if (amount && !trial.busy) { setSaved(undefined); setRequestId(""); setSelectedDate(date); trial.edit({ ...trial.edits, [kind]: amount, ...dates }); }
  }}>
    <label>{repair ? "Montant du devis à payer" : kind === "purchase" ? "Montant de l’activité ou de l’achat" : "Montant à réserver ce mois"}
      <span><input data-forecast-extra-input inputMode="decimal" value={input} maxLength={10}
        onChange={event => setInput(event.target.value)} /> €</span>
    </label>
    {kind === "purchase" && <label>Date du paiement
      <input type="date" min={min} max={max} value={date} onChange={event => setDate(event.target.value)} />
    </label>}
    {repair && <label>Autre date du paiement
      <input type="date" min={min} max={max} value={alternative} onChange={event => setAlternative(event.target.value)} />
    </label>}
    {repair && <>
      <label>Rendez-vous au garage (facultatif)<input type="date" min={earliest} value={appointment} onChange={event => setAppointment(event.target.value)} /></label>
      <label>Acompte compris dans le devis (facultatif)<span><input inputMode="decimal" value={deposit} maxLength={10} onChange={event => setDeposit(event.target.value)} /> €</span></label>
      {!!deposit && <label>Date de l’acompte<input type="date" required min={min} max={date || max} value={depositDate} onChange={event => setDepositDate(event.target.value)} /></label>}
    </>}
    <div>
      <button type="submit" disabled={!amount || trial.busy}>Voir l’effet sur le mois</button>
      {applied && <button type="button" disabled={trial.busy} onClick={() => trial.edit({ ...trial.edits, [kind]: undefined,
        ...(kind === "purchase" ? clearPurchaseDates : {}) })}>Retirer {money(applied)}</button>}
    </div>
    {tested && <div>
      <small>Fin de mois · {tested.before === null ? "À confirmer" : money(tested.before)} → <strong>{tested.after === null ? "À confirmer" : money(tested.after)}</strong></small>
      {tested.rangeAfter && <small>Mois coûteux · {money(tested.rangeAfter[0])}</small>}
      {savingsProtected && Number(savingsProtected) > 0 && <small>Épargne protégée incluse · {money(savingsProtected)}</small>}
      {tested.goals?.end?.target != null && <small>Objectif de fin de mois · {money(tested.goals.end.target)}</small>}
      {trial.edits.purchaseDate && <small>{cashTrialLabel(tested.cashAfter, trial.edits.purchaseDate)}</small>}
      {tested.alternativeCash && <small>{cashTrialLabel(tested.alternativeCash.path, tested.alternativeCash.date)}</small>}
    </div>}
    {composerHref && applied && !repair && <Link href={composerHref + "&" + new URLSearchParams({ extra: "outing", montant: applied,
      ...(trial.edits.purchaseDate ? { date: trial.edits.purchaseDate } : {}) })} prefetch={false}>Reprendre dans Édition</Link>}
    {repair && composerHref && month && applied && tested && trial.edits.purchaseDate && <>
      {trial.edits.alternativeDate && trial.edits.alternativeDate !== trial.edits.purchaseDate && <label>Date de paiement retenue<select value={selectedDate || trial.edits.purchaseDate} onChange={event => setSelectedDate(event.target.value)}>
        {[trial.edits.purchaseDate, trial.edits.alternativeDate].map(value => <option key={value} value={value}>{forecastDateLabel(value)}</option>)}
      </select></label>}
      {saved ? <Link href={composerHref + "&carte=" + encodeURIComponent(saved)}>Ouvrir la réparation dans Édition</Link>
        : <button type="button" disabled={saving || trial.busy} onClick={async () => {
          setSaving(true);
          const id = requestId || crypto.randomUUID();
          setRequestId(id);
          try {
            const result = await registerForecastPurchase({ id, month, label: "Réparation de la voiture", amount: applied,
              paymentDate: selectedDate || trial.edits.purchaseDate!, repair: { appointmentDate: appointment || undefined,
                deposit: trial.edits.deposit, depositDate: trial.edits.depositDate } });
            if (result.ok) { setSaved(result.id); setNotice("Réparation enregistrée dans les dépenses contraintes."); trial.edit({ ...trial.edits, purchase: undefined, ...clearPurchaseDates }); router.refresh(); }
            else setNotice(result.message);
          } catch { setNotice("Enregistrement indisponible. Réessayez pour reprendre cette saisie."); }
          finally { setSaving(false); }
        }}>Enregistrer la réparation</button>}
    </>}
    {saved && composerHref && !applied && <Link href={composerHref + "&carte=" + encodeURIComponent(saved)}>Ouvrir la réparation dans Édition</Link>}
    {notice && <small role="status">{notice}</small>}
    {trial.error && !trial.result && <small role="alert">{trial.error}</small>}
  </form>;
}

function cashTrialLabel(path: import("@/domain/phase2/forecast-trial").ForecastCashPath, date: string) {
  const label = forecastDateLabel(date);
  if (path.opening === null) return label + " · Solde bancaire de départ à renseigner.";
  if (!path.lowest) return label + " · Point bas à confirmer.";
  return label + " · Point bas " + money(path.lowest.amount) + " le " + forecastDateLabel(path.lowest.date)
    + (path.missing.length ? " · Flux manquants" : path.estimatedDates ? " · Dates estimées" : "");
}
