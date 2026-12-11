import type { Consumable, ConsumableReference } from "./consumables";
import type { ProductOption, StockObservation } from "./month-activity-plan";

export type ConsumableReceipt = {
  id: string; date: string; quantity: number; total: number; covered: number;
  store?: string; link?: string; item?: string;
};
export type ConsumableTicket = {
  id: string; date: string; merchant: string; total: number;
  items: { id: string; name: string; quantity: number; total: number; product?: string }[];
};
export type ConsumableObservation = { date: string; quantity: number; name?: string; merchant?: string };

const dayMs = 86_400_000;
const normal = (value: string) => value.normalize("NFD").replace(/\p{Diacritic}/gu, "").trim().toLowerCase();
const median = (rows: number[]) => {
  const values = rows.toSorted((a, b) => a - b);
  const mid = Math.floor(values.length / 2);
  return values.length % 2 ? values[mid]! : Math.round((values[mid - 1]! + values[mid]!) / 2);
};
export const consumableDays = (start: string, end: string) => (Date.parse(end) - Date.parse(start)) / dayMs;

export function consumableFrequency(reference: ConsumableReference | undefined, recorded: readonly ConsumableReceipt[]) {
  const latest = reference?.names[0];
  const comparable = (reference?.history ?? []).filter(row => row.quantity === 1 && (!latest || normal(row.name ?? "") === normal(latest)));
  const dates = [...new Set([...comparable.map(row => row.date), ...recorded.filter(row => row.quantity === 1).map(row => row.date)])].sort().slice(-6);
  if (dates.length < 3) return null;
  const gaps = dates.slice(1).map((date, index) => consumableDays(dates[index]!, date));
  const interval = median(gaps);
  if (gaps.some(gap => gap < interval / 2 || gap > interval * 2)) return null;
  return { dates, interval, next: new Date(Date.parse(dates.at(-1)!) + interval * dayMs).toISOString().slice(0, 10) };
}

export function consumableUse(row: StockObservation | undefined) {
  const cycles = row?.cycles ?? [];
  if (!cycles.length) return null;
  const days = median(cycles.map(cycle => cycle.days));
  const cents = median(cycles.map(cycle => Math.round(cycle.price * 30.4375 / cycle.days)));
  return { days, cents, samples: cycles.length };
}

export function openConsumable(stock: StockObservation, today: string, price?: number): StockObservation {
  const days = stock.openedOn ? consumableDays(stock.openedOn, today) : 0;
  if (stock.openedOn === today) return stock;
  const cycle = days > 0 && days <= 3650 && stock.openedPrice !== undefined ? { days, price: stock.openedPrice } : undefined;
  return {
    ...stock, state: "enough", openedOn: today, openedPrice: price, spares: Math.max(0, (stock.spares ?? 0) - 1), pack: undefined,
    cycles: cycle ? [...(stock.cycles ?? []).slice(-5), cycle] : stock.cycles,
  };
}

export function consumableStore(product: Consumable, option?: ProductOption, observed?: string) {
  return option?.store || observed || (["pantry", "home", "kitchen", "hygiene"].includes(product.group) ? "Supermarché" : "Magasin à préciser");
}

export function fillConsumableOrder(option: ProductOption, receipt: ConsumableReceipt, estimatedUnit?: number) {
  const existing = option.receipts ?? [];
  const previous = existing.find(row => row.id === receipt.id);
  if (previous) return { ...option, receipts: existing.map(row => row.id === receipt.id ? { ...receipt, covered: previous.covered } : row) };
  const expected = option.state === "buy" ? option.quantity ?? 1 : 0;
  const remaining = Math.max(0, expected - receipt.quantity);
  const covered = Math.min(option.included ?? 0, (estimatedUnit ?? 0) * Math.min(expected, receipt.quantity));
  return { ...option, state: remaining ? "buy" as const : "unknown" as const,
    quantity: remaining || undefined, included: remaining ? Math.max(0, (option.included ?? 0) - covered) : undefined,
    boughtOn: receipt.date, receipts: [...existing, { ...receipt, covered }] };
}
