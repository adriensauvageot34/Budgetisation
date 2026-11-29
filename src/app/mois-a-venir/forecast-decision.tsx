"use client";

import { createContext, useContext, useRef, useState, type ReactNode } from "react";
import { AlertCircle, ArrowRight, CalendarDays, History, Wallet } from "lucide-react";
import type { ForecastCashPath, ForecastMove, ForecastTrialResult } from "@/domain/phase2/forecast-trial";
import { isForecastDate, nextForecastMonth } from "@/domain/phase2/forecast-trial";
import styles from "./forecast-dashboard.module.css";

export type ForecastTrialAction = (moves: readonly ForecastMove[]) => Promise<ForecastTrialResult>;
type SuccessfulTrial = Extract<ForecastTrialResult, { ok: true }>;
type Trial = { moves: readonly ForecastMove[]; result: SuccessfulTrial | null; busy: boolean; error: string | null;
  submit: (moves: readonly ForecastMove[]) => void; available: boolean };
const TrialContext = createContext<Trial | null>(null);
export const useForecastTrialResult = () => useContext(TrialContext)?.result;
export const ForecastOpenRow = createContext<(id: string) => void>(() => {});
const euros = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR", maximumFractionDigits: 2 });
const money = (amount: string) => euros.format(Math.abs(Number(amount)));
const dateFormat = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short", timeZone: "UTC" });
const monthFormat = new Intl.DateTimeFormat("fr-FR", { month: "long", timeZone: "UTC" });
const labelDate = (value: string) => dateFormat.format(new Date(value + "T12:00:00Z"));

export function ForecastTrials({ action, children }: { action?: ForecastTrialAction; children: ReactNode }) {
  const [result, setResult] = useState<SuccessfulTrial | null>(null);
  const [moves, setMoves] = useState<readonly ForecastMove[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const request = useRef(0);
  function submit(next: readonly ForecastMove[]) {
    const seq = ++request.current;
    setError(null);
    if (!next.length) { setMoves([]); setResult(null); setBusy(false); return; }
    if (!action) return;
    setBusy(true);
    void action(next).then(data => {
      if (seq !== request.current) return;
      if (data.ok) { setMoves(next); setResult(data); }
      else setError(data.message);
    }).catch(() => {
      if (seq === request.current) setError("Le calcul de cet essai est indisponible. Réessaie dans un instant.");
    }).finally(() => {
      if (seq === request.current) setBusy(false);
    });
  }
  return <TrialContext.Provider value={{ moves, result, busy, error, submit, available: !!action }}>{children}</TrialContext.Provider>;
}

function balanceText(amount: string | null) {
  if (amount === null) return "Marge à confirmer";
  if (Number(amount) < 0) return money(amount) + " manquent";
  if (Number(amount) === 0) return "À l’équilibre";
  return money(amount) + " restent";
}

function CashReadout({ path }: { path: ForecastCashPath }) {
  const point = path.lowest;
  const risk = point && Number(point.amount) < 0;
  const lowIndex = point ? path.points.findIndex(item => item.date === point.date && item.amount === point.amount && item.label === point.label) : -1;
  const lowDay = path.firstShortfall ?? point;
  const nextReceipt = lowIndex >= 0 && risk ? path.points.slice(lowIndex + 1).find(item => item.inflow) : null;
  return <div className={styles.cashReadout} data-risk={risk || undefined}>
    <span><CalendarDays size={15} aria-hidden />Compte bancaire</span>
    <strong>{path.opening !== null && Number(path.opening) < 0
      ? money(path.opening) + " manquent dès le départ"
      : point ? risk ? money(point.amount) + " manqueraient le " + labelDate(point.date)
      : "Point bas daté · " + money(point.amount)
      : path.opening !== null ? "Solde de départ · " + money(path.opening) : "Trésorerie à confirmer"}</strong>
    {lowDay && <div className={styles.cashMilestones} aria-label="Repères sur les mouvements datés">
      <span><time dateTime={lowDay.date}>{labelDate(lowDay.date)}</time>{risk && lowDay !== point ? "Premier manque" : lowDay.label}</span>
      {risk && lowDay !== point && point && <span><time dateTime={point.date}>{labelDate(point.date)}</time>Point bas</span>}
      {nextReceipt && <span><time dateTime={nextReceipt.date}>{labelDate(nextReceipt.date)}</time>Rentrée prévue</span>}
    </div>}
    {point && (path.missing.length > 0 || path.estimatedDates) && <small>{path.missing.length ? "Estimation sur les mouvements datés disponibles" : "Selon les dates prévues"}</small>}
    {!!path.missing.length && <small>{path.missing[0]}{path.missing.length > 1 ? " · +" + (path.missing.length - 1) + " à préciser" : ""}</small>}
  </div>;
}

export function ForecastDiagnosis({ margin, range, cash, resourceNames, unpriced, reserved, restaurant, action }: {
  margin: string | null; range: readonly [string, string] | null; cash: ForecastCashPath; resourceNames: readonly string[];
  unpriced: number; reserved: string | null; restaurant: string | null; action: { id: string; label: string };
}) {
  const trial = useContext(TrialContext);
  const openRow = useContext(ForecastOpenRow);
  const result = trial?.result;
  const value = result ? result.after : margin;
  const displayedCash = result?.cashAfter ?? cash;
  const cashFirst = displayedCash.lowest !== null && Number(displayedCash.lowest.amount) < 0 && !displayedCash.missing.length
    && value !== null && Number(value) >= 0;
  const budget = <div className={styles.monthReadout} data-risk={value !== null && Number(value) < 0 || undefined}>
    <span><Wallet size={15} aria-hidden />Budget prévu en fin de mois</span>
    <strong>{balanceText(value)}</strong>
    {result ? <small>Programme actuel · {balanceText(result.before)}</small>
      : margin === null ? <small>{resourceNames.length ? resourceNames.join(" et ") + " à renseigner" : "Ressources ou montants à préciser"}</small>
      : range && range[0] !== range[1] ? <small>{Number(range[1]) < 0 ? "Déficit jusque dans le scénario calme affiché"
        : Number(range[0]) < 0 ? "Le résultat peut passer sous zéro" : "Selon le programme actuel"} · {euros.format(Number(range[0]))} à {euros.format(Number(range[1]))}</small>
      : <small>Selon le programme actuel</small>}
  </div>;
  return <div className={styles.diagnosis} data-forecast-diagnosis data-trial-active={!!result || undefined} aria-busy={trial?.busy}>
    <div className={styles.diagnosisReadouts} aria-live="polite">
      {cashFirst ? <><CashReadout path={displayedCash} />{budget}</> : <>{budget}<CashReadout path={displayedCash} /></>}
    </div>
    <div className={styles.decisionAction}>
      {result ? <><span><History size={15} aria-hidden />Essai · {trial.moves.length} {trial.moves.length === 1 ? "date modifiée" : "dates modifiées"}</span>
        <button type="button" onClick={() => trial.submit([])}>Revenir au programme actuel</button></> :
        <button type="button" onClick={() => openRow(action.id)}>{action.label}<ArrowRight size={15} aria-hidden /></button>}
      {result?.next && <small>{monthFormat.format(new Date(result.next.month + "-01T12:00:00Z"))} · {money(result.next.moved)} déplacés
        {result.next.after !== null ? " · " + (result.next.before !== null ? balanceText(result.next.before) + " avant → " : "") + balanceText(result.next.after) : " · marge du mois d’arrivée à confirmer"}</small>}
      {result && result.cashBefore.lowest && <small>Point bas daté du compte avant l’essai · {euros.format(Number(result.cashBefore.lowest.amount))} le {labelDate(result.cashBefore.lowest.date)}</small>}
      {!result && (unpriced > 0 || Number(reserved) > 0) && <small><AlertCircle size={13} aria-hidden />{[
        unpriced > 0 ? unpriced + (unpriced === 1 ? " carte à chiffrer" : " cartes à chiffrer") : "",
        Number(reserved) > 0 && reserved !== null ? money(reserved) + " réservés à vérifier" : "",
      ].filter(Boolean).join(" · ")}</small>}
      {!result && restaurant !== null && Number(restaurant) > 0 && <small>{money(restaurant)} de restaurants et livraisons déjà dans la projection</small>}
    </div>
  </div>;
}

export function ForecastDateTrial({ id, label, month, cutoff, date, composerHref }: {
  id: string; label: string; month: string; cutoff: string; date: string | null; composerHref?: string;
}) {
  const trial = useContext(TrialContext);
  const moved = trial?.moves.find(move => move.id === id);
  const [choice, setChoice] = useState(moved?.date ?? (date && date >= cutoff ? date : cutoff < month + "-01" ? month + "-01" : cutoff));
  if (!trial?.available) return null;
  const next = nextForecastMonth(month);
  const following = nextForecastMonth(next);
  const last = new Date(Date.parse(following + "-01") - 86400000).toISOString().slice(0, 10);
  const first = cutoff > month + "-01" ? cutoff : month + "-01";
  return <div className={styles.dateTrial} data-forecast-date-trial>
    <strong>Tester une autre date</strong>
    <small>{date ? "Prévu le " + labelDate(date) : "Date de départ à préciser"}{moved ? " → " + labelDate(moved.date) + " dans l’essai" : ""}</small>
    <form onSubmit={event => {
      event.preventDefault();
      if (isForecastDate(choice) && choice >= first && choice <= last)
        trial.submit([...trial.moves.filter(move => move.id !== id), { id, date: choice }]);
    }}>
      <label><span className="sr-only">Nouvelle date pour {label}</span><input type="date" min={first} max={last}
        value={choice} onInput={event => setChoice(event.currentTarget.value)} onChange={event => setChoice(event.currentTarget.value)} required /></label>
      <button type="submit" disabled={trial.busy || choice === (moved?.date ?? date)}>{trial.busy ? "Calcul en cours…" : "Comparer"}</button>
      {moved && <button type="button" disabled={trial.busy} onClick={() => trial.submit(trial.moves.filter(move => move.id !== id))}>Retirer de l’essai</button>}
    </form>
    {trial.error && <small role="alert">{trial.error}</small>}
    {moved && composerHref && <a href={composerHref + "&date-proposee=" + encodeURIComponent(moved.date)}>Reprendre dans Composer</a>}
  </div>;
}
