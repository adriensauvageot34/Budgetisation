import "server-only";
import { createHash } from "node:crypto";
import { mobilePaymentState, paymentCash, paymentDebit, paymentTotal, paymentWallets, type Payment } from "@/domain/phase2/mobile-payment";
import { plannedLineGross } from "@/domain/phase2/planned-money";
import type { EconomicReferenceEntry } from "./month-reference";
import type { PlannedExpenseScenarioEntry } from "./planned-expenses";

export function paymentLineId(id: string, index: number) {
  const hash = createHash("sha256").update(id + ":" + index).digest("hex");
  return hash.slice(0, 8) + "-" + hash.slice(8, 12) + "-4" + hash.slice(13, 16) + "-8" + hash.slice(17, 20) + "-" + hash.slice(20, 32);
}
const normalized = (name?: string | null) => name?.normalize("NFD").replace(/\p{Diacritic}/gu, "").toUpperCase().replace(/[^A-Z0-9]/gu, "");
const identity = (row: EconomicReferenceEntry) => row.purchaseEventId ? "purchase:" + row.purchaseEventId : "operation:" + row.operationId;
const amount = (euro: string) => Math.round(Number(euro) * 100);
type ReviewCandidate = { id: string; operationId?: string; date: string; label: string; amount: number; difference: number; walletObserved: number };
export type PaymentReview = { id: string; paymentId: string; lineIndex?: number; label?: string; declared: number;
  expectedDebit: number; observed: ReviewCandidate | null; candidates: ReviewCandidate[] };
type PaymentCard = { expense: PlannedExpenseScenarioEntry; state: ReturnType<typeof mobilePaymentState>; reviews: PaymentReview[] };

export function projectMobilePaymentReconciliation(expenses: readonly PlannedExpenseScenarioEntry[], observations: readonly EconomicReferenceEntry[],
  reserved = new Set<string>(), monthSlices = true) {
  const intents = expenses.flatMap(expense => {
    const ledger = expense.context?.mobilePayment;
    if (!ledger || expense.context?.cancelledAt) return [];
    const state = mobilePaymentState(ledger);
    return [{ expense, state, reviews: [] } satisfies PaymentCard];
  }) as PaymentCard[];
  const possible = intents.flatMap(card => card.state.payments.flatMap(payment => {
    function review(wanted: number, name: string | undefined, lineIndex?: number, date = payment.date) {
    const key = lineIndex === undefined ? payment.id : payment.id + ":" + lineIndex;
    const merchant = normalized(name);
    const manual = card.state.matched.get(key);
    const candidates = wanted > 0 ? observations.flatMap(row => {
      if (reserved.has(identity(row)) || row.amountStatus === "PARTIAL" || row.purchaseEventId && row.bankPaymentObserved !== true) return [];
      const gap = Math.abs(Date.parse(row.date) - Date.parse(date)) / 86400000;
      const observed = amount(row.funding?.BANK ?? row.amount);
      if (gap > 4 || observed <= 0) return [];
      const observedMerchant = normalized(row.merchant);
      const sameMerchant = !!merchant && (merchant === observedMerchant || merchant === "UBER" && observedMerchant?.startsWith("UBER"));
      if (!sameMerchant && (gap > 2 || observed !== wanted)) return [];
      return [{ id: identity(row), operationId: row.purchaseEventId ? undefined : row.operationId,
        date: row.date, label: row.merchant ?? row.subcategory,
        amount: observed, difference: observed - wanted, exact: gap <= 2 && sameMerchant && observed === wanted,
        walletObserved: amount(row.funding?.SWILE ?? "0") + amount(row.funding?.EDENRED ?? "0") }];
    }) : [];
    return { card, payment, key, lineIndex, candidates, wanted, manual };
    }
    const whole = review(paymentDebit(payment), payment.merchant);
    const datedLines = payment.lines.some(line => line.date && line.date !== payment.date);
    const usesSlice = monthSlices && card.expense.context?.agenda;
    const parts = () => payment.lines.flatMap((line, index) => usesSlice && !(line.date ?? payment.date).startsWith(card.expense.targetMonth + "-")
      ? [] : [review(line.amount, /^uber/iu.test(line.label) ? "Uber" : payment.merchant, index, line.date)]);
    if (datedLines) return parts();
    if (usesSlice && !payment.date.startsWith(card.expense.targetMonth + "-")) return [];
    if (payment.receipt || payment.lines.length === 1 || paymentWallets(payment) || paymentCash(payment) || whole.manual
      || whole.candidates.some(row => row.exact)) return [whole];
    const split = parts();
    return whole.candidates.some(row => row.difference === 0) && split.every(row => !row.candidates.length) ? [whole] : split;
  }));
  const claims = new Map<string, number>();
  const candidateKeys = (request: typeof possible[number]) => request.manual
    ? request.candidates.filter(row => row.id === request.manual) : request.candidates;
  for (const request of possible) for (const row of candidateKeys(request)) claims.set(row.id, (claims.get(row.id) ?? 0) + 1);
  const explicit = new Map<string, number>();
  for (const request of possible) if (request.manual && request.candidates.some(row => row.id === request.manual))
    explicit.set(request.manual, (explicit.get(request.manual) ?? 0) + 1);
  for (const request of possible) {
    const chosen = request.manual
      ? request.candidates.find(row => row.id === request.manual && explicit.get(row.id) === 1)
      : request.candidates.length === 1 && request.candidates[0]!.exact && claims.get(request.candidates[0]!.id) === 1
        ? request.candidates[0] : undefined;
    const clean = ({ exact: _exact, ...row }: typeof request.candidates[number]) => row;
    const part = request.lineIndex === undefined ? null : request.payment.lines[request.lineIndex];
    request.card.reviews.push({ id: request.key, paymentId: request.payment.id, lineIndex: request.lineIndex,
      label: part?.label, declared: part?.amount ?? paymentTotal(request.payment), expectedDebit: request.wanted,
      observed: chosen ? clean(chosen) : null,
      candidates: request.candidates.filter(row => !explicit.has(row.id) || request.manual === row.id).slice(0, 6).map(clean) });
  }
  return new Map(intents.map(card => [card.expense.id, card]));
}

export function effectiveMobileCosts(card: PaymentCard) {
  const { expense, state, reviews } = card;
  const byLine = new Map<string, { payment: Payment; review: PaymentReview }>();
  for (const payment of state.payments) {
    for (const review of reviews) {
      if (review.paymentId !== payment.id || !review.observed) continue;
      if (review.lineIndex === undefined)
        for (let i = 0; i < payment.lines.length; i++) byLine.set(paymentLineId(payment.id, i), { payment, review });
      else byLine.set(paymentLineId(payment.id, review.lineIndex), { payment, review });
    }
  }
  const cashRemaining = new Map(state.payments.map(row => [row.id, paymentCash(row)]));
  const walletRemaining = new Map(reviews.map(row => [row.id, row.observed?.walletObserved ?? 0]));
  return expense.costItems.flatMap(item => {
    const found = byLine.get(item.id);
    if (!found) return [item];
    const gross = amount(plannedLineGross(item));
    const benefits = item.fundingAllocations?.filter(part => part.source !== "BANK") ?? [];
    const originalWallet = benefits.reduce((sum, part) => sum + amount(part.amount), 0);
    const residual = benefits.flatMap(part => {
      const observed = Math.min(amount(part.amount), walletRemaining.get(found.review.id) ?? 0);
      walletRemaining.set(found.review.id, (walletRemaining.get(found.review.id) ?? 0) - observed);
      const remaining = amount(part.amount) - observed;
      return remaining ? [{ ...part, amount: (remaining / 100).toFixed(2) }] : [];
    });
    const wallet = residual.reduce((sum, part) => sum + amount(part.amount), 0);
    const cash = Math.min(gross - originalWallet, cashRemaining.get(found.payment.id) ?? 0);
    cashRemaining.set(found.payment.id, (cashRemaining.get(found.payment.id) ?? 0) - cash);
    if (wallet + cash <= 0) return [];
    return [{ ...item, quantity: "1", unitAmount: ((wallet + cash) / 100).toFixed(2), fundingAllocations: [
      ...residual, ...(cash ? [{ source: "BANK" as const, amount: (cash / 100).toFixed(2) }] : []),
    ] }];
  });
}
