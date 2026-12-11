import "server-only";

import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { type ProductKey, type StockObservation, type ConsumableStock } from "@/domain/phase2/month-activity-plan";
import { parseMonthDecisionSettings } from "@/domain/phase2/month-decision-contract";
import { emptyShoppingList, isShoppingExtraKey, maxShoppingExtras, parseShoppingList, type ShoppingCommand, type ShoppingKey, type ShoppingList,
  type ShoppingPurchase, type ShoppingRef } from "@/domain/phase2/shopping-list";
import { readStoredMonthInputs, saveMonthInputs } from "./month-inputs";
import { planningDate } from "./planning-date";

export type ShoppingAccess = { client: SupabaseClient; householdId: string; userId: string; timezone: string };
type Previous = { stock: ConsumableStock | null; shopping: unknown };

async function loadShopping(access: ShoppingAccess, today: string) {
  const { client, householdId } = access;
  const month = today.slice(0, 7);
  const stored = await readStoredMonthInputs(client, householdId, month);
  const settings = parseMonthDecisionSettings(stored.inputs.decision);
  let previous: Promise<Previous[]> | undefined;
  const readPrevious = () => previous ??= (async () => {
    const { data, error } = await client.from("phase2_month_inputs")
      .select("stock:payload->decision->consumableStock,shopping:payload->decision->shoppingList")
      .eq("household_id", householdId).lt("target_month", month + "-01")
      .gte("target_month", "2026-08-01").order("target_month", { ascending: false });
    if (error) throw error;
    return (data ?? []) as Previous[];
  })();
  const earlierList = settings.shoppingList === undefined ? (await readPrevious()).find(row => row.shopping != null)?.shopping : undefined;
  const list = settings.shoppingList ?? (earlierList ? parseShoppingList(earlierList) : emptyShoppingList());
  const stock = { ...settings.consumableStock };
  return { month, stored, settings, list, stock, readPrevious };
}

function shoppingSnapshot(list: ShoppingList, stock: ConsumableStock) {
  return {
    supportsExtras: true,
    lines: { ...list.lines, ...list.extras }, frequency: list.frequency, recent: list.recent,
    purchased: [...list.purchased, ...(list.extraPurchases ?? [])].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 12),
    stock: Object.fromEntries(Object.entries(stock).map(([key, row]) => [key, row?.state])),
  };
}

export async function readShoppingList(access: ShoppingAccess, now = new Date()) {
  const { list, stock, readPrevious } = await loadShopping(access, planningDate(access.timezone, now));
  const earlier = await readPrevious();
  const inherited = Object.assign({}, ...earlier.toReversed().map(row => row.stock ?? {})) as ConsumableStock;
  return shoppingSnapshot(list, { ...inherited, ...stock });
}

export async function updateShoppingList(access: ShoppingAccess, command: ShoppingCommand, now = new Date()) {
  const today = planningDate(access.timezone, now);
  for (let attempt = 0; attempt < 3; attempt++) {
    const { month, stored, settings, list, stock, readPrevious } = await loadShopping(access, today);
    const { lines, frequency, purchased, extras = {}, extraPurchases = [] } = structuredClone(list);
    let recent = list.recent;
    const added: ShoppingRef[] = [];
    let updated = 0;
    let conflicts = 0;
    const findLine = (key: ShoppingKey) => isShoppingExtraKey(key) ? extras[key] : lines[key];

    function add(product: ProductKey) {
      if (lines[product]) return;
      const rev = randomUUID();
      lines[product] = { rev, stage: "todo", quantity: 1 };
      frequency[product] = Math.min(999, (frequency[product] ?? 0) + 1);
      recent = [product, ...recent.filter(key => key !== product)].slice(0, 12);
      added.push({ product, rev });
      updated++;
    }

    async function readStock(product: ProductKey): Promise<StockObservation | undefined> {
      if (stock[product]) return stock[product];
      return (await readPrevious()).find(row => row.stock?.[product])?.stock?.[product];
    }

    async function restock(purchase: ShoppingPurchase) {
      if (purchased.some(row => row.rev === purchase.rev)) return;
      const prior = await readStock(purchase.product);
      const stocked: StockObservation = { ...prior, state: "enough", checkedOn: today };
      if (prior?.spares !== undefined || prior?.openedOn) {
        const toOpen = prior.state === "empty" || (!prior.openedOn && !prior.spares) ? 1 : 0;
        stocked.spares = Math.min(99, (prior.spares ?? 0) + Math.max(0, purchase.quantity - toOpen));
      }
      stock[purchase.product] = stocked;
      purchased.unshift(purchase);
      delete lines[purchase.product];
      updated++;
    }

    switch (command.type) {
      case "add":
        command.products.forEach(add);
        break;
      case "add-extra": {
        const key = `extra:${command.id}` as const;
        if (extras[key] || extraPurchases.some(row => row.product === key)) break;
        if (Object.keys(extras).length >= maxShoppingExtras) throw new RangeError("SHOPPING_EXTRA_LIMIT");
        const rev = randomUUID();
        extras[key] = { rev, label: command.label, quantity: 1, stage: "todo", store: command.store };
        added.push({ product: key, rev });
        updated++;
        break;
      }
      case "signal": {
        const { product, state } = command;
        const prior = await readStock(product);
        add(product);
        if (prior?.state !== state || prior.checkedOn !== today) {
          stock[product] = { ...prior, state, checkedOn: today,
            ...(state === "empty" && prior?.spares !== undefined ? { spares: 0 } : {}) };
          updated++;
        }
        break;
      }
      case "edit": {
        const current = findLine(command.product);
        if (!current || current.rev !== command.rev) { conflicts++; break; }
        const next = {
          ...current, quantity: command.quantity ?? current.quantity,
          stage: command.stage ?? current.stage, store: command.store === undefined ? current.store : command.store.trim() || undefined,
        };
        if (next.quantity === current.quantity && next.stage === current.stage && next.store === current.store) break;
        const changed = { ...next, rev: randomUUID() };
        if (isShoppingExtraKey(command.product)) {
          extras[command.product] = { ...changed, label: extras[command.product]!.label };
        } else lines[command.product] = changed;
        updated++;
        break;
      }
      case "remove":
      case "checkout":
        for (const { product, rev } of command.lines) {
          const current = findLine(product);
          if (!current || current.rev !== rev) { conflicts++; continue; }
          if (command.type === "checkout") {
            if (current.stage !== "picked") { conflicts++; continue; }
            const purchase = { rev, quantity: current.quantity, store: current.store, date: today };
            if (isShoppingExtraKey(product)) {
              extraPurchases.unshift({ ...purchase, product, label: extras[product]!.label });
              delete extras[product];
              updated++;
            } else await restock({ ...purchase, product });
          } else {
            if (command.undo && current.stage !== "todo") { conflicts++; continue; }
            if (isShoppingExtraKey(product)) {
              delete extras[product];
              updated++;
              continue;
            }
            delete lines[product];
            if (command.undo) {
              const count = frequency[product] ?? 1;
              if (count === 1) {
                delete frequency[product];
                recent = recent.filter(key => key !== product);
              }
              else frequency[product] = count - 1;
            }
            updated++;
          }
        }
        break;
      case "restock":
        await restock({ rev: command.id, product: command.product, quantity: command.quantity,
          store: command.store ?? lines[command.product]?.store, date: today });
        break;
    }

    const shoppingList: ShoppingList = { lines, frequency, recent, purchased: purchased.slice(0, 100),
      ...(Object.keys(extras).length ? { extras } : {}),
      ...(extraPurchases.length ? { extraPurchases: extraPurchases.slice(0, 100) } : {}) };
    const inherited = Object.assign({}, ...(await readPrevious()).toReversed().map(row => row.stock ?? {})) as ConsumableStock;
    const snapshot = shoppingSnapshot(shoppingList, { ...inherited, ...stock });
    if (!updated) return { snapshot, added, updated, conflicts };
    const decision = parseMonthDecisionSettings({ ...settings, shoppingList, consumableStock: stock });
    try {
      await saveMonthInputs(access.client, access.householdId, month, access.userId, { ...stored.inputs, decision },
        { updatedAt: stored.updatedAt });
      return { snapshot, added, updated, conflicts };
    } catch (error) {
      if (!(error instanceof TypeError) || error.message !== "MONTH_INPUT_STALE" || attempt === 2) throw error;
    }
  }
  throw new TypeError("MONTH_INPUT_STALE");
}
