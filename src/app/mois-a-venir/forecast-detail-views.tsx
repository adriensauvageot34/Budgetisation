"use client";

import { createContext, useContext, useId, useState, type ReactNode } from "react";
import { ForecastLayoutMotion } from "./forecast-dashboard";
import styles from "./forecast-dashboard.module.css";

export const ForecastInitialDetailView = createContext<string | undefined>(undefined);

type DetailView = { id: string; label: string; content?: ReactNode };

export function ForecastDetailViews({ views }: { views: readonly DetailView[] }) {
  const initial = useContext(ForecastInitialDetailView);
  const changeLayout = useContext(ForecastLayoutMotion);
  const [selected, setSelected] = useState(initial);
  const prefix = useId();
  const available = views.filter(view => view.content != null);
  const active = available.find(view => view.id === selected) ?? available[0];
  if (!active) return null;
  if (available.length === 1) return active.content;

  return <>
    <div className={styles.detailViews} role="group" aria-label="Dans ce poste">
      {available.map(view => <button key={view.id} type="button" aria-pressed={active.id === view.id}
        id={prefix + "-button-" + view.id} aria-controls={prefix + "-view-" + view.id}
        onClick={() => active.id !== view.id && changeLayout(() => setSelected(view.id))}>{view.label}</button>)}
    </div>
    {available.map(view => <section key={view.id} id={prefix + "-view-" + view.id}
      aria-labelledby={prefix + "-button-" + view.id} hidden={active.id !== view.id}>{view.content}</section>)}
  </>;
}
