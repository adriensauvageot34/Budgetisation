import { productRows } from "./consumables";
import type { InventoryKey, ProductKey } from "./month-activity-plan";

export type ShoppingStage = "todo" | "picked";
export type ShoppingRef = { product: ProductKey; rev: string };
export type ShoppingLine = { rev: string; quantity: number; stage: ShoppingStage; store?: string };
export type ShoppingPurchase = Omit<ShoppingLine, "stage"> & { product: ProductKey; date: string; receiptAttached?: boolean };
export type ShoppingList = {
  lines: Partial<Record<ProductKey, ShoppingLine>>;
  frequency: Partial<Record<ProductKey, number>>;
  recent: ProductKey[];
  purchased: ShoppingPurchase[];
};
export const emptyShoppingList = (): ShoppingList => ({ lines: {}, frequency: {}, recent: [], purchased: [] });

export type ShoppingCommand =
  | { type: "add"; products: ProductKey[] }
  | { type: "signal"; product: ProductKey; state: "soon" | "empty" }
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
const maxProducts = Object.keys(productRows).length;

const line = (value: unknown): value is ShoppingLine => record(value) && rev(value.rev)
  && integer(value.quantity, 99) && stage(value.stage) && (value.store === undefined || store(value.store));
const receipt = (value: unknown): value is ShoppingPurchase => record(value) && rev(value.rev)
  && product(value.product) && integer(value.quantity, 99) && day(value.date) && (value.store === undefined || store(value.store))
  && (value.receiptAttached === undefined || typeof value.receiptAttached === "boolean");
const reference = (value: unknown): value is ShoppingRef & Record<string, unknown> =>
  record(value) && product(value.product) && rev(value.rev);

export function parseShoppingList(value: unknown): ShoppingList {
  if (!record(value) || !record(value.lines) || !record(value.frequency)
    || !Array.isArray(value.purchased) || value.purchased.length > 100 || !value.purchased.every(receipt)
    || (value.recent !== undefined && (!Array.isArray(value.recent) || value.recent.length > 12 || !value.recent.every(product)))
    || !Object.entries(value.lines).every(([key, row]) => product(key) && line(row))
    || !Object.entries(value.frequency).every(([key, count]) => product(key) && integer(count, 999)))
    throw new TypeError("SHOPPING_LIST_INVALID");
  return { lines: value.lines, frequency: value.frequency, recent: value.recent ?? [], purchased: value.purchased };
}

export function parseShoppingCommand(value: unknown): ShoppingCommand | null {
  if (!record(value)) return null;
  switch (value.type) {
    case "add":
      return Array.isArray(value.products) && value.products.length > 0 && value.products.length <= maxProducts && value.products.every(product)
        ? { type: "add", products: value.products } : null;
    case "signal":
      return product(value.product) && (value.state === "soon" || value.state === "empty")
        ? { type: "signal", product: value.product, state: value.state } : null;
    case "edit":
      return reference(value) && (value.quantity === undefined || integer(value.quantity, 99))
        && (value.store === undefined || value.store === "" || store(value.store))
        && (value.stage === undefined || stage(value.stage))
        ? { type: "edit", product: value.product, rev: value.rev, quantity: value.quantity, store: value.store, stage: value.stage } : null;
    case "remove":
    case "checkout":
      if (!Array.isArray(value.lines) || !value.lines.length || value.lines.length > maxProducts || !value.lines.every(reference)) return null;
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
