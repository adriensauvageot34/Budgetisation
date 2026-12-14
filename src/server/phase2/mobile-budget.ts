import "server-only";

import { randomUUID } from "node:crypto";
import { allocationBalance, changeEnvelope, allocationDecimal, allocationLabels, allocationPosts, allocationTargets,
  maximumAllocation, maximumProjects, readAllocationAmount, rebalanceAllocation, type AllocationDraft, type AllocationPost,
  type AllocationProject } from "@/domain/phase2/month-allocation";
import { allocationCashReading, allocationChanges } from "@/domain/phase2/month-allocation-insights";
import { activityCost, activityRows, emptyActivityFacts, emptyActivityPlan, productCost, productReading,
  type ActivityKey, type InventoryKey } from "@/domain/phase2/month-activity-plan";
import { isForecastDate, nextForecastMonth } from "@/domain/phase2/forecast-trial";
import { effectiveSavingsAllocations } from "@/domain/phase2/savings-goals";
import { productRows } from "@/domain/phase2/consumables";
import { forecastWindowMonths } from "@/app/mois-a-venir/month-entry";
import { withUndatedForecastEdits } from "./forecast-adjustments";
import { projectForecastSavings } from "./forecast-savings";
import type { allocationContext } from "./month-allocation-context";
import { stockNeed } from "@/domain/phase2/stock-needs";

type Context = Omit<Awaited<ReturnType<typeof allocationContext>>, "previewExpenses">;
const cents = (value: string | null | undefined) => value == null ? null : Math.round(Number(value) * 100);
const values = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const money = (v: unknown) => typeof v === "string" ? readAllocationAmount(v) ?? undefined : undefined;
const inventory = (id: string) => id.startsWith("product:") && /^product:[a-f0-9-]{36}$/u.test(id);

type Trial = {
  amount?: number;
  product?: InventoryKey;
  basket: boolean;
  activity?: ActivityKey;
  occurrences: number;
  post?: AllocationPost;
  goal?: string;
  replace: boolean;
  date?: string;
  alternative?: string;
  next: boolean;
  fuelUsage?: boolean;
  split?: { savings: number; clothes: number; friends: number };
  strategy?: "protect-groceries" | "spread";
};
export function parseMobileTrial(raw: unknown): Trial {
  const invalid = () => { throw new TypeError("MOBILE_TRIAL_INVALID"); };
  if (!values(raw)) return invalid();
  const amount = money(raw.amount);
  const post = raw.post === undefined ? undefined : allocationPosts.find(key => key === raw.post);
  const product = raw.product === undefined ? undefined : typeof raw.product === "string"
    && (inventory(raw.product) || /^[A-Za-z][A-Za-z0-9]{0,40}$/u.test(raw.product)) ? raw.product as InventoryKey : invalid();
  const activity = raw.activity === undefined ? undefined : typeof raw.activity === "string" && Object.hasOwn(activityRows, raw.activity)
    ? raw.activity as ActivityKey : invalid();
  const occurrences = raw.occurrences === undefined ? 1 : Number(raw.occurrences);
  const dates = [raw.date, raw.alternative].map(value => value === undefined ? undefined : isForecastDate(value) ? value : invalid());
  const goal = raw.goal === undefined ? undefined : typeof raw.goal === "string" && /^[\w:-]{1,120}$/u.test(raw.goal) ? raw.goal : invalid();
  const strategy = raw.strategy === undefined ? undefined : raw.strategy === "protect-groceries" || raw.strategy === "spread" ? raw.strategy : invalid();
  const split = raw.split === undefined ? undefined : values(raw.split) ? {
    savings: money(raw.split.savings) ?? invalid(), clothes: money(raw.split.clothes) ?? invalid(), friends: money(raw.split.friends) ?? invalid(),
  } : invalid();
  if ((raw.amount !== undefined && amount === undefined) || (raw.post !== undefined && post === undefined)
    || !Number.isInteger(occurrences) || occurrences < 1 || occurrences > 20
    || Number(!!product) + Number(!!activity) + Number(raw.basket === true) + Number(!!split) > 1
    || (split && split.savings > 0 && !goal)) return invalid();
  const fuelUsage = raw.fuelUsage === true;
  if (fuelUsage && (!activity || !["fontes", "servian", "loop"].includes(activity) || goal || dates.some(Boolean) || split))
    return invalid();
  return { amount, product, basket: raw.basket === true, activity, occurrences, post, goal, fuelUsage,
    replace: raw.replace === true, date: dates[0], alternative: dates[1], next: raw.next === true, split, strategy };
}

function consumables(data: Context) {
  const plan = data.draft.activityPlan ?? emptyActivityPlan();
  const facts = data.facts.activityPlan ?? emptyActivityFacts();
  const ids = new Set([...Object.keys(productRows), ...Object.keys(data.stock), ...Object.keys(plan.products)]);
  return [...ids].flatMap(id => {
    const key = id as InventoryKey;
    const product = productReading(key, plan);
    if (!product) return [];
    const detail = productCost(key, plan, facts);
    const stockList = data.stored.inputs.decision?.shoppingList?.lines;
    const line = stockList?.[key as keyof NonNullable<typeof stockList>];
    return [{ key, label: product.label, post: product.post, price: detail.price ?? null, planned: detail.cost,
      quantity: line?.quantity ?? plan.products[key]?.quantity ?? 1,
      suggested: ["soon", "empty"].includes(stockNeed(data.stock[key], false)), listed: line !== undefined }];
  });
}

export function mobileBudgetSummary(data: Context, month: string) {
  const { facts, draft } = data;
  const funds = data.savingsGoals.map(goal => ({ ...projectForecastSavings(goal, month), travel: goal.project === "travel",
    deposited: effectiveSavingsAllocations(goal).filter(row => row.month === month && row.status === "saved")
      .reduce((sum, row) => sum + row.cents, 0) }));
  const activities = Object.entries(activityRows).map(([id, row]) => {
    const cost = activityCost(id as ActivityKey, draft.activityPlan ?? emptyActivityPlan(), facts.activityPlan ?? emptyActivityFacts(), "central");
    const plan = draft.activityPlan;
    const activityFacts = facts.activityPlan;
    const wallet = id === "adrien" || id === "manon"
      ? plan?.activities[id]?.wallet ?? activityFacts?.meals[id]?.wallet ?? 0 : 0;
    return { id, label: row.label, post: row.post, unit: row.unit, low: cost.low ?? null, high: cost.high ?? null, wallet,
      used: cost.used, mealLimit: id === "adrien" || id === "manon" ? plan?.activities[id]?.count ?? null : null };
  });
  const targets: Partial<Record<AllocationPost, number>> = data.saved
    ? { ...allocationTargets(facts, draft), "other-leisure": draft.envelopes["other-leisure"].cents } : {};
  const pleasurePosts = ["household-restaurants", "activities", "other-leisure"] as const;
  const pleasureTarget = data.saved ? allocationTargets(facts, draft).leisure ?? null
    : cents(data.stored.inputs.decision?.categoryTargets.leisure);
  const pleasureEstimate = pleasurePosts.reduce((sum, key) => sum + facts.posts[key].estimate, 0);
  const pleasureCommitted = pleasurePosts.reduce((sum, key) => sum + facts.posts[key].engaged, 0);
  const pleasureBudget = pleasureTarget ?? (facts.central === null ? null : pleasureEstimate);
  const current = allocationBalance(facts, draft);
  const central = allocationBalance(facts, { ...draft, basis: "central" }).remainder;
  const prudent = allocationBalance(facts, { ...draft, basis: "prudent" }).remainder;
  const spendingLimit = (margin: number | null) => facts.partial || margin === null ? null : {
    available: Math.max(0, margin - draft.minimum), gap: Math.max(0, draft.minimum - margin),
  };
  const forecast = cents(data.range?.usual);
  const contributions = allocationPosts.map(key => ({
    label: allocationLabels[key], difference: draft.envelopes[key].cents - facts.posts[key].estimate,
  })).filter(item => item.difference !== 0).sort((a,b) => Math.abs(b.difference) - Math.abs(a.difference));
  const bridge = current.remainder == null || forecast == null ? null : {
    contributions, residual: forecast - current.remainder - contributions.reduce((sum,row) => sum + row.difference,0),
  };
  return { month, today: data.today, calculatedAt: new Date().toISOString(), revision: data.revision,
    margin: current.remainder, basis: draft.basis, central, prudent,
    // Preserve the simulation's allocation baseline. Expose the economic forecast
    // separately so clients never reconstruct it from rounded envelope values.
    monthPlan: {
      forecast, bridge,
      resources: current.resources, fixed: facts.fixed, savings: facts.savings,
      other: facts.protectedOther, allocated: current.allocated, projects: current.projectTotal,
      saved: !!data.saved,
      belowFloor: current.belowFloor, projectsBelowFloor: current.badProjects.length,
    },
    spendingLimits: { central: spendingLimit(central), prudent: spendingLimit(prudent) },
    minimum: draft.minimum, free: current.free, partial: facts.partial, partialReasons: data.partialReasons ?? [],
    home: data.mobileHome && { ...data.mobileHome, pleasure: { target: pleasureTarget,
      estimate: pleasureBudget, engaged: pleasureCommitted, remaining: pleasureBudget === null ? null : pleasureBudget - pleasureCommitted } },
    range: data.saved || !data.range ? null : { low: cents(data.range.expensive), high: cents(data.range.quiet) },
    bank: { amount: cents(data.bankBalance.amount), date: "asOfDate" in data.bankBalance ? data.bankBalance.asOfDate ?? null : null },
    nextFixed: data.nextFixed ? { label: data.nextFixed.label, date: data.nextFixed.date, amount: cents(data.nextFixed.amount) } : null,
    cash: { point: data.insights.cash.point, payday: data.insights.cash.payday, missing: data.insights.cash.missing,
      estimated: data.insights.cash.estimatedDates },
    travel: funds.filter(row => row.travel).reduce((total, row) => ({ deposited: total.deposited + row.deposited,
      reserved: total.reserved + row.reserved + (row.recurring?.toReserve ?? 0),
      remaining: row.remaining === null ? total.remaining : (total.remaining ?? 0) + row.remaining }),
    { deposited: 0, reserved: 0, remaining: null as number | null }),
    funds: funds.filter(row => row.eligible).map(({ id, label, saved, reserved }) => ({ id, label, saved, reserved })),
    envelopes: allocationPosts.map(key => {
      const row = facts.posts[key];
      const declared = targets[key] ?? (key === "other-leisure" ? null : cents(data.stored.inputs.decision?.categoryTargets[key]));
      return { key, label: allocationLabels[key], target: declared ?? null, remaining: declared == null ? null : declared - row.engaged,
        low: row.low ?? null, high: row.high ?? null, estimate: row.estimate, engaged: row.engaged,
        allocated: draft.envelopes[key].cents, locked: draft.envelopes[key].locked };
    }),
    products: consumables(data), activities,
    nextMonth: forecastWindowMonths.includes(nextForecastMonth(month)) ? nextForecastMonth(month) : null };
}

export function calculateMobileTrial(data: Context, month: string, input: Trial) {
  const model = mobileBudgetSummary(data, month);
  const product = model.products.find(row => row.key === input.product);
  const activity = model.activities.find(row => row.id === input.activity);
  const products = input.basket ? model.products.filter(row => row.listed || row.suggested) : [];
  const goal = model.funds.find(row => row.id === input.goal);
  if ((input.product && !product) || (input.activity && !activity) || (input.goal && !goal)) throw new TypeError("MOBILE_TRIAL_INVALID");
  const count = input.occurrences;
  const missingPrices = products.filter(row => row.price === null).map(row => row.label);
  const basketTotal = products.reduce((sum, row) => sum + (row.price ?? 0) * row.quantity, 0);
  const base = input.split ? input.split.savings + input.split.clothes + input.split.friends
    : (input.amount === undefined ? undefined : input.amount * (activity ? count : 1)) ?? (input.basket ? basketTotal : product ? product.price === null ? null : product.price * count
      : activity?.low != null && activity.high != null ? Math.round((activity.low + activity.high) * count / 2) : null);
  const already = input.replace ? input.basket ? products.reduce((sum, row) => sum + row.planned, 0) : product?.planned ?? 0 : 0;
  if (base === null) return { model, priceRequired: true as const, after: null, options: [] };
  if (base > maximumAllocation) throw new TypeError("MOBILE_TRIAL_INVALID");
  const label = input.split ? "Répartition de la marge" : product?.label ?? activity?.label ?? (input.basket ? "Réachats des consommables" : "Achat envisagé");
  function financing(amount: number) {
    const fromWallet = activity ? Math.min(amount, activity.wallet * count) : 0;
    const bankCost = input.fuelUsage ? 0 : amount - fromWallet;
    const fromSavings = goal && !input.split ? Math.min(Math.max(0, bankCost - already), Math.max(0, goal.saved)) : 0;
    const fromReservation = goal && !input.split ? Math.min(Math.max(0, bankCost - already - fromSavings), goal.reserved) : 0;
    return { fromWallet, bankCost, fromSavings, fromReservation, impact: bankCost - already - fromSavings - fromReservation };
  }
  const { fromWallet, bankCost, fromSavings, fromReservation, impact } = financing(base);
  const post = input.post ?? product?.post ?? activity?.post;
  const envelope = model.envelopes.find(row => row.key === post);
  const adjustment = envelope?.remaining == null || input.split ? null : envelope.remaining - Math.max(0, impact);
  const after = model.margin === null ? null : model.margin - impact;
  const central = model.central === null ? null : model.central - impact;
  const prudent = model.prudent === null ? null : model.prudent - impact;
  const gap = after === null ? null : Math.max(0, model.minimum - after);
  const prices = input.amount === undefined && activity?.low != null && activity.high != null
    ? { low: activity.low * count, high: activity.high * count } : null;

  function cash(date?: string) {
    if (!date) return null;
    if (date.slice(0, 7) !== month || date < data.today) throw new TypeError("MOBILE_TRIAL_DATE_INVALID");
    if (already || input.goal || input.split || model.cash.missing.length) return { date, lowest: null, after: null };
    const path = withUndatedForecastEdits(data.cashPath, { purchase: allocationDecimal(bankCost), purchaseDate: date });
    const reading = allocationCashReading(path, data.today, model.cash.payday);
    return { date, lowest: reading.point, after: cents(path.points.findLast(point => point.date < date || point.date === date && !point.inflow)?.amount ?? path.opening) };
  }

  const options = gap && !missingPrices.length ? mobileAdjustments(data, impact, post) : [];
  const chosen = options.find(row => row.strategy === input.strategy);
  const draftForSave = chosen?.draft ?? (input.split && base > 0 ? surplusDraft(data, input.split, goal) : undefined);
  const meetsMinimum = !chosen || after !== null && after + chosen.freed >= model.minimum;
  const savable = !!draftForSave && meetsMinimum && !model.partial && (allocationBalance(data.facts, draftForSave).free ?? -1) >= 0;
  const offsets = impact <= 0 || model.partial || input.split || input.replace || goal || missingPrices.length ? [] :
    allocationPosts.flatMap(key => {
      const row = data.draft.envelopes[key];
      if (row.locked || key === post) return [];
      const reduced = changeEnvelope(data.facts, data.draft, key, Math.max(0, row.cents - impact));
      const cut = row.cents - reduced.envelopes[key].cents;
      if (cut <= 0) return [];
      return [{ key, label: allocationLabels[key], cut, limit: row.cents - cut, uncovered: impact - cut,
        after: after === null ? null : after + cut }];
    }).sort((a,b) => b.cut - a.cut);
  return { model, offsets, label, amount: base, bankCost, fromWallet, already, impact, fromSavings, fromReservation, missingPrices, after, central, prudent, gap,
    // Only extrapolate the usual forecast for a genuinely additional purchase.
    forecastAfter: model.monthPlan.forecast === null || input.split || goal || input.replace || input.fuelUsage || missingPrices.length > 0
      ? null : model.monthPlan.forecast - impact,
    fuelUsage: input.fuelUsage,
    prices, envelope: envelope && { ...envelope, after: adjustment },
    afterAtPrices: prices && model.margin !== null ? { low: model.margin - financing(prices.high).impact,
      high: model.margin - financing(prices.low).impact } : null,
    cash: cash(input.date), alternative: cash(input.alternative),
    options: options.map(({ draft: _draft, ...row }) => row), selection: chosen?.strategy,
    afterAdjustment: chosen && after !== null ? after + chosen.freed : null,
    savable, draftForSave: savable ? draftForSave : undefined };
}

function mobileAdjustments(data: Context, impact: number, post?: AllocationPost) {
  const draft = data.draft;
  const proposal: AllocationProject = { id: "mobile-trial", label: "Achat à l’essai", cents: Math.max(0, impact), kind: "outing", locked: true, links: [] };
  const options = (["protect-groceries", "spread"] as const).map(strategy => {
    const projected = rebalanceAllocation(data.facts, { ...draft, projects: [...draft.projects.map(row =>
      row.kind === "savings" ? { ...row, locked: true } : row), proposal] }, { strategy, protect: post ? [post] : [] });
    const next = { ...draft, envelopes: projected.envelopes, projects: draft.projects.map(row => {
      const adjusted = projected.projects.find(candidate => candidate.id === row.id);
      return adjusted ? { ...row, cents: adjusted.cents } : row;
    }) };
    const changes = allocationChanges(data.facts, draft, next);
    return { strategy, label: strategy === "spread" ? "Répartir l’effort" : "Préserver les courses",
      changes, freed: -changes.reduce((sum, row) => sum + row.delta, 0), draft: next };
  });
  return options.filter((row, i) => row.freed > 0 && !options.slice(0, i).some(other =>
    JSON.stringify(row.changes) === JSON.stringify(other.changes)));
}

function surplusDraft(data: Context, split: NonNullable<Trial["split"]>, goal?: { id: string; label: string }): AllocationDraft | undefined {
  const projects = [...data.draft.projects];
  if (split.savings && goal) {
    const index = projects.findIndex(project => project.marginGoal === goal.id);
    if (index < 0) projects.push({ id: randomUUID(), label: goal.label, kind: "savings",
      cents: split.savings, locked: true, links: [], marginGoal: goal.id });
    else {
      const current = projects[index];
      if (current.cents + split.savings > maximumAllocation) return undefined;
      projects[index] = { ...current, cents: current.cents + split.savings };
    }
  }
  if (projects.length > maximumProjects) return undefined;
  const envelopes = { ...data.draft.envelopes };
  for (const [key, increment] of [["other-leisure", split.clothes], ["activities", split.friends]] as const) {
    if (increment && (envelopes[key].locked || envelopes[key].cents + increment > maximumAllocation)) return undefined;
    envelopes[key] = { ...envelopes[key], cents: envelopes[key].cents + increment };
  }
  return { ...data.draft, projects, envelopes };
}
