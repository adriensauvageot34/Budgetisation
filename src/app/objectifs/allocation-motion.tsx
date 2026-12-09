"use client";

import { useEffect, useState, type RefObject } from "react";
import { ArrowDown, ArrowUp } from "lucide-react";
import { type AllocationPost } from "@/domain/phase2/month-allocation";
import { type AllocationChange } from "@/domain/phase2/month-allocation-insights";
import { signed } from "./allocation-gauges";
import styles from "./allocation.module.css";

export function MovementSummary({ changes, post, expanded, detailId, onDetails }: {
  changes: readonly AllocationChange[]; post?: AllocationPost; expanded: boolean; detailId: string; onDetails: () => void;
}) {
  const primary = changes.find(row => row.key === post);
  const other = changes.filter(row => row !== primary);
  const ordered = primary ? [primary, ...other] : other;
  const limit = 3;
  return <div className={styles.movementSummary} hidden={!ordered.length}>
    <div className={styles.movementStrip} role="status" aria-atomic="true" aria-label="Dernier ajustement">
      {ordered.slice(0, limit).map(row => {
        const Direction = row.delta > 0 ? ArrowUp : ArrowDown;
        return <span key={row.key} className={styles.movementChip} data-direction={row.delta > 0 ? "up" : "down"}>
          <Direction size={13} aria-hidden /> {row.label} <strong>{signed(row.delta)}</strong>
        </span>;
      })}
      {ordered.length > limit && <span className="sr-only">
        {ordered.slice(limit).map(row => row.label + " " + signed(row.delta)).join(" · ")}
      </span>}
    </div>
    <button className={styles.movementMore} type="button" aria-expanded={expanded} aria-controls={expanded ? detailId : undefined} onClick={onDetails}>
      {expanded ? "Replier" : ordered.length > limit ? "+" + (ordered.length - limit) + " autres" : "Détail"}
    </button>
  </div>;
}

const laneHeight = 19;

export function TransferPaths({ grid, recipient, donors, movementId }: {
  grid: RefObject<HTMLDivElement | null>; recipient?: AllocationPost; donors: readonly AllocationPost[]; movementId: number;
}) {
  const [width, setWidth] = useState(0);
  const [anchors, setAnchors] = useState<Record<string, number>>({});
  useEffect(() => {
    const element = grid.current;
    if (!element || !recipient) return;
    const measure = () => {
      const bounds = element.getBoundingClientRect();
      const cards = [...element.querySelectorAll<HTMLElement>("[data-allocation-row]")];
      const rects = cards.map(card => card.getBoundingClientRect());
      const singleRow = rects.length > 0 && rects.every(rect => Math.abs(rect.top - rects[0]!.top) < 1);
      setWidth(singleRow ? bounds.width : 0);
      if (singleRow) setAnchors(Object.fromEntries(cards.map((card, index) =>
        [card.dataset.allocationRow!, rects[index]!.left + rects[index]!.width / 2 - bounds.left])));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [grid, recipient]);

  const to = recipient === undefined ? undefined : anchors[recipient];
  if (!width || to === undefined || !donors.length) return null;
  return <svg className={styles.transferPaths} aria-hidden="true" viewBox={`0 0 ${width} ${laneHeight}`} preserveAspectRatio="none">
    {donors.map((donor, index) => {
      const from = anchors[donor];
      if (from === undefined) return null;
      const y = 4 + index % 3 * 3;
      const turn = from < to ? 4 : -4;
      const line = `M ${from} 18 V ${y + 4} q 0 -4 ${turn} -4 H ${to - turn} q ${turn} 0 ${turn} 4 V 16`;
      return <g key={donor}>
        <path className={styles.transferGuide} d={line} />
        <path key={movementId} className={styles.transferPulse} d={line} pathLength={100} />
      </g>;
    })}
    <path className={styles.transferArrow} d={`M ${to - 2.5} 14 L ${to} 17 L ${to + 2.5} 14`} />
  </svg>;
}
