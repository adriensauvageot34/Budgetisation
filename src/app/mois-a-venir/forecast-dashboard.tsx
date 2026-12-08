"use client";

import { createContext, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { ArrowDownRight, ArrowRight, ArrowUpRight, CalendarArrowUp, ChevronDown, CircleMinus, CirclePlus, Clock3 } from "lucide-react";
import type { ForecastEvidence } from "@/server/phase2/forecast-budget-presentation";
import type { ForecastBudgetStep } from "@/domain/phase2/forecast-trial";
import type { MonthGoalReading } from "@/domain/phase2/month-goal-tracking";
import { ClayIcon, type ClayIconName } from "@/components/layout/clay-icon";
import { DensityAtom, useAdaptiveColumn } from "@/components/layout/content-density";
import { useLayoutMotion } from "@/components/layout/use-layout-motion";
import { usePlannedExpenseInteractions } from "./planned-expense-interactions";
import { ForecastOpenRow, ForecastTrials, ForecastDates, ForecastPreviewDate, useForecastTrialResult, type ForecastTrialAction } from "./forecast-decision";
import { ForecastInitialDetailView } from "./forecast-detail-views";
import { ForecastConnectionData, type ForecastDatedEntry } from "./forecast-connections";
import type { ForecastSavingsProject } from "@/server/phase2/forecast-savings";
import type { ForecastFocus } from "./forecast-links";
import { MonthGoalBadge } from "./month-goal-display";
import { MonthGoalGroups, type MonthGoalGroup } from "@/components/layout/month-goal-comparison";
import styles from "./forecast-dashboard.module.css";

export type ForecastRow = {
  id: string;
  aliases?: readonly string[];
  label: string;
  value?: string;
  note?: string;
  dateLabel?: string;
  anchor?: string;
  date?: string | null;
  evidence?: ForecastEvidence;
  evidenceTotal?: string | null;
  budget?: ForecastBudgetStep;
  budgetMode?: "future" | "current" | "legacy";
  engaged?: ForecastEvidence | null;
  readout?: ReactNode;
  goal?: MonthGoalReading;
  goalAction?: boolean;
  goalGroup?: MonthGoalGroup;
  illustration?: ClayIconName;
  choice?: { group: keyof typeof choiceGroups; action: string; state?: "estimated" | "protected" | "unknown" | "available" };
  detail?: ReactNode;
};

export type ForecastModule = {
  id: string;
  title: string;
  anchor?: string;
  variant?: "plan" | "attention" | "timeline";
  icon: ClayIconName;
  value?: string;
  readingMode?: ForecastRow["budgetMode"];
  note?: string;
  rows: readonly ForecastRow[];
  outlook?: ReactNode;
  calendar?: { month: string; cutoff: string; dates: readonly (string | null)[] };
};

const motionType = "forecast-layout";
export const ForecastLayoutMotion = createContext<(update: () => void) => void>(update => update());
const desktop = "(min-width: 900px) and (min-height: 570px)";
function forecastRowDestination(columns: readonly (readonly ForecastModule[])[], id: string) {
  for (const column of columns) for (const module of column) {
    const row = module.rows.find(row => row.detail && (row.id === id || row.aliases?.includes(id)));
    if (row) return { module: module.id, row: row.id, view: id === row.id ? undefined : id };
  }
}
const choiceGroups = {
  reduce: { title: "Réduire une estimation", hint: "Libère de la marge", icon: CircleMinus },
  move: { title: "Reporter une dépense", hint: "Vers une autre date", icon: CalendarArrowUp },
  add: { title: "Ajouter au budget", hint: "Prend de la marge", icon: CirclePlus },
} as const;

export function ForecastDashboard({ columns, header, plannedRow, trialAction, initialFocus, trialScope, datedEntries = [], fundingGoals = [] }: {
  columns: readonly [readonly ForecastModule[], readonly ForecastModule[]];
  header?: ReactNode;
  plannedRow?: string;
  trialAction?: ForecastTrialAction;
  initialFocus?: ForecastFocus;
  trialScope?: string;
  datedEntries?: readonly ForecastDatedEntry[];
  fundingGoals?: readonly Pick<ForecastSavingsProject, "id" | "label">[];
}) {
  const [selection, setSelection] = useState<{ module: string; row: string; item?: string; view?: string } | undefined>(() => {
    const destination = initialFocus && forecastRowDestination(columns, initialFocus.row);
    return destination ? { ...destination, item: initialFocus?.item } : undefined;
  });
  const [contextDate, setContextDate] = useState<{ date: string | null; proposed?: string }>();
  const [goalGroup, setGoalGroup] = useState<MonthGoalGroup>(() =>
    columns[1].find(module => module.id === selection?.module)?.rows.find(row => row.id === selection?.row)?.goalGroup ?? "main");
  const { revision, changeLayout } = useLayoutMotion(motionType);
  const left = useAdaptiveColumn(revision, "[data-forecast-detail]", motionType, desktop, "pages");
  const right = useAdaptiveColumn(revision, "[data-forecast-detail]", motionType, desktop, "pages");
  const detailFocus = useRef<HTMLElement>(null);
  const returnTo = useRef<HTMLElement>(null);
  const detailId = useId();
  const pendingExpense = usePlannedExpenseInteractions()?.pending;

  useEffect(() => {
    if (!pendingExpense || !plannedRow) return;
    const destination = forecastRowDestination(columns, plannedRow);
    if (!destination || selection?.module === destination.module && selection.row === destination.row && selection.view === destination.view) return;
    const frame = requestAnimationFrame(() => {
      returnTo.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      changeLayout(() => setSelection(destination));
    });
    return () => cancelAnimationFrame(frame);
  }, [pendingExpense, plannedRow, columns, selection, changeLayout]);

  useLayoutEffect(() => {
    if (selection) {
      const detail = detailFocus.current;
      (detail?.querySelector<HTMLInputElement>("[data-forecast-extra-input]") ?? detail)?.focus({ preventScroll: true });
    } else if (returnTo.current) {
      returnTo.current.focus({ preventScroll: true });
      returnTo.current = null;
    }
  }, [selection]);

  function close() {
    changeLayout(() => setSelection(undefined));
  }

  function toggle(module: string, row: ForecastRow, trigger: HTMLButtonElement) {
    returnTo.current = trigger;
    changeLayout(() => setSelection(current => current?.module === module && current.row === row.id
      ? undefined : { module, row: row.id }));
  }

  function renderDetail(row: ForecastRow, triggerId: string) {
    return <section className={styles.detail} id={detailId} aria-labelledby={triggerId}
      tabIndex={-1} ref={detailFocus} data-budget-reveal>
      <div className={styles.detailBody} data-forecast-detail role="region" aria-label="Contenu du poste">
        <p className={styles.detailContinuation}>La suite se lit vers la droite →</p>
        <div className={styles.detailContent}>
          {!row.choice && row.illustration && row.note && <p className={styles.note}>{row.note}</p>}
          {row.budget && <ForecastBudgetTrialNote step={row.budget} />}
          <ForecastInitialDetailView.Provider value={selection?.view} key={selection?.view}>
            <ForecastPreviewDate.Provider value={selection?.item} key={selection?.item}>{row.detail}</ForecastPreviewDate.Provider>
          </ForecastInitialDetailView.Provider>
        </div>
      </div>
    </section>;
  }

  function openRow(id: string, item?: string) {
    const destination = forecastRowDestination(columns, id);
    if (!destination) return;
    returnTo.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    changeLayout(() => setSelection({ ...destination, item }));
  }

  const selectedRowDate = columns.flat().find(module => module.id === selection?.module)?.rows.find(row => row.id === selection?.row)?.date;

  function renderRow(module: ForecastModule, row: ForecastRow, rowIndex: number) {
    const triggerId = detailId + "-" + module.id + "-row-" + rowIndex;
    const open = selection?.module === module.id && selection.row === row.id;
    const StatusIcon = module.id === "verification" && row.detail ? Clock3
      : module.id === "changes" && row.value?.startsWith("+") ? ArrowUpRight
      : module.id === "changes" && (row.value?.startsWith("-") || row.value?.startsWith("−")) ? ArrowDownRight : undefined;
    const trigger = row.readout ? <>{row.readout}{row.detail && <ChevronDown aria-hidden size={14} />}</>
      : row.budget ? <ForecastBudgetEntry row={row} step={row.budget} open={open} /> : row.choice ? <>
      <span className={styles.choiceLabel}>
        {row.illustration && <ClayIcon className={styles.rowArt} name={row.illustration} size={32} />}
        <span>{row.label}</span>
      </span>
      <span className={styles.choiceMeasure}>
        {row.value && <strong>{row.value}</strong>}{row.note && <span>{row.note}</span>}
      </span>
      {row.detail && <span className={styles.choiceAction}>{open ? "Fermer" : row.choice.action}<ArrowRight size={13} aria-hidden /></span>}
    </> : <>
      {row.dateLabel && <time className={styles.deadlineDate} dateTime={row.date ?? undefined}>{row.dateLabel}</time>}
      {row.illustration && <ClayIcon className={styles.rowArt} name={row.illustration} size={32} />}
      {StatusIcon && <span className={styles.statusIcon} aria-hidden="true"><StatusIcon size={17} /></span>}
      <span>{row.label}{row.note && <small>{row.note}</small>}{!open && row.evidence && <ForecastStatuses evidence={row.evidence} compact displayedTotal={row.evidenceTotal} />}</span>
      {row.value && <strong>{row.value}</strong>}
      {row.detail && <ChevronDown aria-hidden size={14} />}
    </>;
    const triggerClass = row.readout ? styles.row + " " + styles.readoutRow
      : row.budget ? styles.budgetRow : row.choice ? styles.choiceTile : styles.row;
    const preview = !open && module.variant === "timeline" && !!row.dateLabel && module.rows.some(item => item.id === "all-dates");
    return <DensityAtom key={row.id} name={row.id} minimum={preview ? 0 : 1}
      priority={open ? 220 : preview ? 40 - rowIndex : 112 - Math.min(rowIndex, 28) * 3} className={styles.atom} motionClassName={styles.atomBody}>
      <div className={styles.line} id={row.anchor} data-choice-state={row.choice?.state} data-budget-step={row.budget?.id}
        data-row-open={open || undefined} data-row-icon={StatusIcon || row.illustration ? "" : undefined}>
        {row.detail ? <button type="button" id={triggerId} className={triggerClass} aria-expanded={open} aria-controls={open ? detailId : undefined}
          onClick={event => toggle(module.id, row, event.currentTarget)}>{trigger}</button> : <div className={triggerClass}>{trigger}</div>}
        {open && renderDetail(row, triggerId)}
      </div>
    </DensityAtom>;
  }

  return <ForecastLayoutMotion.Provider value={changeLayout}><ForecastOpenRow.Provider value={openRow}><ForecastTrials action={trialAction} scope={trialScope} resumeId={initialFocus?.item}><ForecastDates.Provider value={setContextDate}><ForecastConnectionData.Provider value={{ entries: datedEntries, goals: fundingGoals }}><div className={styles.dashboard} data-forecast-workspace data-month-story onKeyDown={event => {
    if (event.key === "Escape" && !event.defaultPrevented && selection) {
      event.preventDefault();
      close();
    }
  }}>
    {header}
    <div className={styles.grid} data-modulation={columns[1].some(module => module.id === "modulation") || undefined}
      data-focus-side={selection && (columns[0].some(module => module.id === selection.module) ? "left" : "right")}>
      {columns.map((modules, index) => <div key={index} ref={index === 0 ? left : right} className={styles.column} data-forecast-column data-budget-reading={index === 0 || undefined}>
        {modules.map(module => {
          const active = selection?.module === module.id;
          const grouped = module.rows.some(row => row.goalGroup === "main") && module.rows.some(row => row.goalGroup === "additional");
          const visibleGroup = (active && module.rows.find(row => row.id === selection?.row)?.goalGroup) || goalGroup;
          return <section key={module.id} className={styles.module} data-forecast-variant={module.variant} style={{ "--forecast-transition": "forecast-" + module.id } as CSSProperties} data-forecast-module={module.id} data-adaptive-region
            id={module.anchor} data-adaptive-active={active || undefined} aria-labelledby={detailId + "-" + module.id}>
            <div className={styles.flow} data-adaptive-flow>
              <DensityAtom key="heading" name="heading" minimum={1} priority={75} className={styles.atom} motionClassName={styles.atomBody}>
                <div className={module.id === "funding" ? styles.readingHeading : styles.moduleHeading}>
                  <h2 className={styles.title} id={detailId + "-" + module.id}>
                    <ClayIcon name={module.icon} size={32} />
                    {module.title}
                  </h2>
                  {module.value && <strong className={styles.total}>{module.value}</strong>}
                  {module.id === "funding" && <>
                    <span>{module.readingMode === "current" ? "Estimation du mois" : "Au budget"}</span>
                    <span>{module.readingMode === "current" ? "Déjà engagé" : module.readingMode === "future" ? "Reste moyen et fourchette" : "Reste après ce poste"}</span>
                  </>}
                </div>
                {module.note && <p className={styles.note}>{module.note}</p>}
              </DensityAtom>
              {grouped && <DensityAtom name="goal-groups" minimum={1} priority={115} className={styles.atom} motionClassName={styles.atomBody}>
                <MonthGoalGroups selected={visibleGroup} onSelect={group => {
                  if (group === visibleGroup) return;
                  changeLayout(() => {
                    if (active) {
                      returnTo.current = null;
                      setSelection(undefined);
                    }
                    setGoalGroup(group);
                  });
                }} />
              </DensityAtom>}
              {module.calendar && <DensityAtom key="timeline" name="timeline" minimum={0} priority={115} className={styles.atom} motionClassName={styles.atomBody}>
                <ForecastTimeline calendar={module.calendar} selectedDate={contextDate?.date ?? selectedRowDate} proposedDate={contextDate?.proposed} />
              </DensityAtom>}
              {module.rows.map((row, rowIndex) => !row.choice && (!grouped || row.goalGroup === visibleGroup) && renderRow(module, row, rowIndex))}
              {module.outlook && <DensityAtom key="outlook" name="outlook" minimum={1} priority={120} className={styles.atom} motionClassName={styles.atomBody}>
                {module.outlook}
              </DensityAtom>}
            </div>
            {(Object.keys(choiceGroups) as (keyof typeof choiceGroups)[]).map(key => {
              const rows = module.rows.filter(row => row.choice?.group === key);
              if (!rows.length) return null;
              const { title, hint, icon: Icon } = choiceGroups[key];
              const headingId = detailId + "-choice-" + key;
              return <section key={key} className={styles.choiceGroup} data-adaptive-flow data-choice-group={key} aria-labelledby={headingId}>
                <h3 id={headingId} className={styles.choiceHeading}><span><Icon size={15} aria-hidden />{title}</span><small>{hint}</small></h3>
                {rows.map(row => renderRow(module, row, module.rows.indexOf(row)))}
              </section>;
            })}
          </section>;
        })}
      </div>)}
    </div>
  </div></ForecastConnectionData.Provider></ForecastDates.Provider></ForecastTrials></ForecastOpenRow.Provider></ForecastLayoutMotion.Provider>;
}

function ForecastBudgetEntry({ row, step, open }: { row: ForecastRow; step: ForecastBudgetStep; open: boolean }) {
  const trial = useForecastTrialResult();
  const projected = trial?.budgetAfter?.find(item => item.id === step.id) ?? step;
  const source = step.id === "resources";
  const trialGoal = row.goal && trial?.goals?.[row.goal.key];
  const goal = trialGoal && trialGoal.target === row.goal?.target ? trialGoal : row.goal;
  const engagement = row.engaged && Object.values(row.engaged).some(value => Number(value) > 0) ? row.engaged : null;
  return <>
    <span className={styles.budgetPost}>
      {row.illustration && <ClayIcon className={styles.rowArt} name={row.illustration} size={32} />}
      <span>
        <span className={styles.budgetLabel}>{row.label}{row.detail && <ChevronDown size={12} aria-hidden />}</span>
        {row.note && <small>{row.note}</small>}
        {!open && goal && (goal.target !== null ? <MonthGoalBadge goal={goal} showProjected={!goal.actual && projected.amount !== goal.projected} />
          : row.goalAction && <small className={styles.setBudgetGoal}>Fixer un objectif</small>)}
        {!open && row.budgetMode !== "current" && row.evidence && projected.amount === step.amount &&
          <ForecastStatuses evidence={row.evidence} compact labelsOnly />}
      </span>
    </span>
    <span className={styles.budgetCost}>
      <strong>{projected.amount === null ? "À confirmer" : budgetMoney.format(source ? Number(projected.amount) : -Number(projected.amount) || 0)}</strong>
      {row.budgetMode === "current" && Number(row.evidence?.estimated) > 0 && projected.amount === step.amount &&
        <ForecastStatuses evidence={{ estimated: row.evidence?.estimated }} compact />}
    </span>
    {row.budgetMode === "current" ? <span className={styles.budgetCommitment}>
      {source ? <small>Ressources du mois</small> : engagement ? <ForecastStatuses evidence={engagement} compact showBank /> : <small>Aucun engagé</small>}
    </span> : <span className={styles.budgetLeft} data-shortfall={Number(projected.remaining) < 0 || undefined}>
      {source && row.budgetMode !== "future" ? <span>Départ</span> : <>
        <span className="sr-only">Reste après ce poste </span>
        <strong>{projected.remaining === null ? (row.budgetMode === "future" ? "À confirmer" : "—") : statusMoney.format(Number(projected.remaining))}</strong>
        {row.budgetMode === "future" && projected.remainingRange && projected.remainingRange[0] !== projected.remainingRange[1] &&
          <small>{statusMoney.format(Number(projected.remainingRange[0]))} à {statusMoney.format(Number(projected.remainingRange[1]))}</small>}
        {projected.remaining === null && row.budgetMode !== "future" && <span className="sr-only">À confirmer</span>}
      </>}
    </span>}
  </>;
}

function ForecastBudgetTrialNote({ step }: { step: ForecastBudgetStep }) {
  const trial = useForecastTrialResult();
  const projected = trial?.budgetAfter?.find(item => item.id === step.id);
  return projected && projected.amount !== step.amount
    ? <p className={styles.note}>Détail du poste avant l’essai</p> : null;
}

function ForecastTimeline({ calendar, selectedDate, proposedDate }: { calendar: NonNullable<ForecastModule["calendar"]>; selectedDate?: string | null; proposedDate?: string }) {
  const month = calendar.month;
  const [year, monthNumber] = month.split("-").map(Number);
  const days = new Date(Date.UTC(year!, monthNumber!, 0)).getUTCDate();
  const events = new Map<number, number>();
  for (const date of calendar.dates) {
    if (!date?.startsWith(month + "-")) continue;
    const day = Number(date.slice(8, 10));
    events.set(day, (events.get(day) ?? 0) + 1);
  }
  const cutoff = calendar.cutoff.startsWith(month + "-") ? Number(calendar.cutoff.slice(8, 10)) : null;
  const ticks = [1, 8, 15, 22, days];
  const position = (day: number) => (day - 1) / (days - 1) * 100 + "%";
  const dates = [...events].sort(([left], [right]) => left - right);
  const selectedDay = selectedDate?.startsWith(month + "-") ? Number(selectedDate.slice(8)) : undefined;
  const proposedDay = proposedDate?.startsWith(month + "-") ? Number(proposedDate.slice(8)) : undefined;
  if (!dates.length && !selectedDay && !proposedDay) return null;
  return <figure className={styles.timeline} aria-label="Jours des échéances">
    <figcaption>{events.size} {events.size === 1 ? "jour avec une échéance" : "jours avec échéance"}{cutoff && <span>Point au {cutoff}</span>}</figcaption>
    <div className={styles.timelineScale} aria-hidden="true">
      <div className={styles.timelineAxis} />
      {cutoff && <i className={styles.timelineCutoff} style={{ left: position(cutoff) }} />}
      {dates.map(([day, count]) => <i key={day} className={styles.timelineEvent} data-selected={selectedDate?.startsWith(month) && Number(selectedDate.slice(8, 10)) === day || undefined}
        title={day + " · " + count + (count === 1 ? " échéance" : " échéances")} style={{ left: position(day), "--size": (8 + Math.min(6, (count - 1) * 2)) + "px" } as CSSProperties} />)}
      {selectedDay && <i className={styles.timelineMarker} data-role="current" style={{ left: position(selectedDay) }} />}
      {proposedDay && <i className={styles.timelineMarker} data-role="proposal" style={{ left: position(proposedDay) }} />}
      {ticks.map(day => <span key={day} style={{ left: position(day) }}>{day}</span>)}
    </div>
  </figure>;
}

export function ForecastFacts({ rows }: { rows: readonly (readonly [string, ReactNode])[] }) {
  return <dl className={styles.facts}>{rows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>;
}

export function ForecastLines({ rows }: { rows: readonly { id: string; label: string; value: string; note?: string }[] }) {
  return <ul className={styles.detailLines}>{rows.map(row => <li key={row.id}>
    <span>{row.label}{row.note && <small>{row.note}</small>}</span><strong>{row.value}</strong>
  </li>)}</ul>;
}

const forecastStatusLabels = {
  bank: ["Confirmé en banque", "Banque"],
  paid: ["Déjà observé", "Observé"],
  laterPaid: ["Débité après le 15", "Débité après le 15"],
  planned: ["Sur des cartes prévues", "Prévu"],
  pending: ["À vérifier · réservé", "Réservé"],
  due: ["Charges à payer", "À payer"],
  estimated: ["Encore estimé", "Estimé"],
} as const;
const statusMoney = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR", minimumFractionDigits: 0, maximumFractionDigits: 2 });
const budgetMoney = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR", minimumFractionDigits: 0, maximumFractionDigits: 2, signDisplay: "exceptZero" });

export function ForecastStatuses({ evidence, compact = false, showZero = false, displayedTotal, labelsOnly = false, showBank = false }: {
  evidence: ForecastEvidence; compact?: boolean; showZero?: boolean; displayedTotal?: string | null; labelsOnly?: boolean; showBank?: boolean;
}) {
  const shown = (Object.keys(forecastStatusLabels) as (keyof ForecastEvidence)[]).filter(key => {
    const amount = evidence[key];
    return (key !== "bank" || showBank) && amount != null && (showZero || Number(amount) !== 0);
  });
  if (!shown.length) return null;
  return <span className={styles.statusSet} data-status-compact={compact || undefined}>
    {shown.map(key => <span key={key} data-forecast-status={key}>
      <span title={forecastStatusLabels[key][0]}>{forecastStatusLabels[key][compact ? 1 : 0]}</span>
      {!labelsOnly && !(compact && shown.length === 1 && displayedTotal != null && Number(evidence[key]) === Number(displayedTotal))
        && <b>{statusMoney.format(Number(evidence[key]))}</b>}
    </span>)}
  </span>;
}
