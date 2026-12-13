import "server-only";

import { createHash, createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { type InventoryKey, type ProductKey, type StockObservation, type ConsumableStock } from "@/domain/phase2/month-activity-plan";
import { parseMonthDecisionSettings } from "@/domain/phase2/month-decision-contract";
import { emptyShoppingList, isShoppingExtraKey, maxShoppingExtras, parseShoppingList, type ShoppingCommand, type ShoppingKey, type ShoppingList,
  type ShoppingPurchase, type ShoppingRef } from "@/domain/phase2/shopping-list";
import { readStoredMonthInputs, saveMonthInputs } from "./month-inputs";
import { planningDate } from "./planning-date";
import { comparableStockInterval, stockNeed } from "@/domain/phase2/stock-needs";
import { productRows } from "@/domain/phase2/consumables";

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

function stockRevision(stock: StockObservation | undefined) {
  const canonical = JSON.stringify(stock ?? null, (_, value: unknown) =>
    value && typeof value === "object" && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b))) : value);
  return createHash("sha256").update(canonical).digest("hex").slice(0, 32);
}

type StockUndo = { product: InventoryKey; revision: string; before: StockObservation | null; expires: number };
function stockUndoSignature(access: ShoppingAccess, encoded: string) {
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!key) throw new TypeError("STOCK_UNDO_UNAVAILABLE");
  return createHmac("sha256", key).update(JSON.stringify(["stock-undo", access.householdId, access.userId, encoded])).digest();
}

function openStockUndo(access: ShoppingAccess, receipt: string, now: Date): StockUndo | null {
  const [encoded, signature] = receipt.split(".");
  const actual = Buffer.from(signature, "base64url");
  const expected = stockUndoSignature(access, encoded);
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null;
  const undo = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as StockUndo;
  return undo.expires >= now.getTime() ? undo : null;
}

function shoppingSnapshot(list: ShoppingList, stock: ConsumableStock, today: string, userId: string, now: Date) {
  const lines = Object.fromEntries(Object.entries({ ...list.lines, ...list.extras }).flatMap(([key, row]) => {
    if (!row) return [];
    const { claimedBy, ...publicLine } = row;
    return [[key, { ...publicLine, claim: claimedBy ? claimedBy === userId ? "mine" as const : "other" as const : undefined }] as const];
  }));
  const products = new Set([...Object.keys(stock), ...Object.keys(list.lines)] as InventoryKey[]);
  const needs = Object.fromEntries([...products].map(key => [key, stockNeed(stock[key], Object.hasOwn(list.lines, key))]));
  const priority = { requested: 0, empty: 1, soon: 2, refill: 3, check: 4, none: 5 };
  const needsCount = { requested: 0, empty: 0, soon: 0, refill: 0, check: 0, none: 0 };
  const orderedNeeds = Object.entries(needs);
  for (const [, need] of orderedNeeds) needsCount[need]++;
  const urgent = orderedNeeds.filter(([, need]) => priority[need] < priority.check)
    .sort(([, left], [, right]) => priority[left] - priority[right]).slice(0, 3).map(([key, need]) =>
      ({ key, need, label: stock[key as InventoryKey]?.custom?.label ?? productRows[key as ProductKey]?.label ?? key }));
  return {
    supportsExtras: true,
    supportsVariants: true,
    supportsRoomDetails: true,
    supportsStockAudit: true,
    supportsStockNeeds: true,
    stockPlaces: list.stockPlaces ?? {},
    sharedTour: list.tour && Date.parse(list.tour.until) > now.getTime() ? list.tour : null,
    emptyStockRevision: stockRevision(undefined),
    today,
    lines, needs, needsCount, urgent, frequency: list.frequency, recent: list.recent,
    activeRooms: [...new Set(Object.entries(list.stockVisits ?? {})
      .filter(([member, visit]) => member !== userId && Date.parse(visit.until) > now.getTime()).map(([, visit]) => visit.room))],
    purchased: [...list.purchased, ...(list.extraPurchases ?? [])].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 12),
    stock: Object.fromEntries(Object.entries(stock).map(([key, row]) => [key, row?.state])),
    stockDetails: Object.fromEntries(Object.entries(stock).flatMap(([key, row]) => row ? [[key, {
      revision: stockRevision(row), state: row.state, checkedOn: row.checkedOn, pack: row.pack,
      spares: row.spares, openedOn: row.openedOn, customLabel: row.custom?.label,
      refillPattern: (row.packRefills ?? 0) >= 2,
      usualDays: comparableStockInterval(row.pack ? [] : row.cycles),
    }]] : [])),
  };
}

export async function readShoppingList(access: ShoppingAccess, now = new Date()) {
  const today = planningDate(access.timezone, now);
  const { list, stock, readPrevious } = await loadShopping(access, today);
  const earlier = await readPrevious();
  const inherited = Object.assign({}, ...earlier.toReversed().map(row => row.stock ?? {})) as ConsumableStock;
  return shoppingSnapshot(list, { ...inherited, ...stock }, today, access.userId, now);
}

export async function updateShoppingList(access: ShoppingAccess, command: ShoppingCommand, now = new Date()) {
  const today = planningDate(access.timezone, now);
  for (let attempt = 0; attempt < 3; attempt++) {
    const { month, stored, settings, list, stock, readPrevious } = await loadShopping(access, today);
    const { lines, frequency, purchased, extras = {}, extraPurchases = [] } = structuredClone(list);
    const stockVisits = Object.fromEntries(Object.entries(list.stockVisits ?? {}).filter(([, visit]) => Date.parse(visit.until) > now.getTime()));
    const stockPlaces = { ...list.stockPlaces };
    let tour = list.tour && Date.parse(list.tour.until) > now.getTime() ? list.tour : undefined;
    let recent = list.recent;
    const added: ShoppingRef[] = [];
    let updated = 0;
    let conflicts = 0;
    let stockUndo: string | undefined;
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

    async function readStock(product: InventoryKey): Promise<StockObservation | undefined> {
      if (stock[product]) return stock[product];
      return (await readPrevious()).find(row => row.stock?.[product])?.stock?.[product];
    }

    function observe(product: InventoryKey, before: StockObservation | undefined, fields: StockObservation, operationId?: string) {
      const next = { ...fields, mobileRevision: operationId ?? randomUUID() };
      stock[product] = next;
      const undo: StockUndo = { product, revision: stockRevision(next), before: before ?? null,
        expires: now.getTime() + 5 * 60 * 1000 };
      const encoded = Buffer.from(JSON.stringify(undo)).toString("base64url");
      stockUndo = encoded + "." + stockUndoSignature(access, encoded).toString("base64url");
      updated++;
    }

    async function restock(purchase: ShoppingPurchase) {
      if (purchased.some(row => row.rev === purchase.rev)) return;
      const prior = await readStock(purchase.product);
      const stocked: StockObservation = { ...prior, state: "enough", checkedOn: today, pack: undefined, mobileRevision: randomUUID() };
      if (prior?.pack?.remaining === 1 && prior.pack.total > 1 && prior.checkedOn) {
        const delay = (Date.parse(today) - Date.parse(prior.checkedOn)) / 86_400_000;
        if (delay >= 0 && delay <= 7) stocked.packRefills = Math.min(99, (prior.packRefills ?? 0) + 1);
      }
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
        const label = command.label.normalize("NFKC").toLocaleLowerCase("fr");
        if (extras[key] || extraPurchases.some(row => row.product === key)
          || Object.values(extras).some(row => row?.label.normalize("NFKC").toLocaleLowerCase("fr") === label)) break;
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
          stock[product] = { ...prior, state, checkedOn: today, pack: undefined, mobileRevision: randomUUID(),
            ...(state === "empty" && prior?.spares !== undefined ? { spares: 0 } : {}) };
          updated++;
        }
        break;
      }
      case "observe-stock": {
        const { product, expected, state, pack, spares, operationId } = command;
        const before = await readStock(product);
        if (operationId && before?.mobileRevision === operationId) break;
        if (operationId && before?.state === state && before.checkedOn === today
          && (spares === undefined || (spares ?? undefined) === before.spares)
          && (pack === undefined || (pack?.total === before.pack?.total && pack?.remaining === before.pack?.remaining))) break;
        if (stockRevision(before) !== expected || (product.startsWith("product:") && !before?.custom)) { conflicts++; break; }
        observe(product, before, { ...before, state, checkedOn: today,
          pack: pack === null ? undefined : pack ?? (state === before?.state ? before.pack : undefined),
          spares: spares === null ? undefined : spares ?? before?.spares,
          openedOn: state === "empty" ? undefined : before?.openedOn,
          openedPrice: state === "empty" ? undefined : before?.openedPrice }, operationId);
        break;
      }
      case "open-spare": {
        const before = await readStock(command.product);
        if (command.operationId && before?.mobileRevision === command.operationId) break;
        if (!before?.spares || stockRevision(before) !== command.expected) { conflicts++; break; }
        observe(command.product, before, { ...before, state: "enough", checkedOn: today, openedOn: today,
          spares: before.spares - 1, openedPrice: undefined,
          pack: before.pack && { total: before.pack.total, remaining: before.pack.total } }, command.operationId);
        break;
      }
      case "undo-stock": {
        const undo = openStockUndo(access, command.receipt, now);
        if (!undo || stockRevision(await readStock(undo.product)) !== undo.revision) { conflicts++; break; }
        stock[undo.product] = { ...(undo.before ?? { state: "unknown" }), mobileRevision: randomUUID() };
        updated++;
        break;
      }
      case "claim": {
        const current = findLine(command.product);
        if (!current || current.rev !== command.rev || current.claimedBy && current.claimedBy !== access.userId) { conflicts++; break; }
        if (Boolean(current.claimedBy) === command.active) break;
        const next = { ...current, rev: randomUUID(), claimedBy: command.active ? access.userId : undefined };
        if (isShoppingExtraKey(command.product)) extras[command.product] = { ...next, label: extras[command.product]!.label };
        else lines[command.product] = next;
        updated++;
        break;
      }
      case "stock-place": {
        const { product, expected, main, reserve, other, hidden } = command;
        if ((stockPlaces[product]?.rev ?? "") !== expected ||
            (!stockPlaces[product] && Object.keys(stockPlaces).length >= 256) ||
            (product.startsWith("product:") && !(await readStock(product))?.custom)) { conflicts++; break; }
        stockPlaces[product] = { main, reserve, other, hidden, rev: randomUUID() };
        updated++;
        break;
      }
      case "share-tour":
        if ((tour?.rev ?? "") !== command.expected) { conflicts++; break; }
        tour = command.keys.length ? { keys: command.keys, checked: command.checked, rev: randomUUID(),
          until: new Date(now.getTime() + 24 * 60 * 60 * 1000).toISOString() } : undefined;
        updated++;
        break;
      case "stock-visit":
        if (command.room === null) {
          if (stockVisits[access.userId]) { delete stockVisits[access.userId]; updated++; }
        } else if (stockVisits[access.userId]?.room !== command.room) {
          stockVisits[access.userId] = { room: command.room, until: new Date(now.getTime() + 2 * 60 * 60 * 1000).toISOString() };
          updated++;
        }
        break;
      case "edit": {
        const current = findLine(command.product);
        if (!current || current.rev !== command.rev || (command.stage !== undefined || command.variant !== undefined)
          && current.claimedBy && current.claimedBy !== access.userId) { conflicts++; break; }
        const next = {
          ...current, quantity: command.quantity ?? current.quantity,
          variant: command.variant === undefined ? current.variant : command.variant.trim() || undefined,
          stage: command.stage ?? current.stage, store: command.store === undefined ? current.store : command.store.trim() || undefined,
        };
        if (next.quantity === current.quantity && next.stage === current.stage && next.store === current.store && next.variant === current.variant) break;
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
            if (current.stage !== "picked" || current.claimedBy && current.claimedBy !== access.userId) { conflicts++; continue; }
            const purchase = { rev, quantity: current.quantity, store: current.store, variant: current.variant, date: today };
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
      ...(extraPurchases.length ? { extraPurchases: extraPurchases.slice(0, 100) } : {}),
      ...(Object.keys(stockPlaces).length ? { stockPlaces } : {}),
      ...(tour ? { tour } : {}),
      ...(Object.keys(stockVisits).length ? { stockVisits } : {}) };
    const inherited = Object.assign({}, ...(await readPrevious()).toReversed().map(row => row.stock ?? {})) as ConsumableStock;
    const snapshot = shoppingSnapshot(shoppingList, { ...inherited, ...stock }, today, access.userId, now);
    if (!updated) return { snapshot, added, updated, conflicts };
    const decision = parseMonthDecisionSettings({ ...settings, shoppingList, consumableStock: stock });
    try {
      await saveMonthInputs(access.client, access.householdId, month, access.userId, { ...stored.inputs, decision },
        { updatedAt: stored.updatedAt });
      return { snapshot, added, updated, conflicts, stockUndo };
    } catch (error) {
      if (!(error instanceof TypeError) || error.message !== "MONTH_INPUT_STALE" || attempt === 2) throw error;
    }
  }
  throw new TypeError("MONTH_INPUT_STALE");
}
