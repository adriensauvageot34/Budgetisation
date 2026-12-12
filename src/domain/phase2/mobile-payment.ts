import { z } from "zod";
import { isForecastDate } from "./forecast-trial";
import type { CostItem, FundingAllocation, PlannedExpenseDraft } from "./planned-contract";
import { plannedLineGross } from "./planned-money";
import { budgetPost, parsePlannedBudgetFunding } from "./planned-budget-funding";

export const mobilePaymentKinds = {
  bar: "Bar", outing: "Sortie", tobacco: "Tabac", bakery: "Boulangerie",
  work: "Repas de travail", uber: "Uber de soirée", pleasure: "Achat plaisir",
} as const;
export const uuidSchema = z.string().regex(/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u);
const day = z.string().refine(isForecastDate);
const money = z.number().int().min(1).max(10_000_000);
const name = z.string().trim().min(1).max(120);
const instrument = z.enum(["CARD", "CASH", "SWILE", "EDENRED", "UNSPECIFIED"]);
const time = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/u);
const line = z.object({ label: name, amount: money, originalId: uuidSchema.optional(),
  settlesOriginal: z.literal(true).optional(),
  post: z.string().refine(value => budgetPost(value) !== undefined).optional(), date: day.optional(), time: time.optional() });
const receipt = z.object({ total: money, photo: z.string().max(152_000).regex(/^[a-zA-Z0-9+/]+={0,2}$/u).optional() });
const origin = z.enum(["bar", "outing", "tobacco", "bakery", "work", "uber", "pleasure"]);
const common = { id: uuidSchema, date: day, time: time.optional(),
  payer: uuidSchema.optional(), merchant: name.optional() };
const payment = z.object({ ...common, kind: z.literal("pay"), lines: z.array(line).min(1).max(12),
  methods: z.array(z.object({ method: instrument, amount: money })).max(5), complete: z.boolean(),
  receipt: receipt.optional(), replaces: uuidSchema.optional() });
const refund = z.object({ ...common, kind: z.literal("refund"), amount: money, paymentId: uuidSchema });
const undo = z.object({ id: uuidSchema, kind: z.literal("undo"), target: uuidSchema });
const match = z.object({ id: uuidSchema, kind: z.literal("match"), target: z.string().regex(/^[a-f0-9-]{36}(?::(?:[0-9]|1[01]))?$/u),
  observed: z.string().regex(/^(?:purchase|operation):[a-f0-9-]{36}$/u) });
const link = z.object({ id: uuidSchema, kind: z.literal("link"), target: uuidSchema.nullable() });
const skip = z.object({ id: uuidSchema, kind: z.literal("skip-line"), target: uuidSchema });
export const paymentCommandSchema = z.discriminatedUnion("kind", [payment, refund, undo, match, link, skip]);
export const paymentRequestSchema = z.object({ card: uuidSchema, version: z.string().max(100).optional(),
  origin: origin.optional(), confirmSimilar: uuidSchema.optional(), action: paymentCommandSchema });
export type PaymentCommand = z.infer<typeof paymentCommandSchema>;
export type PaymentRequest = z.infer<typeof paymentRequestSchema>;
export type Payment = z.infer<typeof payment>;
export type Refund = z.infer<typeof refund>;
const funding = z.object({ source: z.enum(["BANK", "SWILE", "EDENRED"]), amount: z.string().regex(/^\d{1,9}\.\d{2}$/u) });
const originalLine = z.object({ id: uuidSchema, assetKey: z.string().nullable(), label: name, variantLabel: z.string().nullable().optional(),
  quantity: z.string(), unitAmount: z.string(), baselineKey: z.enum(["groceries", "household-restaurants", "adrien-work-meals", "manon-work-meals"]).nullable(),
  fundingAllocations: z.array(funding).optional(), priceSource: z.enum(["MANUAL", "SYSTEM_DEFAULT", "LAST_KNOWN", "CALCULATED"]).optional(),
  priceSourceLabel: z.string().nullable().optional(), modulePath: z.unknown().optional() });
const ledgerSchema = z.object({ version: z.literal(1), base: z.array(originalLine).max(50), origin: origin.optional(), funding: z.unknown().optional(),
  commands: z.array(paymentCommandSchema).max(32) });
export type MobilePaymentLedger = { version: 1; base: readonly CostItem[]; origin?: keyof typeof mobilePaymentKinds;
  funding?: import("./planned-budget-funding").PlannedBudgetFunding; commands: PaymentCommand[] };

export function parseMobilePaymentLedger(raw: unknown): MobilePaymentLedger {
  const parsed = ledgerSchema.safeParse(raw);
  if (!parsed.success) throw new TypeError("PLANNED_EXPENSE_PAYMENT_INVALID");
  const { funding, ...ledger } = parsed.data;
  return { ...ledger, base: ledger.base as CostItem[],
    ...(funding === undefined ? {} : { funding: parsePlannedBudgetFunding(funding) }) };
}

export const paymentTotal = (row: Payment) => row.lines.reduce((sum, item) => sum + item.amount, 0);
export const originalTotal = (ledger: MobilePaymentLedger) =>
  ledger.base.reduce((sum, item) => sum + Math.round(Number(plannedLineGross(item)) * 100), 0);
export const paymentWallets = (row: Payment) => row.methods.filter(part => part.method === "SWILE" || part.method === "EDENRED")
  .reduce((sum, part) => sum + part.amount, 0);
export const paymentCash = (row: Payment) => row.methods.filter(part => part.method === "CASH").reduce((sum, part) => sum + part.amount, 0);
export const paymentDebit = (row: Payment) => paymentTotal(row) - paymentWallets(row) - paymentCash(row)
  + (row.receipt ? row.receipt.total - paymentTotal(row) : 0);
export const toEuros = (cents: number) => (cents / 100).toFixed(2);

export function paymentReceiptPhoto(ledger: MobilePaymentLedger, payment: Payment) {
  if (!payment.receipt) return undefined;
  const originals = ledger.commands.slice(0, ledger.commands.indexOf(payment));
  let latest = payment;
  while (latest.receipt) {
    if (latest.receipt.photo) return latest.receipt.photo;
    const previous = originals.find(row => row.kind === "pay" && row.id === latest.replaces);
    if (!previous || previous.kind !== "pay") return undefined;
    latest = previous;
  }
  return undefined;
}

export function mobilePaymentState(ledger: MobilePaymentLedger) {
  const discarded = new Set(ledger.commands.flatMap(row => row.kind === "undo" ? [row.target] : []));
  for (const row of ledger.commands.toReversed())
    if (row.kind === "pay" && row.replaces && !discarded.has(row.id)) discarded.add(row.replaces);
  const active = ledger.commands.filter(row => !discarded.has(row.id));
  const payments = active.filter((row): row is Payment => row.kind === "pay");
  const refunds = active.filter((row): row is Refund => row.kind === "refund" && payments.some(pay => pay.id === row.paymentId));
  const paid = payments.reduce((sum, row) => sum + paymentTotal(row), 0);
  const planned = originalTotal(ledger);
  const originalAmounts = new Map(ledger.base.map(item => [item.id, Math.round(Number(plannedLineGross(item)) * 100)]));
  const settledOriginals = new Set<string>();
  const skippedLines = active.filter(row => row.kind === "skip-line").filter(row => originalAmounts.has(row.target));
  const skipped = new Set(skippedLines.map(row => row.target));
  const skippedCost = [...skipped].reduce((sum, id) => sum + originalAmounts.get(id)!, 0);
  const credited = payments.flatMap(row => row.lines).reduce((sum, item) => {
    const plannedLine = item.settlesOriginal && item.originalId ? originalAmounts.get(item.originalId) : undefined;
    if (plannedLine === undefined || !item.originalId) return sum + item.amount;
    if (settledOriginals.has(item.originalId) || skipped.has(item.originalId)) return sum;
    settledOriginals.add(item.originalId);
    return sum + plannedLine;
  }, 0);
  const remaining = payments.some(row => row.complete) ? 0 : Math.max(0, planned - credited - skippedCost);
  return { payments, refunds, paid, planned, remaining, settledOriginals, skippedLines, total: paid + remaining, complete: paid > 0 && !remaining,
    linkedCard: active.findLast(row => row.kind === "link")?.target ?? null,
    matched: new Map(active.flatMap(row => row.kind === "match" ? [[row.target, row.observed] as const] : [])) };
}

export function mobilePaymentItems(ledger: MobilePaymentLedger, lineId: (payment: string, index: number) => string) {
  const state = mobilePaymentState(ledger);
  if (!state.payments.length) return [...ledger.base];
  const settled = state.payments.flatMap(row => {
    const wallets = row.methods.filter((part): part is typeof part & { method: "SWILE" | "EDENRED" } => part.method === "SWILE" || part.method === "EDENRED")
      .map(part => ({ ...part }));
    return row.lines.map((item, index): CostItem => {
      const base = ledger.base.find(line => line.id === item.originalId);
      let left = item.amount;
      const eligibleMeal = !!base?.assetKey?.match(/^(?:restaurant:(?:meal_total|main|starter|dessert|soft|menu)|work_meal:meal|fast_food:meal_total)$/u)
        || /repas|déjeuner|plat/iu.test(item.label);
      const fundingAllocations: FundingAllocation[] = [];
      if (eligibleMeal) for (const wallet of wallets) {
        const amount = Math.min(left, wallet.amount);
        if (amount) fundingAllocations.push({ source: wallet.method, amount: toEuros(amount) });
        wallet.amount -= amount;
        left -= amount;
      }
      if (left) fundingAllocations.push({ source: "BANK", amount: toEuros(left) });
      return { id: lineId(row.id, index), label: item.label, quantity: "1", unitAmount: toEuros(item.amount),
        assetKey: base?.assetKey ?? (/^Uber$/iu.test(item.label) ? "transport:uber" : eligibleMeal && wallets.length ? "restaurant:meal_total" : null),
        modulePath: base?.modulePath, baselineKey: base?.baselineKey ?? null, fundingAllocations };
    });
  });
  if (state.remaining) settled.push({ id: lineId("remaining", 0), label: "Reste à payer", assetKey: null,
    quantity: "1", unitAmount: toEuros(state.remaining), baselineKey: null });
  return settled;
}

export function spontaneousPaymentDraft(kind: keyof typeof mobilePaymentKinds, date: string): PlannedExpenseDraft {
  const [familyKey, subtypeKey] = kind === "bar" ? ["outing", "bar"] as const
    : kind === "work" || kind === "bakery" ? ["food", "restaurant"] as const
    : kind === "pleasure" || kind === "tobacco" ? ["purchase", "other_purchase"] as const : ["activity", "other_activity"] as const;
  return { familyKey, subtypeKey, title: mobilePaymentKinds[kind], plannedDate: date, costItems: [], context: {} };
}

export function paymentPost(kind: keyof typeof mobilePaymentKinds) {
  return budgetPost({ bar: "household-restaurants", outing: "activities", tobacco: "tobacco-vape",
    bakery: "groceries", work: "work-adrien", uber: "vehicle", pleasure: "other-leisure" }[kind]);
}
