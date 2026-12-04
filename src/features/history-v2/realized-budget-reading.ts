import "server-only";

import Big from "big.js";
import type { MetricValue } from "@/core/history-v2";
import { addMoney, compareMoney, isZeroMoney, parseMoney, subtractMoney, type Money } from "@/core/money";
import type { RealizedBudgetDetails, RealizedPostDetail, RealizedVariablePost } from "@/domain/phase2/realized-budget-posts";
import type { HistorySpendingSegmentDetailParams, MonthBalanceSummaryReadModel, MonthQuickOverviewReadModel, MonthSpendingNatureReadModel } from "@/query-api";
import { publicationMetasAreCoherent } from "./publication-coherence";

export type RealizedBudgetPart = {
  key: RealizedVariablePost | "opening" | "credits" | "fixed" | "constrained" | "essential" | "optional" | "total" | "bridge" | "closing";
  amount: MetricValue<Money>;
  rest?: MetricValue<Money>;
  contributors?: readonly { id: string; label: string; amount: Money }[];
  params?: HistorySpendingSegmentDetailParams;
  detail?: RealizedPostDetail;
  noClassifiedExpense?: true;
};
export type RealizedAccount = { opening: Money; closing: Money; credits: Money; debits: Money; variation: Money };
export type RealizedBudgetReading = {
  basis: "account" | "credits" | "expenses";
  rows: readonly RealizedBudgetPart[];
  account?: RealizedAccount;
  uncategorizedShare?: number;
};
type BankStatement = { opening: number; closing: number; credits: number; debits: number };
const fromCents = (value: number) => parseMoney(new Big(value).div(100).toFixed(2));
const known = (value: Money): MetricValue<Money> => ({ status: "KNOWN", value });
const zero = parseMoney("0");

const variablePosts = [
  { key: "constrained", necessity: "CONSTRAINED" },
  { key: "essential", necessity: "INDISPENSABLE" },
  { key: "optional", necessity: "OPTIONAL" },
] as const;

export function realizedBudgetReading(summary?: MonthBalanceSummaryReadModel, spending?: MonthSpendingNatureReadModel,
  overview?: MonthQuickOverviewReadModel, bank?: BankStatement | null, detailed?: RealizedBudgetDetails): RealizedBudgetReading {
  const account = bank ? {
    opening: fromCents(bank.opening), closing: fromCents(bank.closing),
    credits: fromCents(bank.credits), debits: fromCents(bank.debits), variation: fromCents(bank.closing - bank.opening),
  } : undefined;
  const actual = summary?.actualValue.visibility === "VISIBLE" ? summary.actualValue.data : undefined;
  if (actual?.status !== "KNOWN" && actual?.status !== "PARTIAL") return { basis: "expenses", rows: [], ...(account ? { account } : {}) };
  const rows: RealizedBudgetPart[] = [];
  const observedAmount = (value: Money): MetricValue<Money> => actual.status === "PARTIAL"
    ? { ...actual, value, partialMeaning: "OBSERVED_ONLY" } : known(value);
  const credits = overview?.flows.bankInflows;
  const observedCredits = credits?.visibility === "VISIBLE" && publicationMetasAreCoherent([summary?.publicationMeta, overview?.publicationMeta])
    ? credits.data : undefined;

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
  const monthlyCredits = bankForBudget ? known(bankForBudget.credits) : observedCredits;
  const hasCredits = monthlyCredits?.status === "KNOWN" || monthlyCredits?.status === "PARTIAL";
  const basis = bankForBudget ? "account" : hasCredits ? "credits" : "expenses";
  const opening = bankForBudget?.opening ?? zero;
  let remaining = hasCredits ? addMoney(opening, monthlyCredits.value) : actual.value;
  const restAmount = (value: Money): MetricValue<Money> => monthlyCredits?.status === "PARTIAL"
    ? { ...monthlyCredits, value, partialMeaning: "OBSERVED_ONLY" } : observedAmount(value);
  const result: RealizedBudgetPart[] = [];
  if (bankForBudget) result.push({ key: "opening", amount: known(opening), rest: known(opening) });
  if (hasCredits) result.push({ key: "credits", amount: monthlyCredits, rest: restAmount(remaining) });
  for (const row of rows) {
    const amount = row.amount.status === "KNOWN" || row.amount.status === "PARTIAL"
      ? { ...row.amount, value: subtractMoney(zero, row.amount.value) } : row.amount;
    if (amount.status === "KNOWN" || amount.status === "PARTIAL") remaining = addMoney(remaining, amount.value);
    result.push({ ...row, amount, rest: restAmount(remaining) });
  }
  if (!rows.length) remaining = subtractMoney(remaining, actual.value);
  result.push({ key: "total", amount: actual, rest: restAmount(remaining) });
  if (bankForBudget) {
    const bridge = subtractMoney(actual.value, bankForBudget.debits);
    if (!isZeroMoney(bridge)) result.push({ key: "bridge", amount: known(bridge), rest: known(addMoney(remaining, bridge)) });
    const closing = known(bankForBudget.closing);
    result.push({ key: "closing", amount: closing, rest: closing });
  }
  const uncategorized = rows.find(row => row.key === "uncategorized")?.amount;
  const share = actual.status === "KNOWN" && uncategorized?.status === "KNOWN" && compareMoney(actual.value, zero) > 0
    ? new Big(uncategorized.value).div(actual.value) : undefined;
  const uncategorizedShare = share?.gt(0) && share.lte(1) ? Number(share.times(100).round(0).toFixed()) : undefined;
  return { basis, rows: result, account, uncategorizedShare };
}
