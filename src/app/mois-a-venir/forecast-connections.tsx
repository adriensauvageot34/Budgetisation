"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowUpRight, CalendarDays, PiggyBank } from "lucide-react";
import { isForecastDate } from "@/domain/phase2/forecast-trial";
import { parseSavingsCents, savingsMoney } from "@/domain/phase2/savings-goals";
import { previewSavingsSchedule } from "@/app/cagnottes/actions";
import type { ForecastSavingsProject } from "@/server/phase2/forecast-savings";
import { previewSavingsForForecast } from "./forecast-connection-actions";
import { forecastCalendarDay, forecastGoalHref } from "./forecast-links";
import { ForecastContextDate, ForecastPreviewDate, useForecastDateProposal } from "./forecast-decision";
import styles from "./forecast-connections.module.css";

export type ForecastDatedEntry = Readonly<{ id: string; label: string; date: string; value: string; estimated?: boolean }>;
export const ForecastConnectionData = createContext<{
  entries: readonly ForecastDatedEntry[];
  goals: readonly Pick<ForecastSavingsProject, "id" | "label">[];
}>({ entries: [], goals: [] });

const dateFormat = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short", timeZone: "UTC" });
const monthFormat = new Intl.DateTimeFormat("fr-FR", { month: "long", year: "numeric", timeZone: "UTC" });
const dateLabel = (date: string) => dateFormat.format(new Date(date + "T12:00:00Z"));
const monthLabel = (month: string) => monthFormat.format(new Date(month + "-01T12:00:00Z"));

export function ForecastTiming({ id, date, dateKind, origin, item }: {
  id: string; date: string | null; dateKind: "card" | "fixed" | "observed"; origin: string; item?: string;
}) {
  const { entries } = useContext(ForecastConnectionData);
  const proposed = useForecastDateProposal(id);
  const paths = [...(date ? [{ title: proposed ? "Date actuelle" : dateKind === "card" ? "Date prévue de la carte" : "Échéance", date }] : []),
    ...(proposed && proposed !== date ? [{ title: "Date proposée", date: proposed }] : [])];
  return <div className={styles.timing} data-forecast-timing>
    <ForecastContextDate id={id} date={date} />
    {!paths.length && <small>Date à préciser</small>}
    {paths.map(path => {
      const neighbors = entries.flatMap(entry => {
        const distance = Math.abs(Date.parse(entry.date) - Date.parse(path.date)) / 86400000;
        return distance <= 2 && entry.id !== id && entry.id !== item ? [{ entry, distance }] : [];
      }).sort((a, b) => a.distance - b.distance || a.entry.date.localeCompare(b.entry.date)).slice(0, 3);
      return <section key={path.date}>
        <header><CalendarDays size={15} aria-hidden /><strong>{path.title} · <time dateTime={path.date}>{dateLabel(path.date)}</time></strong></header>
        {neighbors.length > 0 && <ul aria-label="Échéances proches">{neighbors.map(({ entry }) => <li key={entry.id}>
          <time dateTime={entry.date}>{dateLabel(entry.date)}</time><span>{entry.label}{entry.estimated ? " · date estimée" : ""}</span><b>{entry.value}</b>
        </li>)}</ul>}
        <a href={forecastCalendarDay(path.date, origin, path.date === date ? item : undefined, proposed)}>Voir ce jour dans Calendrier <ArrowUpRight size={12} aria-hidden /></a>
      </section>;
    })}
    {dateKind === "card" && <small>La date bancaire reste à confirmer.</small>}
  </div>;
}

type FundingResult = NonNullable<Awaited<ReturnType<typeof previewSavingsForForecast>>>;
export function ForecastFundingChoice({ month, cardId, origin }: { month: string; cardId: string; origin: string }) {
  const { goals } = useContext(ForecastConnectionData);
  const focused = useContext(ForecastPreviewDate);
  const [selection, setSelection] = useState<string>();
  const [result, setResult] = useState<FundingResult | null>(null);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const request = useRef(0);
  const storageKey = "forecast-funding:" + month + ":" + cardId;
  useEffect(() => () => { request.current++; }, []);

  const compare = useCallback(async (goalId: string, formerStamp?: string) => {
    const index = ++request.current;
    setSelection(goalId); setBusy(true); setNotice(""); setResult(null);
    try {
      const next = await previewSavingsForForecast(month, cardId, goalId);
      if (index !== request.current) return;
      if (!next) { setNotice("Le financement de cette carte reste à confirmer."); return; }
      setResult(next);
      const stamp = next.stamp;
      if (formerStamp && formerStamp !== stamp) setNotice("La carte ou la cagnotte a changé. L’essai a été recalculé.");
      try { sessionStorage.setItem(storageKey, JSON.stringify({ goal: goalId, stamp })); } catch {}
    } catch {
      if (index === request.current) setNotice("Impossible de recalculer l’essai. Réessaie dans un instant.");
    } finally {
      if (index === request.current) setBusy(false);
    }
  }, [month, cardId, storageKey]);

  useEffect(() => {
    if (focused !== cardId) return;
    try {
      const saved = JSON.parse(sessionStorage.getItem(storageKey) ?? "null");
      if (goals.some(goal => goal.id === saved?.goal)) {
        setOpen(true);
        void compare(saved.goal, saved.stamp);
      }
    } catch {}
  }, [focused, cardId, storageKey, goals, compare]);

  if (!goals.length) return null;
  const choices = goals.filter(goal => goal.label.toLocaleLowerCase("fr").includes(query.trim().toLocaleLowerCase("fr"))).slice(0, 8);
  return <div className={styles.funding} data-forecast-funding>
    {!open ? <button type="button" onClick={() => setOpen(true)}><PiggyBank size={14} aria-hidden /> Comparer avec une cagnotte</button> : <>
      <label>Choisir une cagnotte<input type="search" value={query} placeholder="Nom du projet" onChange={event => setQuery(event.target.value)} /></label>
      <div className={styles.choices}>{choices.map(goal => <button type="button" key={goal.id}
        aria-pressed={selection === goal.id} onClick={() => void compare(goal.id)}>{goal.label}</button>)}</div>
      {choices.length === 0 && <small>Aucune cagnotte correspondante.</small>}
      {busy && <small role="status">Calcul du financement…</small>}
      {notice && <small role="status">{notice}</small>}
      {result && <div className={styles.readouts} aria-live="polite">
        <div><span>À financer pour cet achat</span><strong>{savingsMoney(result.extra)}</strong>
          <small>{savingsMoney(result.fromSavings)} du livret · {savingsMoney(result.fromReservation)} déjà réservés dans le mois</small></div>
        <div><span>Part prévue sur le compte</span><strong>{savingsMoney(result.bankCents)}</strong>
          {result.fromSavings > 0 && <small>Disponibilité des fonds du livret à confirmer avant le débit.</small>}</div>
        <div><span>Restant dans {result.project.label}</span><strong>{savingsMoney(result.savingsLeft)} sur le livret</strong>
          <small>{savingsMoney(result.reservationLeft)} encore réservés ce mois après cet essai</small>
          <a href={forecastGoalHref(month, result.project.id, origin)}>Ouvrir la cagnotte <ArrowUpRight size={12} aria-hidden /></a></div>
      </div>}
      {result && result.fromSavings > 0 && <ForecastTransferTiming key={result.project.id} amount={result.fromSavings} />}
      <button type="button" onClick={() => {
        request.current++; setOpen(false); setResult(null); setSelection(undefined); setBusy(false); setNotice(""); setQuery("");
        try { sessionStorage.removeItem(storageKey); } catch {}
      }}>Fermer l’essai</button>
    </>}
  </div>;
}

function ForecastTransferTiming({ amount }: { amount: number }) {
  const [available, setAvailable] = useState("");
  const [debit, setDebit] = useState("");
  const message = !isForecastDate(available) || !isForecastDate(debit) ? null
    : available < debit ? savingsMoney(amount) + " arriveraient avant le débit si le transfert est crédité à la date saisie."
    : available > debit ? "Le transfert arriverait après le débit. La somme serait à couvrir autrement ce jour-là."
    : "Les deux mouvements tombent le même jour. Leur ordre reste à confirmer.";
  return <details>
    <summary>Comparer la date de versement du livret et le débit</summary>
    <div className={styles.choices}>
      <label>Disponible sur le compte le<input type="date" value={available} onChange={event => setAvailable(event.target.value)} /></label>
      <label>Débit envisagé le<input type="date" value={debit} onChange={event => setDebit(event.target.value)} /></label>
    </div>
    {message && <small role="status">{message}</small>}
  </details>;
}

export function ForecastReservationTrial({ project, month, origin, reservationId, available, destination }: {
  project: Pick<ForecastSavingsProject, "id" | "revision" | "gap">; month: string; origin: string;
  reservationId: string; available: number; destination: { first: string; last: string };
}) {
  const focused = useContext(ForecastPreviewDate);
  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState(destination.first);
  const [amount, setAmount] = useState((available / 100).toFixed(2).replace(".", ","));
  const [preview, setPreview] = useState<Awaited<ReturnType<typeof previewSavingsSchedule>>>();
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState<{ month: string; cents: number }>();
  const cents = parseSavingsCents(amount.trim());
  const storageKey = "forecast-reservation:" + month + ":" + reservationId;
  const [notice, setNotice] = useState("");
  const compare = useCallback(async (targetMonth: string, moved: number, previous?: string) => {
    if (moved <= 0 || moved > available || targetMonth < destination.first || targetMonth > destination.last) return;
    setBusy(true); setPreview(undefined); setReady(undefined); setNotice("");
    try {
      const next = await previewSavingsSchedule({ kind: "move", goalId: project.id, revision: project.revision,
        allocationId: reservationId, month: targetMonth, cents: moved });
      setPreview(next);
      if (next.ok) {
        if (previous && previous !== next.stamp) setNotice("La réservation ou les marges ont changé. La comparaison a été recalculée.");
        setReady({ month: targetMonth, cents: moved });
        try { sessionStorage.setItem(storageKey, JSON.stringify({ target: targetMonth, cents: moved, stamp: next.stamp })); } catch {}
      }
    } catch {
      setPreview({ ok: false, message: "La comparaison est temporairement indisponible." });
    } finally { setBusy(false); }
  }, [available, destination.first, destination.last, project.id, project.revision, reservationId, storageKey]);

  useEffect(() => {
    if (focused !== project.id) return;
    try {
      const saved = JSON.parse(sessionStorage.getItem(storageKey) ?? "null");
      if (typeof saved?.target !== "string" || !Number.isSafeInteger(saved.cents)) return;
      setOpen(true);
      setTarget(saved.target);
      setAmount((saved.cents / 100).toFixed(2).replace(".", ","));
      if (saved.cents <= available) void compare(saved.target, saved.cents, saved.stamp);
      else setNotice("La réservation disponible a changé. Vérifie le montant à reporter.");
    } catch {}
  }, [available, compare, focused, project.id, storageKey]);

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!busy && cents !== null) void compare(target, cents);
  }
  return <div className={styles.funding} data-forecast-reservation-trial>
    {!open ? <button type="button" onClick={() => setOpen(true)}>Tester un report de réservation</button> : <>
      <form onSubmit={submit}>
        <label>Nouveau mois<input type="month" min={destination.first} max={destination.last} value={target} disabled={busy}
          onChange={event => { setTarget(event.target.value); setPreview(undefined); setReady(undefined); }} required /></label>
        <label>Montant à déplacer (€)<input inputMode="decimal" value={amount} disabled={busy}
          onChange={event => { setAmount(event.target.value); setPreview(undefined); setReady(undefined); }} required /></label>
        <button type="submit" disabled={busy || cents === null || cents > available}>{busy ? "Calcul…" : "Comparer les deux mois"}</button>
      </form>
      {notice && <small role="status">{notice}</small>}
      {preview && (preview.ok ? <div className={styles.readouts} aria-live="polite">
        {preview.impact.map(row => <div key={row.month}><span>{monthLabel(row.month)}</span>
          <strong>{row.delta > 0 ? "+" : ""}{savingsMoney(row.delta)} sur la marge</strong>
          <small>{row.before === null || row.after === null ? "Marge totale à confirmer" : savingsMoney(row.before) + " → " + savingsMoney(row.after)}</small></div>)}
        <div><span>À l’échéance du projet</span><strong>{project.gap === null ? "À confirmer" : preview.gaps?.length ? savingsMoney(preview.gaps[0]!.cents) + " à financer" : "Financement prévu à temps"}</strong></div>
        {ready && <a href={forecastGoalHref(month, project.id, origin, reservationId) + "&nouveau-mois=" + ready.month + "&montant-centimes=" + ready.cents}>
          Reprendre dans Cagnottes <ArrowUpRight size={12} aria-hidden /></a>}
      </div> : <small role="alert">{preview.message}</small>)}
      <button type="button" onClick={() => setOpen(false)}>Réduire la comparaison</button>
    </>}
  </div>;
}
