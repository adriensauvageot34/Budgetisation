"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { AlertCircle, ArrowDownLeft, ArrowRight, ArrowUpRight, CalendarDays, ChevronDown, History, ShoppingBag, Wallet } from "lucide-react";
import type { ForecastBudgetRange, ForecastBudgetWindow, ForecastCashPath, ForecastEdits, ForecastMove, ForecastTrialResult } from "@/domain/phase2/forecast-trial";
import { hasForecastEdits, isForecastDate, nextForecastMonth } from "@/domain/phase2/forecast-trial";
import { plannerDigest } from "@/domain/phase2/planner/json";
import type { MonthGoalReading } from "@/domain/phase2/month-goal-tracking";
import { MonthGoalBadge } from "./month-goal-display";
import styles from "./forecast-dashboard.module.css";

export type ForecastTrialAction = (moves: readonly ForecastMove[], edits?: ForecastEdits) => Promise<ForecastTrialResult>;
type SuccessfulTrial = Extract<ForecastTrialResult, { ok: true }>;
type Trial = { moves: readonly ForecastMove[]; edits: ForecastEdits; result: SuccessfulTrial | null; busy: boolean; error: string | null;
  submit: (moves: readonly ForecastMove[]) => void; edit: (edits: ForecastEdits) => void; reset: () => void; available: boolean; refreshed: boolean };
const TrialContext = createContext<Trial | null>(null);
export const useForecastTrial = () => useContext(TrialContext);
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
const signedEuros = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR", signDisplay: "exceptZero" });
const dateFormat = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short", timeZone: "UTC" });
const monthFormat = new Intl.DateTimeFormat("fr-FR", { month: "long", timeZone: "UTC" });
const labelDate = (value: string) => dateFormat.format(new Date(value + "T12:00:00Z"));
export const forecastDateLabel = labelDate;

function forecastTrialBasis(result: SuccessfulTrial) {
  return plannerDigest({ before: result.before, after: result.after, next: result.next,
    range: result.rangeAfter ?? null, remaining: result.remainingAfter ?? null, goals: result.goals ?? null,
    opening: result.cashBefore.opening, points: result.cashBefore.points, missing: result.cashBefore.missing });
}

export function ForecastTrials({ action, children, scope, resumeId }: {
  action?: ForecastTrialAction; children: ReactNode; scope?: string; resumeId?: string;
}) {
  const [result, setResult] = useState<SuccessfulTrial | null>(null);
  const [moves, setMoves] = useState<readonly ForecastMove[]>([]);
  const [edits, setEdits] = useState<ForecastEdits>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [refreshed, setRefreshed] = useState(false);
  const request = useRef(0);
  const restored = useRef(false);
  const storageKey = scope && "budget-forecast-trial:" + scope;
  const requestTrial = useCallback((next: readonly ForecastMove[], nextEdits: ForecastEdits, expected?: string) => {
    const seq = ++request.current;
    setError(null);
    setRefreshed(false);
    if (!next.length && !hasForecastEdits(nextEdits)) {
      setMoves([]); setEdits({}); setResult(null); setBusy(false);
      try { if (storageKey) sessionStorage.removeItem(storageKey); } catch {}
      return;
    }
    if (!action) return;
    setBusy(true);
    void action(next, nextEdits).then(data => {
      if (seq !== request.current) return;
      if (data.ok) {
        setMoves(next); setEdits(nextEdits); setResult(data);
        const basis = forecastTrialBasis(data);
        if (expected && expected !== basis) setRefreshed(true);
        try { if (storageKey) sessionStorage.setItem(storageKey, JSON.stringify({ moves: next, edits: nextEdits, basis })); } catch {}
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
      if (move) requestTrial([move], stored.edits ?? {}, stored.moves.length === 1 && typeof stored.basis === "string" ? stored.basis : undefined);
    } catch {}
  }, [action, storageKey, resumeId, requestTrial]);
  return <TrialContext.Provider value={{ moves, edits, result, busy, error, refreshed, available: !!action,
    submit: next => requestTrial(next, edits), edit: next => requestTrial(moves, next), reset: () => requestTrial([], {}) }}>{children}</TrialContext.Provider>;
}

function balanceText(amount: string | null) {
  if (amount === null) return "Marge à confirmer";
  if (Number(amount) < 0) return money(amount) + " manquent";
  if (Number(amount) === 0) return "À l’équilibre";
  return money(amount) + " restent";
}

function CashReadout({ path, month, cutoff, end }: { path: ForecastCashPath; month: string; cutoff: string; end: string | null }) {
  const underway = cutoff.startsWith(month);
  const low = path.lowest;
  return <div className={styles.cashReadout} data-forecast-account data-risk={path.opening !== null && Number(path.opening) < 0 || undefined}>
    <span><Wallet size={15} aria-hidden />{underway ? <>Sur le compte le <time dateTime={cutoff}>{labelDate(cutoff)}</time></> : "Sur le compte au début du mois"}</span>
    <strong>{!underway ? "À confirmer" : path.opening === null ? "Solde inconnu" : euros.format(Number(path.opening))}</strong>
    {!underway ? <small>À partir d’un solde bancaire daté.</small> : path.opening === null ? <small>Il manque un solde de référence à cette date.</small>
      : <small>{end !== null ? "Solde prévu en fin de mois · " + euros.format(Number(end)) : "Solde final à confirmer"}</small>}
    {low && Number(low.amount) < 0 && <small>Point bas {path.missing.length ? "sur les flux datés" : "prévu"} · {euros.format(Number(low.amount))} le {labelDate(low.date)}</small>}
  </div>;
}

function OutcomeRange({ value, range }: { value: string; range: ForecastBudgetRange }) {
  const low = Number(range[0]), high = Number(range[1]);
  if (low === high) return null;
  const middle = Number(value);
  const min = Math.min(0, low, middle), max = Math.max(0, high, middle);
  const at = (n: number) => 6 + 88 * (n - min) / (max - min);
  const lossShare = Math.min(1, Math.max(0, -low / (high - low))) * 100 + "%";
  return <figure className={styles.outcomeRange}>
    <div className={styles.outcomeTrack} aria-hidden="true">
      <i data-scenario style={{
        insetInlineStart: at(low) + "%", insetInlineEnd: (100 - at(high)) + "%", "--loss-share": lossShare,
      } as CSSProperties} />
      <i data-zero style={{ insetInlineStart: at(0) + "%" }}><b>0 €</b></i>
      <i data-estimate style={{ insetInlineStart: at(middle) + "%" }} />
    </div>
    <figcaption>{high < 0 ? <>Il manque de <b>{money(range[1])}</b> à <b>{money(range[0])}</b> selon le scénario.</>
      : <>Selon le scénario · <b>{euros.format(low)}</b> à <b>{euros.format(high)}</b></>}</figcaption>
  </figure>;
}

export function ForecastHeaderPopover({ label, value, children, outcome = false, risk = false, caption }: {
  label: string; value?: string; children: ReactNode; outcome?: boolean; risk?: boolean; caption?: string;
}) {
  return <details name="forecast-header" className={styles.snapshotItem} data-snapshot-outcome={outcome || undefined} data-snapshot-risk={risk || undefined}
    onBlur={event => {
      if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
    }} onKeyDown={event => {
      if (event.key !== "Escape" || !event.currentTarget.open) return;
      event.currentTarget.open = false;
      event.currentTarget.querySelector("summary")?.focus();
    }}>
    <summary data-forecast-outcome={outcome || undefined}><span>{label}</span>{value && <strong aria-live={outcome ? "polite" : undefined}>{value}</strong>}{caption && <small>{caption}</small>}<ChevronDown size={12} aria-hidden /></summary>
    <div className={styles.snapshotPopover} onClick={event => {
      const target = event.target as Element;
      if (target.closest("a, button") && !target.closest("[data-month-goal-editor], [data-forecast-preserve]"))
        event.currentTarget.parentElement?.removeAttribute("open");
    }}>{children}</div>
  </details>;
}

export function ForecastDiagnosis({ month, cutoff, simulation, compact, overview, margin, range, cash, remaining, bankEnd, bankMovement, lastBankBalance, resourceNames, resourcesEditable, unpriced, reserved, restaurant, action, goal, goalEditor, goalEditable, preserveForecast }: {
  month: string; cutoff: string; margin: string | null; range: ForecastBudgetRange | null; cash: ForecastCashPath;
  simulation?: boolean; compact?: boolean; overview?: ReactNode;
  remaining?: ForecastBudgetWindow; bankEnd: string | null; resourceNames: readonly string[];
  resourcesEditable?: boolean;
  bankMovement?: { net: string; adjustment: string };
  lastBankBalance?: { amount: string; asOfDate: string } | null;
  goal?: MonthGoalReading; goalEditor?: ReactNode; goalEditable?: boolean;
  preserveForecast?: ReactNode;
  unpriced: number; reserved: string | null; restaurant: string | null; action: { id: string; label: string; item?: string };
}) {
  const trial = useContext(TrialContext);
  const openRow = useContext(ForecastOpenRow);
  const result = trial?.result;
  const value = result ? result.after : margin;
  const displayedCash = result?.cashAfter ?? cash;
  const displayedRange = result ? result.rangeAfter ?? null : range;
  const window = remaining && (result ? result.remainingAfter : remaining);
  const displayedBankEnd = result ? displayedCash.missing.length ? null : displayedCash.points.at(-1)?.amount ?? displayedCash.opening : bankEnd;
  const last = new Date(Date.parse(nextForecastMonth(month) + "-01") - 86400000).toISOString().slice(0, 10);
  const shortfall = value !== null && Number(value) < 0;
  const noRoom = value !== null && Number(value) <= 0;
  const cashRisk = Number(displayedCash.opening) < 0 || Number(displayedBankEnd) < 0 || Number(displayedCash.lowest?.amount) < 0;
  const purchaseAvailable = value !== null && displayedBankEnd !== null && !cashRisk && Number(displayedBankEnd) > 0 && unpriced === 0
    && (!displayedRange || Number(displayedRange[0]) > 0);
  const purchaseNote = value === null ? "Il manque des montants dans la prévision."
    : shortfall ? "Le programme déjà prévu dépasse le budget."
    : noRoom ? "Le programme absorbe toute la marge prévue."
    : cashRisk ? "Un manque est possible côté compte."
    : displayedBankEnd === null ? "La marge du budget est positive. Le compte reste à vérifier."
    : Number(displayedBankEnd) === 0 ? "Le solde projeté arrive à zéro."
    : unpriced > 0 ? "Des achats prévus restent à chiffrer."
    : displayedRange && Number(displayedRange[0]) <= 0 ? "Le scénario coûteux absorbe la marge."
    : "Vérifie l’effet du montant sur le mois.";
  if (compact) {
    const underway = cutoff.startsWith(month);
    const reference = underway && displayedCash.opening === null ? lastBankBalance : null;
    return <div className={styles.snapshot} data-forecast-diagnosis data-trial-active={!!result || undefined} aria-busy={trial?.busy}>
      {bankMovement ? <ForecastHeaderPopover label="Variation du compte" value={signedEuros.format(Number(bankMovement.net))}>
        <p>Écart entre le 1er et le 31 juillet, d’après les opérations importées.</p>
        <p>Rapprochement avec le budget après épargne · {signedEuros.format(Number(bankMovement.adjustment))}.</p>
        <ForecastJump row="bank-transfers">Voir les virements</ForecastJump>
        <CashReadout path={displayedCash} month={month} cutoff={cutoff} end={displayedBankEnd} />
      </ForecastHeaderPopover> : <ForecastHeaderPopover label={reference ? "Dernier solde · " + labelDate(reference.asOfDate) : underway ? "Compte · " + labelDate(cutoff) : "Compte en début de mois"}
        value={reference ? euros.format(Number(reference.amount)) : underway && displayedCash.opening !== null ? euros.format(Number(displayedCash.opening)) : underway ? "Solde inconnu" : "À confirmer"}>
        {reference && <p>Solde constaté sur les comptes courants au {labelDate(reference.asOfDate)}. Depuis cette date, les mouvements bancaires restent à importer.</p>}
        <CashReadout path={displayedCash} month={month} cutoff={cutoff} end={displayedBankEnd} />
      </ForecastHeaderPopover>}
      {overview}
      <ForecastHeaderPopover label={bankMovement ? "Budget après épargne" : (result ? "Essai au " : simulation ? "Fin simulée · " : "Fin de mois · ") + labelDate(last)}
        value={bankMovement && value !== null ? signedEuros.format(Number(value)) : balanceText(value)} outcome risk={shortfall}
        caption={resourceNames.length && value !== null ? "Ressources partielles" : goal?.target != null
          ? "Objectif " + euros.format(Number(goal.target)) : goalEditable ? "Fixer un objectif" : undefined}>
        {bankMovement && <p>Recettes de juillet moins dépenses réelles et épargne affectée. Le solde bancaire dépend aussi du montant déjà présent sur le compte.</p>}
        {value !== null && displayedRange && <OutcomeRange value={value} range={displayedRange} />}
        {resourceNames.length > 0 && <p>{value !== null && "Calcul avec les ressources chiffrées. "}À renseigner pour le mois · {resourceNames.join(" et ")}.</p>}
        {value === null && resourceNames.length === 0 && <p>Ressources ou montants à préciser.</p>}
        {resourceNames.length > 0 && <ForecastJump row="resources">{resourcesEditable ? "Compléter les ressources du mois" : "Voir les ressources du mois"}</ForecastJump>}
        {goal?.target != null && <MonthGoalBadge goal={result?.goals?.end?.target === goal.target ? result.goals.end : goal} />}
        {result && <><p>Avant l’essai · <b>{balanceText(result.before)}</b></p>
          {result.next && <p>{money(result.next.moved)} déplacés en {monthFormat.format(new Date(result.next.month + "-01T12:00:00Z"))}</p>}
          {result.next?.goalGap != null && <small>{Number(result.next.goalGap) < 0
            ? money(result.next.goalGap) + " à retrouver pour l’objectif du mois d’arrivée"
            : money(result.next.goalGap) + " au-delà du minimum du mois d’arrivée"}</small>}
          <button type="button" onClick={trial.reset}>Revenir au programme actuel</button>
        </>}
        {goalEditor}
        {!result && preserveForecast}
      </ForecastHeaderPopover>
    </div>;
  }
  return <div className={styles.diagnosis} data-forecast-diagnosis data-window={!!window || undefined}
    data-trial-active={!!result || undefined} aria-busy={trial?.busy}>
    <div className={styles.diagnosisReadouts} aria-live="polite">
      <CashReadout path={displayedCash} month={month} cutoff={cutoff} end={displayedBankEnd} />
      {window && <div className={styles.remainingReadout} data-forecast-remaining>
        <span><CalendarDays size={15} aria-hidden />Au budget d’ici au <time dateTime={last}>{labelDate(last)}</time></span>
        <dl>
          <div data-flow="in"><dt><ArrowDownLeft size={13} aria-hidden />Entrées attendues</dt><dd>{signedEuros.format(Number(window.income))}</dd></div>
          <div data-flow="out"><dt><ArrowUpRight size={13} aria-hidden />{trial?.edits.savings ? "Dépenses et réservations" : "Dépenses à couvrir"}</dt><dd>{signedEuros.format(-Number(window.expenses))}</dd></div>
        </dl>
        <small>Effet sur le budget d’ici là · <b>{signedEuros.format(Number(window.difference))}</b></small>
      </div>}
      <div className={styles.purchaseReadout} data-forecast-purchase>
        <span><ShoppingBag size={15} aria-hidden />Achats en plus</span>
        <strong>{noRoom ? "0 € de marge" : purchaseAvailable ? money(value) + " côté budget" : "À vérifier"}</strong>
        <small>{purchaseNote}</small>
        <button type="button" onClick={() => openRow("margin")}>Tester un montant <ArrowRight size={13} aria-hidden /></button>
      </div>
      <div className={styles.monthReadout} data-forecast-outcome data-risk={shortfall || undefined}>
        <span>{result ? "Budget avec l’essai au" : simulation ? "Budget simulé au" : "Budget prévu en fin de mois"} <time dateTime={last}>{labelDate(last)}</time></span>
        <strong>{balanceText(value)}</strong>
        {value !== null && displayedRange && <OutcomeRange value={value} range={displayedRange} />}
        {value === null && <small>{resourceNames.length ? resourceNames.join(" et ") + " à renseigner" : "Ressources ou montants à préciser"}</small>}
        {result && <small>Avant l’essai · {balanceText(result.before)}</small>}
      </div>
    </div>
    {(result || unpriced > 0 || Number(reserved) > 0 || Number(restaurant) > 0 || action.id !== "margin") && <div className={styles.decisionAction}>
      {result ? <><span><History size={15} aria-hidden />Essai en cours</span>
        <button type="button" onClick={trial.reset}>Revenir au programme actuel</button></> :
        action.id !== "margin" && <button type="button" onClick={() => openRow(action.id, action.item)}>{action.label}<ArrowRight size={13} aria-hidden /></button>}
      {result?.next && <small>{monthFormat.format(new Date(result.next.month + "-01T12:00:00Z"))} · {money(result.next.moved)} déplacés
        {result.next.after !== null ? " · " + (result.next.before !== null ? balanceText(result.next.before) + " avant → " : "") + balanceText(result.next.after) : " · marge du mois d’arrivée à confirmer"}</small>}
      {!result && (unpriced > 0 || Number(reserved) > 0) && <small><AlertCircle size={13} aria-hidden />{[
        unpriced > 0 ? unpriced + (unpriced === 1 ? " carte à chiffrer" : " cartes à chiffrer") : "",
        Number(reserved) > 0 && reserved !== null ? money(reserved) + " réservés à vérifier" : "",
      ].filter(Boolean).join(" · ")}</small>}
      {!result && restaurant !== null && Number(restaurant) > 0 && <small className={styles.included}>{money(restaurant)} de restaurants et livraisons déjà dans la projection</small>}
    </div>}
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
  const nextDay = next + "-01";
  const following = nextForecastMonth(next);
  const last = new Date(Date.parse(following + "-01") - 86400000).toISOString().slice(0, 10);
  const first = cutoff > month + "-01" ? cutoff : month + "-01";
  function compare(proposal: string) {
    if (!trial || trial.busy || !isForecastDate(proposal) || proposal < first || proposal > last) return;
    trial.submit([...trial.moves.filter(move => move.id !== id), { id, date: proposal }]);
    setChoice(undefined);
  }
  return <div className={styles.dateTrial} data-forecast-date-trial>
    <strong>Tester une autre date prévue</strong>
    <small>{date ? "Prévu le " + labelDate(date) : "Date de départ à préciser"}{moved ? " → " + labelDate(moved.date) + " dans l’essai" : ""}</small>
    <form onSubmit={event => {
      event.preventDefault();
      compare(choice);
    }}>
      <label><span className="sr-only">Nouvelle date pour {label}</span><input type="date" min={first} max={last}
        value={choice} onInput={event => setChoice(event.currentTarget.value)} onChange={event => setChoice(event.currentTarget.value)} required /></label>
      <button type="submit" disabled={trial.busy || choice === (moved?.date ?? date)}>{trial.busy ? "Calcul en cours…" : "Comparer"}</button>
      {nextDay >= first && moved?.date !== nextDay && <button type="button" disabled={trial.busy} onClick={() => compare(nextDay)}>Tester le {labelDate(nextDay)}</button>}
      {moved && <button type="button" disabled={trial.busy} onClick={() => trial.submit(trial.moves.filter(move => move.id !== id))}>Retirer de l’essai</button>}
    </form>
    {moved && trial.result && <div className={styles.trialComparison} aria-live="polite">
      <span>Programme actuel <b>{balanceText(trial.result.before)}</b></span>
      <span>Avec l’essai <b>{balanceText(trial.result.after)}</b></span>
      {trial.result.cashAfter.lowest && <span>Point bas estimé sur les mouvements datés <b>
        {euros.format(Number(trial.result.cashAfter.lowest.amount))} le {labelDate(trial.result.cashAfter.lowest.date)}</b></span>}
      {trial.result.next && <span>{monthFormat.format(new Date(trial.result.next.month + "-01T12:00:00Z"))} <b>
        {trial.result.next.after === null ? money(trial.result.next.moved) + " déplacés · marge à confirmer"
          : balanceText(trial.result.next.after)}</b>
        {trial.result.next.goalGap != null && <small>{Number(trial.result.next.goalGap) < 0
          ? money(trial.result.next.goalGap) + " à retrouver pour l’objectif"
          : money(trial.result.next.goalGap) + " au-delà du minimum prévu"}</small>}
      </span>}
    </div>}
    {trial.refreshed && moved && <small role="status">Le programme a changé depuis ton retour. La comparaison a été recalculée.</small>}
    {trial.error && <small role="alert">{trial.error}</small>}
    {moved && composerHref && <a href={composerHref + "&date-proposee=" + encodeURIComponent(moved.date)}>Reprendre dans Composer</a>}
  </div>;
}
