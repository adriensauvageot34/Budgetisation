import "server-only";

import Big from "big.js";
import type { MetricValue } from "@/core/history-v2";
import { addMoney, compareMoney, isZeroMoney, parseMoney, subtractMoney, type Money } from "@/core/money";
import type { LocalDate } from "@/core/time";
import { otherBankMovementLabels, type BankMonthMovement, type BankMonthReading } from "@/domain/phase2/bank-month-reading";
import type { RealizedBudgetDetails, RealizedPostDetail, RealizedVariablePost } from "@/domain/phase2/realized-budget-posts";
import type { HistorySpendingSegmentDetailParams, MonthBalanceSummaryReadModel, MonthSpendingNatureReadModel } from "@/query-api";
import { publicationMetasAreCoherent } from "./publication-coherence";

export type RealizedBudgetPart = {
  key: RealizedVariablePost | "salary" | "income" | "fixed" | "savings" | "constrained" | "essential" | "optional" | "total" | "bridge" | "closing";
  amount: MetricValue<Money>;
  rest?: MetricValue<Money>;
  contributors?: readonly { id: string; label: string; amount: Money }[];
  params?: HistorySpendingSegmentDetailParams;
  detail?: RealizedPostDetail;
  noClassifiedExpense?: true;
};
export type RealizedAccount = {
  opening: Money;
  closing: Money;
  credits: Money;
  debits: Money;
  variation: Money;
  source: "statement" | "reconstructed";
  anchorDate?: LocalDate;
};
export type RealizedBudgetReading = {
  basis: "income" | "expenses";
  rows: readonly RealizedBudgetPart[];
  account?: RealizedAccount;
  otherCredits?: readonly BankMovementGroup[];
  otherDebits?: readonly BankMovementGroup[];
  uncategorizedShare?: number;
};
type RealizedSavingsInput = {
  readonly allocations: readonly { cents: number; accounted: boolean }[];
  readonly livretNet?: number;
};
const fromCents = (value: number) => parseMoney(new Big(value).div(100).toFixed(2));
const known = (value: Money): MetricValue<Money> => ({ status: "KNOWN", value });
const zero = parseMoney("0");
type BankMovementGroup = {
  key: keyof typeof otherBankMovementLabels;
  label: string;
  amount: Money;
  detail: RealizedPostDetail;
};

function bankOperations(entries: readonly BankMonthMovement[]): RealizedPostDetail {
  return { operations: entries.map(entry => ({ id: entry.id, date: entry.date, label: entry.label, amount: fromCents(entry.cents) })) };
}

function groupOtherBankMovements(entries: readonly BankMonthMovement[] | undefined): readonly BankMovementGroup[] | undefined {
  if (!entries) return undefined;
  const grouped = Map.groupBy(entries, entry => entry.kind);
  return (Object.keys(otherBankMovementLabels) as BankMovementGroup["key"][]).flatMap(key => {
    const movements = grouped.get(key);
    return movements?.length ? [{ key, label: otherBankMovementLabels[key], detail: bankOperations(movements),
      amount: fromCents(movements.reduce((sum, entry) => sum + entry.cents, 0)) }] : [];
  });
}

const variablePosts = [
  { key: "constrained", necessity: "CONSTRAINED" },
  { key: "essential", necessity: "INDISPENSABLE" },
  { key: "optional", necessity: "OPTIONAL" },
] as const;

export function realizedBudgetReading(summary?: MonthBalanceSummaryReadModel, spending?: MonthSpendingNatureReadModel,
  bank?: BankMonthReading | null, detailed?: RealizedBudgetDetails, savings?: RealizedSavingsInput): RealizedBudgetReading {
  const account = bank?.balance ? {
    opening: fromCents(bank.balance.opening), closing: fromCents(bank.balance.closing),
    credits: fromCents(bank.credits), debits: fromCents(bank.debits), variation: fromCents(bank.balance.closing - bank.balance.opening),
    source: bank.balance.source, anchorDate: bank.balance.anchorDate,
  } : undefined;
  const creditDetails = bank?.creditDetails;
  const bankMovements = { account, otherCredits: groupOtherBankMovements(creditDetails),
    otherDebits: groupOtherBankMovements(bank?.otherDebitDetails) };
  const actual = summary?.actualValue.visibility === "VISIBLE" ? summary.actualValue.data : undefined;
  if (actual?.status !== "KNOWN" && actual?.status !== "PARTIAL") return { basis: "expenses", rows: [], ...bankMovements };
  const rows: RealizedBudgetPart[] = [];
  const observedAmount = (value: Money): MetricValue<Money> => actual.status === "PARTIAL"
    ? { ...actual, value, partialMeaning: "OBSERVED_ONLY" } : known(value);

  if (spending && publicationMetasAreCoherent([summary?.publicationMeta, spending.publicationMeta])) {
    const behavior = spending.behavior.visibility === "VISIBLE" ? spending.behavior.data.result : undefined;
    const matrix = spending.matrix.visibility === "VISIBLE" ? spending.matrix.data : undefined;
    const segments = "segments" in spending && spending.segments.visibility === "VISIBLE" ? spending.segments.data : undefined;
    const published = segments?.status === "KNOWN" || segments?.status === "PARTIAL" ? segments.items : [];
    function contributorsFor(item: typeof published[number] | undefined) {
      const contributors = item?.contributors.visibility === "VISIBLE" ? item.contributors.data : undefined;
      return contributors?.status === "KNOWN" || contributors?.status === "PARTIAL"
        ? contributors.items.slice(0, 3).map(({ contributorId: id, label, amount }) => ({ id, label, amount })) : [];
    }
    const hasBehavior = behavior?.status === "KNOWN" || behavior?.status === "PARTIAL";
    const fixed = hasBehavior ? behavior.value.find(bucket => bucket.key === "FIXED") : undefined;
    let assigned = zero;

    if (fixed || behavior?.status === "KNOWN") {
      const value = fixed?.amount ?? zero;
      const segment = published.find(({ segment }) => segment.axis === "behavior" && segment.bucket === "FIXED");
      const detail = detailed && compareMoney(detailed.fixed, value) === 0 ? detailed.fixedDetail : undefined;
      rows.push({ key: "fixed", amount: behavior?.status === "PARTIAL" ? { ...behavior, value } : observedAmount(value),
        ...(fixed ? { params: { axis: "behavior", bucket: "FIXED" } } : {}),
        contributors: contributorsFor(segment), detail });
      assigned = value;
    }

    if (detailed && actual.status === "KNOWN" && compareMoney(detailed.total, actual.value) === 0
      && compareMoney(detailed.fixed, assigned) === 0) {
      for (const { key, amount, contributors, detail } of detailed.posts) {
        rows.push({ key, amount: observedAmount(amount), contributors, detail,
          noClassifiedExpense: isZeroMoney(amount) && !contributors.length ? true : undefined });
        assigned = addMoney(assigned, amount);
      }
    } else {
      for (const { key, necessity } of variablePosts) {
        const cell = matrix?.cells.find(cell => cell.key === necessity + "__VARIABLE");
        if (!cell) continue;
        const segment = published.find(({ segment }) => segment.necessity === necessity && segment.behavior === "VARIABLE");
        rows.push({ key, amount: observedAmount(cell.amount), params: { necessity, behavior: "VARIABLE" },
          contributors: contributorsFor(segment) });
        assigned = addMoney(assigned, cell.amount);
      }
    }

    const rest = subtractMoney(actual.value, assigned);
    if (rows.length && !isZeroMoney(rest)) {
      rows.push({ key: "other", amount: observedAmount(rest) });
    }
  }

  const bankForBudget = actual.status === "KNOWN" ? account : undefined;
  const basis = creditDetails ? "income" : "expenses";
  let remaining = creditDetails ? zero : actual.value;
  const result: RealizedBudgetPart[] = [];
  for (const key of ["salary", "income"] as const) {
    const entries = creditDetails?.filter(entry => entry.kind === key);
    if (!entries?.length) continue;
    const value = fromCents(entries.reduce((sum, entry) => sum + entry.cents, 0));
    remaining = addMoney(remaining, value);
    result.push({ key, amount: known(value), rest: known(remaining), detail: bankOperations(entries) });
  }
  function addSavings() {
    if (!savings || (!savings.allocations.length && savings.livretNet === undefined)) return;
    const recorded = savings.allocations.reduce((total, entry) => total + entry.cents, 0);
    const accounted = savings.allocations.filter(entry => entry.accounted).reduce((total, entry) => total + entry.cents, 0);
    // Recorded allocations and the net growth of the livrets can represent the same money.
    const amount = fromCents(-(Math.max(recorded, savings.livretNet ?? 0) - accounted));
    if (creditDetails) remaining = addMoney(remaining, amount);
    result.push({ key: "savings", amount: known(amount), ...(creditDetails ? { rest: observedAmount(remaining) } : {}) });
  }
  if (!rows.some(row => row.key === "fixed")) addSavings();
  for (const row of rows) {
    const amount = row.amount.status === "KNOWN" || row.amount.status === "PARTIAL"
      ? { ...row.amount, value: subtractMoney(zero, row.amount.value) } : row.amount;
    if (amount.status === "KNOWN" || amount.status === "PARTIAL") remaining = addMoney(remaining, amount.value);
    result.push({ ...row, amount, rest: observedAmount(remaining) });
    if (row.key === "fixed") addSavings();
  }
  if (!rows.length) remaining = subtractMoney(remaining, actual.value);
  result.push({ key: "total", amount: actual, rest: observedAmount(remaining) });
  if (bankForBudget) {
    const bridge = subtractMoney(actual.value, bankForBudget.debits);
    if (!isZeroMoney(bridge)) result.push({ key: "bridge", amount: known(bridge) });
    const closing = known(bankForBudget.closing);
    result.push({ key: "closing", amount: closing, rest: closing });
  }
  const uncategorized = rows.find(row => row.key === "uncategorized")?.amount;
  const share = actual.status === "KNOWN" && uncategorized?.status === "KNOWN" && compareMoney(actual.value, zero) > 0
    ? new Big(uncategorized.value).div(actual.value) : undefined;
  const uncategorizedShare = share?.gt(0) && share.lte(1) ? Number(share.times(100).round(0).toFixed()) : undefined;
  return { basis, rows: result, ...bankMovements, uncategorizedShare };
}
