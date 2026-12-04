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
const monthDate = (month: string) => new Date(month + "-01T00:00:00Z");
const money = (cents: number) => euros.format(cents / 100);
const signedMoney = (cents: number) => signedEuros.format(cents / 100);

export function BankBalanceChart({ series }: { readonly series: readonly BankBalancePoint[] }) {
  const [selected, setSelected] = useState<string>();
  const [hovered, setHovered] = useState<string>();
  const latest = series.findLast(point => point.balance !== undefined);
  if (!latest) return <p className={styles.note}>Soldes bancaires indisponibles sur cette période.</p>;

  const active = series.find(point => point.month === (hovered ?? selected)) ?? latest;
  const totals = series.flatMap(({ balance }) => balance ? [balance.closing] : []);
  const floor = Math.min(0, ...totals);
  const ceiling = Math.max(0, ...totals);
  const y = (cents: number) => 92 - ((cents - floor) / Math.max(1, ceiling - floor)) * 84;
  const x = (index: number) => (index + .5) * 1000 / series.length;
  const hasReconstruction = series.some(point => point.balance?.source === "reconstructed");
  return <section className={styles.bankChart} aria-label="Évolution du solde à la fin de chaque mois">
    <header className={styles.bankReadout}>
      <div>
        <span>{monthFormat.format(monthDate(active.month))}</span>
        <strong>{active.balance ? money(active.balance.closing) : "Solde indisponible"}</strong>
      </div>
      {active.variation !== undefined && <span className={styles.bankVariation} data-down={active.variation < 0 || undefined}>
        {signedMoney(active.variation)} sur le mois
      </span>}
    </header>
    <div className={styles.bankPlot} onPointerLeave={() => setHovered(undefined)}>
      <svg viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden="true">
        <line x1="0" x2="1000" y1={y(0)} y2={y(0)} className={styles.bankZero} vectorEffect="non-scaling-stroke" />
        {series.map((point, index) => {
          const previous = series[index - 1]?.balance;
          if (!previous || !point.balance) return null;
          return <line key={point.month} x1={x(index - 1)} x2={x(index)} y1={y(previous.closing)} y2={y(point.balance.closing)}
            className={styles.bankLine} strokeDasharray={previous.source === "reconstructed" || point.balance.source === "reconstructed" ? "5 4" : undefined}
            vectorEffect="non-scaling-stroke" />;
        })}
      </svg>
      <div className={styles.bankMonths} role="group" aria-label="Choisir un mois">
        {series.map(({ month, balance }, index) => {
          const date = monthDate(month);
          const caption = monthFormat.format(date);
          return <button type="button" key={month} aria-pressed={selected === month} data-active={active.month === month || undefined}
            aria-label={caption + (balance ? " · " + money(balance.closing) + (balance.source === "reconstructed" ? " · Solde reconstitué" : "") : " · Solde indisponible")}
            onPointerEnter={event => { if (event.pointerType === "mouse") setHovered(month); }}
            onFocus={() => setHovered(month)} onBlur={() => setHovered(undefined)}
            onClick={() => setSelected(month)}>
            {balance && <i aria-hidden data-reconstructed={balance.source === "reconstructed" || undefined} style={{ top: `${y(balance.closing)}%` }} />}
            {(index % 3 === 0 || index === series.length - 1) && <small aria-hidden>{shortMonthFormat.format(date)}</small>}
          </button>;
        })}
      </div>
    </div>
    <footer className={styles.bankFoot}>
      {hasReconstruction && <span className={styles.bankLegend}><i aria-hidden /> Soldes reconstitués</span>}
      <span className={styles.bankBaseline}>Repère 0 €</span>
      <Link className={styles.monthLink} href={composerBalanceHref(active.month)}>Bilan du mois <ChevronRight size={13} aria-hidden /></Link>
    </footer>
    {selected && active.month === selected && active.balance && <dl className={styles.bankSelection} aria-live="polite">
      <div><dt>Au départ</dt><dd>{money(active.balance.opening)}</dd></div>
      <div><dt>En fin de mois</dt><dd>{money(active.balance.closing)}</dd></div>
      {active.travelSavings !== undefined && <div><dt>Épargne Voyage renseignée</dt><dd>{money(active.travelSavings)}</dd></div>}
    </dl>}
  </section>;
}
