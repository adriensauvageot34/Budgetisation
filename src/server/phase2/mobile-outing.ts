import "server-only";
import { createHash } from "node:crypto";
import { allocationDecimal, allocationLabels, allocationPosts, envelopeFloor, maximumAllocation,
  readAllocationAmount, type AllocationPost } from "@/domain/phase2/month-allocation";
import { activityFloors, activityRows, type ActivityKey } from "@/domain/phase2/month-activity-plan";
import { isForecastDate } from "@/domain/phase2/forecast-trial";
import { budgetPost, type PlannedBudgetLine, type PlannedBudgetTransfer } from "@/domain/phase2/planned-budget-funding";
import type { CostItem, PlannedExpenseDraft } from "@/domain/phase2/planned-contract";
import { placeLink } from "@/domain/phase2/outing-agenda";
import { mobileBudgetSummary } from "./mobile-budget";
import type { allocationContext } from "./month-allocation-context";

type Context = Awaited<ReturnType<typeof allocationContext>>;
const parts = {
  meal: ["Repas", "household-restaurants"],
  drink: ["Verres", "household-restaurants"],
  ticket: ["Billets", "activities"],
  parking: ["Parking", "vehicle"],
  uber: ["Uber", "vehicle"],
  other: ["Autre", null],
} as const;
type Part = keyof typeof parts;
type LineInput = { part: Part; label?: string; quantity: number; unit?: number; low?: number; high?: number;
  share?: number; expected: number; swile?: number; edenred?: number; habit?: ActivityKey; post?: AllocationPost | null };
export type MobileOuting = { guests?: string[]; participants?: string[]; lines: LineInput[]; transfers: Omit<PlannedBudgetTransfer, "cents">[];
  title?: string; date?: string; place?: string; sharedPlaceLink?: string };

const invalid = (): never => { throw new TypeError("MOBILE_TRIAL_OUTING_INVALID"); };
const object = (value: unknown) => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : invalid();
const money = (value: unknown) => value === undefined ? undefined : typeof value === "string" ? readAllocationAmount(value) ?? invalid() : invalid();
const label = (value: unknown, length: number) => value === undefined ? undefined
  : typeof value === "string" && value.trim() && value.trim().length <= length ? value.trim() : invalid();
const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const proportional = (amount: number, share: number, total: number) =>
  Number((BigInt(amount) * BigInt(share) + BigInt(total) / BigInt(2)) / BigInt(total));

export function parseMobileOuting(value: unknown): MobileOuting {
  const raw = object(value);
  if (!Array.isArray(raw.lines) || !raw.lines.length || raw.lines.length > 12) return invalid();
  const lines = raw.lines.map((value): LineInput => {
    const row = object(value);
    if (typeof row.part !== "string" || !Object.hasOwn(parts, row.part)) return invalid();
    const part = row.part as Part, quantity = row.quantity ?? 1;
    if (typeof quantity !== "number" || !Number.isInteger(quantity) || quantity < 1 || quantity > 20) return invalid();
    const unit = money(row.unit), low = money(row.low), high = money(row.high);
    if ((low === undefined) !== (high === undefined) || low !== undefined && high! < low) return invalid();
    const habit = row.habit === undefined ? undefined : typeof row.habit === "string" && Object.hasOwn(activityRows, row.habit) ? row.habit as ActivityKey : invalid();
    const post = row.post === undefined ? undefined : row.post === null ? null : budgetPost(row.post) ?? invalid();
    if (post !== undefined && part !== "other" && !(part === "meal" && (post === "work-adrien" || post === "work-manon"))) return invalid();
    const swile = money(row.swile), edenred = money(row.edenred);
    if ((swile || edenred) && part !== "meal") return invalid();
    return { part, label: label(row.label, 120), quantity, unit, low, high, habit, post, share: money(row.share), expected: money(row.expected) ?? 0, swile, edenred };
  });
  const transferValue = raw.transfers ?? [];
  if (!Array.isArray(transferValue) || transferValue.length > allocationPosts.length) return invalid();
  const transfers = transferValue.map(value => {
    const row = object(value), from = budgetPost(row.from), to = budgetPost(row.to);
    if (!from || !to || from === to) return invalid();
    return { from, to };
  });
  if (new Set(transfers.map(row => row.to)).size !== transfers.length) return invalid();
  const shared = raw.sharedPlaceLink === undefined ? undefined : placeLink.safeParse(raw.sharedPlaceLink);
  if (shared && !shared.success) return invalid();
  const participants: string[] = [];
  if (raw.participants !== undefined) {
    if (!Array.isArray(raw.participants) || raw.participants.length > 20) return invalid();
    for (const name of raw.participants) {
      if (typeof name !== "string" || !name.trim() || name.length > 120 || participants.includes(name)) return invalid();
      participants.push(name);
    }
  }
  const guests: string[] = [];
  if (raw.guests !== undefined) {
    if (!Array.isArray(raw.guests) || raw.guests.length + participants.length > 20) return invalid();
    for (const guest of raw.guests) {
      const name = label(guest, 60);
      if (!name || guests.includes(name) || participants.includes(name)) return invalid();
      guests.push(name);
    }
  }
  return { ...(guests.length ? { guests } : {}), ...(participants.length ? { participants } : {}), lines, transfers, title: label(raw.title, 120), place: label(raw.place, 120), sharedPlaceLink: shared?.data,
    date: raw.date === undefined ? undefined : isForecastDate(raw.date) ? raw.date : invalid() };
}

export const mobileOutingCommand = (input: MobileOuting) => digest(input);
const postLabel = (key: AllocationPost) => key === "vehicle" ? "Transport" : allocationLabels[key];

export function calculateMobileOuting(data: Context, month: string, input: MobileOuting) {
  if (input.date && (input.date < data.today || !input.date.startsWith(month + "-"))) return invalid();
  const model = mobileBudgetSummary(data, month);
  const linePrices = input.lines.map(row => {
    const preset = model.activities.find(item => item.id === row.habit);
    const low = row.low ?? (row.unit === undefined ? preset?.low : row.unit);
    const high = row.high ?? (row.unit === undefined ? preset?.high : row.unit);
    if (low == null || high == null) return invalid();
    const unit = row.unit ?? Math.round((low + high) / 2);
    if (unit < low || unit > high) return invalid();
    const total = unit * row.quantity, share = row.share ?? total;
    const expected = row.expected;
    const availableWallet = Math.min(Math.max(0, share - expected), (preset?.wallet ?? 0) * row.quantity);
    const inferWallet = row.part === "meal" && row.swile === undefined && row.edenred === undefined;
    const swile = row.swile ?? (inferWallet && row.habit === "adrien" ? availableWallet : 0);
    const edenred = row.edenred ?? (inferWallet && row.habit === "manon" ? availableWallet : 0);
    const wallet = swile + edenred;
    if (!share || high * row.quantity > maximumAllocation || share > total || wallet + expected > share) return invalid();
    const post = row.post !== undefined ? row.post : preset?.post ?? parts[row.part][1];
    return { part: row.part, label: row.label ?? preset?.label ?? parts[row.part][0], post, postLabel: post ? postLabel(post) : null, unit, quantity: row.quantity,
      total, share, expected, swile, edenred, bank: share - wallet,
      low: low * row.quantity, high: high * row.quantity,
      bankLow: Math.max(0, proportional(low * row.quantity, share, total) - wallet),
      bankHigh: Math.max(0, proportional(high * row.quantity, share, total) - wallet) };
  });
  const totals = (field: "total" | "share" | "expected" | "swile" | "edenred" | "bank" | "low" | "high" | "bankLow" | "bankHigh") =>
    linePrices.reduce((sum, row) => sum + row[field], 0);
  if (totals("high") > maximumAllocation) return invalid();
  const bank = totals("bank");
  const expenseByPost = new Map<AllocationPost, number>();
  for (const row of linePrices) if (row.post) expenseByPost.set(row.post, (expenseByPost.get(row.post) ?? 0) + row.bank);
  const floors = activityFloors(data.facts, data.draft.activityPlan, data.draft.basis);
  const envelopes = model.envelopes.map(row => {
    const estimate = row.target === null;
    const target = row.target ?? (model.margin === null && !row.estimate ? null : row.estimate);
    const engaged = data.facts.posts[row.key].engaged;
    const cost = expenseByPost.get(row.key) ?? 0;
    const floor = envelopeFloor(floors, row.key, data.draft.envelopes[row.key]);
    const before = target === null ? null : target - engaged;
    const after = before === null ? null : before - cost;
    const high = linePrices.filter(line => line.post === row.key).reduce((sum, line) => sum + line.bankHigh, 0);
    return { key: row.key, label: postLabel(row.key), target, estimate, locked: row.locked, floor,
      before, cost, after, final: after, missing: after === null ? null : Math.max(0, -after),
      missingHigh: before === null ? null : Math.max(0, high - before),
      room: row.locked || target === null || estimate ? 0 : Math.max(0, target - Math.max(floor, engaged + cost)) };
  });
  const accepted: (PlannedBudgetTransfer & { fromLabel: string; toLabel: string; fromBefore: number; toBefore: number;
    fromAfter: number; toAfter: number; fromFloor: number; toFloor: number })[] = [];
  function offer(from: typeof envelopes[number], to: typeof envelopes[number]) {
    if (model.partial || model.margin === null || from === to || from.locked || to.locked || to.estimate
      || from.room < (to.missing ?? Infinity) || to.cost < (to.missing ?? Infinity)
      || !to.missing || from.after === null || to.after === null
      || (from.final ?? -1) < to.missing || input.transfers.some(row => row.to === from.key)) return null;
    const spent = accepted.filter(row => row.from === from.key).reduce((sum, row) => sum + row.cents, 0);
    if (from.room - spent < to.missing) return null;
    return { from: from.key, to: to.key, cents: to.missing, fromLabel: from.label, toLabel: to.label,
      fromBefore: from.final!, toBefore: to.after, fromAfter: from.final! - to.missing, toAfter: to.after + to.missing,
      fromFloor: from.floor, toFloor: to.floor };
  }
  for (const row of input.transfers) {
    const from = envelopes.find(item => item.key === row.from)!, to = envelopes.find(item => item.key === row.to)!;
    const proposed = offer(from, to);
    if (!proposed || to.final !== to.after) return invalid();
    accepted.push(proposed);
    from.final = proposed.fromAfter;
    to.final = proposed.toAfter;
  }
  const involved = new Set([...expenseByPost.keys(), ...accepted.map(row => row.from)]);
  const priority = { first: 0, normal: 1, last: 2 } as const;
  const donors = envelopes.toSorted((a, b) => priority[data.draft.envelopes[a.key].priority] - priority[data.draft.envelopes[b.key].priority]
    || Number(b.key === "other-leisure") - Number(a.key === "other-leisure") || b.room - a.room);
  const offers = envelopes.filter(row => row.cost > 0 && row.missing && row.final === row.after)
    .flatMap(to => donors.flatMap(from => offer(from, to) ?? []));
  const after = model.margin === null ? null : model.margin - bank;
  return { revision: model.revision, lines: linePrices, total: totals("total"), share: totals("share"),
    expected: totals("expected"), swile: totals("swile"), edenred: totals("edenred"), bank,
    forecastBefore: model.monthPlan.forecast,
    forecastAfter: model.monthPlan.forecast === null ? null : model.monthPlan.forecast - bank,
    before: model.margin, after, central: model.central === null ? null : model.central - bank,
    prudent: model.prudent === null ? null : model.prudent - bank,
    partial: model.partial || model.margin === null, minimum: model.minimum,
    gap: after === null ? null : Math.max(0, model.minimum - after),
    priceRange: totals("low") === totals("high") ? null : { low: totals("low"), high: totals("high"),
      marginLow: model.margin === null ? null : model.margin - totals("bankHigh"),
      marginHigh: model.margin === null ? null : model.margin - totals("bankLow") },
    envelopes: envelopes.filter(row => involved.has(row.key)), offers, accepted,
    protected: [{ label: "Charges fixes", amount: data.facts.fixed }, { label: "Épargne et réservations", amount: data.facts.savings },
      ...envelopes.filter(row => row.locked && !involved.has(row.key)).map(row => ({ label: row.label, amount: row.target })),
      ...data.draft.projects.filter(row => row.locked || row.kind === "savings").map(row => ({ label: row.label, amount: row.cents }))],
  };
}

export function mobileOutingCard(id: string, input: MobileOuting, answer: ReturnType<typeof calculateMobileOuting>,
  people: readonly { personId: string; displayName: string }[]): PlannedExpenseDraft {
  const meals = answer.lines.filter(row => row.part === "meal");
  const participantPersonIds = input.participants?.map(name => {
    const matches = people.filter(row => row.displayName === name);
    return matches.length === 1 ? matches[0]!.personId : invalid();
  });
  const worker = meals.length === 1 && (meals[0]!.post === "work-adrien" || meals[0]!.post === "work-manon")
    ? people.find(row => row.displayName === (meals[0]!.post === "work-adrien" ? "Adrien" : "Manon")) : undefined;
  const familyKey = meals.length ? "food" : answer.lines.some(row => row.part === "drink") ? "outing" : "activity";
  const subtypeKey = familyKey === "food" ? worker ? "work_meal" : "restaurant" : familyKey === "outing" ? "bar" : "other_activity";
  const fundingLines: PlannedBudgetLine[] = [];
  const costItems = answer.lines.map((row, index): CostItem => {
    const hex = digest([id, index]);
    const lineId = hex.slice(0, 8) + "-" + hex.slice(8, 12) + "-4" + hex.slice(13, 16) + "-8" + hex.slice(17, 20) + "-" + hex.slice(20, 32);
    const assetKey = row.part === "meal" ? worker ? "work_meal:meal" : "restaurant:meal_total"
      : row.part === "uber" ? "transport:uber" : row.part === "parking" ? "transport:parking" : null;
    const quantity = row.share % row.quantity === 0 ? row.quantity : 1;
    fundingLines.push({ id: lineId, post: row.post, quantity: row.quantity, total: row.total, share: row.share,
      expected: row.expected, low: row.low, high: row.high });
    const fundingAllocations = ([["BANK", row.bank], ["SWILE", row.swile], ["EDENRED", row.edenred]] as const)
      .filter(([, amount]) => amount > 0).map(([source, amount]) => ({ source, amount: allocationDecimal(amount) }));
    return { id: lineId, assetKey, label: row.label, quantity: String(quantity), unitAmount: allocationDecimal(row.share / quantity),
      baselineKey: null, fundingAllocations, priceSource: "MANUAL" };
  });
  return { familyKey, subtypeKey, title: input.title ?? (meals.length ? "Resto" : "Sortie"), plannedDate: input.date ?? null, costItems,
    context: { ...(input.guests?.length ? { participantRefs: input.guests.map(label => ({ kind: "TEXT" as const, label })) } : {}), ...(participantPersonIds?.length ? { participantPersonIds } : {}), ...(worker ? { participantPersonIds: [worker.personId], workMealMode: "BOUGHT" as const } : {}),
      ...(input.place ? { place: { kind: "TEXT" as const, label: input.place } } : {}), sharedPlaceLink: input.sharedPlaceLink,
      budgetFunding: { lines: fundingLines, transfers: answer.accepted.map(({ from, to, cents }) => ({ from, to, cents })),
        command: mobileOutingCommand(input) } } };
}
