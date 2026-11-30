"use client";

import { useContext, useId, useState } from "react";
import { ChevronDown } from "lucide-react";
import { ForecastLayoutMotion, ForecastStatuses, type ForecastRow } from "./forecast-dashboard";
import { ForecastPreviewDate } from "./forecast-decision";
import styles from "./forecast-dashboard.module.css";

export function ForecastBreakdown({ rows, useFocus = false }: { rows: readonly ForecastRow[]; useFocus?: boolean }) {
  const desired = useContext(ForecastPreviewDate);
  const [selected, setSelected] = useState<string | undefined>(useFocus ? desired : undefined);
  const id = useId();
  const changeLayout = useContext(ForecastLayoutMotion);
  if (!rows.length) return <p>Aucun poste renseigné.</p>;
  return <ul className={styles.breakdown}>{rows.map(row => {
    const open = selected === row.id;
    const label = <><span>{row.label}{row.note && <small>{row.note}</small>}{!open && row.evidence && <ForecastStatuses evidence={row.evidence} compact displayedTotal={row.evidenceTotal} />}</span><strong>{row.value}</strong></>;
    return <li key={row.id} data-breakdown-open={open || undefined}>
      {row.detail ? <button type="button" aria-expanded={open} aria-controls={open ? id : undefined}
        onClick={() => changeLayout(() => setSelected(current => current === row.id ? undefined : row.id))}>{label}<ChevronDown aria-hidden size={14} /></button>
        : <div>{label}</div>}
      {open && <section id={id} className={styles.breakdownDetail} data-budget-reveal aria-label={row.label}>{row.detail}</section>}
    </li>;
  })}</ul>;
}
