"use client";

import { createContext, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { ArrowDownRight, ArrowUpRight, ChevronDown, Clock3 } from "lucide-react";
import type { ForecastEvidence } from "@/server/phase2/forecast-budget-presentation";
import { ClayIcon, type ClayIconName } from "@/components/layout/clay-icon";
import { DensityAtom, useAdaptiveColumn } from "@/components/layout/content-density";
import { useLayoutMotion } from "@/components/layout/use-layout-motion";
import { usePlannedExpenseInteractions } from "./planned-expense-interactions";
import styles from "./forecast-dashboard.module.css";

export type ForecastRow = {
  id: string;
  label: string;
  value?: string;
  note?: string;
  dateLabel?: string;
  anchor?: string;
  date?: string | null;
  shortLabel?: string;
  scope?: string;
  evidence?: ForecastEvidence;
  illustration?: ClayIconName;
  step?: { from: number; to: number; zero: number; continues: boolean; previous?: number; partial: boolean; tone: string; balance: string };
  detail?: ReactNode;
};

export type ForecastModule = {
  id: string;
  title: string;
  anchor?: string;
  variant?: "journey" | "attention" | "timeline";
  icon: "expenses" | "events" | "overview" | "categories" | "groceries";
  value?: string;
  note?: string;
  rows: readonly ForecastRow[];
  outlook?: ReactNode;
  calendar?: { month: string; cutoff: string; dates: readonly (string | null)[] };
};

const motionType = "forecast-layout";
export const ForecastLayoutMotion = createContext<(update: () => void) => void>(update => update());
const desktop = "(min-width: 900px) and (min-height: 570px)";

export function ForecastDashboard({ columns, header, plannedRow }: {
  columns: readonly [readonly ForecastModule[], readonly ForecastModule[]];
  header?: ReactNode;
  plannedRow?: string;
}) {
  const [selection, setSelection] = useState<{ module: string; row: string }>();
  const { revision, changeLayout } = useLayoutMotion(motionType);
  const left = useAdaptiveColumn(revision, "[data-forecast-detail]", motionType, desktop);
  const right = useAdaptiveColumn(revision, "[data-forecast-detail]", motionType, desktop);
  const detailFocus = useRef<HTMLElement>(null);
  const returnTo = useRef<HTMLElement>(null);
  const detailId = useId();
  const pendingExpense = usePlannedExpenseInteractions()?.pending;

  useEffect(() => {
    if (!pendingExpense || !plannedRow) return;
    const frame = requestAnimationFrame(() => {
      if (selection?.module === "projects" && selection.row === plannedRow) return;
      returnTo.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      changeLayout(() => setSelection({ module: "projects", row: plannedRow }));
    });
    return () => cancelAnimationFrame(frame);
  }, [pendingExpense, plannedRow, selection, changeLayout]);

  useLayoutEffect(() => {
    if (selection) detailFocus.current?.focus({ preventScroll: true });
    else if (returnTo.current) {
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
      <div className={styles.detailBody} data-forecast-detail>
        {row.illustration && row.note && <p className={styles.note}>{row.note}</p>}
        {row.step && row.step.tone !== "income" && row.step.tone !== "margin" && <p className={styles.runningBalance}>
          {row.step.partial ? "Dépenses et réservations cumulées" : "Reste après ce poste"} <strong>{row.step.balance}</strong>
        </p>}
        {row.detail}
      </div>
    </section>;
  }

  return <ForecastLayoutMotion.Provider value={changeLayout}><div className={styles.dashboard} data-forecast-workspace data-month-story onKeyDown={event => {
    if (event.key === "Escape" && !event.defaultPrevented && selection) {
      event.preventDefault();
      close();
    }
  }}>
    {header && <div className={styles.header}>{header}</div>}
    <div className={styles.grid} data-focus-side={selection && (columns[0].some(module => module.id === selection.module) ? "left" : "right")}>
      {columns.map((modules, index) => <div key={index} ref={index === 0 ? left : right} className={styles.column} data-forecast-column>
        {modules.map(module => {
          const active = selection?.module === module.id;
          const current = active ? module.rows.find(row => row.id === selection.row) : undefined;
          return <section key={module.id} className={styles.module} data-forecast-variant={module.variant} style={{ "--forecast-transition": "forecast-" + module.id } as CSSProperties} data-forecast-module={module.id} data-adaptive-region
            id={module.anchor} data-adaptive-active={active || undefined} aria-labelledby={detailId + "-" + module.id}>
            <div className={styles.flow} data-adaptive-flow>
              <DensityAtom key="heading" name="heading" minimum={1} priority={75} className={styles.atom} motionClassName={styles.atomBody}>
                <div className={styles.moduleHeading}>
                  <h2 className={styles.title} id={detailId + "-" + module.id}>
                    <ClayIcon name={module.icon} size={32} />
                    {module.title}
                  </h2>
                  {module.value && <strong className={styles.total}>{module.value}</strong>}
                </div>
                {module.note && <p className={styles.note}>{module.note}</p>}
              </DensityAtom>
              {module.calendar && <DensityAtom key="timeline" name="timeline" minimum={1} priority={125} className={styles.atom} motionClassName={styles.atomBody}>
                <ForecastTimeline calendar={module.calendar} selectedDate={current?.date} />
              </DensityAtom>}
              {module.variant === "journey" ? (
                <DensityAtom key="chart" name="chart" minimum={1} priority={115} className={styles.atom} motionClassName={styles.atomBody}>
                  <div className={styles.waterfall} data-waterfall data-stage-selected={current?.id} style={{
                    "--zero-offset": 1 - (module.rows.find(row => row.step)?.step?.zero ?? 0) / 100,
                    "--columns": module.rows.map(row => row === current ? "minmax(0, 5fr)" : "minmax(0, 1fr)").join(" "),
                  } as CSSProperties}>
                    <span className={styles.zeroLabel} aria-hidden="true">0 €</span>
                    {module.rows.map(row => {
                      const open = current === row;
                      const triggerId = detailId + "-stage-" + row.id;
                      const contents = <>
                        <span className={styles.plot} aria-hidden="true">
                          {row.step && <>
                            <i style={{ bottom: Math.min(row.step.from, row.step.to) + "%",
                              height: Math.abs(row.step.to - row.step.from) + "%" }} />
                            {row.step.previous !== undefined && <em data-incoming style={{ bottom: row.step.previous + "%" }} />}
                            {row.step.continues && <em style={{ bottom: row.step.to + "%" }} />}
                          </>}
                        </span>
                        <span className={styles.stageCaption}>
                          {row.illustration && <ClayIcon className={styles.stageIcon} name={row.illustration} size={56} />}
                          <span className={styles.stageName}>{open ? row.label : row.shortLabel ?? row.label}</span>
                          <strong>{row.value}</strong>
                          {row.scope && <small className={styles.stageScope}>{row.scope}</small>}
                          {!open && row.evidence && <ForecastStatuses evidence={row.evidence} compact />}
                          {row.detail && <ChevronDown size={15} aria-hidden />}
                        </span>
                      </>;
                      return <article key={row.id} id={row.anchor} className={styles.stage} data-stage={row.id} data-stage-open={open || undefined}
                        style={{ "--forecast-transition": "forecast-stage-" + row.id } as CSSProperties}>
                        {row.detail ? <button type="button" id={triggerId} className={styles.stageControl}
                          aria-expanded={open} aria-controls={open ? detailId : undefined} aria-label={[row.label, row.value, row.scope].filter(Boolean).join(" ")}
                          onClick={event => toggle(module.id, row, event.currentTarget)}>{contents}</button>
                          : <div className={styles.stageControl}>{contents}</div>}
                        {open && renderDetail(row, triggerId)}
                      </article>;
                    })}
                  </div>
                </DensityAtom>
              ) : module.rows.map((row, rowIndex) => {
                const triggerId = detailId + "-" + module.id + "-row-" + rowIndex;
                const open = current === row;
                const StatusIcon = module.id === "verification" && row.detail ? Clock3
                  : module.id === "changes" && row.value?.startsWith("+") ? ArrowUpRight
                  : module.id === "changes" && (row.value?.startsWith("-") || row.value?.startsWith("−")) ? ArrowDownRight : undefined;
                const trigger = <>
                  {row.dateLabel && <time className={styles.deadlineDate} dateTime={row.date ?? undefined}>{row.dateLabel}</time>}
                  {StatusIcon && <span className={styles.statusIcon} aria-hidden="true"><StatusIcon size={17} /></span>}
                  <span>{row.label}{row.note && <small>{row.note}</small>}{row.evidence && <ForecastStatuses evidence={row.evidence} compact />}</span>
                  {row.value && <strong>{row.value}</strong>}
                  {row.detail && <ChevronDown aria-hidden size={14} />}
                </>;
                return <DensityAtom key={row.id} name={row.id} minimum={1}
                  priority={open ? 220 : 112 - Math.min(rowIndex, 28) * 3} className={styles.atom} motionClassName={styles.atomBody}>
                  <div className={styles.line} id={row.anchor} data-row-open={open || undefined} data-row-icon={StatusIcon ? "" : undefined}>
                    {row.detail ? <button type="button" id={triggerId} className={styles.row} aria-expanded={open} aria-controls={open ? detailId : undefined}
                      onClick={event => toggle(module.id, row, event.currentTarget)}>{trigger}</button> : <div className={styles.row}>{trigger}</div>}
                    {open && renderDetail(row, triggerId)}
                  </div>
                </DensityAtom>;
              })}
              {module.outlook && <DensityAtom key="outlook" name="outlook" minimum={1} priority={120} className={styles.atom} motionClassName={styles.atomBody}>
                {module.outlook}
              </DensityAtom>}
            </div>
          </section>;
        })}
      </div>)}
    </div>
  </div></ForecastLayoutMotion.Provider>;
}

function ForecastTimeline({ calendar, selectedDate }: { calendar: NonNullable<ForecastModule["calendar"]>; selectedDate?: string | null }) {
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
  if (!dates.length) return null;
  return <figure className={styles.timeline} aria-label="Jours des échéances">
    <figcaption>{events.size} {events.size === 1 ? "jour avec une échéance" : "jours avec échéance"}{cutoff && <span>Point au {cutoff}</span>}</figcaption>
    <div className={styles.timelineScale} aria-hidden="true">
      <div className={styles.timelineAxis} />
      {cutoff && <i className={styles.timelineCutoff} style={{ left: position(cutoff) }} />}
      {dates.map(([day, count]) => <i key={day} className={styles.timelineEvent} data-selected={selectedDate?.startsWith(month) && Number(selectedDate.slice(8, 10)) === day || undefined}
        title={day + " · " + count + (count === 1 ? " échéance" : " échéances")} style={{ left: position(day), "--size": (8 + Math.min(6, (count - 1) * 2)) + "px" } as CSSProperties} />)}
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
  paid: ["Déjà observé", "Observé"],
  planned: ["Sur des cartes prévues", "Prévu"],
  pending: ["À vérifier · réservé", "Réservé"],
  due: ["Charges à payer", "À payer"],
  estimated: ["Encore estimé", "Estimé"],
} as const;
const statusMoney = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR", minimumFractionDigits: 0, maximumFractionDigits: 2 });

export function ForecastStatuses({ evidence, compact = false, showZero = false }: { evidence: ForecastEvidence; compact?: boolean; showZero?: boolean }) {
  const shown = (Object.keys(forecastStatusLabels) as (keyof ForecastEvidence)[]).filter(key => {
    const amount = evidence[key];
    return amount != null && (showZero || Number(amount) !== 0);
  });
  if (!shown.length) return null;
  return <span className={styles.statusSet} data-status-compact={compact || undefined}>
    {shown.map(key => <span key={key} data-forecast-status={key}>
      <span title={forecastStatusLabels[key][0]}>{forecastStatusLabels[key][compact ? 1 : 0]}</span>
      <b>{statusMoney.format(Number(evidence[key]))}</b>
    </span>)}
  </span>;
}
