"use client";

import Link from "next/link";
import { useState } from "react";
import { ChevronDown, ChevronUp, Package, Plus } from "lucide-react";
import { ClayIcon } from "@/components/layout/clay-icon";
import { activityCost, activityRows, consumablesHref, emptyExtraIncome, extraIncomeTotal, productCost, productReading, productRows, stockStates,
  type ActivityKey, type ActivityPlan, type ActivityPlanFacts, type InventoryKey, type MarginKey, type ProductKey, type ProductOption, type StockState,
} from "@/domain/phase2/month-activity-plan";
import { maximumProjects, readAllocationAmount, type AllocationDraft, type AllocationProject } from "@/domain/phase2/month-allocation";
import { LockButton, eur } from "./allocation-gauges";
import styles from "./allocation.module.css";

const icons = { fontes: "car", servian: "car", loop: "car", adrien: "profiles", manon: "profiles", dieze: "activity", delivery: "delivery" } as const;
const activityKeys = Object.keys(activityRows) as ActivityKey[];
const productKeys = Object.keys(productRows) as ProductKey[];
const destinations = { clothes: "Vêtements", friends: "Sortie entre amis", reserve: "Réserve", saving: "Cagnotte" } as const;

function Price({ label, cents, disabled, onChange }: { label: string; cents?: number; disabled: boolean; onChange: (value: number) => void }) {
  const [editing, setEditing] = useState<string>();
  const value = editing ?? (cents === undefined ? "" : (cents / 100).toFixed(2).replace(".", ","));
  const invalid = editing !== undefined && readAllocationAmount(editing) === null;
  return <label className={styles.planPrice}>{label}
    <span><input aria-label={label} aria-invalid={invalid || undefined} placeholder="À chiffrer" inputMode="decimal" maxLength={9}
      disabled={disabled} value={value}
      onChange={event => setEditing(event.currentTarget.value)}
      onKeyDown={event => {
        if (event.key === "Enter") event.currentTarget.blur();
        if (event.key === "Escape") setEditing(undefined);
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

export function ActivityPlanner({ plan, facts, basis, pending, onChange, active }: {
  plan: ActivityPlan; facts: ActivityPlanFacts; basis: AllocationDraft["basis"]; pending: boolean;
  onChange: (plan: ActivityPlan) => void; active: boolean;
}) {
  const [selected, select] = useState<ActivityKey>("fontes");
  const option = plan.activities[selected] ?? { count: 0 };
  const selectedCost = activityCost(selected, plan, facts, basis);
  const meal = selected === "adrien" || selected === "manon";
  const sharedCount = (plan.activities.adrien?.count ?? 0) + (plan.activities.manon?.count ?? 0);
  const totalUsed = facts.meals.adrien.used + facts.meals.manon.used;
  const update = (key: ActivityKey, fields: Partial<typeof option>) => onChange({
    ...plan, activities: { ...plan.activities, [key]: { count: 0, ...plan.activities[key], ...fields } },
  });
  return <div className={styles.planContent} data-allocation-focus-body="" hidden={!active}>
    <div className={styles.activityGrid}>{activityKeys.map(key => {
      const { label, unit } = activityRows[key];
      const cost = activityCost(key, plan, facts, basis);
      const count = plan.activities[key]?.count ?? 0;
      const work = key === "adrien" || key === "manon";
      const isRange = cost.low !== cost.high && cost.low !== undefined && cost.high !== undefined;
      return <div key={key} className={styles.activityTile} data-selected={selected === key || undefined}>
        <button type="button" aria-pressed={selected === key} onClick={() => select(key)}>
          <ClayIcon name={icons[key]} size={20} /><span><b>{label}</b>
          <small>{work && count > 0 ? cost.used + " utilisés · " + (cost.used > count ? (cost.used - count) + " au-delà" : cost.remaining + " possibles")
            : isRange ? eur(cost.low!) + " – " + eur(cost.high!) + " / " + unit
            : cost.known ? eur(cost.unit) + " / " + unit : key === "dieze" ? "Billet 15–20 € · extras à chiffrer" : "Coût à chiffrer"}</small></span>
        </button>
        <Count label={label} value={count} max={work ? plan.workShared ? 3 - sharedCount + count : 31 : 60}
          disabled={pending} onChange={next => { select(key); update(key, { count: next }); }} />
      </div>;
    })}</div>
    <div className={styles.planDetail} key={selected}>
      <strong>{activityRows[selected].label}
        {selectedCost.remaining > 0 && selectedCost.known && <span> · {eur(selectedCost.cost)} à prévoir</span>}</strong>
      {selected === "dieze" ? <div className={styles.planFields}>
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
      </div> : null}
      <div className={styles.planFields}>
        {selected !== "dieze" && selected !== "delivery" && <Price label={meal ? "Prix par déjeuner" : "Carburant par trajet"}
          cents={option.price ?? facts.prices[selected]} disabled={pending} onChange={price => update(selected, { price })} />}
        <Price label="Déjà prévu dans l’enveloppe" cents={option.included ?? (meal ? facts.meals[selected].included : 0)}
          disabled={pending} onChange={included => update(selected, { included })} />
        {meal && <>
          <Price label={selected === "adrien" ? "Swile par déjeuner" : "Edenred par déjeuner"}
            cents={option.wallet ?? facts.meals[selected].wallet} disabled={pending} onChange={wallet => update(selected, { wallet })} />
          <button type="button" className={styles.secondary} disabled={pending || plan.workShared}
            onClick={() => update(selected, { count: 3 })}>Limiter à 3</button>
          <label className={styles.planCheck}><input type="checkbox" checked={plan.workShared} disabled={pending || !plan.workShared && sharedCount > 3}
            onChange={event => onChange({ ...plan, workShared: event.currentTarget.checked })} /> Plafond commun de 3</label>
        </>}
      </div>
      <small>{meal && plan.workShared && <>{totalUsed} utilisés sur 3 pour le couple · </>}
        {selectedCost.walletPart !== undefined && selectedCost.bankPart !== undefined && selectedCost.remaining > 0 &&
          <>{eur(selectedCost.walletPart)} en titres estimés · {eur(selectedCost.bankPart)} sur le compte · </>}
        {selectedCost.known && (selectedCost.remaining > 0 || selectedCost.delta < 0)
          ? <>{selectedCost.delta < 0 ? eur(-selectedCost.delta) + " libérés dans l’enveloppe"
            : eur(selectedCost.delta) + " de plus dans le budget"}</>
          : selected === "loop" ? "Compte ce week-end ici quand les deux visites partagent un trajet."
          : "Indique la part que le budget couvre déjà."}</small>
    </div>
  </div>;
}

export function ConsumablesPlanner({ plan, facts, pending, onChange, month }: {
  plan: ActivityPlan; facts: ActivityPlanFacts; pending: boolean; onChange: (plan: ActivityPlan) => void; month: string;
}) {
  const date = new Intl.DateTimeFormat("fr-FR", { dateStyle: "medium", timeZone: "UTC" });
  const [name, setName] = useState("");
  const keys = [...new Set([...productKeys, ...Object.keys(plan.products) as InventoryKey[]])];
  const update = (key: InventoryKey, fields: Partial<ProductOption>) =>
    onChange({ ...plan, products: { ...plan.products, [key]: { state: "enough", ...plan.products[key], ...fields } } });
  return <>
    <form className={styles.addProduct} onSubmit={event => {
      event.preventDefault();
      const label = name.trim();
      if (!label || keys.length >= 35) return;
      update(`product:${crypto.randomUUID()}`, { custom: { label, post: "groceries" } });
      setName("");
    }}>
      <label>Nouveau consommable <input maxLength={65} value={name} onChange={event => setName(event.currentTarget.value)}
        placeholder="Ex. Sacs-poubelle" /></label>
      <button type="submit" className={styles.secondary} disabled={pending || keys.length >= 35 || !name.trim()}>
        <Plus size={15} aria-hidden /> Ajouter</button>
    </form>
    <div className={styles.productGrid}>
    {keys.map(key => {
      const product = productReading(key, plan);
      if (!product) return null;
      const { label } = product, option = plan.products[key], amount = productCost(key, plan, facts);
      const last = option?.boughtOn ?? facts.recentPurchases[key as ProductKey];
      return <article key={key} className={styles.productTile} data-stock={option?.state ?? "enough"}>
        <div><Package size={23} aria-hidden /><strong>{label}</strong>
          <b>{amount.price === undefined ? "Prix à renseigner" : eur(amount.price)}</b></div>
        <small>{last ? "Dernier achat repéré le " + date.format(new Date(last + "T12:00:00Z")) : "Date du dernier achat à confirmer"}</small>
        <label>État du stock · {label}<select value={option?.state ?? "enough"} disabled={pending}
          onChange={event => update(key, { state: event.currentTarget.value as StockState })}>
          {Object.entries(stockStates).map(([key, text]) => <option key={key} value={key}>{text}</option>)}
        </select></label>
        <label>Format habituel<input aria-label={"Format habituel · " + label} key={option?.format ?? ""} defaultValue={option?.format ?? ""}
          maxLength={65} disabled={pending} onBlur={event => {
            const format = event.currentTarget.value.trim();
            if (format !== (option?.format ?? "")) update(key, { format });
          }} /></label>
        <label>Date du dernier achat<input type="date" aria-label={"Date du dernier achat · " + label}
          value={last ?? ""} disabled={pending}
          onChange={event => update(key, { boughtOn: event.currentTarget.value || undefined })} /></label>
        {option?.custom && <label>Enveloppe<select aria-label={"Enveloppe · " + label} value={option.custom.post} disabled={pending}
          onChange={event => update(key, { custom: { label, post: event.currentTarget.value === "groceries" ? "groceries" : "other-leisure" } })}>
          <option value="groceries">Courses</option><option value="other-leisure">Autres achats</option>
        </select></label>}
        <div className={styles.planFields}>
          <Price label={"Prix · " + label} cents={amount.price} disabled={pending} onChange={price => update(key, { price })} />
          <Price label={"Déjà prévu · " + label} cents={option?.included ?? 0} disabled={pending} onChange={included => update(key, { included })} />
        </div>
        {option?.state === "buy" && amount.price !== undefined && <small>{eur(amount.additional)} à ajouter au budget de {month}</small>}
      </article>;
    })}
    </div>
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
