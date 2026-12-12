import { allocationPosts, maximumAllocation, readAllocationAmount, type AllocationPost } from "./month-allocation";
import type { CostItem } from "./planned-contract";
import { plannedLineGross } from "./planned-money";

export type PlannedBudgetLine = {
  id: string;
  post: AllocationPost | null;
  quantity: number;
  total: number;
  share: number;
  expected: number;
  low: number;
  high: number;
};
export type PlannedBudgetTransfer = { from: AllocationPost; to: AllocationPost; cents: number };
export type PlannedBudgetFunding = { lines: PlannedBudgetLine[]; transfers: PlannedBudgetTransfer[]; command: string };

export const budgetPost = (value: unknown) => allocationPosts.find(key => key === value);
export const plannedBankCost = (line: CostItem) => line.fundingAllocations
  ? readAllocationAmount(line.fundingAllocations.find(part => part.source === "BANK")?.amount ?? "0")!
  : readAllocationAmount(plannedLineGross(line))!;

/** Charges funded by a card are assigned once. A transfer changes which envelope funds the charge. */
export function plannedBudgetCharges(funding: PlannedBudgetFunding, items: readonly CostItem[]) {
  if (funding.lines.length !== items.length) return null;
  const charges = new Map<AllocationPost, number>();
  for (const line of funding.lines) {
    const item = items.find(row => row.id === line.id);
    if (!item || readAllocationAmount(plannedLineGross(item)) !== line.share) return null;
    if (line.post) charges.set(line.post, (charges.get(line.post) ?? 0) + plannedBankCost(item));
  }
  for (const { from, to, cents } of funding.transfers) {
    if ((charges.get(to) ?? 0) < cents) return null;
    charges.set(to, charges.get(to)! - cents);
    charges.set(from, (charges.get(from) ?? 0) + cents);
  }
  return charges;
}

export function parsePlannedBudgetFunding(raw: unknown): PlannedBudgetFunding {
  const fail = (): never => { throw new TypeError("PLANNED_EXPENSE_FUNDING_INVALID"); };
  const obj = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown> : fail();
  const amount = (value: unknown) => typeof value === "number" && Number.isSafeInteger(value)
    && value >= 0 && value <= maximumAllocation ? value : fail();
  const root = obj(raw);
  if (typeof root.command !== "string" || !/^[a-f0-9]{64}$/u.test(root.command)
    || !Array.isArray(root.lines) || !root.lines.length || root.lines.length > 12
    || !Array.isArray(root.transfers) || root.transfers.length > allocationPosts.length) return fail();
  const lines = root.lines.map(value => {
    const row = obj(value);
    const total = amount(row.total), share = amount(row.share), expected = amount(row.expected);
    const low = amount(row.low), high = amount(row.high), quantity = amount(row.quantity);
    if (typeof row.id !== "string" || !/^[a-f0-9-]{36}$/u.test(row.id)
      || !quantity || quantity > 20 || !share || share > total || expected > share || low > total || high < total) return fail();
    return { id: row.id, post: row.post === null ? null : budgetPost(row.post) ?? fail(),
      total, share, expected, low, high, quantity };
  });
  if (new Set(lines.map(row => row.id)).size !== lines.length) return fail();
  const transfers = root.transfers.map(value => {
    const row = obj(value), from = budgetPost(row.from), to = budgetPost(row.to), cents = amount(row.cents);
    if (!from || !to || from === to || !cents) return fail();
    return { from, to, cents };
  });
  const destinations = new Set(transfers.map(row => row.to));
  if (destinations.size !== transfers.length || transfers.some(row => destinations.has(row.from))) return fail();
  return { lines, transfers, command: root.command };
}
