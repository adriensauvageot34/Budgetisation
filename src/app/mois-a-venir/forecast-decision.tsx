"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { AlertCircle, ArrowRight, CalendarDays, History, Wallet } from "lucide-react";
import type { ForecastCashPath, ForecastMove, ForecastTrialResult } from "@/domain/phase2/forecast-trial";
import { isForecastDate, nextForecastMonth } from "@/domain/phase2/forecast-trial";
import { plannerDigest } from "@/domain/phase2/planner/json";
import styles from "./forecast-dashboard.module.css";

export type ForecastTrialAction = (moves: readonly ForecastMove[]) => Promise<ForecastTrialResult>;
type SuccessfulTrial = Extract<ForecastTrialResult, { ok: true }>;
type Trial = { moves: readonly ForecastMove[]; result: SuccessfulTrial | null; busy: boolean; error: string | null;
  submit: (moves: readonly ForecastMove[]) => void; available: boolean; refreshed: boolean };
const TrialContext = createContext<Trial | null>(null);
export const useForecastTrialResult = () => useContext(TrialContext)?.result;
export const ForecastOpenRow = createContext<(id: string, item?: string) => void>(() => {});
export const ForecastPreviewDate = createContext<string | undefined>(undefined);
type FocusDates = { date: string | null; proposed?: string };
export const ForecastDates = createContext<(dates: FocusDates | undefined) => void>(() => {});
export function useForecastDateProposal(id: string) {
  return useContext(TrialContext)?.moves.find(move => move.id === id)?.date;
}

export function ForecastContextDate({ id, date }: { id: string; date: string | null }) {
  const setDates = useContext(ForecastDates);
  const proposed = useForecastDateProposal(id);
  useEffect(() => {
    setDates(date || proposed ? { date, proposed } : undefined);
    return () => setDates(undefined);
  }, [date, proposed, setDates]);
  return null;
}

export function ForecastJump({ row, item, children }: { row: string; item?: string; children: ReactNode }) {
  const open = useContext(ForecastOpenRow);
  return <button type="button" onClick={() => open(row, item)}>{children}</button>;
}
const euros = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR", maximumFractionDigits: 2 });
const money = (amount: string) => euros.format(Math.abs(Number(amount)));
const dateFormat = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short", timeZone: "UTC" });
const monthFormat = new Intl.DateTimeFormat("fr-FR", { month: "long", timeZone: "UTC" });
const labelDate = (value: string) => dateFormat.format(new Date(value + "T12:00:00Z"));

function forecastTrialBasis(result: SuccessfulTrial) {
  return plannerDigest({ before: result.before, after: result.after, next: result.next,
    opening: result.cashBefore.opening, points: result.cashBefore.points, missing: result.cashBefore.missing });
}

export function ForecastTrials({ action, children, scope, resumeId }: {
  action?: ForecastTrialAction; children: ReactNode; scope?: string; resumeId?: string;
}) {
  const [result, setResult] = useState<SuccessfulTrial | null>(null);
  const [moves, setMoves] = useState<readonly ForecastMove[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [refreshed, setRefreshed] = useState(false);
  const request = useRef(0);
  const restored = useRef(false);
  const storageKey = scope && "budget-forecast-trial:" + scope;
  const submit = useCallback((next: readonly ForecastMove[], expected?: string) => {
    const seq = ++request.current;
    setError(null);
    setRefreshed(false);
    if (!next.length) {
      setMoves([]); setResult(null); setBusy(false);
      try { if (storageKey) sessionStorage.removeItem(storageKey); } catch {}
      return;
    }
    if (!action) return;
    setBusy(true);
    void action(next).then(data => {
      if (seq !== request.current) return;
      if (data.ok) {
        setMoves(next); setResult(data);
        const basis = forecastTrialBasis(data);
        if (expected && expected !== basis) setRefreshed(true);
        try { if (storageKey) sessionStorage.setItem(storageKey, JSON.stringify({ moves: next, basis })); } catch {}
      } else setError(data.message);
    }).catch(() => {
      if (seq === request.current) setError("Le calcul de cet essai est indisponible. Réessaie dans un instant.");
    }).finally(() => {
      if (seq === request.current) setBusy(false);
    });
  }, [action, storageKey]);
  useEffect(() => {
    if (restored.current || !storageKey || !resumeId || !action) return;
    restored.current = true;
    try {
      const stored = JSON.parse(sessionStorage.getItem(storageKey) ?? "null");
      const move = Array.isArray(stored?.moves)
        ? stored.moves.find((item: ForecastMove) => item?.id === resumeId && isForecastDate(item.date)) : undefined;
      if (move) submit([move], stored.moves.length === 1 && typeof stored.basis === "string" ? stored.basis : undefined);
    } catch {}
  }, [action, storageKey, resumeId, submit]);
  return <TrialContext.Provider value={{ moves, result, busy, error, submit, refreshed, available: !!action }}>{children}</TrialContext.Provider>;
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
  unpriced: number; reserved: string | null; restaurant: string | null; action: { id: string; label: string; item?: string };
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
        <button type="button" onClick={() => openRow(action.id, action.item)}>{action.label}<ArrowRight size={15} aria-hidden /></button>}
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
  const [input, setChoice] = useState<string>();
  const choice = input ?? moved?.date ?? (date && date >= cutoff ? date : cutoff < month + "-01" ? month + "-01" : cutoff);
  if (!trial?.available) return null;
  const next = nextForecastMonth(month);
  const following = nextForecastMonth(next);
  const last = new Date(Date.parse(following + "-01") - 86400000).toISOString().slice(0, 10);
  const first = cutoff > month + "-01" ? cutoff : month + "-01";
  return <div className={styles.dateTrial} data-forecast-date-trial>
    <strong>Tester une autre date prévue</strong>
    <small>{date ? "Prévu le " + labelDate(date) : "Date de départ à préciser"}{moved ? " → " + labelDate(moved.date) + " dans l’essai" : ""}</small>
    <form onSubmit={event => {
      event.preventDefault();
      if (isForecastDate(choice) && choice >= first && choice <= last) {
        trial.submit([...trial.moves.filter(move => move.id !== id), { id, date: choice }]);
        setChoice(undefined);
      }
    }}>
      <label><span className="sr-only">Nouvelle date pour {label}</span><input type="date" min={first} max={last}
        value={choice} onInput={event => setChoice(event.currentTarget.value)} onChange={event => setChoice(event.currentTarget.value)} required /></label>
      <button type="submit" disabled={trial.busy || choice === (moved?.date ?? date)}>{trial.busy ? "Calcul en cours…" : "Comparer"}</button>
      {moved && <button type="button" disabled={trial.busy} onClick={() => trial.submit(trial.moves.filter(move => move.id !== id))}>Retirer de l’essai</button>}
    </form>
    {moved && trial.result && <div className={styles.trialComparison} aria-live="polite">
      <span>Programme actuel <b>{balanceText(trial.result.before)}</b></span>
      <span>Avec l’essai <b>{balanceText(trial.result.after)}</b></span>
      {trial.result.cashAfter.lowest && <span>Point bas estimé sur les mouvements datés <b>
        {euros.format(Number(trial.result.cashAfter.lowest.amount))} le {labelDate(trial.result.cashAfter.lowest.date)}</b></span>}
      {trial.result.next && <span>{monthFormat.format(new Date(trial.result.next.month + "-01T12:00:00Z"))} <b>
        {trial.result.next.after === null ? money(trial.result.next.moved) + " déplacés · marge à confirmer"
          : balanceText(trial.result.next.after)}</b></span>}
    </div>}
    {trial.refreshed && moved && <small role="status">Le programme a changé depuis ton retour. La comparaison a été recalculée.</small>}
    {trial.error && <small role="alert">{trial.error}</small>}
    {moved && composerHref && <a href={composerHref + "&date-proposee=" + encodeURIComponent(moved.date)}>Reprendre dans Composer</a>}
  </div>;
}
