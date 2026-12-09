"use client";

import { useLayoutEffect, type ReactNode, type RefObject } from "react";
import { DensityAtom, useAdaptiveColumn } from "@/components/layout/content-density";
import styles from "./allocation.module.css";

export type BriefFocus = "offers" | "resources" | "room" | "cash" | "envelope" | "projects" | "draft" | "drift" | "template"
  | "activities" | "margin" | "consumables";
const desktop = "(min-width: 851px) and (min-height: 620px)";

export function useAllocationBrief(revision: number, header: RefObject<HTMLDivElement | null>, footer: RefObject<HTMLDivElement | null>) {
  const column = useAdaptiveColumn(revision, "[data-allocation-focus-body]", "allocation-layout", desktop, "pages");
  useLayoutEffect(() => {
    const root = column.current;
    if (!root || !header.current || !footer.current) return;
    const bottom = footer.current;
    const media = matchMedia(desktop);
    function measure() {
      if (!root) return;
      if (!media.matches) {
        root.style.removeProperty("--allocation-height");
        return;
      }
      const gap = parseFloat(getComputedStyle(root.parentElement!).rowGap) || 0;
      const space = innerHeight - root.getBoundingClientRect().top - bottom.offsetHeight - gap - 24;
      root.style.setProperty("--allocation-height", Math.max(0, Math.floor(space)) + "px");
    }
    const observer = new ResizeObserver(measure);
    observer.observe(header.current);
    observer.observe(bottom);
    window.addEventListener("resize", measure);
    media.addEventListener("change", measure);
    measure();
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
      media.removeEventListener("change", measure);
    };
  }, [column, footer, header]);
  return column;
}

export function BriefSection({ id, title, summary, focus, onFocus, priority = 85, children }: {
  id: BriefFocus; title: string; summary?: ReactNode; focus: BriefFocus | null; onFocus: (id: BriefFocus) => void;
  priority?: number; children?: ReactNode;
}) {
  const active = focus === id;
  return <section className={styles.briefSection} data-adaptive-region="" data-adaptive-active={active || undefined}
    data-objective-module={id} aria-labelledby={"objective-brief-" + id}>
    <div data-adaptive-flow="" className={styles.briefFlow}>
      <DensityAtom name={id} priority={active ? priority + 100 : focus ? priority - 25 : priority}
        minimum={1} className={styles.briefAtom} motionClassName={styles.briefBody}>
        <h3 className={styles.briefHeading} id={"objective-brief-" + id}>
          <button type="button" className={styles.briefTrigger} aria-pressed={active} onClick={() => onFocus(id)}>
            <span>{title}</span>
          </button>
          {summary && <span className={styles.briefSummary}>{summary}</span>}
        </h3>
        {children}
      </DensityAtom>
    </div>
  </section>;
}
