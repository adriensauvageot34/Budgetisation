"use client";

import Link from "next/link";
import { useState } from "react";
import { ChevronDown, ChevronUp, Plus } from "lucide-react";
import { ClayIcon } from "@/components/layout/clay-icon";
import { activityContributions, activityCost, activityMarginPosts, activityRows, consumablesHref, emptyExtraIncome, extraIncomeTotal, productReading,
  type ActivityKey, type ActivityOption, type ActivityPlan, type ActivityPlanFacts, type InventoryKey, type MarginKey,
} from "@/domain/phase2/month-activity-plan";
import { allocationLabels, maximumProjects, readAllocationAmount, type AllocationDraft, type AllocationPost, type AllocationProject } from "@/domain/phase2/month-allocation";
import { LockButton, MiniGauge, eur } from "./allocation-gauges";
import styles from "./allocation.module.css";

const icons = { fontes: "car", servian: "car", loop: "car", adrien: "profiles", manon: "profiles", dieze: "activity", delivery: "delivery" } as const;
const destinations = { clothes: "Vêtements", friends: "Sortie entre amis", reserve: "Réserve", saving: "Cagnotte" } as const;

export function Price({ label, cents, disabled, onChange }: { label: string; cents?: number; disabled: boolean; onChange: (value: number) => void }) {
  const [editing, setEditing] = useState<string>();
  const value = editing ?? (cents === undefined ? "" : (cents / 100).toFixed(2).replace(".", ","));
  const invalid = editing !== undefined && readAllocationAmount(editing) === null;
  return <label className={styles.planPrice}>{label}
    <span><input aria-label={label} aria-invalid={invalid || undefined} placeholder="À chiffrer" inputMode="decimal" maxLength={9}
      disabled={disabled} value={value}
      onChange={event => setEditing(event.currentTarget.value)}
      onKeyDown={event => {
        if (event.key === "Enter") event.currentTarget.blur();
        if (event.key === "Escape" && editing !== undefined) {
          event.stopPropagation();
          setEditing(undefined);
        }
      }}
      onBlur={() => {
        if (editing === undefined) return;
        const next = readAllocationAmount(editing);
        if (next !== null && next <= 99_999_999) onChange(next);
        setEditing(undefined);
      }} /><span aria-hidden>€</span></span>
  </label>;
}

function Count({ label, value, max, disabled, onChange, min = 0 }: {
  label: string; value: number; max: number; min?: number; disabled: boolean; onChange: (count: number) => void;
}) {
  return <div className={styles.planCounter} role="group" aria-label={label}>
    <output aria-label={label}>{value}</output>
    <div><button type="button" aria-label={"Augmenter · " + label} disabled={disabled || value >= max} onClick={() => onChange(value + 1)}>
      <ChevronUp size={15} aria-hidden /></button>
    <button type="button" aria-label={"Réduire · " + label} disabled={disabled || value <= min} onClick={() => onChange(value - 1)}>
      <ChevronDown size={15} aria-hidden /></button></div>
  </div>;
}

const activitiesByEnvelope: Partial<Record<AllocationPost, readonly ActivityKey[]>> = {
  activities: ["dieze", "fontes", "servian", "loop"],
  vehicle: ["fontes", "servian", "loop"],
  "work-adrien": ["adrien"],
  "work-manon": ["manon"],
  "household-restaurants": ["delivery"],
};

export function EnvelopeActivities({ post, plan, facts, basis, parentAmount, pending, onChange }: {
  post: AllocationPost; plan: ActivityPlan; facts: ActivityPlanFacts; basis: AllocationDraft["basis"];
  parentAmount: number; pending: boolean; onChange: (plan: ActivityPlan) => void;
}) {
  const [selected, select] = useState<ActivityKey | "clothes" | "friends">();
  const manual = post === activityMarginPosts.clothes ? "clothes" : post === activityMarginPosts.friends ? "friends" : undefined;
  const keys = activitiesByEnvelope[post] ?? [];
  const visible = post === "vehicle" && plan.dieze.uber && (plan.activities.dieze?.count ?? 0) > 0
    ? [...keys, "dieze" as const] : keys;
  const options = visible.map(key => {
    const amount = activityCost(key, plan, facts, basis);
    return { key, amount, count: plan.activities[key]?.count ?? 0, parts: activityContributions(key, plan, amount) };
  });
  const active = options.filter(row => row.count > 0);
  const available = options.filter(row => row.count === 0);
  const sharedCount = (plan.activities.adrien?.count ?? 0) + (plan.activities.manon?.count ?? 0);
  const totalUsed = facts.meals.adrien.used + facts.meals.manon.used;
  const selectedActivity = options.find(row => row.key === selected);

  function update(key: ActivityKey, fields: Partial<ActivityOption>) {
    onChange({ ...plan, activities: { ...plan.activities, [key]: { count: 0, ...plan.activities[key], ...fields } } });
  }
  function remove(key: ActivityKey) {
    const { [key]: _removed, ...activities } = plan.activities;
    onChange({ ...plan, activities });
  }
  function editManual(cents: number) {
    if (manual) onChange({ ...plan, margin: { ...plan.margin, [manual]: cents } });
  }
  function countLimit(key: ActivityKey) {
    return key === "adrien" || key === "manon"
      ? plan.workShared ? 3 - sharedCount + (plan.activities[key]?.count ?? 0) : 31
      : 60;
  }

  return <>
    {(available.length > 0 || manual && plan.margin[manual] === 0) && <div className={styles.activityCatalog} aria-label="Activités et habitudes à ajouter">
      {available.map(({ key, amount }) => {
        const { label, unit, post: destination } = activityRows[key];
        return <button type="button" className={styles.activityChoice} key={key} disabled={pending || countLimit(key) <= 0}
          onClick={() => { select(key); update(key, { count: 1 }); }} aria-label={"Ajouter " + label}>
          <ClayIcon name={icons[key]} size={27} />
          <span><b>{label}</b><small>{amount.low !== undefined && amount.high !== undefined && amount.low !== amount.high
            ? eur(amount.low) + " – " + eur(amount.high) + " / " + unit
            : amount.known ? eur(amount.unit) + " / " + unit : key === "dieze" ? "Billet 15–20 € · extras à chiffrer" : "Coût à chiffrer"}</small>
            {destination !== post && <small>Alimente {allocationLabels[destination]}</small>}</span>
          <Plus size={15} aria-hidden />
        </button>;
      })}
      {manual && plan.margin[manual] === 0 && <button type="button" className={styles.activityChoice} aria-pressed={selected === manual}
        onClick={() => select(selected === manual ? undefined : manual)} disabled={pending}>
        <ClayIcon name={manual === "clothes" ? "clothing" : "activity"} size={27} />
        <span><b>{destinations[manual]}</b><small>Montant libre</small></span><Plus size={15} aria-hidden />
      </button>}
    </div>}
    {(active.length > 0 || manual && plan.margin[manual] > 0) && <div className={styles.subGaugeGrid} aria-label="Sous-jauges prévues">
      {active.map(({ key, amount, count, parts }) => <article className={styles.subGaugeTile} key={key}>
        <button type="button" className={styles.subGaugeTrigger} aria-expanded={selected === key}
          onClick={() => select(selected === key ? undefined : key)}>
          <MiniGauge amount={amount.known ? parts.find(part => part.post === post)?.cost ?? amount.cost : null} ceiling={parentAmount} />
          <span><b>{activityRows[key].label}</b>
            <small>{amount.known ? eur(amount.cost) + " au total" : "Coût à chiffrer"}</small>
            {parts.filter(part => part.cost > 0 || part.additional < 0).map(part => <small key={part.post}>
              {allocationLabels[part.post]} <b>{eur(part.cost)}</b>{part.additional === 0 && part.cost > 0 && " · couvert"}
            </small>)}</span>
          <ChevronDown size={14} aria-hidden />
        </button>
        <Count label={activityRows[key].label} value={count} min={1} max={countLimit(key)}
          disabled={pending} onChange={next => update(key, { count: next })} />
      </article>)}
      {manual && plan.margin[manual] > 0 && <article className={styles.subGaugeTile}>
        <button type="button" className={styles.subGaugeTrigger} aria-expanded={selected === manual}
          onClick={() => select(selected === manual ? undefined : manual)}>
          <MiniGauge amount={plan.margin[manual]} ceiling={parentAmount} />
          <span><b>{destinations[manual]}</b><small>{eur(plan.margin[manual])} prévus</small></span><ChevronDown size={14} aria-hidden />
        </button>
      </article>}
    </div>}
    {manual && selected === manual && <div className={styles.planDetail}>
      <div className={styles.planFields}>
        <Price label={destinations[manual] + " · montant prévu"} cents={plan.margin[manual] || undefined} disabled={pending} onChange={editManual} />
        {plan.margin[manual] > 0 && <button type="button" className={styles.secondary} disabled={pending}
          onClick={() => { editManual(0); select(undefined); }}>Retirer</button>}
      </div>
    </div>}
    {selectedActivity && (() => {
      const { key, amount } = selectedActivity;
      const option = plan.activities[key];
      const meal = key === "adrien" || key === "manon";
      return <div className={styles.planDetail} key={key}>
        <div className={styles.activityDetailHead}><strong>{activityRows[key].label}</strong>
          {option?.count ? <button type="button" className={styles.secondary} disabled={pending}
            onClick={() => { remove(key); select(undefined); }}>Retirer</button> : null}
        </div>
        {key === "dieze" && <div className={styles.planFields}>
          <Count label="Participants au Dièze" value={plan.dieze.people} max={20} min={1} disabled={pending}
            onChange={people => onChange({ ...plan, dieze: { ...plan.dieze, people } })} />
          <Price label="Bouteille et diluants · groupe" cents={plan.dieze.supplies} disabled={pending}
            onChange={supplies => onChange({ ...plan, dieze: { ...plan.dieze, supplies } })} />
          <Price label="Deux verres · par personne" cents={plan.dieze.drinks} disabled={pending}
            onChange={drinks => onChange({ ...plan, dieze: { ...plan.dieze, drinks } })} />
          <label className={styles.planCheck}><input type="checkbox" checked={plan.dieze.uber} disabled={pending}
            onChange={event => onChange({ ...plan, dieze: { ...plan.dieze, uber: event.currentTarget.checked } })} /> Uber retour</label>
          {plan.dieze.uber && <Price label="Uber retour · groupe" cents={plan.dieze.ride} disabled={pending}
            onChange={ride => onChange({ ...plan, dieze: { ...plan.dieze, ride } })} />}
        </div>}
        <div className={styles.planFields}>
          {key !== "dieze" && key !== "delivery" && <Price label={meal ? "Prix par déjeuner" : "Carburant par trajet"}
            cents={option?.price ?? facts.prices[key]} disabled={pending} onChange={price => update(key, { price })} />}
          <Price label="Déjà prévu dans l’enveloppe" cents={option?.included ?? (meal ? facts.meals[key].included : 0)}
            disabled={pending} onChange={included => update(key, { included })} />
          {meal && <>
            <Price label={key === "adrien" ? "Swile par déjeuner" : "Edenred par déjeuner"}
              cents={option?.wallet ?? facts.meals[key].wallet} disabled={pending} onChange={wallet => update(key, { wallet })} />
            <button type="button" className={styles.secondary} disabled={pending || plan.workShared}
              onClick={() => update(key, { count: 3 })}>Limiter à 3</button>
            <label className={styles.planCheck}><input type="checkbox" checked={plan.workShared} disabled={pending || !plan.workShared && sharedCount > 3}
              onChange={event => onChange({ ...plan, workShared: event.currentTarget.checked })} /> Plafond commun de 3</label>
          </>}
        </div>
        <small>{meal && <>{plan.workShared ? totalUsed + " utilisés sur 3 pour le couple" : amount.used + " utilisés · " + amount.remaining + " encore prévus"} · </>}
          {amount.walletPart !== undefined && amount.bankPart !== undefined && amount.remaining > 0 &&
            <>{eur(amount.walletPart)} en titres estimés · {eur(amount.bankPart)} sur le compte · </>}
          {amount.known && (amount.remaining > 0 || amount.delta < 0)
            ? amount.delta < 0 ? eur(-amount.delta) + " libérés dans l’enveloppe" : eur(amount.delta) + " de plus dans le budget"
            : key === "loop" ? "Compte ce week-end ici quand les deux visites partagent un trajet." : "Indique la part que le budget couvre déjà."}
        </small>
      </div>;
    })()}
  </>;
}

export function ConsumablesSummary({ plan, month }: { plan: ActivityPlan; month: string }) {
  const list = (Object.keys(plan.products) as InventoryKey[]).filter(key => plan.products[key]?.state === "buy");
  return <div className={styles.planSummary} data-brief-level="2">
    {list.length > 0 && <span>{list.flatMap(key => productReading(key, plan)?.label ?? []).join(" · ")}</span>}
    <Link href={consumablesHref(month)} prefetch={false}>Gérer les consommables →</Link>
  </div>;
}

export function MarginPlanner({ plan, facts, draft, pending, free, onChange, onReserve, onSaving, onRealize, active }: {
  plan: ActivityPlan; facts: ActivityPlanFacts; draft: AllocationDraft; pending: boolean; free: number | null;
  onChange: (plan: ActivityPlan) => void; onReserve: (amount: number) => void;
  onSaving: (id: string, amount: number, lock?: boolean) => void; onRealize: () => void; active: boolean;
}) {
  const [goal, setGoal] = useState(facts.savings.find(item => item.travel)?.id ?? facts.savings[0]?.id ?? "");
  const [forecast, setForecast] = useState(!!plan.extra);
  const extra = plan.extra ?? emptyExtraIncome();
  const hypotheticalGoal = extra.goalId ?? goal;
  const amount = extraIncomeTotal(extra);
  const saving = draft.projects.find(row => row.marginGoal === goal);
  const missingGoal = extra.destinations.saving > 0 && !extra.goalId;
  const displayedGoal = forecast ? hypotheticalGoal : goal;
  function updateExtra(fields: Partial<typeof extra>) {
    onChange({ ...plan, extra: { ...extra, ...fields } });
  }
  return <div className={styles.planContent} data-allocation-focus-body="" hidden={!active}>
    <div className={styles.marginSwitch}>
      <label className={styles.planCheck}><input type="checkbox" checked={forecast}
        onChange={event => setForecast(event.currentTarget.checked)} /> Préparer une rentrée incertaine</label>
      <strong>{forecast ? eur(extra.resources - amount) + " à répartir si elle arrive"
        : free === null ? "Marge à confirmer" : eur(Math.max(0, free)) + " encore à répartir"}</strong>
    </div>
    {forecast && <Price label="Rentrée éventuelle" cents={extra.resources} disabled={pending}
      onChange={resources => updateExtra({ resources, goalId: hypotheticalGoal || undefined })} />}
    <div className={styles.marginGrid}>
      {(Object.keys(destinations) as MarginKey[]).map(key => {
        const value = forecast ? extra.destinations[key] : key === "reserve" ? draft.minimum : key === "saving" ? saving?.cents ?? 0 : plan.margin[key];
        function change(cents: number) {
          if (forecast) updateExtra({ destinations: { ...extra.destinations, [key]: cents }, goalId: hypotheticalGoal || undefined });
          else if (key === "reserve") onReserve(cents);
          else if (key === "saving") onSaving(goal, cents);
          else onChange({ ...plan, margin: { ...plan.margin, [key]: cents } });
        }
        return <div key={key}>
          {key === "saving" && <label>Cagnotte
            <select aria-label="Cagnotte de destination" value={displayedGoal} disabled={pending || !facts.savings.length}
              onChange={event => forecast ? updateExtra({ goalId: event.currentTarget.value }) : setGoal(event.currentTarget.value)}>
              {facts.savings.length ? facts.savings.map(item => <option key={item.id} value={item.id}>{item.label}</option>)
                : <option value="">Aucune cagnotte disponible</option>}
            </select></label>}
          <Price key={key === "saving" ? displayedGoal : key} label={key === "saving" ? "Montant à réserver"
            : key === "reserve" && !forecast ? "Minimum à garder" : destinations[key]} cents={value}
            disabled={pending || key === "saving" && (!displayedGoal || !forecast && (saving?.locked === true || !saving && draft.projects.length >= maximumProjects))}
            onChange={change} />
          {key === "saving" && !forecast && saving && <LockButton locked={saving.locked} label={saving.label} disabled={pending}
            onToggle={() => onSaving(goal, saving.cents, !saving.locked)} />}
        </div>;
      })}
    </div>
    <small>{forecast ? "Cette simulation reste à part jusqu’à ce que la marge réelle permette de l’appliquer."
      : "La réserve reste sur le disponible. Une cagnotte réservée réduit le disponible du mois."}</small>
    {forecast && <button className={styles.secondary} type="button" disabled={pending || missingGoal || amount <= 0 ||
      amount > extra.resources || free === null || amount > free} onClick={onRealize}><Plus size={14} aria-hidden /> Affecter avec la marge disponible</button>}
  </div>;
}
