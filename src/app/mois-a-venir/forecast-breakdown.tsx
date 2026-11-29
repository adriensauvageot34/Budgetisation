"use client";

import { useId, useState } from "react";
import { ChevronDown } from "lucide-react";
import type { ForecastRow } from "./forecast-dashboard";
import styles from "./forecast-dashboard.module.css";

export function ForecastBreakdown({ rows }: { rows: readonly ForecastRow[] }) {
  const [selected, setSelected] = useState<string>();
  const id = useId();
  if (!rows.length) return <p>Aucun poste renseigné.</p>;
  return <ul className={styles.breakdown}>{rows.map(row => {
    const open = selected === row.id;
    const label = <><span>{row.label}{row.note && <small>{row.note}</small>}</span><strong>{row.value}</strong></>;
    return <li key={row.id}>
      {row.detail ? <button type="button" aria-expanded={open} aria-controls={open ? id : undefined}
        onClick={() => setSelected(open ? undefined : row.id)}>{label}<ChevronDown aria-hidden size={14} /></button>
        : <div>{label}</div>}
      {open && <section id={id} className={styles.breakdownDetail} aria-label={row.label}>{row.detail}</section>}
    </li>;
  })}</ul>;
}
