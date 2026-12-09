"use client";

import Image from "next/image";
import { useId, useState } from "react";
import { ChevronDown, Plus, Search } from "lucide-react";
import { consumableGroups, productRows, type ConsumableGroup } from "@/domain/phase2/consumables";
import { maximumCustomProducts, productCost, productReading, stockStates,
  type ActivityPlan, type ActivityPlanFacts, type InventoryKey, type ProductKey, type ProductOption, type StockState,
} from "@/domain/phase2/month-activity-plan";
import { allocationLabels } from "@/domain/phase2/month-allocation";
import { Price } from "./allocation-planning";
import { eur } from "./allocation-gauges";
import styles from "./allocation.module.css";

const catalogKeys = Object.keys(productRows) as ProductKey[];
const stockOptions = Object.entries(stockStates);
const normalize = (text: string) => text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().trim();
const date = new Intl.DateTimeFormat("fr-FR", { dateStyle: "medium", timeZone: "UTC" });

export function ConsumablesPlanner({ plan, facts, pending, onChange }: {
  plan: ActivityPlan; facts: ActivityPlanFacts; pending: boolean; onChange: (plan: ActivityPlan) => void;
}) {
  const [name, setName] = useState("");
  const [query, setQuery] = useState("");
  const [group, setGroup] = useState<ConsumableGroup | "all">("all");
  const [toBuy, setToBuy] = useState(false);
  const [selected, setSelected] = useState<InventoryKey>();
  const detailId = useId();
  const customKeys = (Object.keys(plan.products) as InventoryKey[]).filter(key => key.startsWith("product:"));
  const allRows = [...catalogKeys, ...customKeys].flatMap(key => {
    const product = productReading(key, plan);
    if (!product) return [];
    const option = plan.products[key];
    const reference = facts.references?.[key as ProductKey];
    return [{ key, product, option, reference }];
  });
  const queryTerms = normalize(query).split(/\s+/u).filter(Boolean);
  const visible = allRows.filter(({ product, option, reference }) => {
    const searchable = normalize([product.label, product.person, option?.format, ...(reference?.names ?? [])].join(" "));
    return (group === "all" || product.group === group) &&
      (!toBuy || option?.state === "buy" || option?.state === "soon") && queryTerms.every(term => searchable.includes(term));
  });
  const groups = Map.groupBy(visible, ({ product }) => product.group);
  const due = allRows.filter(({ option }) => option?.state === "buy" || option?.state === "soon").length;
  const update = (key: InventoryKey, fields: Partial<ProductOption>) =>
    onChange({ ...plan, products: { ...plan.products, [key]: { state: "unknown", ...plan.products[key], ...fields } } });

  return <>
    <header className={styles.inventoryToolbar}>
      <label className={styles.inventorySearch}><Search size={17} aria-hidden />
        <input type="search" aria-label="Rechercher un consommable" placeholder="Rechercher un produit ou une référence"
          value={query} onChange={event => setQuery(event.currentTarget.value)} />
      </label>
      <button type="button" className={styles.inventoryFilter} aria-pressed={toBuy} onClick={() => setToBuy(value => !value)}>
        Réachats <b>{due}</b></button>
      <nav className={styles.inventoryCategories} aria-label="Familles de consommables">
        <button type="button" aria-pressed={group === "all"} onClick={() => setGroup("all")}>Tout</button>
        {(Object.keys(consumableGroups) as ConsumableGroup[]).filter(key => key !== "custom" || customKeys.length > 0).map(key =>
          <button type="button" key={key} aria-pressed={group === key} onClick={() => setGroup(key)}>{consumableGroups[key]}</button>)}
      </nav>
    </header>
    {!visible.length && <p className={styles.inventoryEmpty} role="status">{toBuy ? "Aucun réachat pour ce filtre." : "Aucun consommable ne correspond à cette recherche."}</p>}
    {(Object.keys(consumableGroups) as ConsumableGroup[]).map(section => {
      const rows = groups.get(section);
      if (!rows) return null;
      return <section className={styles.inventoryGroup} key={section} aria-labelledby={"consumables-" + section}>
        <h2 id={"consumables-" + section}>{consumableGroups[section]}</h2>
        <div className={styles.productGrid}>{rows.map(({ key, product, option, reference }) => {
          const { label, art, person, declared } = product;
          const amount = productCost(key, plan, facts);
          const last = option?.boughtOn ?? reference?.date ?? facts.recentPurchases[key as ProductKey];
          const referenceName = option?.format || reference?.names.join(" · ");
          const active = selected === key;
          const state = option?.state ?? "unknown";
          return <article key={key} className={styles.productTile} data-stock={state} data-selected={active || undefined} aria-label={label}>
            <button type="button" className={styles.productHead} aria-expanded={active} aria-controls={active ? detailId : undefined}
              onClick={() => setSelected(active ? undefined : key)}>
              <Image src={art} alt="" width={59} height={59} unoptimized draggable={false} />
              <span className={styles.productTitle}>
                <strong>{label}</strong>
                <span className={styles.productMeta}>
                  {person && <span>{person}</span>}
                  {(reference?.uncertain || !declared && !reference && !facts.recentPurchases[key as ProductKey]) &&
                    <span className={styles.productSuggestion}>À confirmer</span>}
                </span>
                {referenceName && <span className={styles.productReference}>{referenceName}</span>}
              </span>
              <ChevronDown size={15} aria-hidden />
            </button>
            <div className={styles.productFooter}>
              <select aria-label={"État du stock · " + label} value={state} disabled={pending}
                onChange={event => update(key, { state: event.currentTarget.value as StockState })}>
                {stockOptions.map(([value, name]) => <option key={value} value={value}>{name}</option>)}
              </select>
              {amount.price !== undefined && <strong>{eur(amount.price)}</strong>}
            </div>
            {state === "buy" && <small className={styles.productImpact}>
              {amount.price === undefined ? "Prix à renseigner" : amount.additional ? eur(amount.additional) + " à ajouter" : "Déjà couvert"}
            </small>}
            {active && <div id={detailId} className={styles.productDetails}>
              {referenceName && <small>{referenceName}</small>}
              {last && <small>Dernier achat repéré le {date.format(new Date(last + "T12:00:00Z"))}</small>}
              <label>Format ou référence habituelle<input aria-label={"Format habituel · " + label}
                key={option?.format ?? ""} defaultValue={option?.format ?? ""} placeholder={reference?.names[0]}
                maxLength={65} disabled={pending} onBlur={event => {
                  const format = event.currentTarget.value.trim();
                  if (format !== (option?.format ?? "")) update(key, { format });
                }} /></label>
              <label>Date du dernier achat<input type="date" aria-label={"Date du dernier achat · " + label}
                value={last ?? ""} disabled={pending}
                onChange={event => update(key, { boughtOn: event.currentTarget.value || undefined })} /></label>
              {option?.custom ? <label>Enveloppe<select aria-label={"Enveloppe · " + label} value={option.custom.post} disabled={pending}
                onChange={event => update(key, { custom: { label, post: event.currentTarget.value === "groceries" ? "groceries" : "other-leisure" } })}>
                <option value="groceries">Courses</option><option value="other-leisure">Autres achats</option>
              </select></label> : <small>Enveloppe · {allocationLabels[product.post]}</small>}
              <div className={styles.planFields}>
                <Price label={"Prix · " + label} cents={amount.price} disabled={pending} onChange={price => update(key, { price })} />
                <Price label={"Déjà prévu · " + label} cents={option?.included ?? 0} disabled={pending}
                  onChange={included => update(key, { included })} />
              </div>
            </div>}
          </article>;
        })}</div>
      </section>;
    })}
    <form className={styles.addProduct} onSubmit={event => {
      event.preventDefault();
      const label = name.trim();
      if (!label || customKeys.length >= maximumCustomProducts) return;
      const key: InventoryKey = `product:${crypto.randomUUID()}`;
      update(key, { custom: { label, post: "groceries" } });
      setName("");
      setQuery("");
      setGroup("custom");
      setToBuy(false);
      setSelected(key);
    }}>
      <label>Nouveau consommable <input maxLength={65} value={name} onChange={event => setName(event.currentTarget.value)}
        placeholder="Nom du produit" /></label>
      <button type="submit" className={styles.secondary} disabled={pending || customKeys.length >= maximumCustomProducts || !name.trim()}>
        <Plus size={15} aria-hidden /> Ajouter</button>
    </form>
  </>;
}
