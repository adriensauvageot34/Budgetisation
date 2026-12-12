"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { CalendarDays, Check, Clock3, ExternalLink, MapPin, Receipt, RotateCw } from "lucide-react";
import type { AgendaAction, AgendaPreferences } from "@/domain/phase2/outing-agenda";
import styles from "./agenda.module.css";

type Card = { id: string; title: string; month: string; date: string | null; place: string | null; sharedPlaceLink?: string;
  planned: number; paid: number; remaining: number; editable: boolean;
  agenda: { calendar: string; status: "pending" | "synced"; start: string; end: string; date: string; cancelled: boolean; eventUrl?: string } | null };
type Calendar = { key: string; label: string; writable: boolean; primary: boolean };
type Slot = { date: string; time: string };
type Margin = { month: string; before: number | null; after: number | null; effect: number | null };
type Model = { card: Card | null; today: string; timeZone: string; margin: number | null; calendars: Calendar[]; configured: boolean;
  connected: boolean; preferences: AgendaPreferences; note?: string; pending?: { id: string; title: string }[] };
type Reading = { margins: Margin[]; confirmation: string };
type Intent = "reporter" | "annuler";
const money = (value: number | null) => value === null ? "À confirmer" : new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR" }).format(value / 100);
const monthFormat = new Intl.DateTimeFormat("fr-FR", { month: "long", year: "numeric", timeZone: "UTC" });
const dayFormat = new Intl.DateTimeFormat("fr-FR", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
const dateLabel = (day: string) => dayFormat.format(new Date(day + "T12:00Z"));
const hourLabel = (time: string) => time.replace(":", " h ");
const intentOptions = [["evening", "Soirée"], ["lunch", "Déjeuner"], ["weekend", "Week-end"]] as const;
const shift = (day: string, days: number) => new Date(Date.parse(day + "T12:00Z") + days * 86_400_000).toISOString().slice(0, 10);

async function agendaRequest<T>(query = "", action?: AgendaAction, signal?: AbortSignal): Promise<T> {
  const response = await fetch("/api/agenda" + query, { signal, cache: "no-store", ...(action ? {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(action),
  } : {}) });
  if (response.status === 404) throw new Error("Google Agenda est indisponible sur ce serveur.");
  const data = await response.json().catch(() => null);
  if (!response.ok || data === null) throw new Error(data?.message ?? "L’agenda est indisponible.");
  return data;
}

export function AgendaWorkspace({ cardId, consentFailed, intent }: { cardId?: string; consentFailed?: boolean; intent?: Intent }) {
  const [model, setModel] = useState<Model>();
  const [message, setMessage] = useState(consentFailed ? "L’autorisation Google est à reprendre." : "");
  const query = cardId ? "?carte=" + cardId : "";
  useEffect(() => {
    const request = new AbortController();
    agendaRequest<Model>(query, undefined, request.signal).then(setModel).catch(error => {
      if (!request.signal.aborted) setMessage(error.message);
    });
    return () => request.abort();
  }, [query]);
  return <main className={styles.page}>
    <header className={styles.title}><span className={styles.icon}><CalendarDays size={26} /></span><div><h1>{model?.card?.title ?? "Google Agenda"}</h1>
      {model?.card && <p>Rendez-vous · Google Agenda</p>}</div></header>
    {!model && <p role="status">{message || "Chargement de l’agenda…"}</p>}
    {model && <Workspace key={cardId ?? "settings"} initial={model} query={query} initialMessage={message} intent={intent} />}
  </main>;
}

function Workspace({ initial, query, initialMessage, intent }: { initial: Model; query: string; initialMessage: string; intent?: Intent }) {
  const [model, setModel] = useState(initial);
  const [preferences, setPreferences] = useState(initial.preferences);
  const [destination, setDestination] = useState(initial.card?.agenda?.calendar ?? initial.calendars.find(row => row.writable && row.primary)?.key
    ?? initial.calendars.find(row => row.writable)?.key ?? "");
  const firstDay = initial.card?.date && initial.card.date > initial.today ? initial.card.date : initial.today;
  const [from, setFrom] = useState(firstDay), [to, setTo] = useState(shift(firstDay, 7));
  const [place, setPlace] = useState(initial.card?.place ?? "");
  const [slots, setSlots] = useState<Slot[] | null>(null);
  const [day, setDay] = useState<string | null>(null);
  const [manual, setManual] = useState(false);
  const [choice, setChoice] = useState<Slot | null>(null);
  const [reading, setReading] = useState<Reading>();
  const [cancel, setCancel] = useState(false);
  const [message, setMessage] = useState(initialMessage);
  const [waiting, setWaiting] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [editing, setEditing] = useState(!initial.card?.agenda || intent === "reporter");
  const confirmationId = useRef<string | null>(null);
  const impactPanel = useRef<HTMLElement | null>(null);
  const dayStrip = useRef<HTMLDivElement | null>(null);
  const [dayThumb, setDayThumb] = useState<{ left: number; width: number }>();
  const [consulted, setConsulted] = useState<string[]>([]);
  const [unavailableCalendars, setUnavailableCalendars] = useState<string[]>([]);
  const [alternatePlace, setAlternatePlace] = useState("");
  const [allSlots, setAllSlots] = useState(false);
  const initialCancellation = useRef(intent === "annuler");
  useEffect(() => {
    if (!initialCancellation.current || !initial.card?.agenda || !initial.card.editable) return;
    initialCancellation.current = false;
    setCancel(true);
    setWaiting(true);
    agendaRequest<Reading>("", { action: "preview-cancel", card: initial.card.id })
      .then(setReading, error => { setMessage(error.message); setCancel(false); })
      .finally(() => setWaiting(false));
  }, [initial.card]);
  useEffect(() => {
    if (reading && impactPanel.current) impactPanel.current.scrollIntoView({ block: "nearest" });
  }, [reading]);
  useEffect(() => {
    const strip = dayStrip.current;
    if (!strip) return;
    const position = () => {
      const selected = strip.querySelector<HTMLButtonElement>('[aria-pressed="true"]');
      if (selected) setDayThumb({ left: selected.offsetLeft, width: selected.offsetWidth });
    };
    position();
    const size = new ResizeObserver(position);
    size.observe(strip);
    return () => size.disconnect();
  }, [day, slots, manual]);
  const card = model.card;
  const days = [...new Set(slots?.map(slot => slot.date) ?? [])];
  const visibleSlots = slots?.filter(slot => !day || slot.date === day) ?? [];
  const chosenMargin = choice && reading?.margins.find(row => row.month === choice.date.slice(0, 7));
  const reset = () => { setChoice(null); setReading(undefined); confirmationId.current = null; setCancel(false); setConfirmed(false); };
  const clearSearch = () => { reset(); setSlots(null); setDay(null); setConsulted([]); };
  async function run(work: () => Promise<void>) {
    setWaiting(true); setMessage("");
    try { await work(); } catch (error) { setMessage(error instanceof Error ? error.message : "L’agenda est indisponible."); }
    finally { setWaiting(false); }
  }
  const refresh = (calendars = false) => agendaRequest<Model>(query + (calendars ? (query ? "&" : "?") + "calendriers=actualiser" : ""));
  const hasWritableDestination = model.calendars.some(row => row.writable && row.key === destination);
  const selectedBusy = [...new Set([...(destination ? [destination] : []), ...preferences.busy.filter(key => model.calendars.some(row => row.key === key))])].slice(0, 10);
  const booking = (slot: Slot) => ({ card: card!.id, ...slot, duration: preferences.duration, calendar: destination, place: place.trim() || undefined });
  const choose = (slot: Slot) => {
    reset(); setChoice(slot);
    void run(async () => setReading(await agendaRequest<Reading>("", { action: "preview", ...booking(slot) })));
  };
  const showCancel = () => {
    reset(); setCancel(true);
    void run(async () => {
      try { setReading(await agendaRequest<Reading>("", { action: "preview-cancel", card: card!.id })); }
      catch (error) { setCancel(false); throw error; }
    });
  };
  const acceptCard = (saved: Card, margins?: Margin[]) => {
    setModel(current => ({ ...current, card: saved, margin: margins?.find(row => row.month === saved.month)?.after ?? current.margin }));
    clearSearch(); setManual(false); setEditing(false); setConfirmed(saved.agenda?.status === "synced");
  };
  const save = () => {
    if (!reading || !card || !cancel && !choice) return;
    const command = confirmationId.current ??= crypto.randomUUID();
    const action: AgendaAction = cancel ? { action: "cancel", card: card.id, command, confirmation: reading.confirmation }
      : { action: "save", ...booking(choice!), command, confirmation: reading.confirmation };
    void run(async () => {
      const result = await agendaRequest<{ card: Card; margins?: Margin[] }>("", action);
      acceptCard(result.card, result.margins);
    });
  };
  const search = () => {
    clearSearch(); setManual(false);
    setAllSlots(false);
    void run(async () => {
      const result = await agendaRequest<{ slots: Slot[]; calendars?: { key: string; label: string }[]; unavailableCalendars?: string[] }>("", { action: "slots", card: card!.id, from, to,
        intent: preferences.intent, duration: preferences.duration, weekendDay: preferences.weekendDay, calendars: selectedBusy, destination });
      setSlots(result.slots);
      setConsulted((result.calendars ?? model.calendars.filter(row => selectedBusy.includes(row.key))).map(row => row.label));
      setUnavailableCalendars(result.unavailableCalendars ?? []);
    });
  };
  const shareSlots = async (options: Slot[]) => {
    const proposals = options.slice(0, 2).map(slot => dateLabel(slot.date) + " · " + hourLabel(slot.time));
    const places = [...new Set([place.trim(), alternatePlace.trim()].filter(Boolean))];
    const text = ["Quel créneau te convient ?", ...proposals, ...places.map(name => "Lieu proposé · " + name)].join("\n");
    try {
      if (navigator.share) await navigator.share({ title: "Propositions de rendez-vous", text });
      else if (navigator.clipboard) { await navigator.clipboard.writeText(text); setMessage("Propositions copiées."); }
      else setMessage(text);
    } catch (error) {
      if (!(error instanceof DOMException && error.name === "AbortError")) setMessage(text);
    }
  };
  const consentHref = "/api/agenda/connect" + query;
  const meetingTime = card?.agenda && new Intl.DateTimeFormat("fr-FR", { hour: "numeric", minute: "2-digit", timeZone: model.timeZone })
    .formatRange(new Date(card.agenda.start), new Date(card.agenda.end));
  return <>
    {card && <div className={styles.summary}>
      <div><small>Coût prévu</small><strong>{money(card.planned)}</strong></div>
      <div><small>{chosenMargin ? "Marge au créneau choisi" : "Marge prévue"} · {monthFormat.format(new Date((chosenMargin?.month ?? card.month) + "-01T12:00Z"))}</small><strong>{money(chosenMargin ? chosenMargin.after : model.margin)}</strong></div>
      {card.paid > 0 && <div><small>Déjà payé · conservé à sa date réelle</small><strong>{money(card.paid)}</strong></div>}
    </div>}
    {message && <p className={styles.notice} role="status">{message}</p>}
    {card?.agenda && <section className={`${styles.panel} ${confirmed ? styles.confirmed : ""}`} aria-label="Rendez-vous lié" aria-live="polite">
      <div className={styles.row}><span className={styles.bookingLink} data-pending={card.agenda.status === "pending"} aria-hidden="true">
        <Receipt size={17} /><span className={styles.bookingState}>{card.agenda.status === "pending" ? <Clock3 size={15} /> : <Check size={15} />}</span><CalendarDays size={17} />
      </span><div>
        <h2>{card.agenda.cancelled ? "Sortie annulée" : "Rendez-vous actuel"}</h2>
        {!card.agenda.cancelled && <p>{dateLabel(card.agenda.date)} · {meetingTime}</p>}
        {card.agenda.status === "pending" && <strong className={styles.notice}>Agenda à synchroniser</strong>}
      </div></div>
      <div className={styles.actions}>
        {card.agenda.status === "pending" && <button className="button-primary" type="button" disabled={waiting || !model.connected} onClick={() => void run(async () => {
          const result = await agendaRequest<{ card: Card }>("", { action: "retry", card: card.id });
          acceptCard(result.card);
          if (result.card.agenda?.status === "pending") setMessage("La synchronisation reste en attente. Vérifie l’accès au calendrier puis réessaie.");
        })}><RotateCw size={16}/> Réessayer</button>}
        {card.agenda.eventUrl && <a className="button-ghost" href={card.agenda.eventUrl} target="_blank" rel="noreferrer">Ouvrir dans Google Agenda <ExternalLink size={16} /></a>}
        {card.editable && !editing && <button className="button-ghost" type="button" onClick={() => { reset(); setEditing(true); }}>Reporter</button>}
        {card.editable && !cancel && <button className={styles.cancel} type="button" disabled={waiting} onClick={showCancel}>Annuler la sortie</button>}
      </div>
    </section>}
    {card?.sharedPlaceLink && <a className={styles.place} href={card.sharedPlaceLink} target="_blank" rel="noreferrer"><MapPin size={16}/> Voir le lieu partagé</a>}
    {card && !card.editable && !card.agenda && <p className={styles.notice}>Cette carte ne peut pas être planifiée depuis Google Agenda.</p>}
    {!model.connected && <section className={styles.panel}>
      <h2>Connexion Google Agenda</h2>
      {model.configured ? <><p>Choisis ton compte Google. Tu pourras ensuite sélectionner les calendriers à consulter et celui où enregistrer le rendez-vous.</p>
        <a className="button-primary" href={consentHref}>Connecter Google Agenda</a></> : <p>La connexion Google Agenda reste à configurer pour ce site.</p>}
    </section>}
    <fieldset className={styles.form} disabled={waiting} aria-busy={waiting}>
      {model.connected && (!card || card.editable && editing && !cancel) && <>
        {!card || !slots && !manual && !reading ? <div className={styles.panel}>
          <h2>{card ? "Trouver un créneau" : "Mes préférences"}</h2>
          <div className={styles.choices} aria-label="Type de créneau">{intentOptions.map(([value, name]) =>
            <button type="button" key={value} aria-pressed={preferences.intent === value} onClick={() => { setPreferences({ ...preferences, intent: value }); clearSearch(); }}>{name}</button>)}</div>
          <div className={styles.fields}>
            <label>Durée<select value={preferences.duration} onChange={event => { setPreferences({ ...preferences, duration: Number(event.target.value) }); clearSearch(); }}>
              {Array.from({ length: 23 }, (_, i) => 30 + i * 15).map(value => <option key={value} value={value}>{value} min</option>)}
            </select></label>
            {preferences.intent === "weekend" && <label>Jour préféré<select value={preferences.weekendDay} onChange={event => {
              setPreferences({ ...preferences, weekendDay: event.target.value as AgendaPreferences["weekendDay"] }); clearSearch();
            }}><option value="any">Samedi ou dimanche</option><option value="saturday">Samedi</option><option value="sunday">Dimanche</option></select></label>}
            {card && <><label>Du<input type="date" min={model.today} required value={from} onChange={event => { setFrom(event.target.value); clearSearch(); }} /></label>
              <label>Au<input type="date" min={from} required value={to} onChange={event => { setTo(event.target.value); clearSearch(); }} /></label></>}
          </div>
          {card && <div className={styles.fields}>
            <label>Enregistrer dans<select disabled={!!card.agenda} value={destination} onChange={event => { setDestination(event.target.value); clearSearch(); }}>
              <option value="">Choisir un calendrier</option>{model.calendars.filter(row => row.writable).map(row => <option value={row.key} key={row.key}>{row.label}</option>)}
            </select></label>
            <label>Lieu<input maxLength={120} value={place} placeholder="Nom ou adresse" onChange={event => { setPlace(event.target.value); reset(); }} /></label>
          </div>}
          <fieldset className={styles.calendars}><legend>Disponibilités à consulter</legend>{model.calendars.map(row => <label key={row.key}>
            <input type="checkbox" checked={selectedBusy.includes(row.key)} disabled={row.key === destination} onChange={event => {
              setPreferences({ ...preferences, busy: event.target.checked ? [...selectedBusy, row.key].slice(0, 10) : selectedBusy.filter(key => key !== row.key) }); clearSearch();
            }} />{row.label}</label>)}
            {!model.calendars.length && <p>Aucun calendrier accessible. Ajoute les calendriers partagés dans Google Agenda puis actualise la liste.</p>}
          </fieldset>
          <div className={styles.actions}>
            {card && <button type="button" className="button-primary" disabled={!hasWritableDestination || !from || !to} onClick={search}>Chercher des créneaux</button>}
            {card && <button type="button" className="button-ghost" disabled={!hasWritableDestination} onClick={() => { reset(); setManual(true); }}>Choisir une date manuellement</button>}
            <button type="button" className="button-ghost" onClick={() => void run(async () => {
              await agendaRequest("", { action: "preferences", preferences }); setMessage("Préférences enregistrées pour ton compte.");
            })}>Garder ces préférences</button>
          </div>
        </div> : null}
        {slots && !manual && <section className={styles.panel} aria-live="polite"><h2>Créneaux selon les calendriers consultés</h2>
          {!!consulted.length && <div><p>Calendriers consultés</p><ul className={styles.consulted}>{consulted.map((name, i) => <li key={i}>{name}</li>)}</ul></div>}
          {unavailableCalendars.length > 0 ? <p>Disponibilités à vérifier · {unavailableCalendars.join(", ")}</p>
            : consulted.length < 2 && <p>Les disponibilités de l’autre personne restent à vérifier.</p>}
          {days.length > 1 && <div ref={dayStrip} className={styles.days} role="group" aria-label="Filtrer les créneaux par jour">
            {dayThumb && <span className={styles.dayThumb} aria-hidden="true" style={{ left: dayThumb.left, width: dayThumb.width }} />}
            <button type="button" aria-pressed={day === null} onClick={() => setDay(null)}>Tous les jours</button>
            {days.map(date => <button type="button" key={date} aria-pressed={day === date}
              onClick={event => {
                if (choice?.date !== date) reset();
                setDay(date);
                event.currentTarget.scrollIntoView({ block: "nearest", inline: "center",
                  behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
              }}>{dateLabel(date)}</button>)}
          </div>}
          {visibleSlots.length ? <div className={`${styles.slots} ${styles.slotArrival}`} key={day ?? "all"}>{(allSlots ? visibleSlots : visibleSlots.slice(0, 2)).map(slot => <button type="button" key={slot.date + slot.time}
            aria-pressed={choice?.date === slot.date && choice.time === slot.time} onClick={() => choose(slot)}>
            <Clock3 size={17} /><span>{dateLabel(slot.date)}</span><strong>{hourLabel(slot.time)}</strong></button>)}</div>
            : <p>Aucun créneau sur cette plage. Essaie une durée plus courte ou d’autres dates.</p>}
          {!reading && <div className={styles.actions}>
            {!!visibleSlots.length && <label>Autre lieu à proposer<input value={alternatePlace} onChange={event => setAlternatePlace(event.target.value)} maxLength={120} /></label>}
            {visibleSlots.length > 2 && <button type="button" className="button-ghost" onClick={() => setAllSlots(value => !value)}>
              {allSlots ? "Voir deux propositions" : "Voir les autres créneaux"}</button>}
            {!!visibleSlots.length && <button type="button" className="button-ghost" onClick={() => void shareSlots(visibleSlots)}>
              Partager les propositions</button>}
            <button type="button" className="button-ghost" onClick={clearSearch}>Ajuster la recherche</button>
            <button type="button" className="button-ghost" onClick={() => { reset(); setManual(true); }}>Choisir une date manuellement</button>
          </div>}
        </section>}
        {manual && !reading && <form className={styles.panel} onSubmit={event => {
          event.preventDefault(); const fields = new FormData(event.currentTarget);
          choose({ date: String(fields.get("date")), time: String(fields.get("time")) });
        }}><h2>Date choisie manuellement</h2><p>Les disponibilités de ce créneau restent à vérifier.</p><div className={styles.fields}>
          <label>Date<input type="date" min={model.today} name="date" defaultValue={from} required /></label>
          <label>Heure<input type="time" step={900} name="time" defaultValue="19:30" required /></label>
        </div><div className={styles.actions}><button className="button-primary" type="submit">Voir l’impact</button>
          <button type="button" className="button-ghost" onClick={() => setManual(false)}>Revenir à la recherche</button></div></form>}
      </>}
      {reading && <section ref={impactPanel} className={`${styles.panel} ${styles.impact}`} aria-live="polite">
        <h2>{cancel ? "Impact de l’annulation" : card!.agenda ? "Avant de reporter" : "Créneau à confirmer"}</h2>
        <div className={styles.dates}>
          {card!.agenda && <div><small>Rendez-vous actuel</small><strong>{dateLabel(card!.agenda.date)} · {meetingTime}</strong></div>}
          {!cancel && choice && <div><small>Créneau proposé</small><strong>{dateLabel(choice.date)} · {hourLabel(choice.time)}</strong></div>}
        </div>
        <p>{cancel ? "Le reste à payer est libéré." : `Coût prévu ${money(card!.planned)} · ${preferences.duration} min`}
          {card!.paid > 0 && ` · Déjà payé ${money(card!.paid)}, à sa date réelle.`}</p>
        {!cancel && choice && reading.margins.length > 1 && card!.month !== choice.date.slice(0, 7) && (
          <div className={styles.moveRoute} data-backward={choice.date.slice(0, 7) < card!.month}>
            <span className={styles.moveTrack} aria-hidden="true" />
            <span className={styles.moveToken}>{card!.title} · {money(card!.remaining)}</span>
          </div>
        )}
        {cancel && card!.paid > 0 && <p className={styles.retained}>Acompte conservé · {money(card!.paid)}</p>}
        <div className={styles.marginComparison}>{reading.margins.map(row => <div className={styles.margin} key={row.month}>
          <b>{monthFormat.format(new Date(row.month + "-01T12:00Z"))}</b>
          <span>{money(row.before)} → <strong>{money(row.after)}</strong></span>
          {row.effect !== null && <small>{row.effect > 0 ? "+" : ""}{money(row.effect)} de variation de marge</small>}
        </div>)}</div>
        <div className={styles.actions}><button type="button" className="button-primary" onClick={save}>
          {cancel ? "Confirmer l’annulation" : card!.agenda ? "Confirmer le report" : "Enregistrer dans Budgetisation et dans l’agenda"}</button>
          <button type="button" className="button-ghost" onClick={reset}>Revenir</button></div>
      </section>}
      {waiting && <div role="status" className={styles.waiting}>Calcul ou synchronisation en cours…</div>}
      {model.connected && <div className={styles.actions}>
        <button className="button-ghost" type="button" onClick={() => void run(async () => {
          const updated = await refresh(true); setModel(updated); if (updated.note) setMessage(updated.note);
        })}>Actualiser les calendriers</button>
        {!card && <a className="button-ghost" href={consentHref}>Renouveler l’accès Google</a>}
        {!card && <button className={styles.cancel} type="button" onClick={() => {
          if (!window.confirm("Déconnecter Google Agenda pour ton compte ?")) return;
          void run(async () => { await agendaRequest("", { action: "disconnect" }); setModel(await refresh()); });
        }}>Déconnecter Google Agenda</button>}
      </div>}
    </fieldset>
    {!card && model.pending?.length ? <section className={styles.panel}><h2>Agenda à synchroniser</h2>
      {model.pending.map(row => <Link className="button-ghost" href={`/agenda?carte=${row.id}`} key={row.id}>{row.title}</Link>)}</section> : null}
    <footer className={styles.actions}>{card ? <><Link href={`/mois-a-venir/composer?month=${card.month}&view=edition&carte=${card.id}`} className="button-ghost">Voir la carte Budgetisation</Link>
      <Link href="/agenda" className="button-ghost">Réglages Google Agenda</Link></>
      : <Link href="/mois-a-venir/composer?view=kanban" className="button-ghost">Voir les cartes</Link>}</footer>
  </>;
}
