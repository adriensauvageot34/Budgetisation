"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { ArrowDownRight, ArrowRight, ChevronDown, LockKeyhole, ShoppingBasket, Undo2 } from "lucide-react";
import { DensityAtom, useAdaptiveColumn } from "@/components/layout/content-density";
import { monthLabel } from "@/app/mois-a-venir/composer/display";
import { activityPlanCandidate, allocationBalance, allocationLabels, goalsHref, rebalanceAllocation,
  type AllocationDraft, type AllocationFacts,
} from "@/domain/phase2/month-allocation";
import { allocationChanges, allocationFlexibility } from "@/domain/phase2/month-allocation-insights";
import { consumableStore, type ConsumableReceipt } from "@/domain/phase2/consumable-tracking";
import { consumablePurchases, emptyActivityFacts, emptyActivityPlan, plannedBudget, productReading,
  type ActivityPlan, type ConsumableStock, type InventoryKey, type StockObservation,
} from "@/domain/phase2/month-activity-plan";
import { applyMonthAllocation, recordConsumablePurchase } from "./actions";
import { eur, signed } from "./allocation-gauges";
import { ConsumablesPlanner } from "./consumables-planner";
import shared from "./allocation.module.css";
import styles from "./consumables.module.css";

const emptyPlan = emptyActivityPlan();
const emptyFacts = emptyActivityFacts();
const amount = (cents: number | null) => cents === null ? "À confirmer" : eur(cents);
type SideFocus = "purchases" | "impact";
type InventoryDraft = { plan: ActivityPlan; stock: ConsumableStock; distribute: boolean };

export function ConsumablesWorkspace({ month, initial, initialStock, facts, revision, today }: {
  month: string; initial: AllocationDraft; initialStock: ConsumableStock; facts: AllocationFacts; revision: string; today: string;
}) {
  const router = useRouter();
  const originalPlan = initial.activityPlan ?? emptyPlan;
  const [inventory, setInventory] = useState<InventoryDraft>({ plan: originalPlan, stock: {}, distribute: false });
  const [history, setHistory] = useState<InventoryDraft[]>([]);
  const [stockBase, setStockBase] = useState(initialStock);
  const [currentRevision, setCurrentRevision] = useState(revision);
  const [selected, setSelected] = useState<InventoryKey>();
  const [jump, setJump] = useState(0);
  const [focus, setFocus] = useState<SideFocus | null>(null);
  const [sortPurchases, setSortPurchases] = useState<"store" | "envelope">("store");
  const [showResources, setShowResources] = useState(false);
  const [result, setResult] = useState<{ message: string; reload?: boolean }>();
  const [pending, start] = useTransition();
  const rail = useAdaptiveColumn(focus === "impact" ? 2 : focus === "purchases" ? 1 : 0,
    "[data-inventory-detail]", "consumables-layout", "(min-width: 1000px)", "scroll");

  const planFacts = facts.activityPlan ?? emptyFacts;
  const stock = { ...stockBase, ...inventory.stock };
  const displayPlan = { ...inventory.plan, products: { ...inventory.plan.products } };
  for (const [key, row] of Object.entries(stock)) {
    if (row?.custom && !displayPlan.products[key as InventoryKey]) {
      displayPlan.products[key as InventoryKey] = { state: "unknown", custom: row.custom };
    }
  }
  const purchases = consumablePurchases(inventory.plan, planFacts);
  const byPost = Map.groupBy(purchases.rows, row => row.product.post);
  const groups = Map.groupBy(purchases.rows, row => sortPurchases === "envelope" ? allocationLabels[row.product.post]
    : consumableStore(row.product, inventory.plan.products[row.key], planFacts.references?.[row.key as keyof NonNullable<typeof planFacts.references>]?.merchant));
  const confirmed = (Object.keys(inventory.plan.products) as InventoryKey[]).flatMap(key => {
    const product = productReading(key, inventory.plan);
    return product ? (inventory.plan.products[key]?.receipts ?? []).map(receipt => ({ key, label: product.label, receipt })) : [];
  }).sort((a, b) => b.receipt.date.localeCompare(a.receipt.date));
  const original = allocationBalance(facts, initial);
  const candidate = activityPlanCandidate(facts, initial, inventory.plan);
  const before = allocationBalance(facts, candidate.draft);
  const proposal = !candidate.locked && before.free !== null && before.free < 0
    ? rebalanceAllocation(facts, candidate.draft, { protect: candidate.raised }) : candidate.draft;
  const proposed = allocationBalance(facts, proposal);
  const proposedChanges = allocationChanges(facts, candidate.draft, proposal);
  const draft = inventory.distribute ? proposal : candidate.draft;
  const balance = inventory.distribute ? proposed : before;
  const changes = allocationChanges(facts, initial, draft);
  const budgetChanged = JSON.stringify(inventory.plan) !== JSON.stringify(originalPlan) || changes.length > 0;
  const stockChanged = Object.keys(inventory.stock).length > 0;
  const unpriced = plannedBudget(inventory.plan, planFacts, draft.basis).unpriced;
  const canApply = budgetChanged && !candidate.locked && balance.free !== null && balance.free >= 0
    && !balance.belowFloor.length && !balance.badProjects.length && !unpriced.length;
  const protections = balance.free !== null && balance.free < 0 || candidate.locked
    ? allocationFlexibility(facts, draft).filter(row => row.locked) : [];
  const selectedPost = selected ? productReading(selected, displayPlan)?.post : undefined;
  const selectedName = selected && productReading(selected, displayPlan)?.label;

  useEffect(() => {
    if (budgetChanged || stockChanged || pending) return;
    function refreshStock() {
      if (document.visibilityState === "visible") router.refresh();
    }
    document.addEventListener("visibilitychange", refreshStock);
    return () => document.removeEventListener("visibilitychange", refreshStock);
  }, [router, budgetChanged, stockChanged, pending]);

  function edit(next: InventoryDraft) {
    setHistory(items => [...items.slice(-29), inventory]);
    setInventory(next);
    setResult(undefined);
  }
  function changePlan(plan: ActivityPlan, observation?: { key: InventoryKey; row: StockObservation }) {
    const products = { ...inventory.plan.products };
    for (const [key, row] of Object.entries(plan.products)) {
      if (row !== displayPlan.products[key as InventoryKey]) products[key as InventoryKey] = row;
    }
    edit({ ...inventory, plan: { ...inventory.plan, products },
      stock: observation ? { ...inventory.stock, [observation.key]: { ...observation.row, checkedOn: today } } : inventory.stock });
  }
  function observe(key: InventoryKey, row: StockObservation) {
    edit({ ...inventory, stock: { ...inventory.stock, [key]: { ...row, checkedOn: today } } });
  }
  function apply(stockOnly: boolean) {
    if (pending || result?.reload || (stockOnly ? !stockChanged : !canApply)) return;
    start(async () => {
      try {
        const response = await applyMonthAllocation(month, currentRevision, stockOnly ? null : draft, false,
          stockChanged ? inventory.stock : undefined);
        setResult(response);
        if (!response.ok) return;
        if (!stockOnly) { router.refresh(); return; }
        if ("revision" in response && response.revision) setCurrentRevision(response.revision);
        setStockBase(stock);
        setInventory(current => ({ ...current, stock: {} }));
        setHistory(items => items.flatMap((item, index) => {
          const next = items[index + 1] ?? inventory;
          return item.plan === next.plan && item.distribute === next.distribute ? [] : [{ ...item, stock: {} }];
        }));
      } catch {
        setResult({ message: "Vérifie le dernier état enregistré en rechargeant la page.", reload: true });
      }
    });
  }
  function openPurchase(key: InventoryKey) {
    setSelected(key);
    setJump(value => value + 1);
  }
  function recordPurchase(key: InventoryKey, receipt: ConsumableReceipt) {
    if (pending || result?.reload) return;
    if (budgetChanged) {
      setResult({ message: "Ton brouillon contient des modifications. Applique-les ou annule-les avant de confirmer l’achat." });
      return;
    }
    start(async () => {
      try {
        const response = await recordConsumablePurchase(month, currentRevision, key, receipt, inventory.stock);
        setResult(response);
        if (response.ok) router.refresh();
      } catch {
        setResult({ message: "Recharge la page pour vérifier le dernier achat enregistré.", reload: true });
      }
    });
  }
  function toggleFocus(next: SideFocus) {
    setFocus(current => current === next ? null : next);
  }

  return <div className={styles.workspace}>
    <div className={styles.headStatus}>
      <button type="button" className={styles.balanceButton} aria-expanded={showResources}
        aria-controls="consumables-budget-context" data-negative={balance.remainder !== null && balance.remainder < 0 || undefined}
        onClick={() => setShowResources(open => !open)}>
        Reste prévu <strong>{amount(balance.remainder)}</strong><ChevronDown size={14} aria-hidden />
      </button>
      <dl className={styles.budgetContext} id="consumables-budget-context" hidden={!showResources}>
        <div><dt>Ressources {draft.basis === "prudent" ? "prudentes" : "chiffrées"}</dt><dd>{amount(balance.resources)}</dd></div>
        <div><dt>Minimum à garder</dt><dd>{eur(draft.minimum)}</dd></div>
        <div><dt>Épargne réservée</dt><dd>{eur(facts.savings)}</dd></div>
      </dl>
    </div>

    <ConsumablesPlanner plan={displayPlan} facts={planFacts} stock={stock} pending={pending} selected={selected} month={month} today={today}
      jump={jump} onSelect={setSelected} onChange={changePlan} onObserve={observe} onPurchase={recordPurchase} />

    <aside className={styles.sidebar} aria-label="Réachats et budget" onKeyDown={event => {
      if (event.key === "Escape" && focus) {
        event.preventDefault();
        rail.current?.querySelector<HTMLButtonElement>("[data-adaptive-active] h2 button")?.focus({ preventScroll: true });
        setFocus(null);
      }
    }}>
      <div className={styles.rail} ref={rail}>
        <section className={styles.sideSection} data-adaptive-region="" data-adaptive-active={focus === "purchases" || undefined}
          aria-labelledby="consumables-purchase-title">
          <div className={styles.sideFlow} data-adaptive-flow="">
            <DensityAtom name="purchases" priority={100} minimum={1} className={styles.sideAtom} motionClassName={styles.sideBody}>
              <h2 id="consumables-purchase-title"><button type="button" aria-pressed={focus === "purchases"}
                aria-controls="consumables-purchase-list" onClick={() => toggleFocus("purchases")}>
                <ShoppingBasket size={19} aria-hidden /> Réachats · {monthLabel(month)}
                <span>{purchases.rows.length}</span>
              </button></h2>
              {purchases.rows.length === 0 ? <p className={styles.sideEmpty}>Aucun réachat prévu. Ouvre un produit pour le prévoir ce mois-ci.</p> :
                <div className={styles.totals} aria-label="Coût des réachats">
                  <div><small>{purchases.totals.unpriced ? "Total chiffré" : "Coût total"}</small><b>{eur(purchases.totals.cost)}</b></div>
                  <div><small>Déjà couvert</small><b>{eur(purchases.totals.covered)}</b></div>
                  <div><small>En plus</small><b>{eur(purchases.totals.additional)}</b></div>
                </div>}
              <div id="consumables-purchase-list" className={styles.purchaseList} data-inventory-detail=""
                hidden={focus !== "purchases" && purchases.rows.length === 0}>
                {purchases.rows.length > 0 && <div role="group" aria-label="Regrouper la liste de courses" className={styles.listSwitch}>
                  <button type="button" className={shared.iconButton} aria-pressed={sortPurchases === "store"}
                    onClick={() => setSortPurchases("store")}>Par magasin</button>
                  <button type="button" className={shared.iconButton} aria-pressed={sortPurchases === "envelope"}
                    onClick={() => setSortPurchases("envelope")}>Par enveloppe</button>
                </div>}
                {[...groups].map(([label, rows]) => <section key={label}>
                  <h3>{label}</h3>
                  <ul>{rows.map(row => <li key={row.key} className={styles.purchase}>
                    <button type="button" onClick={() => openPurchase(row.key)} aria-current={selected === row.key || undefined}>
                      <span>{row.product.label}{row.quantity > 1 && <small> ×{row.quantity}</small>}</span>
                      <b>{row.price === undefined ? "À chiffrer" : eur(row.cost)}</b>
                    </button>
                    {row.price !== undefined && <small>{row.additional ? eur(row.additional) + " en plus" : "Déjà couvert"}
                      {row.covered > 0 && row.additional > 0 && " · " + eur(row.covered) + " couverts"}</small>}
                  </li>)}</ul>
                </section>)}
              </div>
              {confirmed.length > 0 && <details className={styles.trackEvidence}>
                <summary>{confirmed.length} {confirmed.length === 1 ? "achat confirmé" : "achats confirmés"}</summary>
                <ul>{confirmed.map(({ key, label, receipt }) => <li key={receipt.id} className={styles.purchase}>
                  <button type="button" onClick={() => openPurchase(key)}>
                    <span>{label}{receipt.quantity > 1 && " ×" + receipt.quantity}</span><b>{eur(receipt.total)}</b>
                  </button>
                  <small>{[receipt.store, receipt.link ? "Ticket rattaché" : "Ticket à rattacher"].filter(Boolean).join(" · ")}</small>
                </li>)}</ul>
              </details>}
              {purchases.totals.unpriced > 0 && <p className={styles.warning}>{purchases.totals.unpriced}
                {purchases.totals.unpriced === 1 ? " prix à renseigner" : " prix à renseigner"}</p>}
            </DensityAtom>
          </div>
        </section>

        <section className={styles.sideSection} data-adaptive-region="" data-adaptive-active={focus === "impact" || undefined}
          aria-labelledby="consumables-impact-title">
          <div className={styles.sideFlow} data-adaptive-flow="">
            <DensityAtom name="budget" priority={focus === "impact" ? 150 : 96} minimum={1}
              className={styles.sideAtom} motionClassName={styles.sideBody}>
              <h2 id="consumables-impact-title"><button type="button" aria-pressed={focus === "impact"}
                aria-controls="consumables-impact-detail" onClick={() => toggleFocus("impact")}>
                <ArrowDownRight size={19} aria-hidden /> Effet sur le budget<ChevronDown size={15} aria-hidden />
              </button></h2>
              <div className={styles.comparison} aria-live="polite">
                <div><small>{budgetChanged ? "Au départ" : "Reste prévu"}</small><b>{amount(original.remainder)}</b></div>
                {budgetChanged && <><ArrowRight size={15} aria-hidden />
                  <div><small>{inventory.distribute ? "Après répartition" : "Avant répartition"}</small>
                  <b data-negative={balance.remainder !== null && balance.remainder < 0 || undefined}>{candidate.locked ? "Bloqué" : amount(balance.remainder)}</b>
                  </div></>}
              </div>
              {balance.free === null && <p className={styles.warning}>Ressources à confirmer</p>}
              {balance.free !== null && balance.free < 0 && !candidate.locked &&
                <p className={styles.warning}>{eur(-balance.free)} à libérer{draft.minimum ? " pour garder " + eur(draft.minimum) : ""}</p>}
              <div className={styles.impactDetail} id="consumables-impact-detail" data-inventory-detail="">
                {inventory.distribute && proposedChanges.length > 0 && <p className={styles.protections}>
                  Avant répartition · <b>{amount(before.remainder)}</b>
                </p>}
                {candidate.locked && <p className={styles.warning}><LockKeyhole size={13} aria-hidden />
                  {allocationLabels[candidate.locked]} est verrouillée.</p>}
                {selectedPost && byPost.has(selectedPost) && <p className={styles.connection}>
                  {selectedName} <ArrowRight size={13} aria-hidden /> {allocationLabels[selectedPost]}
                </p>}
                {changes.length > 0 && <ul className={styles.impactRows} aria-label="Montants modifiés">
                  {changes.map(row => <li key={row.key} data-highlight={row.key === selectedPost || undefined}>
                    <span>{row.label}</span><b data-reduction={row.delta < 0 || undefined}>{signed(row.delta)}</b>
                  </li>)}
                </ul>}
                {proposedChanges.length > 0 && !candidate.locked && <button type="button" className={styles.textButton} disabled={pending}
                  onClick={() => {
                    edit({ ...inventory, distribute: !inventory.distribute });
                    setFocus("impact");
                  }}>
                  {inventory.distribute ? "Retirer la répartition" : "Prévisualiser une répartition"} <ArrowRight size={14} aria-hidden />
                </button>}
                {focus === "impact" && protections.length > 0 && <p className={styles.protections}>
                  <LockKeyhole size={13} aria-hidden /> {protections.map(row => row.label).join(" · ")}
                </p>}
                {focus === "impact" && balance.free !== null && balance.free < 0 && !proposedChanges.length && !candidate.locked && <p className={styles.warning}>
                  Les planchers et les montants protégés limitent les réductions.
                </p>}
                {focus === "impact" && (balance.belowFloor.length > 0 || balance.badProjects.length > 0) && <p className={styles.warning}>
                  À couvrir · {[...balance.belowFloor.map(key => allocationLabels[key]), ...balance.badProjects.map(row => row.label)].join(" · ")}
                </p>}
                {!changes.length && !candidate.locked && !budgetChanged && <Link className={styles.textButton} href={goalsHref(month)}>Ouvrir les objectifs <ArrowRight size={14} aria-hidden /></Link>}
              </div>
            </DensityAtom>
          </div>
        </section>
      </div>
      <footer className={styles.actions}>
        {(stockChanged || budgetChanged) && <p>
          {budgetChanged ? <>{purchases.rows.length} {purchases.rows.length === 1 ? "réachat prévu" : "réachats prévus"}
            {purchases.totals.additional > 0 && " · " + eur(purchases.totals.additional) + " en plus"}</> : "Stock en cours de modification"}
          {budgetChanged && stockChanged && " · Stock modifié"}
        </p>}
        {unpriced.length > purchases.totals.unpriced && <p className={styles.warning}>Une activité prévue reste à chiffrer dans Objectifs.</p>}
        {result && <p role="status">{result.message}</p>}
        <div className={styles.actionButtons}>
          <button type="button" className={shared.secondary} disabled={!history.length || pending} onClick={() => {
            const previous = history.at(-1);
            if (!previous) return;
            setInventory(previous);
            setHistory(items => items.slice(0, -1));
            setResult(undefined);
            if (selected && !productReading(selected, previous.plan) && !(stockBase[selected] ?? previous.stock[selected])) setSelected(undefined);
          }}><Undo2 size={15} aria-hidden /> Annuler</button>
          {result?.reload ? <button type="button" className={shared.primary} onClick={() => router.refresh()}>Recharger</button> : <>
            {stockChanged && <button type="button" className={canApply ? shared.secondary : shared.primary}
              disabled={pending} onClick={() => apply(true)}>Enregistrer le stock</button>}
            <button type="button" className={shared.primary} disabled={!canApply || pending}
              onClick={() => apply(false)}>{pending ? "Enregistrement…" : "Appliquer au budget"}</button>
          </>}
        </div>
      </footer>
    </aside>
  </div>;
}
