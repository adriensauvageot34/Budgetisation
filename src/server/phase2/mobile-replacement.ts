import "server-only";
import { createHash } from "node:crypto";
import { allocationDecimal, maximumAllocation, readAllocationAmount } from "@/domain/phase2/month-allocation";
import { plannedBankCost, plannedBudgetCharges } from "@/domain/phase2/planned-budget-funding";
import { costItemCashTreatment, plannedLineGross } from "@/domain/phase2/planned-money";
import type { allocationContext } from "./month-allocation-context";
import { mobileBudgetSummary } from "./mobile-budget";
import { writeMobileReplacement, type PlannedExpense } from "./planned-expenses";

type Context = Awaited<ReturnType<typeof allocationContext>>;
const cents = (line: PlannedExpense["costItems"][number]) => readAllocationAmount(plannedLineGross(line))!;
const total = (card: PlannedExpense) => card.costItems.reduce((sum, line) => sum + cents(line), 0);

function eligible(card: PlannedExpense) {
  const { context } = card;
  return card.status === "PLANNED" && !context.cancelledAt && !context.noExpense && !context.mobilePayment
    && !context.realityLink && !context.savingsFunding && !context.project?.unpricedComponents?.length
    && (context.budgetFunding?.lines.every(line => !line.expected && line.low === line.high && line.share === line.total) ?? true)
    && card.costItems.length > 0 && card.costItems.every(line => costItemCashTreatment(line) === "PAYABLE" && cents(line) > 0);
}

export function mobileReplaceableCards(data: Context) {
  const home = data.mobileHome;
  if (!home) return [];
  const visible = new Set([...home.upcoming, ...home.toDeclare, ...(home.focus ? [home.focus] : [])]
    .filter(entry => entry.payable && !entry.composer).map(entry => entry.id));
  return (data.cardScope?.expenses ?? []).filter(card => visible.has(card.id) && eligible(card))
    .map(card => ({ id: card.id, label: card.title, date: card.plannedDate, version: card.updatedAt, amount: total(card) }));
}

function revisedCard(card: PlannedExpense, amount: number): PlannedExpense | null {
  const previous = total(card);
  if (amount === previous) return card;
  let assigned = 0, oldAssigned = 0;
  const costItems = card.costItems.map(line => {
    const gross = cents(line);
    oldAssigned += gross;
    const running = Math.round(amount * (oldAssigned / previous));
    const share = running - assigned;
    assigned = running;
    const wallet = gross - plannedBankCost(line);
    if (share <= 0 || share < wallet) return null;
    const fundingAllocations = line.fundingAllocations
      ? [...line.fundingAllocations.filter(part => part.source !== "BANK"),
        ...(share > wallet ? [{ source: "BANK" as const, amount: allocationDecimal(share - wallet) }] : [])]
      : undefined;
    return { ...line, quantity: "1", unitAmount: allocationDecimal(share), fundingAllocations };
  });
  if (costItems.some(line => line === null)) return null;
  const items = costItems.filter(line => line !== null);
  const priorFunding = card.context.budgetFunding;
  const budgetFunding = priorFunding && { ...priorFunding, lines: priorFunding.lines.map(line => {
    const adjusted = items.find(item => item.id === line.id);
    if (!adjusted) return line;
    const price = cents(adjusted);
    return { ...line, total: price, share: price, low: price, high: price };
  }) };
  if (budgetFunding && !plannedBudgetCharges(budgetFunding, items)) return null;
  return { ...card, costItems: items, context: { ...card.context, budgetFunding } };
}

export async function previewMobileReplacement(data: Context, month: string, raw: unknown) {
  if (!raw || typeof raw !== "object") return null;
  const input = raw as Record<string, unknown>;
  const amount = typeof input.amount === "string" ? readAllocationAmount(input.amount) : null;
  if (!amount || amount > maximumAllocation || typeof input.id !== "string") return null;
  const rows = data.cardScope?.expenses ?? [];
  const card = rows.find(row => row.id === input.id);
  if (!card || !mobileReplaceableCards(data).some(row => row.id === card.id)) return { unavailable: true as const };
  const revised = revisedCard(card, amount);
  if (!revised) return { unavailable: true as const };
  const before = mobileBudgetSummary(data, month);
  const without = rows.filter(row => row.id !== card.id);
  const [basis, projection] = await Promise.all([
    data.previewExpenses(without),
    revised === card ? data : data.previewExpenses(rows.map(row => row.id === card.id ? revised : row)),
  ]);
  const excluded = mobileBudgetSummary(basis, month);
  const after = mobileBudgetSummary(projection, month);
  const included = before.margin === null || excluded.margin === null ? null : excluded.margin - before.margin;
  const impact = before.margin === null || after.margin === null ? null : before.margin - after.margin;
  const partial = before.partial || after.partial;
  const canApply = !partial && included !== null && impact !== null;
  return { model: { ...before, partial: before.partial || after.partial }, amount, forecastBefore: before.monthPlan.forecast,
    forecastAfter: after.monthPlan.forecast, after: after.margin, central: after.central, prudent: after.prudent, impact,
    gap: after.margin === null ? 0 : Math.max(0, after.minimum - after.margin), already: included,
    replacement: { id: card.id, title: card.title, version: card.updatedAt, included, revised: amount,
      planned: total(card), difference: amount - total(card), impact, partial, canApply,
      changed: typeof input.version === "string" && input.version !== card.updatedAt,
      proof: createHash("sha256").update(JSON.stringify([month, card.id, amount, total(card), included, impact,
        before.central, before.prudent, after.central, after.prudent, partial])).digest("hex") } };
}

export async function saveMobileReplacement(data: Context, month: string, raw: unknown, proof: unknown) {
  const scope = data.cardScope;
  const preview = await previewMobileReplacement(data, month, raw);
  if (!scope || !preview || "unavailable" in preview) return null;
  const value = preview.replacement;
  const card = scope.expenses.find(row => row.id === value.id);
  if (!card || !value.canApply) return null;
  if (value.revised === value.planned) return { ok: true as const, id: card.id };
  if (proof !== value.proof) return { ok: false as const, preview };
  const revised = revisedCard(card, value.revised);
  if (!revised) return null;
  scope.assertIndependent(card.id);
  await writeMobileReplacement(data.supabase, card, revised, data.userId, scope.assertCurrent);
  return { ok: true as const, id: card.id };
}
