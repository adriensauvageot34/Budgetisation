import "server-only";
import Big from "big.js";
import { effectiveSavingsAllocations, recurringTravelContribution, savingsGoalProgress, type SavingsGoal } from "@/domain/phase2/savings-goals";
import { savingsDeadlineGap, savingsFundingDate } from "@/domain/phase2/savings-schedule";
import { plannedLineGross, costItemCashTreatment } from "@/domain/phase2/planned-money";
import type { PlannedExpense } from "./planned-expenses";

export function projectForecastSavings(goal: SavingsGoal, month: string) {
  const progress = savingsGoalProgress(goal);
  const eligible = !goal.abandoned && !goal.purchasedComplete;
  const allocations = effectiveSavingsAllocations(goal);
  const reservations = allocations.filter(row => row.month === month && row.status === "planned" && !row.accounted);
  return { id: goal.goalId, label: goal.label, revision: goal.revision, eligible,
    fundingDate: savingsFundingDate(goal), saved: progress.saved, remaining: progress.remaining,
    gap: savingsDeadlineGap(goal), reservations, reserved: reservations.reduce((sum, row) => sum + row.cents, 0),
    recurring: recurringTravelContribution(goal, month, allocations) };
}
export type ForecastSavingsProject = ReturnType<typeof projectForecastSavings>;

export function previewForecastSavingsFunding(card: Pick<PlannedExpense, "costItems">, goal: SavingsGoal, month: string) {
  const project = projectForecastSavings(goal, month);
  if (!project.eligible) return null;
  const bankCents = Number(card.costItems.reduce((sum, item) => {
    if (costItemCashTreatment(item) === "ECONOMIC_ONLY") return sum;
    return (item.fundingAllocations ?? [{ source: "BANK", amount: plannedLineGross(item) }])
      .filter(part => part.source === "BANK").reduce((amount, part) => amount.plus(part.amount), sum);
  }, new Big(0)).times(100).toFixed(0));
  if (!Number.isSafeInteger(bankCents) || bankCents <= 0) return null;
  const available = Math.max(0, project.saved);
  const fromSavings = Math.min(bankCents, available);
  const fromReservation = Math.min(bankCents - fromSavings, project.reserved);
  return { bankCents, fromSavings, fromReservation, extra: bankCents - fromSavings - fromReservation,
    savingsLeft: available - fromSavings, reservationLeft: project.reserved - fromReservation, project };
}
