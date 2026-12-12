import "server-only";
import { mobilePaymentState, type MobilePaymentLedger } from "@/domain/phase2/mobile-payment";
import { paymentLineId } from "./mobile-payment-reconciliation";
import type { PlannedExpense } from "./planned-expenses";

export function agendaPaymentMonths(ledger?: MobilePaymentLedger) {
  if (!ledger) return [];
  return [...new Set(mobilePaymentState(ledger).payments.flatMap(row => row.lines.map(line => (line.date ?? row.date).slice(0, 7))))].sort();
}

/** A single persisted card. Monthly views only receive the lines dated in their month. */
export function agendaBudgetSlice(card: PlannedExpense, month: string): PlannedExpense | null {
  const { agenda, mobilePayment, budgetFunding } = card.context;
  if (!agenda) return card.targetMonth === month ? card : null;
  const current = card.targetMonth === month;
  if (!mobilePayment) return current ? card : null;
  const state = mobilePaymentState(mobilePayment);
  const paid = new Set(state.payments.flatMap(row => row.lines.flatMap((line, index) =>
    (line.date ?? row.date).startsWith(month + "-") ? [paymentLineId(row.id, index)] : [])));
  const remaining = paymentLineId("remaining", 0);
  const costItems = card.costItems.filter(item => paid.has(item.id)
    || current && !agenda.cancelled && (item.id === remaining || !state.paid));
  if (!costItems.length) return null;
  const date = current ? card.plannedDate : state.payments.flatMap(row => row.lines.map(line => line.date ?? row.date))
    .filter(day => day.startsWith(month + "-")).sort()[0] ?? null;
  const ids = new Set(costItems.map(item => item.id));
  return { ...card, targetMonth: month, plannedDate: date, costItems,
    status: !costItems.some(row => row.id === remaining) && paid.size ? "DECLARED_REALIZED" : card.status,
    context: { ...card.context, ...(budgetFunding ? { budgetFunding: { ...budgetFunding,
      lines: budgetFunding.lines.filter(row => ids.has(row.id)), transfers: current && !agenda.cancelled ? budgetFunding.transfers : [] } } : {}) } };
}
