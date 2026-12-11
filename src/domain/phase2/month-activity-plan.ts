import type { AllocationFacts, AllocationPost } from "./month-allocation";
import { customConsumableArt, productRows, type Consumable, type ConsumableReference } from "./consumables";
import type { ConsumableReceipt, ConsumableTicket } from "./consumable-tracking";

export const activityRows = {
  fontes: { label: "Week-end à Fontès", post: "vehicle", unit: "aller-retour" },
  servian: { label: "Visite à Servian", post: "vehicle", unit: "aller-retour" },
  loop: { label: "Fontès + Servian", post: "vehicle", unit: "boucle" },
  adrien: { label: "Déjeuners de secours · Adrien", post: "work-adrien", unit: "repas" },
  manon: { label: "Déjeuners de secours · Manon", post: "work-manon", unit: "repas" },
  dieze: { label: "Soirée au Dièze", post: "activities", unit: "soirée" },
  delivery: { label: "Uber Eats à deux", post: "household-restaurants", unit: "commande" },
} as const satisfies Record<string, { label: string; post: AllocationPost; unit: string }>;
export const stockStates = { unknown: "Stock à vérifier", enough: "Il en reste", soon: "Bientôt à racheter", empty: "Épuisé", buy: "À acheter ce mois-ci" } as const;
export const maximumCustomProducts = 35;
export type StockState = keyof typeof stockStates;
export type ActivityKey = keyof typeof activityRows;
export type ProductKey = keyof typeof productRows;
export type InventoryKey = ProductKey | `product:${string}`;
export type ActivityOption = { count: number; price?: number; included?: number; wallet?: number };
export type ProductOption = { state: StockState; price?: number; quantity?: number; included?: number; format?: string; boughtOn?: string;
  store?: string; receipts?: ConsumableReceipt[]; custom?: { label: string; post: "groceries" | "other-leisure" } };
export type StockPack = { remaining: number; total: number };
export type StockObservation = { state: Exclude<StockState, "buy">; checkedOn?: string; custom?: ProductOption["custom"];
  pack?: StockPack; packRefills?: number; mobileRevision?: string;
  spares?: number; openedOn?: string; openedPrice?: number; cycles?: { days: number; price: number }[] };
export type ConsumableStock = Partial<Record<InventoryKey, StockObservation>>;
export type MarginKey = "clothes" | "friends" | "reserve" | "saving";
export type ExtraIncome = { resources: number; destinations: Record<MarginKey, number>; goalId?: string };
export type ActivityPlan = {
  activities: Partial<Record<ActivityKey, ActivityOption>>;
  products: Partial<Record<InventoryKey, ProductOption>>;
  workShared: boolean;
  dieze: { people: number; supplies?: number; drinks?: number; ride?: number; uber: boolean };
  margin: { clothes: number; friends: number };
  extra?: ExtraIncome;
};
export type ActivityPlanFacts = {
  prices: Partial<Record<ActivityKey | ProductKey, number>>;
  meals: Record<"adrien" | "manon", { used: number; included: number; wallet?: number }>;
  recentPurchases: Partial<Record<ProductKey, string>>;
  references?: Partial<Record<ProductKey, ConsumableReference>>;
  tickets?: ConsumableTicket[];
  purchaseHistory?: Partial<Record<InventoryKey, ConsumableReceipt[]>>;
  savings: { id: string; label: string; travel?: boolean }[];
};
export const emptyActivityPlan = (): ActivityPlan => ({
  activities: {}, products: {}, workShared: false, dieze: { people: 1, uber: false }, margin: { clothes: 0, friends: 0 },
});
export const emptyActivityFacts = (): ActivityPlanFacts => ({
  prices: {}, meals: { adrien: { used: 0, included: 0 }, manon: { used: 0, included: 0 } }, recentPurchases: {}, savings: [],
});
export const emptyExtraIncome = (): ExtraIncome => ({ resources: 0, destinations: { clothes: 0, friends: 0, reserve: 0, saving: 0 } });
export const extraIncomeTotal = (extra: ExtraIncome) => Object.values(extra.destinations).reduce((sum, amount) => sum + amount, 0);

export function parseActivityPlan(raw: unknown): ActivityPlan {
  const invalid = () => { throw new TypeError("ALLOCATION_ACTIVITIES_INVALID"); };
  const record = (value: unknown) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) invalid();
    return value as Record<string, unknown>;
  };
  const amount = (value: unknown, max = 99_999_999) => {
    if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0 || value > max) invalid();
    return value as number;
  };
  const option = (raw: unknown) => raw === undefined ? undefined : amount(raw);
  const bool = (raw: unknown) => typeof raw === "boolean" ? raw : invalid();
  const value = record(raw), dieze = record(value.dieze), margin = record(value.margin);
  const entries = <K extends string, T>(raw: unknown, keys: Record<K, unknown>, parse: (value: unknown, key: K) => T) =>
    Object.fromEntries(Object.entries(record(raw)).map(([key, value]) => {
      if (!Object.hasOwn(keys, key)) invalid();
      return [key, parse(value, key as K)];
    })) as Partial<Record<K, T>>;
  const activities = entries(value.activities, activityRows, (raw, key) => {
    const row = record(raw);
    return { count: amount(row.count, key === "adrien" || key === "manon" ? 31 : 60), price: option(row.price),
      included: option(row.included), wallet: option(row.wallet) };
  });
  if (value.workShared === true && (activities.adrien?.count ?? 0) + (activities.manon?.count ?? 0) > 3) invalid();
  const rawProducts = Object.entries(record(value.products));
  if (rawProducts.filter(([key]) => !Object.hasOwn(productRows, key)).length > maximumCustomProducts) invalid();
  const products = Object.fromEntries(rawProducts.map(([key, raw]) => {
    const row = record(raw);
    if (typeof row.state !== "string" || !Object.hasOwn(stockStates, row.state)
      || row.format !== undefined && (typeof row.format !== "string" || row.format.length > 65)) invalid();
    const builtIn = Object.hasOwn(productRows, key);
    if (!builtIn && !/^product:[0-9a-f-]{36}$/iu.test(key)) invalid();
    const custom = builtIn ? undefined : record(row.custom);
    if (custom && (typeof custom.label !== "string" || !custom.label.trim() || custom.label.trim().length > 65
      || (custom.post !== "groceries" && custom.post !== "other-leisure"))) invalid();
    if (row.boughtOn !== undefined && (typeof row.boughtOn !== "string" || !/^\d{4}-\d{2}-\d{2}$/u.test(row.boughtOn)
      || new Date(row.boughtOn).toJSON()?.slice(0, 10) !== row.boughtOn)) invalid();
    const quantity = row.quantity === undefined ? undefined : amount(row.quantity, 99);
    if (quantity === 0) invalid();
    return [key, { state: row.state as StockState, price: option(row.price), included: option(row.included),
      ...(quantity !== undefined && { quantity }),
      ...(row.store !== undefined && { store: trackingText(row.store, 65) }),
      ...(row.receipts !== undefined && { receipts: trackingList(row.receipts, 60).map(parseConsumableReceipt) }),
      ...(typeof row.format === "string" && { format: row.format.trim() }),
      ...(typeof row.boughtOn === "string" && { boughtOn: row.boughtOn }),
      ...(custom && { custom: { label: String(custom.label).trim(), post: custom.post } }) }];
  })) as ActivityPlan["products"];
  const people = amount(dieze.people, 20);
  if (!people) invalid();
  const extra = value.extra === undefined ? undefined : record(value.extra);
  const destinations = extra ? record(extra.destinations) : {};
  const scenario = extra && { resources: amount(extra.resources), destinations: {
    clothes: amount(destinations.clothes), friends: amount(destinations.friends), reserve: amount(destinations.reserve),
    saving: amount(destinations.saving),
  }, ...(typeof extra.goalId === "string" && /^[0-9a-f-]{36}$/iu.test(extra.goalId) && { goalId: extra.goalId }) };
  return { activities, products, workShared: bool(value.workShared),
    dieze: { people, supplies: option(dieze.supplies), drinks: option(dieze.drinks), ride: option(dieze.ride), uber: bool(dieze.uber) },
    margin: { clothes: amount(margin.clothes), friends: amount(margin.friends) }, ...(scenario && { extra: scenario }) };
}

export function parseConsumableStock(raw: unknown): ConsumableStock {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new TypeError("ALLOCATION_ACTIVITIES_INVALID");
  const rows = Object.entries(raw);
  const validated = parseActivityPlan({ ...emptyActivityPlan(), products: Object.fromEntries(rows.map(([key, row]) =>
    [key, { state: row?.state, boughtOn: row?.checkedOn, custom: row?.custom }])) }).products;
  return Object.fromEntries(rows.map(([key, fields]) => {
    const row = validated[key as InventoryKey];
    if (!row || row.state === "buy") throw new TypeError("ALLOCATION_ACTIVITIES_INVALID");
    return [key, { state: row.state, ...(row.boughtOn && { checkedOn: row.boughtOn }), ...(row.custom && { custom: row.custom }),
      ...(fields.spares !== undefined && { spares: trackingInteger(fields.spares, 99) }),
      ...(fields.pack !== undefined && { pack: parseStockPack(fields.pack) }),
      ...(fields.packRefills !== undefined && { packRefills: trackingInteger(fields.packRefills, 99) }),
      ...(fields.mobileRevision !== undefined && { mobileRevision: trackingText(fields.mobileRevision, 36) }),
      ...(fields.openedOn !== undefined && { openedOn: trackingDate(fields.openedOn) }),
      ...(fields.openedPrice !== undefined && { openedPrice: trackingInteger(fields.openedPrice) }),
      ...(fields.cycles !== undefined && { cycles: trackingList(fields.cycles, 6).map(value => {
        const cycle = value as { days?: unknown; price?: unknown };
        return { days: trackingInteger(cycle?.days, 3650, 1), price: trackingInteger(cycle?.price) };
      }) }),
    }];
  }));
}

export function parseStockPack(raw: unknown): StockPack {
  const pack = raw as Partial<StockPack> | null;
  const total = trackingInteger(pack?.total, 99, 1);
  return { total, remaining: trackingInteger(pack?.remaining, total) };
}

const trackingError = () => { throw new TypeError("ALLOCATION_ACTIVITIES_INVALID"); };
function trackingList(value: unknown, limit: number): unknown[] {
  return Array.isArray(value) && value.length <= limit ? value : trackingError();
}
function trackingText(value: unknown, limit: number) {
  return typeof value === "string" && value.trim() && value.length <= limit ? value.trim() : trackingError();
}
function trackingInteger(value: unknown, max = 99_999_999, min = 0) {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= min && value <= max ? value : trackingError();
}
function trackingDate(value: unknown) {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/u.test(value) && new Date(value).toJSON()?.slice(0, 10) === value
    ? value : trackingError();
}
export function parseConsumableReceipt(raw: unknown): ConsumableReceipt {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return trackingError();
  const row = raw as Record<string, unknown>;
  const total = trackingInteger(row.total);
  if (row.item !== undefined && row.link === undefined) return trackingError();
  return { id: trackingText(row.id, 80), date: trackingDate(row.date), total,
    quantity: trackingInteger(row.quantity, 99, 1), covered: trackingInteger(row.covered, 99_999_999),
    ...(row.store !== undefined && { store: trackingText(row.store, 65) }),
    ...(row.link !== undefined && { link: trackingText(row.link, 180) }),
    ...(row.item !== undefined && { item: trackingText(row.item, 120) }) };
}

export function activityCost(key: ActivityKey, plan: ActivityPlan, facts: ActivityPlanFacts, basis: "central" | "prudent") {
  const row = plan.activities[key], count = row?.count ?? 0;
  const meal = key === "adrien" || key === "manon" ? facts.meals[key] : undefined;
  const used = meal?.used ?? 0;
  const remaining = Math.max(0, count - used);
  let low = row?.price ?? facts.prices[key], high = low;
  if (key === "delivery") { low = 3000; high = 4500; }
  if (key === "dieze") {
    const { people, supplies, drinks, uber, ride } = plan.dieze;
    const priced = supplies !== undefined && drinks !== undefined && (!uber || ride !== undefined);
    const extras = (supplies ?? 0) + people * (drinks ?? 0) + (uber ? ride ?? 0 : 0);
    low = priced ? people * 1500 + extras : undefined;
    high = priced ? people * 2000 + extras : undefined;
  }
  const known = low !== undefined && high !== undefined;
  const unit = known ? basis === "prudent" ? high! : Math.round((low! + high!) / 2) : 0;
  const cost = remaining * unit;
  const baseline = row ? row.included ?? meal?.included ?? 0 : 0;
  const covered = Math.min(cost, baseline);
  const replacesMealForecast = !!row && !!meal && row.included === undefined && known;
  const delta = cost - (replacesMealForecast ? baseline : covered);
  const wallet = row?.wallet ?? meal?.wallet;
  const walletPart = wallet === undefined || !known ? undefined : Math.min(unit, wallet) * remaining;
  return { known, used, remaining, low, high, unit, cost, covered, additional: cost - covered, delta, walletPart,
    separate: replacesMealForecast ? cost : cost - covered,
    bankPart: walletPart === undefined ? undefined : cost - walletPart };
}

export function activityContributions(key: ActivityKey, plan: ActivityPlan, amount: ReturnType<typeof activityCost>) {
  if (key === "dieze" && plan.dieze.uber && amount.known) {
    const ride = (plan.dieze.ride ?? 0) * amount.remaining;
    const rideAdditional = Math.min(ride, amount.delta);
    return [
      { post: "activities" as const, cost: amount.cost - ride, additional: amount.delta - rideAdditional },
      { post: "vehicle" as const, cost: ride, additional: rideAdditional },
    ];
  }
  return [{ post: activityRows[key].post, cost: amount.cost, additional: amount.delta, separate: amount.separate }];
}

export const activityMarginPosts = { clothes: "other-leisure", friends: "activities" } as const;

export function productReading(key: InventoryKey, plan: ActivityPlan): Consumable | undefined {
  if (Object.hasOwn(productRows, key)) return productRows[key as ProductKey];
  const custom = plan.products[key]?.custom;
  return custom && { ...custom, group: "custom", art: customConsumableArt, declared: true };
}

export function productCost(key: InventoryKey, plan: ActivityPlan, facts: ActivityPlanFacts) {
  const row = plan.products[key];
  const latest = [...(row?.receipts ?? []).toReversed(), ...(facts.purchaseHistory?.[key] ?? [])].sort((a, b) => b.date.localeCompare(a.date))[0];
  const reference = facts.references?.[key as ProductKey];
  const paidPrice = latest && (!reference?.price || latest.date >= (reference.date ?? "")) ? Math.round(latest.total / latest.quantity) : undefined;
  const price = row?.price ?? paidPrice ?? reference?.price ?? facts.prices[key as ProductKey];
  const cost = row?.state === "buy" ? (price ?? 0) * (row.quantity ?? 1) : 0;
  const covered = Math.min(cost, row?.included ?? 0);
  return { price, paidPrice, cost, covered, additional: cost - covered };
}

export function consumablePurchases(plan: ActivityPlan, facts: ActivityPlanFacts) {
  const rows = (Object.keys(plan.products) as InventoryKey[]).flatMap(key => {
    const option = plan.products[key];
    const product = productReading(key, plan);
    if (option?.state !== "buy" || !product) return [];
    return [{ key, product, quantity: option.quantity ?? 1, ...productCost(key, plan, facts) }];
  });
  return {
    rows,
    totals: rows.reduce((totals, row) => ({
      cost: totals.cost + row.cost,
      covered: totals.covered + row.covered,
      additional: totals.additional + row.additional,
      unpriced: totals.unpriced + Number(row.price === undefined),
    }), { cost: 0, covered: 0, additional: 0, unpriced: 0 }),
  };
}

export function plannedBudget(plan: ActivityPlan | undefined, facts: ActivityPlanFacts, basis: "central" | "prudent") {
  const byPost: Partial<Record<AllocationPost, { cost: number; additional: number; separate: number }>> = {};
  const add = (post: AllocationPost, cost: number, additional: number, separate = additional) => {
    const current = byPost[post] ?? { cost: 0, additional: 0, separate: 0 };
    byPost[post] = { cost: current.cost + cost, additional: current.additional + additional, separate: current.separate + separate };
  };
  const unpriced: string[] = [];
  if (!plan) return { byPost, unpriced };
  for (const key of Object.keys(plan.activities) as ActivityKey[]) {
    const amount = activityCost(key, plan, facts, basis);
    if (amount.remaining && !amount.known) unpriced.push(activityRows[key].label);
    for (const part of activityContributions(key, plan, amount)) {
      add(part.post, part.cost, part.additional, "separate" in part ? part.separate : undefined);
    }
  }
  for (const key of Object.keys(plan.products) as InventoryKey[]) {
    const product = productReading(key, plan);
    if (!product) continue;
    const amount = productCost(key, plan, facts);
    if (plan.products[key]?.state === "buy" && amount.price === undefined) unpriced.push(product.label);
    add(product.post, amount.cost, amount.additional);
    for (const receipt of plan.products[key]?.receipts ?? []) {
      if (!receipt.link) add(product.post, receipt.total, Math.max(0, receipt.total - receipt.covered));
    }
  }
  for (const key of ["clothes", "friends"] as const) {
    add(activityMarginPosts[key], plan.margin[key], plan.margin[key]);
  }
  return { byPost, unpriced };
}

export function activityFloors(facts: AllocationFacts, plan: ActivityPlan | undefined, basis: "central" | "prudent") {
  if (!plan) return facts;
  const { byPost } = plannedBudget(plan, facts.activityPlan ?? emptyActivityFacts(), basis);
  const posts = { ...facts.posts };
  for (const key of Object.keys(byPost) as AllocationPost[]) {
    const row = facts.posts[key], amount = byPost[key]!;
    posts[key] = { ...row, floor: Math.max(row.floor + Math.max(0, amount.additional), row.engaged + amount.separate, amount.cost) };
  }
  return { ...facts, posts };
}

export const consumablesHref = (month?: string) => month ? "/consommables?month=" + encodeURIComponent(month) : "/consommables";
