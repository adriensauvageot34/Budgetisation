import "server-only";
import Big from "big.js";
import { plannedLineGross, costItemCashTreatment } from "@/domain/phase2/planned-money";
import type { PlannedExpenseScenarioEntry } from "./planned-expenses";
import type { EconomicReferenceEntry } from "./month-reference";
import type { ObservationRef } from "./forecast-opportunities";
import { forecastHistorySlot } from "./forecast-monthly-history";
import { effectiveMobileCosts, projectMobilePaymentReconciliation } from "./mobile-payment-reconciliation";

export type BankObservation = Readonly<{ id: string; date: string; amount: string; direction: "IN" | "OUT" | "TRANSFER";
  sourceSystem?: string | null;
  merchant: string | null; merchantId?: string | null; recurrenceSeriesId?: string | null;
  contractRef?: string | null; transferPeerId?: string | null }>;
export const economicObservationIdentity = (row: EconomicReferenceEntry) => row.purchaseEventId ? `purchase:${row.purchaseEventId}` : `operation:${row.operationId}`;
/** Aggregate components within the same real purchase, never across nearby purchases. */
export function economicObservations(rows: readonly EconomicReferenceEntry[]): EconomicReferenceEntry[] {
  const groups = new Map<string, EconomicReferenceEntry>();
  for (const row of rows) {
    const key = economicObservationIdentity(row), previous = groups.get(key);
    groups.set(key, previous ? { ...previous, amount: new Big(previous.amount).plus(row.amount).toFixed(2),
      subcategory: previous.subcategory === row.subcategory ? previous.subcategory : "",
      need: previous.need === row.need ? previous.need : null,
      preciseType: previous.preciseType === row.preciseType ? previous.preciseType : null,
      person: previous.person === row.person ? previous.person : null,
      amountStatus: previous.amountStatus === "PARTIAL" || row.amountStatus === "PARTIAL" ? "PARTIAL" : "KNOWN",
      fundingComplete: previous.fundingComplete === true && row.fundingComplete === true,
      bankPaymentObserved: previous.bankPaymentObserved === true && row.bankPaymentObserved === true,
      funding: Object.fromEntries((["BANK", "SWILE", "EDENRED"] as const).map(source => [source,
        new Big(previous.funding?.[source] ?? 0).plus(row.funding?.[source] ?? 0).toFixed(2)])) } : row);
  }
  return [...groups.values()].sort((a, b) => economicObservationIdentity(a).localeCompare(economicObservationIdentity(b)));
}
export type PlannedObservationMatch = Readonly<{ plannedExpenseId: string; observedRef: ObservationRef;
  plannedEconomic: string; observedEconomic: string; variance: string; declared: boolean; level: "USER_CONFIRMED" | "EXACT_UNIQUE";
  bankObserved: boolean; unbookedBankAmount: string | null }>;
export function plannedObservationCategory(expense: Pick<PlannedExpenseScenarioEntry, "costItems"> & Partial<Pick<PlannedExpenseScenarioEntry, "targetMonth" | "context">>): string | null {
  const roots = new Set(expense.costItems.map(item => item.baselineKey
    ?? (["restaurant", "fast_food"].includes(item.modulePath?.at(-1) ?? "") ? "household-restaurants" : forecastHistorySlot(item, expense.context))));
  return roots.size === 1 ? [...roots][0]! : null;
}
export function coherentPlannedObservation(expense: Pick<PlannedExpenseScenarioEntry, "costItems" | "context" | "plannedDate">, row: EconomicReferenceEntry,
  matchesCategory: (key: string, row: EconomicReferenceEntry) => boolean, personNames: Readonly<Record<string, string>>) {
  const key = plannedObservationCategory(expense);
  const refs = [...(expense.context?.participantPersonIds ?? []), ...(expense.context?.participantRefs ?? []).flatMap(r => r.kind === "HOUSEHOLD_PERSON" ? [r.personId] : [])];
  if (row.amountStatus !== "PARTIAL" && (expense.context?.repair || expense.context?.savingsFunding)
    && expense.plannedDate && Math.abs(Date.parse(row.date) - Date.parse(expense.plannedDate)) <= 7 * 86400000
    && expense.costItems.reduce((sum, item) => sum.plus(plannedLineGross(item)), new Big(0)).eq(row.amount)) {
    if (expense.context.repair) return /r[ée]paration|entretien|garage|pi[èe]ce/iu.test(row.subcategory);
    // A linked purchase lacks a universal bank category. Suggest exact amounts in a narrow window;
    // the automatic matcher still requires a separate merchant and funding match.
    return true;
  }
  return row.amountStatus !== "PARTIAL" && key !== null && matchesCategory(key, row)
    && (row.person === null || refs.some(id => personNames[id] === row.person));
}
export function reconcilePlannedObservations(expenses: readonly PlannedExpenseScenarioEntry[], observations: readonly EconomicReferenceEntry[],
  matchesCategory: (key: string, row: EconomicReferenceEntry) => boolean, personNames: Readonly<Record<string, string>>, monthSlices = true) {
  const facts = economicObservations(observations), candidates = new Map<string, { row: EconomicReferenceEntry; level: PlannedObservationMatch["level"] }[]>();
  for (const expense of expenses) {
    if (expense.context?.mobilePayment) { candidates.set(expense.id, []); continue; }
    const link = expense.context?.realityLink;
    const gross = expense.costItems.reduce((n, item) => n.plus(plannedLineGross(item)), new Big(0));
    const refs = [...(expense.context?.participantPersonIds ?? []), ...(expense.context?.participantRefs ?? []).flatMap(r => r.kind === "HOUSEHOLD_PERSON" ? [r.personId] : [])];
    const expectedFunding = new Set(expense.costItems.filter(i => costItemCashTreatment(i) !== "ECONOMIC_ONLY")
      .flatMap(i => (i.fundingAllocations ?? [{ source: "BANK", amount: plannedLineGross(i) }]).filter(a => new Big(a.amount).gt(0)).map(a => a.source)));
    const seller = expense.context?.seller;
    const options = facts.flatMap<{ row: EconomicReferenceEntry; level: PlannedObservationMatch["level"] }>(row => {
      if (link) return coherentPlannedObservation(expense, row, matchesCategory, personNames)
        && (link.kind === "PURCHASE_EVENT" ? row.purchaseEventId === link.id : row.operationId === link.id)
        ? [{ row, level: "USER_CONFIRMED" as const }] : [];
      // Category, exact identity, date, amount, attribution and funding are all required.
      // Multi-module projects remain candidates until a user supplies a reality link.
      if (!coherentPlannedObservation(expense, row, matchesCategory, personNames) || !seller || !row.merchant || seller !== row.merchant
        || expense.plannedDate !== row.date || !gross.eq(row.amount) || row.amountStatus === "PARTIAL"
        || (row.person !== null && !refs.some(id => personNames[id] === row.person))) return [];
      const actualFunding = new Set(Object.entries(row.funding ?? {}).filter(([, amount]) => new Big(amount!).gt(0)).map(([source]) => source));
      if (!row.fundingComplete || actualFunding.size !== expectedFunding.size || [...expectedFunding].some(source => !actualFunding.has(source))) return [];
      return [{ row, level: "EXACT_UNIQUE" as const }];
    });
    candidates.set(expense.id, options);
  }
  const matches: PlannedObservationMatch[] = [];
  for (const expense of expenses) {
    const options = candidates.get(expense.id)!;
    if (options.length !== 1) continue;
    const { row, level } = options[0]!, identity = economicObservationIdentity(row);
    if ([...candidates.values()].filter(values => values.some(c => economicObservationIdentity(c.row) === identity)).length !== 1) continue;
    const gross = expense.costItems.reduce((n, item) => n.plus(plannedLineGross(item)), new Big(0)).toFixed(2);
    matches.push({ plannedExpenseId: expense.id, observedRef: { kind: row.purchaseEventId ? "PURCHASE_EVENT" : "OPERATION", id: row.purchaseEventId ?? row.operationId },
      plannedEconomic: gross, observedEconomic: row.amount, variance: new Big(row.amount).minus(gross).toFixed(2),
      declared: expense.status === "DECLARED_REALIZED", level,
      bankObserved: !row.purchaseEventId || row.bankPaymentObserved === true,
      unbookedBankAmount: row.fundingComplete ? row.funding?.BANK ?? "0.00" : null });
  }
  const reserved = new Set(matches.map(match => (match.observedRef.kind === "OPERATION" ? "operation:" : "purchase:") + match.observedRef.id));
  const paymentReviews = projectMobilePaymentReconciliation(expenses, facts, reserved, monthSlices);
  const remainingMobile = new Map<string, readonly PlannedExpenseScenarioEntry["costItems"][number][]>();
  for (const [id, card] of paymentReviews) {
    const costs = effectiveMobileCosts(card);
    remainingMobile.set(id, costs);
    if (costs.length || !card.reviews.length || card.reviews.some(row => !row.observed)) continue;
    const first = card.reviews[0]!.observed!;
    const matched = card.reviews.reduce((sum, row) => sum + (row.observed?.amount ?? 0), 0);
    const declared = card.reviews.reduce((sum, row) => sum + row.declared, 0);
    const variance = card.reviews.reduce((sum, row) => sum + (row.observed?.difference ?? 0), 0);
    matches.push({ plannedExpenseId: id, observedRef: { kind: first.id.startsWith("purchase:") ? "PURCHASE_EVENT" : "OPERATION", id: first.id.split(":")[1]! },
      plannedEconomic: (declared / 100).toFixed(2), observedEconomic: ((declared + variance) / 100).toFixed(2),
      variance: (variance / 100).toFixed(2), declared: true, level: card.state.matched.size ? "USER_CONFIRMED" : "EXACT_UNIQUE",
      bankObserved: true, unbookedBankAmount: (matched / 100).toFixed(2) });
  }
  const matchedIds = new Set(matches.map(m => m.plannedExpenseId));
  return { matches, paymentReviews, unmatchedExpenses: expenses.flatMap(expense => {
    const costs = remainingMobile.get(expense.id);
    return matchedIds.has(expense.id) ? [] : costs ? [{ ...expense, costItems: costs }] : [expense];
  }),
    candidates: [...candidates.entries()].filter(([id, rows]) => !matchedIds.has(id) && rows.length).map(([id, rows]) => ({ plannedExpenseId: id, observedIds: rows.map(r => economicObservationIdentity(r.row)) })) };
}

export type FixedOccurrence = Readonly<{ key: string; date: string | null; amount: string; label: string;
  state: "UPCOMING" | "PENDING_OBSERVATION" | "OVERDUE_UNOBSERVED" | "OBSERVED" | "CANCELLED";
  expectedAmount: string; observedAmount: string | null; observedRef: string | null }>;
/** Exact recurrence/contract takes priority. Ambiguous or merely probable debits stay reserved. */
export function reconcileFixedOccurrences(items: readonly { key: string; date: string | null; amount: string; label: string }[],
  bank: readonly BankObservation[], month: string, today: string, bankSafeThrough: string | null): FixedOccurrence[] {
  const current = bank.filter(o => o.date.startsWith(month) && o.date <= today && o.direction === "OUT");
  const options = items.map(item => {
    const series = item.key.startsWith("obligation:") ? item.key.slice(11) : null;
    const exact = current.filter(o => series && (o.recurrenceSeriesId === series || o.contractRef === series));
    const fallback = current.filter(o => o.merchant === item.label && new Big(o.amount).abs().eq(item.amount) && item.date !== null
      && Math.abs(Date.parse(o.date) - Date.parse(item.date)) <= 3 * 86400000);
    return { item, candidates: exact.length ? exact : fallback };
  });
  return options.map(({ item, candidates }) => {
    const observed = candidates.length === 1 && options.filter(other => other.candidates.some(o => o.id === candidates[0]!.id)).length === 1 ? candidates[0]! : null;
    const state = observed ? "OBSERVED" : item.date === null ? "PENDING_OBSERVATION" : item.date >= today ? "UPCOMING"
      : bankSafeThrough !== null && item.date <= bankSafeThrough ? "OVERDUE_UNOBSERVED" : "PENDING_OBSERVATION";
    return { ...item, state, expectedAmount: item.amount, amount: observed ? new Big(observed.amount).abs().toFixed(2) : item.amount,
      observedAmount: observed ? new Big(observed.amount).abs().toFixed(2) : null, observedRef: observed?.id ?? null };
  });
}
