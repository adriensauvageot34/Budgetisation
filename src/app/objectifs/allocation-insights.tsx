"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { allocationBalance, allocationPosts, projectAllocation, type AllocationDraft, type AllocationFacts, type AllocationPost,
  type AllocationProject, type SavedAllocation } from "@/domain/phase2/month-allocation";
import { allocationDrift, allocationFlexibility, allocationHistoryFit, allocationMonthComparison, allocationProposals, allocationWeeklyPace,
  allocationWithoutProject, projectMonthCost, type AllocationCashReading, type AllocationInsights,
  type AllocationMonthComparison } from "@/domain/phase2/month-allocation-insights";
import { isForecastDate, nextForecastMonth } from "@/domain/phase2/forecast-trial";
import { composerCalendarHref, forecastWindowMonths } from "@/app/mois-a-venir/month-entry";
import { monthLabel, plannedDayLabel } from "@/app/mois-a-venir/composer/display";
import { previewFollowingAllocation } from "./actions";
import { eur, signed } from "./allocation-gauges";
import { BriefSection, type BriefFocus } from "./allocation-brief";
import styles from "./allocation.module.css";

const amountOrUnknown = (c: number | null) => c === null ? "À confirmer" : eur(c);
const shortMonth = new Intl.DateTimeFormat("fr-FR", { month: "short", year: "2-digit", timeZone: "UTC" });

export function AllocationContextCards({ month, facts, draft, saved, cash, pending, focus, onFocus, onChoose, onUseBasis, onSelect }: {
  month: string; facts: AllocationFacts; draft: AllocationDraft; saved: SavedAllocation | null; cash?: AllocationCashReading;
  pending: boolean; focus: BriefFocus | null; onFocus: (id: BriefFocus) => void;
  onChoose: (draft: AllocationDraft) => void; onUseBasis: (basis: AllocationDraft["basis"]) => void;
  onSelect: (post: AllocationPost) => void;
}) {
  const balance = allocationBalance(facts, draft);
  const proposals = allocationProposals(facts, draft);
  const flex = allocationFlexibility(facts, draft);
  const adjustable = flex.filter(row => row.room > 0);
  const firstRoom = adjustable[0];
  const drift = allocationDrift(facts, saved?.reference, saved?.basis ?? draft.basis);
  const comparisons = (["central", "prudent"] as const).map(basis => ({
    basis, result: allocationBalance(facts, { ...draft, basis }).remainder,
  }));
  const summary = balance.free === null ? "Ressources à confirmer" : balance.free < 0
    ? eur(-balance.free) + " à libérer" : balance.belowFloor.length || balance.badProjects.length ? "Engagements à couvrir" : "Budget équilibré";
  function envelopeLink(key: string, label: string, amount?: number) {
    const post = allocationPosts.find(post => post === key);
    const body = <>{label}{amount !== undefined && <b>{eur(amount)}</b>}</>;
    return post ? <button className={styles.briefLink} type="button" onClick={() => onSelect(post)}>{body}</button> : <span>{body}</span>;
  }
  return <>
    <BriefSection id="offers" title="Équilibrer le mois" summary={<b data-negative={balance.free !== null && balance.free < 0 || undefined}>{summary}</b>}
      focus={focus} onFocus={onFocus} priority={140}>
      {proposals.length ? <div className={styles.offerRows} data-brief-level="2">
        {proposals.map(({ strategy, label, changes, result, next }) => {
          const outcome = result.belowFloor.length || result.badProjects.length ? "Engagements à couvrir"
            : result.free !== null && result.free < 0 ? eur(-result.free) + " encore à libérer" : amountOrUnknown(result.remainder) + " de reste";
          return <button type="button" key={strategy} className={styles.offerRow} onClick={() => onChoose(next)} disabled={pending}
            aria-label={label + " · " + outcome + " · essayer dans le brouillon"}>
            <strong>{label}</strong><b>{outcome} <span aria-hidden>↗</span></b>
            <small data-brief-level="3">{changes.slice(0, 3).map(row => row.label + " " + signed(row.delta)).join(" · ")}
              {changes.length > 3 && " · +" + (changes.length - 3) + (changes.length === 4 ? " autre" : " autres")}</small>
          </button>;
        })}
      </div> : <small className={styles.note} data-brief-level="2">
        {balance.free === null ? "Complète les revenus dans les Prévisions." : balance.free >= 0
          ? "Tu peux encore déplacer les montants depuis les jauges." : "Les protections laissent trop peu de marge pour équilibrer."}
      </small>}
    </BriefSection>
    <BriefSection id="resources" title="Si les revenus baissent" focus={focus} onFocus={onFocus} priority={108}>
      <div className={styles.resourcesStrip} role="group" aria-label="Reste comparé avec les mêmes enveloppes">
        {comparisons.map(({ basis, result }) => <button key={basis} type="button" aria-pressed={draft.basis === basis}
          aria-label={(basis === "central" ? "Centrale" : "Prudente") + " · " + amountOrUnknown(result)
            + (draft.basis === basis ? " · hypothèse utilisée" : " · utiliser et rééquilibrer")}
          disabled={pending || facts[basis] === null} onClick={() => draft.basis !== basis && onUseBasis(basis)}>
          <span>{basis === "central" ? "Centrale" : "Prudente"}</span>
          <b data-negative={result !== null && result < 0 || undefined}>{amountOrUnknown(result)}</b>
        </button>)}
      </div>
      <small className={styles.note} data-brief-level="3">Ce qui resterait avec les mêmes enveloppes.</small>
    </BriefSection>
    <BriefSection id="room" title="Ce que tu peux réduire" focus={focus} onFocus={onFocus} priority={96}
      summary={firstRoom ? <><span data-brief-level="2">{adjustable.length} {adjustable.length === 1 ? "enveloppe ajustable" : "enveloppes ajustables"}</span>
        <span data-brief-compact>{firstRoom.label} <b>{eur(firstRoom.room)}</b></span></> : "Enveloppes protégées ou au plancher"}>
      {firstRoom && <ul className={styles.roomRows} data-brief-level="2">{adjustable.slice(0, 3).map(row => <li key={row.key}>
        {envelopeLink(row.key, row.label, row.room)}
        <i aria-hidden style={{ width: (100 * row.room / firstRoom.room) + "%" }} />
      </li>)}</ul>}
      {focus === "room" && <ul className={styles.insightRail} tabIndex={0} aria-label="Limites des enveloppes">{flex.map(row => <li key={row.key}>
        {envelopeLink(row.key, row.label, row.room)}
        <small>{row.locked ? "Verrouillé · " : ""}plancher {eur(row.floor)}</small>
      </li>)}</ul>}
    </BriefSection>
    {cash && <BriefSection id="cash" title={cash.payday ? "Avant la prochaine paie" : "Point bas du compte"}
      focus={focus} onFocus={onFocus} priority={69}
      summary={cash.point ? <><b>{amountOrUnknown(cash.point.cents)}</b> · {plannedDayLabel(cash.point.date)}</> : "Solde à confirmer"}>
      <div className={styles.cashLine} data-brief-level="2">
        <small>{cash.point ? (cash.payday ? "Paie attendue le " + plannedDayLabel(cash.payday) : cash.estimatedDates ? "Dates de débit estimées" : "Solde bancaire projeté")
          : cash.missing[0] ?? "Solde bancaire ou dates de débit à confirmer"}</small>
        <Link href={composerCalendarHref(month)}>Calendrier ↗</Link>
      </div>
      {!cash.point && cash.missing.length > 1 && <small className={styles.note} data-brief-level="3">{cash.missing.slice(1).join(" · ")}</small>}
    </BriefSection>}
    {drift.length > 0 && <BriefSection id="drift" title="Depuis la dernière validation" focus={focus} onFocus={onFocus}
      summary={drift[0]!.label + " · " + (drift[0]!.delta === 0 ? "à vérifier" : signed(drift[0]!.delta))}>
      <ul className={styles.insightRail} tabIndex={0} aria-label="Écarts depuis la validation" data-brief-level="2">{drift.map(row => <li key={row.key}>
        <span>{envelopeLink(row.key, row.label)}{row.detail && <small>{row.detail}</small>}</span><b>{row.delta === 0 ? "—" : signed(row.delta)}</b>
      </li>)}</ul>
    </BriefSection>}
  </>;
}

export function AllocationEnvelopeInsights({ month, selected, facts, draft, insights }: {
  month: string; selected: AllocationPost; facts: AllocationFacts; draft: AllocationDraft; insights?: AllocationInsights;
}) {
  if (!insights) return null;
  const row = draft.envelopes[selected], fact = facts.posts[selected];
  const history = insights.history[selected] ?? [];
  const fit = allocationHistoryFit(history, row.cents);
  const weeks = allocationWeeklyPace(month, insights.today, row.cents, fact.engaged);
  return <div className={styles.envelopeEvidence} data-has-weeks={weeks !== null || undefined}>
    <section className={styles.insight} aria-label="Cible réaliste">
      <h3>Cible réaliste</h3>
      {history.length ? <>
        <div className={styles.insightPeriods}>{history.map(sample => <div key={sample.month}>
          <small><span className={styles.periodLong}>{monthLabel(sample.month)}</span>
            <span className={styles.periodShort} aria-hidden>{shortMonth.format(new Date(sample.month + "-01T12:00:00Z"))}</span></small><b>{eur(sample.cents)}</b>
        </div>)}</div>
        <small className={styles.note}>{fit} mois sur {history.length} dans l’enveloppe</small>
      </> : <small className={styles.note}>Historique comparable à compléter pour cette enveloppe.</small>}
    </section>
    {weeks && <section className={styles.insight} aria-label="Rythme de dépenses">
      <h3>Rythme de dépenses</h3>
      {weeks.over > 0 ? <p className={styles.warning}>{eur(weeks.over)} engagés au-delà de l’objectif.</p> : <>
        <small className={styles.note}><b>{eur(weeks.remaining)}</b> encore disponibles</small>
        {weeks.remaining > 0 && <div className={styles.insightPeriods}>{weeks.weeks.map(week => <div key={week.start}>
          <small>{week.start === week.end ? plannedDayLabel(week.start)
            : Number(week.start.slice(-2)) + "–" + Number(week.end.slice(-2))}</small><b>{eur(week.cents)}</b>
        </div>)}</div>}
        {weeks.remaining > 0 && <small className={styles.note} data-brief-level="2">
          Après {eur(fact.engaged)} d’engagements connus{facts.partial && " · données partielles"}.</small>}
      </>}
    </section>}
  </div>;
}

export function AllocationProjectComparison({ month, today, facts, draft, project, cash }: {
  month: string; today: string; facts: AllocationFacts; draft: AllocationDraft; project: AllocationProject;
  cash?: AllocationCashReading["dated"];
}) {
  const next = nextForecastMonth(month);
  const [following, setFollowing] = useState<{ basis: AllocationDraft["basis"]; data: AllocationMonthComparison | null }>();
  const [pending, start] = useTransition();
  const validNext = forecastWindowMonths.includes(next);
  const current = allocationMonthComparison(facts, allocationWithoutProject(draft, project), month, cash);
  const { additional } = projectAllocation(facts, project);
  const comparison = following?.basis === draft.basis ? following : undefined;
  const currentDate = month === today.slice(0, 7) && isForecastDate(today) ? today : month + "-01";
  const [first, setFirst] = useState(currentDate);
  const [second, setSecond] = useState(next + "-01");
  return <section className={styles.projectComparison} aria-label="Comparer deux dates">
    <div className={styles.insightGrid}>
      <label>{monthLabel(month)}<input type="date" min={currentDate} max={monthEnd(month)} value={first}
        onChange={event => setFirst(event.currentTarget.value)} /></label>
      {validNext && <label>{monthLabel(next)}<input type="date" min={next + "-01"} max={monthEnd(next)} value={second}
        onChange={event => setSecond(event.currentTarget.value)} /></label>}
    </div>
    <div className={styles.insightGrid}>
      {isForecastDate(first) && first >= currentDate && first.startsWith(month + "-") && <ProjectMonthResult option={current} additional={additional} date={first} />}
      {validNext && isForecastDate(second) && second.startsWith(next + "-") && (comparison?.data
        ? <ProjectMonthResult option={comparison.data} additional={additional} date={second} />
        : <button className={styles.secondary} disabled={pending} type="button" onClick={() => start(async () => {
          const basis = draft.basis;
          try { setFollowing({ basis, data: await previewFollowingAllocation(month, basis) }); }
          catch { setFollowing({ basis, data: null }); }
        })}>{pending ? "Calcul…" : comparison ? "Réessayer pour le mois suivant" : "Calculer le mois suivant"}</button>)}
    </div>
    {comparison && !comparison.data && <small role="status">Le budget du mois suivant est à confirmer.</small>}
    {!validNext && <small>Les prévisions du mois suivant sont à établir.</small>}
    <small className={styles.note}>Impact sur la fin du mois choisi. Les montants déjà rattachés restent sur leur mois.</small>
  </section>;
}

function monthEnd(month: string) {
  return new Date(Date.parse(nextForecastMonth(month) + "-01T00:00:00Z") - 1).toISOString().slice(0, 10);
}

function ProjectMonthResult({ option, additional, date }: { option: AllocationMonthComparison; additional: number; date: string }) {
  const { remainder, gap, bankAfter } = projectMonthCost(option, additional, date);
  return <div>
    <small>Reste de fin de mois{option.partial ? " · partiel" : ""}</small>
    <strong data-negative={remainder !== null && remainder < 0 || undefined}>{amountOrUnknown(remainder)}</strong>
    {gap !== null && gap > 0 && <small>{eur(gap)} à libérer</small>}
    <small>Solde le {plannedDayLabel(date)} · {amountOrUnknown(bankAfter)}</small>
  </div>;
}
