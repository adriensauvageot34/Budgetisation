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
import styles from "./allocation.module.css";

const amountOrUnknown = (c: number | null) => c === null ? "À confirmer" : eur(c);

export function AllocationProposals({ facts, draft, pending, onChoose }: {
  facts: AllocationFacts; draft: AllocationDraft; pending: boolean; onChoose: (draft: AllocationDraft) => void;
}) {
  const proposals = allocationProposals(facts, draft);
  if (!proposals.length) return null;
  return <section className={styles.insight} aria-label="Propositions d’arbitrage">
    <h3>{proposals.length > 1 ? "Deux façons d’équilibrer le mois" : "Une façon d’ajuster le mois"}</h3>
    <div className={styles.insightGrid}>{proposals.map(proposal => {
      const { result } = proposal;
      return <button type="button" className={styles.proposal} key={proposal.strategy} disabled={pending}
        onClick={() => onChoose(proposal.next)}>
        <strong>{proposal.label}</strong>
        <small>{proposal.changes.slice(0, 3).map(change =>
          <span key={change.key}>{change.label} <b>{signed(change.delta)}</b></span>)}
          {proposal.changes.length > 3 && <span>+ {proposal.changes.length - 3} {proposal.changes.length === 4 ? "autre ajustement" : "autres ajustements"}</span>}
        </small>
        <b data-negative={result.free !== null && result.free < 0 || undefined}>
          {result.belowFloor.length || result.badProjects.length ? "Engagements à couvrir" : result.free !== null && result.free < 0
            ? eur(-result.free) + " à libérer" : amountOrUnknown(result.remainder) + " de reste"}
        </b>
        <span className={styles.proposalAction}>Essayer dans le brouillon →</span>
      </button>;
    })}</div>
  </section>;
}

export function AllocationContextCards({ month, facts, draft, saved, cash, pending, onUseBasis, onSelect }: {
  month: string; facts: AllocationFacts; draft: AllocationDraft; saved: SavedAllocation | null; cash?: AllocationCashReading;
  pending: boolean; onUseBasis: (basis: AllocationDraft["basis"]) => void;
  onSelect: (post: AllocationPost) => void;
}) {
  const flex = allocationFlexibility(facts, draft);
  const adjustable = flex.filter(row => row.room > 0);
  const drift = allocationDrift(facts, saved?.reference, saved?.basis ?? draft.basis);
  function envelopeLink(key: string, label: string) {
    const post = allocationPosts.find(post => post === key);
    return post ? <button className={styles.scenarioAction} type="button" onClick={() => onSelect(post)}>{label}</button> : label;
  }
  return <>
    {drift.length > 0 && <details className={styles.insightDetails} name="allocation-reading" data-attention>
      <summary>Quelque chose a changé <span>{drift.length} {drift.length === 1 ? "écart" : "écarts"} depuis la validation</span></summary>
      <ul className={styles.insightRail} tabIndex={0} aria-label="Écarts depuis la validation">{drift.map(row => <li key={row.key}>
        <span>{envelopeLink(row.key, row.label)}{row.detail && <small>{row.detail}</small>}</span><b>{row.delta === 0 ? "—" : signed(row.delta)}</b>
      </li>)}</ul>
    </details>}
    <section className={styles.scenarios} aria-label="Test avec des ressources plus basses">
      <h3>Et si les ressources sont plus basses ?</h3>
      <dl className={styles.insightGrid}>
        {(["central", "prudent"] as const).map(basis => {
          const result = allocationBalance(facts, { ...draft, basis });
          return <div key={basis} data-active={draft.basis === basis || undefined}>
            <dt>{basis === "central" ? "Centrale" : "Prudente"}</dt>
            <dd data-negative={result.remainder !== null && result.remainder < 0 || undefined}>{amountOrUnknown(result.remainder)}</dd>
            <dd>{draft.basis === basis ? <small>Hypothèse utilisée</small> : facts[basis] !== null &&
              <button type="button" className={styles.scenarioAction} disabled={pending} onClick={() => onUseBasis(basis)}>
                Utiliser l’hypothèse {basis === "central" ? "centrale" : "prudente"} <span aria-hidden>→</span>
              </button>}</dd>
          </div>;
        })}
      </dl>
      <small className={styles.note}>Reste en fin de mois avec les mêmes enveloppes.</small>
    </section>
    <details className={styles.insightDetails} name="allocation-reading">
      <summary>Ce qui peut encore bouger <span>{adjustable.length} {adjustable.length === 1 ? "montant ajustable" : "montants ajustables"}</span></summary>
      {adjustable.length > 0 && <ul className={styles.insightList}>{adjustable.slice(0, 3).map(row => <li key={row.key}>
        <span>{envelopeLink(row.key, row.label)}<small>{row.engaged > 0 ? eur(row.engaged) + " engagés · " : ""}plancher {eur(row.floor)}</small></span>
        <b>{eur(row.room)} ajustables</b>
      </li>)}</ul>}
      {flex.length > 0 && <details className={styles.insightDetails}>
        <summary>Toutes les limites</summary>
        <ul className={styles.insightRail} tabIndex={0} aria-label="Limites des enveloppes">{flex.map(row => <li key={row.key}>
          <span>{row.label}<small>{row.locked ? "Verrouillé · " : ""}plancher {eur(row.floor)}</small></span><b>{eur(row.room)}</b>
        </li>)}</ul>
      </details>}
    </details>
    {cash && <details className={styles.insightDetails} name="allocation-reading">
      <summary>Point bas {cash.payday ? "avant la prochaine paie" : "du compte"}
        <span>{cash.point ? amountOrUnknown(cash.point.cents) : "À confirmer"}</span>
      </summary>
      {cash.point ? <p>{plannedDayLabel(cash.point.date)}{cash.payday && <> · Paie attendue le {plannedDayLabel(cash.payday)}</>}.
        {cash.estimatedDates && <> Certaines dates de débit sont estimées.</>}</p>
        : <p>{cash.missing.length ? cash.missing.join(" · ") : "Solde bancaire ou dates de débit à confirmer."}</p>}
      <Link href={composerCalendarHref(month)}>Ouvrir le calendrier →</Link>
    </details>}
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
  return <>
    <section className={styles.insight} aria-label="Cible réaliste">
      <h3>Cible réaliste</h3>
      {history.length ? <>
        <div className={styles.insightPeriods}>{history.map(sample => <div key={sample.month}>
          <small>{monthLabel(sample.month)}</small><b>{eur(sample.cents)}</b>
        </div>)}</div>
        <small className={styles.note}>Cible de {eur(row.cents)} · {fit} mois sur {history.length} dans l’enveloppe</small>
      </> : <small className={styles.note}>Historique comparable à compléter pour cette enveloppe.</small>}
    </section>
    {weeks && <section className={styles.insight} aria-label="Rythme de dépenses">
      <h3>Rythme de dépenses</h3>
      {weeks.over > 0 ? <p className={styles.warning}>{eur(weeks.over)} engagés au-delà de l’objectif.</p> : <>
        <small className={styles.note}>{eur(weeks.remaining)} encore disponibles après {eur(fact.engaged)} d’engagements connus.</small>
        {weeks.remaining > 0 && <div className={styles.insightPeriods}>{weeks.weeks.map(week => <div key={week.start}>
          <small>{week.start === week.end ? plannedDayLabel(week.start)
            : Number(week.start.slice(-2)) + "–" + Number(week.end.slice(-2))}</small><b>{eur(week.cents)}</b>
        </div>)}</div>}
        {weeks.remaining > 0 && <small className={styles.note}>Répartition d’après les jours restants{facts.partial && " · données partielles"}.</small>}
      </>}
    </section>}
  </>;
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
  return <details className={styles.insightDetails}>
    <summary>Comparer deux dates <span>{eur(additional)} à financer</span></summary>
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
  </details>;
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
