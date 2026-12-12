import { productRows } from "./consumables";
import { parseStockPack, type InventoryKey, type ProductKey, type StockPack } from "./month-activity-plan";

export type ShoppingStage = "todo" | "picked";
export type ShoppingExtraKey = `extra:${string}`;
export type ShoppingKey = ProductKey | ShoppingExtraKey;
export type ShoppingRef = { product: ShoppingKey; rev: string };
export type ShoppingLine = { rev: string; quantity: number; stage: ShoppingStage; store?: string; claimedBy?: string };
export type ShoppingPurchase = Omit<ShoppingLine, "stage" | "claimedBy"> & { product: ProductKey; date: string; receiptAttached?: boolean };
type ShoppingExtraLine = ShoppingLine & { label: string };
type ShoppingExtraPurchase = Omit<ShoppingExtraLine, "stage"> & { product: ShoppingExtraKey; date: string };
const stockRooms = ["Toute la maison", "Cuisine", "Salle de bain", "Entretien", "Placard"] as const;
type StockRoom = typeof stockRooms[number];
const isRoom = (value: unknown): value is StockRoom => stockRooms.some(room => room === value);
type StockVisit = { room: StockRoom; until: string };
export type ShoppingList = {
  lines: Partial<Record<ProductKey, ShoppingLine>>;
  frequency: Partial<Record<ProductKey, number>>;
  recent: ProductKey[];
  purchased: ShoppingPurchase[];
  extras?: Partial<Record<ShoppingExtraKey, ShoppingExtraLine>>;
  extraPurchases?: ShoppingExtraPurchase[];
  stockVisits?: Record<string, StockVisit>;
};
export const emptyShoppingList = (): ShoppingList => ({ lines: {}, frequency: {}, recent: [], purchased: [] });

export type ShoppingCommand =
  | { type: "add"; products: ProductKey[] }
  | { type: "add-extra"; id: string; label: string; store?: string }
  | { type: "signal"; product: ProductKey; state: "soon" | "empty" }
  | { type: "observe-stock"; product: InventoryKey; state: "enough" | "soon" | "empty"; expected: string;
      pack?: StockPack | null; spares?: number | null; operationId?: string }
  | { type: "open-spare"; product: InventoryKey; expected: string; operationId?: string }
  | ({ type: "claim"; active: boolean } & ShoppingRef)
  | { type: "stock-visit"; room: StockRoom | null }
  | { type: "undo-stock"; receipt: string }
  | ({ type: "edit"; quantity?: number; store?: string; stage?: ShoppingStage } & ShoppingRef)
  | { type: "remove"; lines: ShoppingRef[]; undo?: boolean }
  | { type: "checkout"; lines: ShoppingRef[] }
  | { type: "restock"; product: ProductKey; quantity: number; id: string; store?: string };

const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const product = (value: unknown): value is ProductKey => typeof value === "string" && Object.hasOwn(productRows, value);
const integer = (value: unknown, max: number): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= max;
const store = (value: unknown): value is string => typeof value === "string" && value.trim().length > 0 && value.length <= 65;
const rev = (value: unknown): value is string => typeof value === "string" &&
  /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu.test(value);
const stage = (value: unknown): value is ShoppingStage => value === "todo" || value === "picked";
const day = (value: unknown): value is string => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/u.test(value);
const inventory = (value: unknown): value is InventoryKey => product(value)
  || typeof value === "string" && value.startsWith("product:") && rev(value.slice(8));
const stockRevision = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{32}$/u.test(value);
const maxProducts = Object.keys(productRows).length;
export const maxShoppingExtras = 60;
export const isShoppingExtraKey = (value: unknown): value is ShoppingExtraKey =>
  typeof value === "string" && value.startsWith("extra:") && rev(value.slice(6));
const extraLabel = (value: unknown): value is string => typeof value === "string"
  && value.length <= 80 && value.trim().length > 0 && !/[\p{Cc}\p{Cf}]/u.test(value);

const line = (value: unknown): value is ShoppingLine => record(value) && rev(value.rev)
  && integer(value.quantity, 99) && stage(value.stage) && (value.store === undefined || store(value.store))
  && (value.claimedBy === undefined || rev(value.claimedBy));
const receipt = (value: unknown): value is ShoppingPurchase => record(value) && rev(value.rev)
  && product(value.product) && integer(value.quantity, 99) && day(value.date) && (value.store === undefined || store(value.store))
  && (value.receiptAttached === undefined || typeof value.receiptAttached === "boolean");
const extraReceipt = (value: unknown): value is ShoppingExtraPurchase => record(value) && rev(value.rev)
  && isShoppingExtraKey(value.product) && extraLabel(value.label) && integer(value.quantity, 99) && day(value.date)
  && (value.store === undefined || store(value.store));
const extraLine = (value: unknown): value is ShoppingExtraLine => record(value) && extraLabel(value.label) && line(value);
const extraLines = (value: unknown): value is NonNullable<ShoppingList["extras"]> => record(value)
  && Object.keys(value).length <= maxShoppingExtras
  && Object.entries(value).every(([key, row]) => isShoppingExtraKey(key) && extraLine(row));
const reference = (value: unknown): value is ShoppingRef & Record<string, unknown> =>
  record(value) && (product(value.product) || isShoppingExtraKey(value.product)) && rev(value.rev);

export function parseShoppingList(value: unknown): ShoppingList {
  if (!record(value) || !record(value.lines) || !record(value.frequency)
    || !Array.isArray(value.purchased) || value.purchased.length > 100 || !value.purchased.every(receipt)
    || (value.recent !== undefined && (!Array.isArray(value.recent) || value.recent.length > 12 || !value.recent.every(product)))
    || !Object.entries(value.lines).every(([key, row]) => product(key) && line(row))
    || (value.extras !== undefined && !extraLines(value.extras))
    || (value.extraPurchases !== undefined && (!Array.isArray(value.extraPurchases) || value.extraPurchases.length > 100
      || !value.extraPurchases.every(extraReceipt)))
    || (value.stockVisits !== undefined && (!record(value.stockVisits) || Object.keys(value.stockVisits).length > 32
      || !Object.entries(value.stockVisits).every(([member, visit]) => rev(member) && record(visit) && isRoom(visit.room)
        && typeof visit.until === "string" && Number.isFinite(Date.parse(visit.until)))))
    || !Object.entries(value.frequency).every(([key, count]) => product(key) && integer(count, 999)))
    throw new TypeError("SHOPPING_LIST_INVALID");
  return { lines: value.lines, frequency: value.frequency, recent: value.recent ?? [], purchased: value.purchased,
    ...(value.extras === undefined ? {} : { extras: value.extras }),
    ...(value.extraPurchases === undefined ? {} : { extraPurchases: value.extraPurchases }),
    ...(value.stockVisits === undefined ? {} : { stockVisits: value.stockVisits as Record<string, StockVisit> }) };
}

export function parseShoppingCommand(value: unknown): ShoppingCommand | null {
  if (!record(value)) return null;
  switch (value.type) {
    case "add":
      return Array.isArray(value.products) && value.products.length > 0 && value.products.length <= maxProducts && value.products.every(product)
        ? { type: "add", products: value.products } : null;
    case "add-extra": {
      const label = typeof value.label === "string" ? value.label.trim().replace(/ +/gu, " ") : "";
      return rev(value.id) && extraLabel(label) && (value.store === undefined || store(value.store))
        ? { type: "add-extra", id: value.id.toLowerCase(), label, store: value.store?.trim() } : null;
    }
    case "signal":
      return product(value.product) && (value.state === "soon" || value.state === "empty")
        ? { type: "signal", product: value.product, state: value.state } : null;
    case "observe-stock": {
      if (!inventory(value.product) || !stockRevision(value.expected)
        || (value.state !== "enough" && value.state !== "soon" && value.state !== "empty")
        || (value.spares != null && value.spares !== 0 && !integer(value.spares, 99))
        || (value.operationId !== undefined && !rev(value.operationId))) return null;
      let pack: StockPack | null | undefined;
      try { pack = value.pack == null ? value.pack : parseStockPack(value.pack); }
      catch { return null; }
      if (value.state === "empty" && (pack?.remaining ?? 0) > 0) return null;
      if (value.state !== "empty" && pack?.remaining === 0) return null;
      return { type: "observe-stock", product: value.product, state: value.state, expected: value.expected,
        pack, spares: value.spares, operationId: value.operationId };
    }
    case "open-spare":
      return inventory(value.product) && stockRevision(value.expected) && (value.operationId === undefined || rev(value.operationId))
        ? { type: "open-spare", product: value.product, expected: value.expected, operationId: value.operationId } : null;
    case "claim":
      return reference(value) && typeof value.active === "boolean"
        ? { type: "claim", product: value.product, rev: value.rev, active: value.active } : null;
    case "stock-visit":
      return value.room === null || isRoom(value.room) ? { type: "stock-visit", room: value.room } : null;
    case "undo-stock":
      return typeof value.receipt === "string" && value.receipt.length <= 2048 && /^[\w-]+\.[\w-]+$/u.test(value.receipt)
        ? { type: "undo-stock", receipt: value.receipt } : null;
    case "edit":
      return reference(value) && (value.quantity === undefined || integer(value.quantity, 99))
        && (value.store === undefined || value.store === "" || store(value.store))
        && (value.stage === undefined || stage(value.stage))
        ? { type: "edit", product: value.product, rev: value.rev, quantity: value.quantity, store: value.store, stage: value.stage } : null;
    case "remove":
    case "checkout":
      if (!Array.isArray(value.lines) || !value.lines.length || value.lines.length > maxProducts + maxShoppingExtras
        || !value.lines.every(reference)) return null;
      return value.type === "remove" ? { type: "remove", lines: value.lines, undo: value.undo === true } : { type: "checkout", lines: value.lines };
    case "restock":
      return product(value.product) && rev(value.id) && integer(value.quantity, 99) && (value.store === undefined || store(value.store))
        ? { type: "restock", product: value.product, quantity: value.quantity, id: value.id, store: value.store } : null;
    default:
      return null;
  }
}

export function claimShoppingPurchase(list: ShoppingList | undefined, product: InventoryKey, date: string, quantity: number) {
  const purchase = list?.purchased.find(entry => entry.product === product && entry.date === date && entry.quantity === quantity && !entry.receiptAttached);
  return list && purchase ? { ...list, purchased: list.purchased.map(entry =>
    entry.rev === purchase.rev ? { ...entry, receiptAttached: true } : entry) } : undefined;
}
