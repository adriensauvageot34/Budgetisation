"use client";

import { useState } from "react";
import { Check, Minus, Plus } from "lucide-react";
import { consumableFrequency, consumableStore, consumableUse, openConsumable,
  type ConsumableReceipt, type ConsumableTicket } from "@/domain/phase2/consumable-tracking";
import type { Consumable, ConsumableReference } from "@/domain/phase2/consumables";
import { readAllocationAmount } from "@/domain/phase2/month-allocation";
import type { InventoryKey, ProductOption, StockObservation } from "@/domain/phase2/month-activity-plan";
import { eur } from "./allocation-gauges";
import shared from "./allocation.module.css";
import styles from "./consumables.module.css";

const formatDate = new Intl.DateTimeFormat("fr-FR", { dateStyle: "medium", timeZone: "UTC" });
const shortDate = (date: string) => formatDate.format(new Date(date + "T12:00:00Z"));

export function ProductTracking({ product, option, reference, observation, history, price, month, today, pending, tickets, productKey,
  saveStock, changeStore, confirm }: {
  product: Consumable; option?: ProductOption; reference?: ConsumableReference; observation?: StockObservation;
  history: ConsumableReceipt[]; price?: number; month: string; today: string; pending: boolean; tickets: ConsumableTicket[];
  productKey: InventoryKey; saveStock: (stock: StockObservation) => void; changeStore: (store: string | undefined) => void;
  confirm: (receipt: ConsumableReceipt) => void;
}) {
  const [form, setForm] = useState<"new" | ConsumableReceipt>();
  const [stockDetails, setStockDetails] = useState(!!observation?.openedOn || observation?.spares !== undefined);
  const receipts = option?.receipts ?? [];
  const frequency = consumableFrequency(reference, [...history, ...receipts]);
  const use = consumableUse(observation);
  const stock = observation ?? { state: "unknown", custom: option?.custom };
  const spares = stock.spares ?? 0;
  const previous = [...receipts.toReversed(), ...history].sort((a, b) => b.date.localeCompare(a.date))[0];
  const observedPrice = previous && previous.date >= (reference?.date ?? "")
    ? Math.round(previous.total / previous.quantity) : reference?.price;
  const byStore = consumableStore(product, option, reference?.merchant);
  const currentMonth = today.startsWith(month + "-");
  const defaultStore = byStore === "Magasin à préciser" ? "" : byStore;
  return <section className={styles.tracking} aria-label={"Suivi · " + product.label}>
    <div className={styles.trackRow}>
      <button type="button" className={styles.textButton} aria-expanded={stockDetails} onClick={() => setStockDetails(open => !open)}>
        {stock.openedOn ? "Entamé depuis le " + shortDate(stock.openedOn) : "Produit entamé et réserve"}
        {stock.spares !== undefined && " · " + spares + " d’avance"}
      </button>
      {option?.state === "buy" && <label className={styles.storeField}>Magasin
        <input key={defaultStore} maxLength={65} defaultValue={defaultStore} placeholder="À préciser"
          disabled={pending} onBlur={event => {
            const next = event.currentTarget.value.trim();
            if (next !== defaultStore) changeStore(next || undefined);
          }} />
      </label>}
    </div>
    {stockDetails && <div className={styles.trackRow}>
      <div className={styles.quantity} role="group" aria-label="Quantité d’avance">
        <button type="button" aria-label="Retirer un paquet d’avance" disabled={pending || spares === 0}
          onClick={() => saveStock({ ...stock, spares: spares - 1 })}><Minus size={14} aria-hidden /></button>
        <span><b>{spares}</b> d’avance</span>
        <button type="button" aria-label="Ajouter un paquet d’avance" disabled={pending || spares === 99}
          onClick={() => saveStock({ ...stock, spares: spares + 1 })}><Plus size={14} aria-hidden /></button>
      </div>
      <button type="button" className={shared.secondary} disabled={pending || stock.openedOn === today}
        onClick={() => saveStock(openConsumable(stock, today, observedPrice))}>
        {stock.openedOn === today ? "Ouvert aujourd’hui" : "Je viens de l’ouvrir"}
      </button>
    </div>}
    {(frequency || use) && <div className={styles.trackRow}>
      {frequency && <details className={styles.trackEvidence}>
        <summary>À vérifier vers le {shortDate(frequency.next)}</summary>
        <p>Environ {frequency.interval} jours entre achats comparables</p>
        <p>{frequency.dates.map(shortDate).join(" · ")}</p>
      </details>}
      {use && <details className={styles.trackEvidence}>
        <summary>Environ {eur(use.cents)} par mois d’usage</summary>
        <p>{use.days} jours d’usage typique · {use.samples} {use.samples === 1 ? "cycle observé" : "cycles observés"}</p>
      </details>}
    </div>}
    {receipts.length > 0 && <ul className={styles.receipts} aria-label="Achats du mois">
      {receipts.map(receipt => <li key={receipt.id}><span>{shortDate(receipt.date)} · {receipt.quantity} × · <b>{eur(receipt.total)}</b>
        {receipt.store && " · " + receipt.store}</span>
        {receipt.link ? <small>Ticket rattaché</small> : <button type="button" className={styles.textButton}
          disabled={pending} onClick={() => setForm(receipt)}>Rattacher un ticket</button>}
      </li>)}
    </ul>}
    {currentMonth && !form && <button type="button" className={styles.textButton} disabled={pending} onClick={() => setForm("new")}>
      <Check size={16} aria-hidden /> Marquer comme acheté
    </button>}
    {form && <PurchaseForm key={form === "new" ? "new" : form.id} existing={form === "new" ? undefined : form}
      productKey={productKey} tickets={tickets} month={month} today={today} pending={pending} store={defaultStore}
      defaultQuantity={option?.quantity ?? 1} price={price} onClose={() => setForm(undefined)} onConfirm={confirm} />}
  </section>;
}

function PurchaseForm({ existing, tickets, month, today, productKey, pending, store, defaultQuantity, price, onClose, onConfirm }: {
  existing?: ConsumableReceipt; tickets: ConsumableTicket[]; month: string; today: string; productKey: InventoryKey;
  pending: boolean; store: string; defaultQuantity: number; price?: number;
  onClose: () => void; onConfirm: (receipt: ConsumableReceipt) => void;
}) {
  const [filter, setFilter] = useState("");
  const [linking, setLinking] = useState(!!existing);
  const [selection, setSelection] = useState<{ ticket: ConsumableTicket; item?: ConsumableTicket["items"][number] }>();
  const [date, setDate] = useState(existing?.date ?? today);
  const [quantity, setQuantity] = useState(String(existing?.quantity ?? defaultQuantity));
  const [amount, setAmount] = useState(existing ? (existing.total / 100).toFixed(2) : "");
  const [merchant, setMerchant] = useState(existing?.store ?? store);
  const candidates = tickets.filter(ticket => !existing || ticket.date === existing.date)
    .filter(ticket => (ticket.merchant + " " + ticket.date).toLocaleLowerCase().includes(filter.toLocaleLowerCase().trim()));
  const suggestions = candidates.flatMap(ticket => ticket.items.filter(item => item.product === productKey
    && (!existing || item.quantity === existing.quantity)).map(item => ({ ticket, item })));
  const total = readAllocationAmount(amount);
  const valid = date >= month + "-01" && date <= today && date.startsWith(month + "-") && Number.isInteger(Number(quantity))
    && Number(quantity) >= 1 && Number(quantity) <= 99 && total !== null && (!existing || !!selection);
  function choose(ticket: ConsumableTicket, item?: ConsumableTicket["items"][number]) {
    setSelection({ ticket, item });
    setDate(ticket.date);
    setMerchant(ticket.merchant.slice(0, 65));
    if (item) { setQuantity(String(item.quantity)); setAmount((item.total / 100).toFixed(2)); }
  }
  return <form className={styles.receiptForm} onSubmit={event => {
    event.preventDefault();
    if (!valid || total === null || pending) return;
    onConfirm({ id: existing?.id ?? crypto.randomUUID(), date, quantity: Number(quantity), total, covered: 0,
      ...(merchant.trim() && { store: merchant.trim() }), ...(selection && { link: selection.ticket.id }),
      ...(selection?.item && { item: selection.item.id }) });
  }}>
    <div className={styles.trackRow}>
      <strong>{existing ? "Rattacher un ticket" : "Confirmer l’achat"}</strong>
      {!existing && <button type="button" className={styles.textButton} aria-expanded={linking}
        onClick={() => { setLinking(!linking); if (linking) setSelection(undefined); }}>
        {linking ? "Saisir sans ticket" : "Choisir un ticket ou une commande"}
      </button>}
    </div>
    {linking && <div className={styles.ticketChoices}>
      {suggestions.length > 0 && <div className={styles.ticketMatches}>
        <small>Articles repérés</small>
        {suggestions.map(({ ticket, item }) => <button key={item.id} type="button" className={shared.secondary}
          aria-pressed={selection?.item?.id === item.id} onClick={() => choose(ticket, item)}>
          {item.name} · {ticket.merchant} · {shortDate(ticket.date)} · {eur(item.total)}
        </button>)}
      </div>}
      <label>Rechercher un magasin ou une date<input type="search" value={filter} onChange={event => setFilter(event.currentTarget.value)} /></label>
      <label>Paiement importé<select value={selection?.ticket.id ?? ""} onChange={event => {
        const ticket = candidates.find(row => row.id === event.currentTarget.value);
        if (ticket) choose(ticket); else setSelection(undefined);
      }}>
        <option value="">{candidates.length ? "Choisir un paiement" : "Aucun paiement correspondant"}</option>
        {candidates.map(ticket => <option key={ticket.id} value={ticket.id}>
          {shortDate(ticket.date)} · {ticket.merchant} · {eur(ticket.total)}
        </option>)}
      </select></label>
      {selection && !selection.item && <small>Indique uniquement la part de ce produit dans le paiement de {eur(selection.ticket.total)}.</small>}
    </div>}
    <div className={styles.fields}>
      <label>Date d’achat<input type="date" min={month + "-01"} max={today} value={date} disabled={pending || !!selection || !!existing}
        onChange={event => setDate(event.currentTarget.value)} /></label>
      <label>Quantité<input type="number" min={1} max={99} value={quantity} disabled={pending || !!selection?.item || !!existing}
        onChange={event => setQuantity(event.currentTarget.value)} /></label>
      <label>{selection && !selection.item ? "Part du produit sur le ticket (€)" : "Prix total payé (€)"}
        <input inputMode="decimal" maxLength={10} value={amount} disabled={pending || !!selection?.item}
          placeholder={price === undefined ? "" : "Prix habituel à l’unité " + eur(price)}
          onChange={event => setAmount(event.currentTarget.value)} /></label>
      <label>Magasin<input maxLength={65} value={merchant} disabled={pending || !!selection} onChange={event => setMerchant(event.currentTarget.value)} /></label>
    </div>
    <div className={styles.trackRow}>
      <button type="button" className={shared.secondary} disabled={pending} onClick={onClose}>Fermer</button>
      <button type="submit" className={shared.primary} disabled={pending || !valid}>{existing ? "Rattacher l’achat" : "Confirmer l’achat"}</button>
    </div>
  </form>;
}
