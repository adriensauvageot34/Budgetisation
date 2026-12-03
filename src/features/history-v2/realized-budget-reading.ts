import "server-only";

import type { MetricValue } from "@/core/history-v2";
import { addMoney, isZeroMoney, parseMoney, subtractMoney, type Money } from "@/core/money";
import type { HistorySpendingSegmentDetailParams, MonthBalanceSummaryReadModel, MonthQuickOverviewReadModel, MonthSpendingNatureReadModel } from "@/query-api";
import { publicationMetasAreCoherent } from "./publication-coherence";

export type RealizedBudgetPart = {
  key: "credits" | "fixed" | "constrained" | "essential" | "optional" | "other" | "total";
  amount: MetricValue<Money>;
  contributors?: readonly { id: string; label: string; amount: Money }[];
  params?: HistorySpendingSegmentDetailParams;
};

const variablePosts = [
  { key: "constrained", necessity: "CONSTRAINED" },
  { key: "essential", necessity: "INDISPENSABLE" },
  { key: "optional", necessity: "OPTIONAL" },
] as const;

export function realizedBudgetReading(summary?: MonthBalanceSummaryReadModel, spending?: MonthSpendingNatureReadModel,
  overview?: MonthQuickOverviewReadModel): readonly RealizedBudgetPart[] {
  const actual = summary?.actualValue.visibility === "VISIBLE" ? summary.actualValue.data : undefined;
  if (actual?.status !== "KNOWN" && actual?.status !== "PARTIAL") return [];
  const rows: RealizedBudgetPart[] = [];
  const observedAmount = (value: Money): MetricValue<Money> => actual.status === "PARTIAL"
    ? { ...actual, value, partialMeaning: "OBSERVED_ONLY" } : { status: "KNOWN", value };
  const credits = overview?.flows.bankInflows;
  if (credits?.visibility === "VISIBLE" && publicationMetasAreCoherent([summary?.publicationMeta, overview?.publicationMeta])) {
    rows.push({ key: "credits", amount: credits.data });
  }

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
    const zero = parseMoney("0");
    let assigned = zero;

    if (fixed || behavior?.status === "KNOWN") {
      const value = fixed?.amount ?? zero;
      const segment = published.find(({ segment }) => segment.axis === "behavior" && segment.bucket === "FIXED");
      rows.push({ key: "fixed", amount: behavior?.status === "PARTIAL" ? { ...behavior, value } : observedAmount(value),
        ...(fixed ? { params: { axis: "behavior", bucket: "FIXED" } } : {}),
        contributors: contributorsFor(segment) });
      assigned = value;
    }

    for (const { key, necessity } of variablePosts) {
      const cell = matrix?.cells.find(cell => cell.key === necessity + "__VARIABLE");
      if (!cell) continue;
      const segment = published.find(({ segment }) => segment.necessity === necessity && segment.behavior === "VARIABLE");
      rows.push({ key, amount: observedAmount(cell.amount), params: { necessity, behavior: "VARIABLE" },
        contributors: contributorsFor(segment) });
      assigned = addMoney(assigned, cell.amount);
    }

    const rest = subtractMoney(actual.value, assigned);
    if (rows.some(row => row.key !== "credits") && !isZeroMoney(rest)) {
      rows.push({ key: "other", amount: observedAmount(rest) });
    }
  }

  return [...rows, { key: "total", amount: actual }];
}
