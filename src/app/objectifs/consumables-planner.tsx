"use client";

import Image from "next/image";
import { useId, useLayoutEffect, useRef, useState } from "react";
import { Check, ChevronDown, Minus, Plus, Search, X } from "lucide-react";
import { consumableGroups, productRows, type ConsumableGroup } from "@/domain/phase2/consumables";
import { maximumCustomProducts, productCost, productReading, stockStates,
  type ActivityPlan, type ActivityPlanFacts, type ConsumableStock, type InventoryKey, type ProductKey, type ProductOption,
  type StockObservation,
} from "@/domain/phase2/month-activity-plan";
import { allocationLabels } from "@/domain/phase2/month-allocation";
import type { ConsumableReceipt } from "@/domain/phase2/consumable-tracking";
import { ProductTracking } from "./consumables-tracking";
import { consumableArtFraming } from "./consumable-art-framing";
import { Price } from "./allocation-planning";
import { eur } from "./allocation-gauges";
import shared from "./allocation.module.css";
import styles from "./consumables.module.css";

const catalogKeys = Object.keys(productRows) as ProductKey[];
const families = Object.entries(consumableGroups) as [ConsumableGroup, string][];
const stockOptions = { unknown: "À vérifier", enough: "En stock", soon: "Bientôt", empty: "Épuisé" } as const;
const views = { all: "Tout", unknown: "À vérifier", soon: "Bientôt", empty: "Épuisés", buy: "À acheter", enough: "En stock" } as const;
const normalize = (text: string) => text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().trim();
const date = new Intl.DateTimeFormat("fr-FR", { dateStyle: "medium", timeZone: "UTC" });
const dateLabel = (iso: string) => date.format(new Date(iso + "T12:00:00Z"));

export function ConsumablesPlanner({ plan, facts, stock, pending, selected, jump, onSelect, onChange, onObserve, month, today, onPurchase }: {
  plan: ActivityPlan; facts: ActivityPlanFacts; stock: ConsumableStock; pending: boolean;
  selected?: InventoryKey; jump: number; onSelect: (key?: InventoryKey) => void;
  onChange: (plan: ActivityPlan, observation?: { key: InventoryKey; row: StockObservation }) => void;
  onObserve: (key: InventoryKey, row: StockObservation) => void;
  month: string; today: string; onPurchase: (key: InventoryKey, receipt: ConsumableReceipt) => void;
}) {
  const [adding, setAdding] = useState(false);
  const [query, setQuery] = useState("");
  const [group, setGroup] = useState<ConsumableGroup | "all">("all");
  const [view, setView] = useState<keyof typeof views>("all");
  const [stockMenu, setStockMenu] = useState<InventoryKey>();
  const root = useRef<HTMLElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const detailId = useId();
  const customKeys = (Object.keys(plan.products) as InventoryKey[]).filter(key => key.startsWith("product:"));
  const queryTerms = normalize(query).split(/\s+/u).filter(Boolean);
  const allRows = [...catalogKeys, ...customKeys].flatMap(key => {
    const product = productReading(key, plan);
    if (!product) return [];
    const option = plan.products[key];
    const reference = facts.references?.[key as ProductKey];
    const planned = option?.state === "buy";
    const observation = stock[key];
    const state = observation?.state ?? (option?.state === "buy" ? "unknown" : option?.state) ?? "unknown";
    const matching = normalize([product.label, product.person, option?.format, ...(reference?.names ?? [])].join(" "));
    const inView = (group === "all" || product.group === group)
      && (view === "all" || (view === "buy" ? planned : state === view)) && queryTerms.every(term => matching.includes(term));
    return [{ key, product, option, reference, planned, observation, state, inView }];
  });
  const visible = allRows.filter(row => row.inView || row.key === selected);
  const groups = Map.groupBy(visible, ({ product }) => product.group);
  const counts = {
    all: allRows.length,
    unknown: allRows.filter(row => row.state === "unknown").length,
    soon: allRows.filter(row => row.state === "soon").length,
    empty: allRows.filter(row => row.state === "empty").length,
    buy: allRows.filter(row => row.planned).length,
    enough: allRows.filter(row => row.state === "enough").length,
  };

  function update(key: InventoryKey, fields: Partial<ProductOption>, observation?: StockObservation) {
    const previous = plan.products[key];
    if (previous && Object.entries(fields).every(([name, value]) => previous[name as keyof ProductOption] === value)) return;
    onChange({ ...plan, products: { ...plan.products, [key]: { state: "unknown", ...previous, ...fields } } },
      observation && { key, row: observation });
  }
  useLayoutEffect(() => {
    if (!selected) return;
    const card = root.current?.querySelector<HTMLElement>("[data-product][data-selected]");
    const grid = card?.parentElement;
    if (!card || !grid) return;
    function fitRows() {
      if (!grid || !card) return;
      const style = getComputedStyle(grid);
      const row = parseFloat(style.getPropertyValue("--compact-row"));
      if (!row) return;
      const gap = parseFloat(style.rowGap) || 0;
      const span = Math.ceil((card.getBoundingClientRect().height + gap) / (row + gap));
      card.style.setProperty("--detail-rows", String(span));
    }
    fitRows();
    const resize = new ResizeObserver(fitRows);
    resize.observe(card);
    card.scrollIntoView({ block: "nearest", behavior: "instant" });
    if (jump) card.querySelector<HTMLButtonElement>("[data-product-trigger]")?.focus({ preventScroll: true });
    return () => {
      resize.disconnect();
      card.style.removeProperty("--detail-rows");
    };
  }, [selected, jump]);

  function closeDetails() {
    const trigger = root.current?.querySelector<HTMLButtonElement>("[data-product][data-selected] [data-product-trigger]");
    trigger?.focus({ preventScroll: true });
    onSelect();
    requestAnimationFrame(() => { if (trigger?.isConnected) trigger.scrollIntoView({ block: "nearest" }); });
  }

  return <section ref={root} className={styles.catalog} aria-label="Liste des consommables"
    onKeyDown={event => {
      if (event.key === "Escape" && selected) {
        event.preventDefault();
        closeDetails();
      }
    }}>
    <header className={styles.toolbar}>
      <div className={styles.searchRow}>
        <label className={styles.search}><Search size={17} aria-hidden />
          <input ref={search} type="search" aria-label="Rechercher un consommable" placeholder="Rechercher un produit ou une référence"
            value={query} onChange={event => { setQuery(event.currentTarget.value); onSelect(); }} />
        </label>
        <button ref={addButton} type="button" className={styles.addButton} aria-expanded={adding}
          disabled={pending || customKeys.length >= maximumCustomProducts} onClick={() => setAdding(open => !open)}>
          <Plus size={16} aria-hidden /> Produit
        </button>
      </div>
      {adding && <form className={styles.addForm} onSubmit={event => {
        event.preventDefault();
        const label = String(new FormData(event.currentTarget).get("product") ?? "").trim();
        if (!label || pending || customKeys.length >= maximumCustomProducts) return;
        const key: InventoryKey = `product:${crypto.randomUUID()}`;
        onObserve(key, { state: "unknown", custom: { label, post: "groceries" } });
        setAdding(false);
        setQuery("");
        setGroup("custom");
        setView("all");
        onSelect(key);
      }}>
        <label>Nouveau consommable <input name="product" maxLength={65} required placeholder="Nom du produit" /></label>
        <button type="submit" className={shared.primary}>Ajouter</button>
        <button type="button" className={shared.secondary} onClick={() => { setAdding(false); addButton.current?.focus(); }}>Fermer</button>
      </form>}
      <nav className={styles.views} aria-label="État des consommables">
        {(Object.keys(views) as (keyof typeof views)[]).map(key =>
          <button type="button" key={key} aria-pressed={key === view} onClick={() => { setView(key); onSelect(); }}>
            {views[key]} <b>{counts[key]}</b>
          </button>)}
      </nav>
      <nav className={styles.families} aria-label="Familles de consommables">
        <button type="button" aria-pressed={group === "all"} onClick={() => { setGroup("all"); onSelect(); }}>Toutes les familles</button>
        {families.filter(([key]) => key !== "custom" || customKeys.length > 0).map(([key, label]) =>
          <button type="button" key={key} aria-pressed={group === key} onClick={() => { setGroup(key); onSelect(); }}>{label}</button>)}
      </nav>
    </header>
    {!visible.length && <div className={styles.empty}>
      <p role="status">{view === "buy" && !query ? "Aucun réachat prévu pour ce filtre." : "Aucun consommable pour ces filtres."}</p>
      <button type="button" className={shared.secondary} onClick={() => { setView("all"); setGroup("all"); setQuery(""); search.current?.focus(); }}>
        Revenir à tous les produits
      </button>
    </div>}
    {families.map(([section, title]) => {
      const rows = groups.get(section);
      if (!rows) return null;
      const focused = rows.some(row => row.key === selected);
      return <section className={styles.family} key={section} aria-labelledby={"consumables-" + section}>
        <h2 id={"consumables-" + section}>{title} <small>{rows.length}</small></h2>
        <div className={styles.grid} data-focused={focused || undefined}>{rows.map(({ key, product, option, reference, planned, observation, state, inView }) => {
          const { label, art, person, declared } = product;
          const amount = productCost(key, plan, facts);
          const last = [option?.boughtOn, reference?.date, facts.recentPurchases[key as ProductKey]].filter(Boolean).sort().at(-1);
          const referenceName = option?.format || reference?.names.join(" · ");
          const active = selected === key;
          const uncertain = reference?.uncertain || !declared && !reference && !facts.recentPurchases[key as ProductKey];
          const quantity = option?.quantity ?? 1;
          const opened = state !== "empty" && !!observation?.openedOn;
          return <article key={key} className={styles.card} data-product={key} data-stock={state} data-planned={planned || undefined}
            data-selected={active || undefined} aria-label={label}>
            <div className={styles.cardSummary}>
              <button type="button" className={styles.cardHead} aria-expanded={active} aria-controls={active ? detailId : undefined}
                data-product-trigger="" onClick={() => { setStockMenu(undefined); if (active) closeDetails(); else onSelect(key); }}>
                <span className={styles.artFrame} aria-hidden="true">
                  <Image className={styles.productArt} src={art} alt="" width={140} height={140} unoptimized draggable={false}
                    style={{ transform: consumableArtFraming[art] }} />
                </span>
                <span className={styles.title}>
                  <strong>{label}</strong>
                  {person && <span className={styles.person}><Image src={"/api/persona-portrait/" + person.toLowerCase()}
                    width={19} height={19} alt="" unoptimized onError={event => { event.currentTarget.hidden = true; }} />{person}</span>}
                </span>
                <ChevronDown size={16} aria-hidden />
              </button>
              <div className={styles.cardStatus}>
                <div className={styles.stock} onBlur={event => {
                  if (!event.currentTarget.contains(event.relatedTarget)) setStockMenu(undefined);
                }} onKeyDown={event => {
                  if (event.key === "Escape" && stockMenu === key) {
                    event.stopPropagation();
                    event.currentTarget.querySelector("button")?.focus();
                    setStockMenu(undefined);
                  }
                }}>
                  <button type="button" className={styles.stockButton} disabled={pending}
                    aria-label={`État du stock · ${label} · ${stockStates[state]}`} aria-expanded={stockMenu === key}
                    onClick={() => setStockMenu(stockMenu === key ? undefined : key)}>
                    <i aria-hidden />{stockOptions[state]}<ChevronDown size={12} aria-hidden />
                  </button>
                  {stockMenu === key && <div className={styles.stockChoices} role="group" aria-label={"Choisir le stock · " + label}>
                    {(Object.keys(stockOptions) as StockObservation["state"][]).map(choice =>
                      <button type="button" aria-pressed={state === choice} key={choice} onClick={event => {
                        onObserve(key, { ...observation, state: choice, custom: option?.custom ?? observation?.custom,
                          ...(choice !== observation?.state && { pack: undefined }),
                          ...(choice === "empty" && observation?.spares !== undefined && { spares: 0 }) });
                        event.currentTarget.parentElement?.parentElement?.querySelector("button")?.focus();
                        setStockMenu(undefined);
                      }}>{stockStates[choice]}</button>)}
                  </div>}
                </div>
                <span className={styles.cardPrice}>{amount.price === undefined ? "Prix inconnu" : <b>{eur(amount.price)}</b>}</span>
                {planned && <span className={styles.plannedTag}><Check size={12} aria-hidden /> Réachat{quantity > 1 && " ×" + quantity}</span>}
                {!!option?.receipts?.length && <span className={styles.plannedTag}><Check size={12} aria-hidden /> Acheté</span>}
                {observation?.pack && <span className={styles.stockTag}>{observation.pack.remaining} sur {observation.pack.total}</span>}
                {(opened || observation?.spares !== undefined) && <span className={styles.stockTag}>
                  {opened && "Entamé"}{opened && observation?.spares !== undefined && " · "}
                  {observation?.spares !== undefined && observation.spares + " d’avance"}
                </span>}
                {!planned && uncertain && <span className={styles.uncertain}>Référence à confirmer</span>}
              </div>
            </div>
            {active && <div className={styles.detail} id={detailId}>
              <div className={styles.evidence}>
                {referenceName && <span>{referenceName}</span>}
                <span>Dernier achat · <b>{last ? dateLabel(last) : "Non renseigné"}</b></span>
                {observation?.checkedOn && <span>{state === "unknown" ? "État noté le " : "Stock vérifié le "}{dateLabel(observation.checkedOn)}</span>}
                {uncertain && <span>Référence à confirmer</span>}
                {!inView && <span>Fiche affichée hors du filtre actuel</span>}
              </div>
              <div className={styles.fields}>
                <label>Format ou référence<input aria-label={"Format habituel · " + label}
                  key={option?.format ?? ""} defaultValue={option?.format ?? ""} placeholder={reference?.names[0]}
                  maxLength={65} disabled={pending} onBlur={event => {
                    const format = event.currentTarget.value.trim();
                    if (format !== (option?.format ?? "")) update(key, { format });
                  }} /></label>
                <label>Date du dernier achat<input type="date" aria-label={"Date du dernier achat · " + label}
                  value={last ?? ""} disabled={pending} onChange={event => update(key, { boughtOn: event.currentTarget.value || undefined })} /></label>
                <Price label={"Prix unitaire · " + label} cents={amount.price} disabled={pending}
                  onChange={price => { if (price !== amount.price) update(key, { price }); }} />
                {planned && <Price label={"Déjà prévu · " + label} cents={option?.included ?? 0} disabled={pending}
                  onChange={included => { if (included !== (option?.included ?? 0)) update(key, { included }); }} />}
                {option?.custom && <label>Enveloppe<select aria-label={"Enveloppe · " + label} value={option.custom.post} disabled={pending}
                  onChange={event => {
                    const custom = { label, post: event.currentTarget.value === "groceries" ? "groceries" : "other-leisure" } as const;
                    update(key, { custom }, observation?.custom ? { ...observation, custom } : undefined);
                  }}><option value="groceries">Courses</option><option value="other-leisure">Autres achats</option></select></label>}
              </div>
              <div className={styles.detailFooter}>
                <span>{allocationLabels[product.post]} <small>{option?.price !== undefined ? "Prix saisi"
                  : amount.price === undefined ? "Prix à renseigner" : amount.paidPrice !== undefined ? "Dernier prix payé"
                    : reference?.price !== undefined ? "Prix relevé dans les achats" : "Prix de référence"}</small></span>
                {planned && <div role="group" aria-label={"Quantité de " + label} className={styles.quantity}>
                  <button type="button" aria-label={"Diminuer la quantité · " + label} disabled={pending || quantity === 1}
                    onClick={() => update(key, { quantity: quantity - 1 })}><Minus size={14} /></button>
                  <output>{quantity}</output>
                  <button type="button" aria-label={"Augmenter la quantité · " + label} disabled={pending || quantity === 99}
                    onClick={() => update(key, { quantity: quantity + 1 })}><Plus size={14} /></button>
                </div>}
                {planned && <button type="button" className={styles.textButton} disabled={pending} onClick={() => {
                  update(key, { state: "soon" }, { ...observation, state: "soon", custom: option?.custom });
                }}>Reporter</button>}
                <button type="button" className={planned ? shared.secondary : shared.primary} disabled={pending}
                  onClick={() => update(key, { state: planned ? "unknown" : "buy" })}>
                  {planned ? <X size={15} aria-hidden /> : <Plus size={15} aria-hidden />}
                  {planned ? "Retirer de ce mois" : "Prévoir ce réachat"}
                </button>
              </div>
              <ProductTracking product={product} productKey={key} option={option} observation={observation}
                reference={reference} history={facts.purchaseHistory?.[key] ?? []} price={amount.price} month={month} today={today}
                pending={pending} tickets={facts.tickets ?? []}
                changeStore={store => update(key, { store })} saveStock={row => onObserve(key, row)}
                confirm={receipt => onPurchase(key, receipt)} />
            </div>}
          </article>;
        })}</div>
      </section>;
    })}
  </section>;
}
