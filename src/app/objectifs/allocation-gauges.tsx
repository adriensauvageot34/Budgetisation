"use client";

import Image from "next/image";
import Link from "next/link";
import { useRef, useState } from "react";
import { ArrowDown, ArrowUp, ChevronDown, ChevronUp, LockKeyhole, LockKeyholeOpen, Pencil } from "lucide-react";
import { ClayIcon, type ClayIconName } from "@/components/layout/clay-icon";
import { allocationDecimal, allocationLabels, envelopeAdjustmentStep, envelopeFloor, maximumAllocation, readAllocationAmount,
  type AllocationEnvelope, type AllocationFacts, type AllocationPost } from "@/domain/phase2/month-allocation";
import styles from "./allocation.module.css";

const money = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR", maximumFractionDigits: 2 });
export const eur = (c: number) => money.format(c / 100);
export const signed = (c: number) => (c > 0 ? "+" : c < 0 ? "−" : "") + eur(Math.abs(c));

const visuals: Record<AllocationPost, { label: string; tone: string; icon: ClayIconName; portrait?: string }> = {
  groceries: { label: "Courses", tone: "essential", icon: "groceries" },
  "tobacco-vape": { label: "Tabac et vape", tone: "essential", icon: "tobacco" },
  vehicle: { label: "Voiture", tone: "essential", icon: "car" },
  "work-adrien": { label: "Travail · Adrien", tone: "work", icon: "profiles", portrait: "adrien" },
  "work-manon": { label: "Travail · Manon", tone: "work", icon: "profiles", portrait: "manon" },
  "household-restaurants": { label: "Restaurants", tone: "leisure", icon: "restaurant" },
  activities: { label: "Activités et sorties", tone: "leisure", icon: "activity" },
  "other-leisure": { label: "Autres achats", tone: "leisure", icon: "purchase" },
};

export function AmountButton({ cents, name, onCommit, disabled = false, keyboardStep }: {
  cents: number; name: string; onCommit: (cents: number) => void; disabled?: boolean;
  keyboardStep?: (direction: 1 | -1) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState("");
  const [invalid, setInvalid] = useState(false);
  const restoreFocus = useRef(false);
  const parsed = readAllocationAmount(text.trim());
  function finish() {
    setEditing(false);
    setInvalid(false);
    if (parsed !== null) onCommit(parsed);
  }
  if (editing && !disabled) return <label className={styles.priceEdit}>
    <span className="sr-only">{name}</span>
    <input autoFocus inputMode="decimal" maxLength={12} value={text} aria-invalid={invalid || undefined}
      onFocus={event => event.currentTarget.select()}
      onChange={event => { setText(event.currentTarget.value); setInvalid(false); }}
      onBlur={() => finish()}
      onKeyDown={event => {
        if (event.key === "Escape") {
          event.preventDefault(); restoreFocus.current = true; setEditing(false); setInvalid(false);
        }
        if (event.key === "Enter") {
          event.preventDefault();
          if (parsed === null) setInvalid(true);
          else { restoreFocus.current = true; finish(); }
        }
      }} />
    <span aria-hidden>€</span>
    {invalid && <span className="sr-only" role="alert">Saisis un montant en euros.</span>}
  </label>;
  return <button type="button" className={styles.price} disabled={disabled} aria-label={name + " · " + eur(cents)}
    ref={element => {
      if (element && restoreFocus.current) { restoreFocus.current = false; element.focus(); }
    }}
    data-long={cents >= 10_000_000 || undefined}
    onClick={() => { setText(allocationDecimal(cents).replace(".", ",")); setEditing(true); }}
    onKeyDown={event => {
      if (keyboardStep && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
        event.preventDefault();
        keyboardStep(event.key === "ArrowUp" ? 1 : -1);
      }
    }}>{eur(cents)}<Pencil size={12} aria-hidden /></button>;
}

export function LockButton({ locked, label, onToggle, disabled }: { locked: boolean; label: string; onToggle: () => void; disabled?: boolean }) {
  const Icon = locked ? LockKeyhole : LockKeyholeOpen;
  return <button type="button" className={styles.iconButton} aria-label={"Verrouiller " + label}
    title={locked ? "Déverrouiller" : "Verrouiller"} aria-pressed={locked} onClick={onToggle} disabled={disabled}>
    <Icon size={16} aria-hidden />
  </button>;
}

export function FrozenGauge({ label, cents, scale, icon, href }: {
  label: string; cents: number; scale: number; icon: ClayIconName; href?: string;
}) {
  const max = Math.max(1, scale);
  return <article className={styles.envelope} data-locked="" data-frozen="" aria-label={label}>
    <div className={styles.envelopeHead}>
      <div className={styles.envelopeTitle}>
        <ClayIcon name={icon} size={29} /><strong>{label}</strong>
      </div>
      <span className={styles.frozenLock} title="Montant protégé"><LockKeyhole size={15} aria-hidden /></span>
    </div>
    <meter className="sr-only" aria-label={"Jauge " + label} aria-valuetext={eur(cents) + " · figée"} min={0} max={max} value={cents} />
    <div className={styles.gauge} aria-hidden><div className={styles.track}>
      <div className={styles.filled} style={{ height: cents / max * 100 + "%" }}><i className={styles.liquidSurface} /></div>
    </div></div>
    <strong className={styles.frozenAmount}>{eur(cents)}</strong>
    <small className={styles.envelopeReference}>{href ? <Link href={href}>Figée · Cagnotte</Link> : "Montant figé"}</small>
  </article>;
}

export function MiniGauge({ amount, ceiling }: { amount: number | null; ceiling: number }) {
  const level = amount === null ? 0 : Math.min(100, 100 * amount / Math.max(1, ceiling));
  return <span className={styles.miniGauge} aria-hidden>
    {amount === null ? "?" : <span className={styles.miniFill} style={{ height: level + "%" }} />}
  </span>;
}

export function EnvelopeGauge({ post, row, initial, facts, delta, receivesTransfer, selected, pending, onAdjust, onLock, onSelect, detailId }: {
  post: AllocationPost; row: AllocationEnvelope; initial: AllocationEnvelope; facts: AllocationFacts; delta: number;
  receivesTransfer: boolean; selected: boolean; pending: boolean;
  onAdjust: (cents: number, step?: boolean) => void; onLock: () => void; onSelect: () => void;
  detailId?: string;
}) {
  const fact = facts.posts[post], visual = visuals[post], name = allocationLabels[post];
  const floor = envelopeFloor(facts, post, row);
  const scale = Math.min(maximumAllocation, Math.max(10000, Math.ceil(Math.max(initial.cents, fact.high ?? fact.estimate,
    envelopeFloor(facts, post, initial)) * 1.35 / 5000) * 5000));
  const level = (value: number) => (100 * Math.max(0, Math.min(value, scale)) / scale) + "%";
  const range = fact.low !== undefined && fact.high !== undefined ? [fact.low, fact.high] as const : null;
  const disabled = row.locked || pending;
  function step(direction: 1 | -1) {
    if (disabled || (direction < 0 && row.cents <= floor)) return;
    onAdjust(Math.max(floor, row.cents + direction * envelopeAdjustmentStep), true);
  }
  return <article className={styles.envelope} data-allocation-row={post} data-tone={visual.tone}
    data-locked={row.locked || undefined} data-selected={selected || undefined} data-receives-transfer={receivesTransfer || undefined}
    data-direction={delta > 0 ? "up" : delta < 0 ? "down" : undefined} data-under={row.cents < floor || undefined}>
    <div className={styles.envelopeHead}>
      <button type="button" className={styles.envelopeTitle} aria-label={"Régler " + name}
        aria-expanded={detailId ? selected : undefined} aria-controls={selected ? detailId : undefined}
        aria-pressed={detailId ? undefined : selected} title={name} onClick={onSelect}>
        <span className={styles.illustration} aria-hidden>
          <ClayIcon name={visual.icon} size={29} />
          {visual.portrait && <Image src={"/api/persona-portrait/" + visual.portrait} width={29} height={29}
            className={styles.portrait} alt="" unoptimized onError={event => { event.currentTarget.hidden = true; }} />}
        </span>
        <strong>{visual.label}</strong>
      </button>
      <LockButton locked={row.locked} label={name} onToggle={onLock} disabled={pending} />
    </div>
    <meter className="sr-only" aria-label={"Jauge " + name} aria-valuetext={eur(row.cents) +
      (row.locked ? " · verrouillée" : "") + (floor ? " · plancher " + eur(floor) : "")}
      min={0} max={Math.max(scale, row.cents)} value={row.cents} />
    <button type="button" className={styles.gauge + " " + styles.gaugeTrigger} tabIndex={-1}
      aria-label={"Ouvrir " + name} aria-expanded={detailId ? selected : undefined} onClick={onSelect}>
      <div className={styles.track}>
        <div className={styles.filled} style={{ height: level(row.cents) }}>
          <i className={styles.liquidSurface} />
        </div>
      </div>
      {range && <i className={styles.reference} style={{ bottom: level(range[0]), top: "calc(100% - " + level(range[1]) + ")" }} />}
      {floor > 0 && <i className={styles.floor} style={{ bottom: level(floor) }} />}
    </button>
    <div className={styles.envelopeControls}>
      <div className={styles.priceStack}>
        <AmountButton cents={row.cents} name={"Montant " + name} disabled={disabled} onCommit={onAdjust} keyboardStep={step} />
        <span className={styles.envelopeDelta}>{delta !== 0 && <>
          {delta > 0 ? <ArrowUp size={12} aria-hidden /> : <ArrowDown size={12} aria-hidden />}{signed(delta)}
        </>}</span>
      </div>
      <div className={styles.stepper}>
        <button type="button" aria-label={"Augmenter " + name + " de 5 €"} title="Augmenter de 5 €"
          disabled={disabled || row.cents >= maximumAllocation} onClick={() => step(1)}><ChevronUp size={15} aria-hidden /></button>
        <button type="button" aria-label={"Baisser " + name + " de 5 €"}
          title={row.cents <= floor ? "Plancher de " + eur(floor) + " atteint" : "Baisser de 5 €"}
          disabled={disabled || row.cents <= floor} onClick={() => step(-1)}><ChevronDown size={15} aria-hidden /></button>
      </div>
    </div>
    <small className={styles.envelopeReference}>{row.locked ? "Verrouillé" : row.cents > scale ? "Au-delà de l’échelle"
      : range ? eur(range[0]) + " – " + eur(range[1]) : "Estimé " + eur(fact.estimate)}</small>
  </article>;
}
