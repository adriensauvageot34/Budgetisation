import type { ReactNode } from "react";
import { CalendarDays, CircleCheck, Clock3, ReceiptText, Sparkles } from "lucide-react";
import { total, type ForecastEvidence } from "@/server/phase2/forecast-budget-presentation";
import { day, forecastMoney } from "./forecast-budget";
import { ForecastBreakdown } from "./forecast-breakdown";
import styles from "./forecast-post.module.css";

const states = {
  paid: { label: "Déjà observé", icon: CircleCheck },
  laterPaid: { label: "Débité après le 15", icon: ReceiptText },
  planned: { label: "Prévu dans Composer", icon: CalendarDays },
  pending: { label: "À vérifier · réservé", icon: Clock3 },
  due: { label: "À payer", icon: ReceiptText },
  estimated: { label: "Encore estimé", icon: Sparkles },
} as const;
type Status = keyof typeof states;
const order: readonly Status[] = ["paid", "laterPaid", "planned", "pending", "due", "estimated"];

export function ForecastPost({ amount, evidence, focus, benchmark, context, children }: {
  amount: string | null;
  evidence: ForecastEvidence;
  focus?: readonly [label: string, value: string | null];
  benchmark?: { low: string | number | null; central: string | number | null; high: string | number | null };
  context?: ReactNode;
  children?: ReactNode;
}) {
  const parts = order.flatMap(status => {
    const value = evidence[status];
    return value === undefined || value === null || Number(value) === 0 ? [] : [{ status, value }];
  });
  const known = amount !== null && !order.some(status => evidence[status] === null)
    && parts.every(part => Number(part.value) > 0)
    && total(...parts.map(part => part.value)) === total(amount);
  const chart = known && parts.length > 1;
  let cursor = 0;
  const stops = chart ? parts.map(({ status, value }, index) => {
    const start = cursor;
    cursor += Number(value) / Number(amount) * 100;
    return `var(--post-${status}) ${start.toFixed(3)}% ${index === parts.length - 1 ? "100" : cursor.toFixed(3)}%`;
  }) : [];
  const [label, value] = focus ?? ["Prévision du mois", amount];
  const legend = parts.filter(part => parts.length > 1 || states[part.status].label !== label || part.value !== value);

  const range = benchmark?.low != null && benchmark.high != null && benchmark.central != null
    && Number(benchmark.low) < Number(benchmark.high)
    ? { min: Number(benchmark.low), max: Number(benchmark.high), center: Number(benchmark.central) } : null;
  const typical = range ? (range.center - range.min) / (range.max - range.min) * 100 : null;

  return <div className={styles.post} data-forecast-post><div className={styles.layout}>
    <div className={styles.summary}>
      <div className={styles.lead}>
        <span>{label}</span>
        <strong>{forecastMoney(value)}</strong>
        {(context || range && legend.length > 0) && <div className={styles.context}>{context}
          {range && legend.length > 0 && <span>Fourchette habituelle · <strong>{forecastMoney(range.min)} à {forecastMoney(range.max)}</strong></span>}
        </div>}
      </div>
      {legend.length > 0 && <div className={styles.composition}>
        {chart && <div className={styles.ring} data-forecast-composition aria-hidden="true"
          style={{ background: `conic-gradient(${stops.join(",")})` }} />}
        <dl className={styles.parts} aria-label="Composition de la prévision">
          {legend.map(({ status, value: part }) => {
            const Icon = states[status].icon;
            return <div key={status} data-post-status={status}>
              <dt><Icon size={14} aria-hidden="true" />{states[status].label}</dt>
              <dd>{forecastMoney(part)}</dd>
            </div>;
          })}
        </dl>
      </div>}
      {legend.length === 0 && range && typical !== null && <figure className={styles.benchmark} data-forecast-benchmark>
        <figcaption>Fourchette habituelle</figcaption>
        <div className={styles.benchmarkTrack}>
          <span aria-hidden="true" style={{ left: Math.max(0, Math.min(100, typical)) + "%" }} />
        </div>
        <div><span>{forecastMoney(range.min)}</span><span>{forecastMoney(range.max)}</span></div>
        {range.center !== Number(value) && <small>Repère central {forecastMoney(range.center)}</small>}
      </figure>}
    </div>
    {children}
  </div></div>;
}

export type ForecastPostOperation = {
  id: string;
  label: string;
  date: string | null;
  amount: string | null;
  status: Exclude<Status, "estimated">;
  estimatedDate?: boolean;
  href?: string;
};

const operationPriority = { due: 0, pending: 1, planned: 2, laterPaid: 2, paid: 3 } as const;

export function ForecastPostOperations({ rows, title }: { rows: readonly ForecastPostOperation[]; title: string }) {
  if (!rows.length) return null;
  const ordered = rows.toSorted((a, b) => operationPriority[a.status] - operationPriority[b.status]
    || (a.status === "paid" ? (b.date ?? "").localeCompare(a.date ?? "") : (a.date ?? "9999").localeCompare(b.date ?? "9999")));
  const active = ordered.filter(item => item.status !== "paid");
  const recent = ordered.filter(item => item.status === "paid");
  const activeCount = Math.min(active.length, Math.max(2, 4 - recent.length));
  const observedCount = Math.min(recent.length, 4 - activeCount);
  const preview = [...active.slice(0, activeCount), ...recent.slice(0, observedCount)];
  const rest = [...active.slice(activeCount), ...recent.slice(observedCount)];
  const cards = (items: readonly ForecastPostOperation[]) => <ol className={styles.operations}>
    {items.map(item => <li key={item.id} data-post-status={item.status}>
      <span className={styles.operationDate}>{item.date ? item.href
        ? <a href={item.href} aria-label={"Voir " + item.label + " dans Calendrier"}><time dateTime={item.date}>{day(item.date)}</time></a>
        : <time dateTime={item.date}>{day(item.date)}</time> : "Sans date"}</span>
      <div><strong title={item.label}>{item.label}</strong><small>{item.estimatedDate ? "Date estimée" : states[item.status].label}</small></div>
      <strong className={styles.operationValue}>{forecastMoney(item.amount)}</strong>
    </li>)}
  </ol>;
  return <section className={styles.activity}>
    <h4>{title}</h4>
    {cards(preview)}
    {rest.length > 0 && <ForecastBreakdown rows={[{ id: "post-more", label: rest.length === 1 ? "Voir l’autre opération" : `Voir les ${rest.length} autres opérations`,
      detail: cards(rest) }]} />}
  </section>;
}
