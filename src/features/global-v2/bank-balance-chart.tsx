"use client";

import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { useState } from "react";
import { composerBalanceHref } from "@/app/mois-a-venir/month-entry";
import type { BankBalancePoint } from "@/domain/phase2/bank-month-reading";
import styles from "./global-atomic.module.css";

const euros = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR", minimumFractionDigits: 2 });
const signedEuros = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR", signDisplay: "exceptZero" });
const monthFormat = new Intl.DateTimeFormat("fr-FR", { month: "long", year: "numeric", timeZone: "UTC" });
const shortMonthFormat = new Intl.DateTimeFormat("fr-FR", { month: "short", timeZone: "UTC" });
const dayFormat = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const monthDate = (month: string) => new Date(month + "-01T00:00:00Z");
const money = (cents: number) => euros.format(cents / 100);
const signedMoney = (cents: number) => signedEuros.format(cents / 100);
type Selection = { month: string; day?: number };

export function BankBalanceChart({ series, expanded, onExpand }: {
  readonly series: readonly BankBalancePoint[];
  readonly expanded: boolean;
  readonly onExpand: () => void;
}) {
  const [mode, setMode] = useState<"daily" | "monthly">("daily");
  const [selected, setSelected] = useState<Selection>();
  const [hovered, setHovered] = useState<Selection>();
  const latest = series.findLast(point => point.balance !== undefined);
  if (!latest?.balance) return <p className={styles.note}>Soldes bancaires indisponibles sur cette période.</p>;

  const hasDaily = series.some(point => point.dailyClosing?.length);
  const daily = (!expanded || mode === "daily") && hasDaily;
  const selection = expanded ? hovered ?? selected : undefined;
  const active = series.find(point => point.month === selection?.month) ?? latest;
  const activeIndex = series.indexOf(active);
  const days = daily ? active.dailyClosing : undefined;
  const day = days?.length ? Math.min(selection?.day ?? days.length, days.length) : undefined;
  const dayClosing = day === undefined ? undefined : days?.[day - 1];
  const date = day === undefined ? monthDate(active.month) : new Date(active.month + "-" + String(day).padStart(2, "0") + "T00:00:00Z");
  const totals = series.flatMap(({ balance, dailyClosing }) => daily && dailyClosing?.length && balance
    ? [balance.opening, ...dailyClosing] : !daily && balance ? [balance.closing] : []);
  const floor = Math.min(0, ...totals);
  const ceiling = Math.max(0, ...totals);
  const y = (cents: number) => 92 - ((cents - floor) / Math.max(1, ceiling - floor)) * 84;
  const x = (index: number, within = .5) => (index + within) * 1000 / series.length;
  const hasReconstruction = series.some(point => point.balance?.source === "reconstructed");
  const activeValue = daily ? dayClosing : active.balance?.closing;
  const activeX = daily && day !== undefined && days ? x(activeIndex, day / days.length) : x(activeIndex);
  const plot = <svg viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden="true">
        <line x1="0" x2="1000" y1={y(0)} y2={y(0)} className={styles.bankZero} vectorEffect="non-scaling-stroke" />
        {series.map((point, index) => {
          if (daily) {
            const values = point.dailyClosing;
            if (!point.balance || !values?.length) return null;
            const path = values.reduce((commands, value, day) =>
              commands + ` H ${x(index, (day + 1) / values.length)} V ${y(value)}`,
            `M ${x(index, 0)} ${y(point.balance.opening)}`);
            return <path key={point.month} d={path} fill="none" className={styles.bankLine}
              strokeDasharray={point.balance.source === "reconstructed" ? "5 4" : undefined} vectorEffect="non-scaling-stroke" />;
          }
          const previous = series[index - 1]?.balance;
          if (!previous || !point.balance) return null;
          return <line key={point.month} x1={x(index - 1)} x2={x(index)} y1={y(previous.closing)} y2={y(point.balance.closing)}
            className={styles.bankLine} strokeDasharray={previous.source === "reconstructed" || point.balance.source === "reconstructed" ? "5 4" : undefined}
            vectorEffect="non-scaling-stroke" />;
        })}
  </svg>;
  const variation = active.variation === undefined ? null
    : <span className={styles.bankVariation} data-down={active.variation < 0 || undefined}>{signedMoney(active.variation)} sur le mois</span>;
  if (!expanded) return <button type="button" className={`${styles.bankChart} ${styles.bankCompact}`} onClick={onExpand}
    aria-label={`Agrandir le graphique du solde · ${monthFormat.format(monthDate(active.month))} · ${money(latest.balance.closing)}`}>
    <span className={styles.bankReadout}>
      <span className={styles.bankValue}><time dateTime={active.month}>{monthFormat.format(monthDate(active.month))}</time>
        <strong>{money(latest.balance.closing)}</strong></span>
      {variation}
    </span>
    <span className={styles.bankPlot}>{plot}</span>
  </button>;
  return <section className={styles.bankChart} aria-label={daily ? "Évolution du solde en fin de journée" : "Évolution du solde à la fin de chaque mois"}>
    <header className={styles.bankReadout}>
      <div className={styles.bankValue}>
        <span>{day === undefined ? monthFormat.format(date) : dayFormat.format(date)} · {daily ? "Fin de journée" : "Fin de mois"}</span>
        <strong>{activeValue === undefined ? "Solde indisponible" : money(activeValue)}</strong>
      </div>
      {hasDaily && <div className={styles.bankInterval} role="group" aria-label="Fréquence du graphique">
        <button type="button" aria-pressed={daily} onClick={() => { setHovered(undefined); setMode("daily"); }}>Par jour</button>
        <button type="button" aria-pressed={!daily} onClick={() => { setHovered(undefined); setMode("monthly"); }}>Fin de mois</button>
      </div>}
    </header>
    <div className={styles.bankPlot} onPointerLeave={() => setHovered(undefined)}>
      {plot}
      {daily && activeValue !== undefined && <i aria-hidden className={styles.bankDayPoint}
        style={{ left: `${activeX / 10}%`, top: `calc(var(--plot-height) * ${y(activeValue) / 100})` }} />}
      <div className={styles.bankMonths} role="group" aria-label="Choisir un mois">
        {series.map(({ month, balance, dailyClosing }, index) => {
          const date = monthDate(month);
          const caption = monthFormat.format(date);
          return <button type="button" key={month} aria-pressed={selected?.month === month} data-active={active.month === month || undefined}
            aria-label={caption + (balance ? " · " + money(balance.closing) + (balance.source === "reconstructed" ? " · Solde reconstitué" : "") : " · Solde indisponible")}
            onPointerMove={event => {
              if (event.pointerType !== "mouse") return;
              let day: number | undefined;
              if (daily && dailyClosing?.length) {
                const bounds = event.currentTarget.getBoundingClientRect();
                day = Math.max(1, Math.min(dailyClosing.length, 1 + Math.floor((event.clientX - bounds.left) / bounds.width * dailyClosing.length)));
              }
              setHovered(current => current?.month === month && current.day === day ? current : { month, day });
            }}
            onFocus={() => setHovered(current => current?.month === month ? current : { month, day: selected?.month === month ? selected.day : undefined })}
            onBlur={() => setHovered(undefined)}
            onKeyDown={event => {
              if (!daily || !dailyClosing?.length || (event.key !== "ArrowLeft" && event.key !== "ArrowRight")) return;
              event.preventDefault();
              const previous = selection?.month === month ? selection.day ?? dailyClosing.length : dailyClosing.length;
              const next = { month, day: Math.max(1, Math.min(dailyClosing.length, previous + (event.key === "ArrowLeft" ? -1 : 1))) };
              setHovered(undefined);
              setSelected(next);
            }}
            onClick={event => setSelected({ month, day: event.detail === 0 ? day : hovered?.month === month ? hovered.day : undefined })}>
            {!daily && balance && <i aria-hidden data-reconstructed={balance.source === "reconstructed" || undefined}
              style={{ top: `calc(var(--plot-height) * ${y(balance.closing) / 100})` }} />}
            <small aria-hidden>{shortMonthFormat.format(date)}{(index === 0 || date.getUTCMonth() === 0) && ` ${month.slice(2, 4)}`}</small>
          </button>;
        })}
      </div>
    </div>
    <footer className={styles.bankFoot}>
      {hasReconstruction && <span className={styles.bankLegend}><i aria-hidden /> Soldes reconstitués</span>}
      <span className={styles.bankBaseline}>Repère 0 €</span>
      {variation}
      <Link className={styles.monthLink} href={composerBalanceHref(active.month)}>Bilan du mois <ChevronRight size={13} aria-hidden /></Link>
    </footer>
    {active.month === selected?.month && active.balance && <dl className={styles.bankSelection} aria-live="polite">
      <div><dt>Au départ</dt><dd>{money(active.balance.opening)}</dd></div>
      <div><dt>En fin de mois</dt><dd>{money(active.balance.closing)}</dd></div>
      {day !== undefined && dayClosing !== undefined && <div><dt>{dayFormat.format(date)}</dt><dd>{money(dayClosing)}</dd></div>}
      {active.travelSavings !== undefined && <div><dt>Épargne Voyage renseignée</dt><dd>{money(active.travelSavings)}</dd></div>}
    </dl>}
  </section>;
}
