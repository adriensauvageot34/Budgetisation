import "server-only";

import Big from "big.js";
import { plannedLineGross } from "@/domain/phase2/planned-money";
import { needsRealityConfirmation } from "@/domain/phase2/planned-mutations";
import type { PlannedExpense } from "./planned-expenses";
import type { PlannedObservationMatch } from "./planned-observation-reconciliation";

export type PlannedExpenseCard = Pick<PlannedExpense, "id" | "familyKey" | "subtypeKey" | "title" | "plannedDate" | "status" | "costItems" | "context" | "updatedAt" | "targetMonth"> & {
  grossCost: string; needsRealityConfirmation: boolean;
  observedMatch?: PlannedObservationMatch;
  detail?: { additionalImpact: string; includedBaseline: string; fuelUsage: string;
    funding: readonly { source: "BANK" | "SWILE" | "EDENRED"; amount: string }[];
    placeLabel?: string; childPlaceLabels: readonly string[]; participantLabels?: readonly string[] };
};

export function projectPlannedExpenseCards(expenses: readonly PlannedExpense[], today = new Date().toISOString().slice(0, 10),
  matches: readonly PlannedObservationMatch[] = []): PlannedExpenseCard[] {
  const byExpense = new Map(matches.map(match => [match.plannedExpenseId, match]));
  return expenses.map(expense => {
    const observedMatch = byExpense.get(expense.id);
    return { id: expense.id, familyKey: expense.familyKey, subtypeKey: expense.subtypeKey,
      title: expense.title, plannedDate: expense.plannedDate, status: expense.status,
      costItems: expense.costItems, context: expense.context, updatedAt: expense.updatedAt, targetMonth: expense.targetMonth,
      needsRealityConfirmation: !observedMatch && needsRealityConfirmation(expense, today),
      ...(observedMatch ? { observedMatch } : {}),
      grossCost: observedMatch?.observedEconomic ?? expense.costItems.reduce((sum, item) => sum.plus(plannedLineGross(item)), new Big(0)).toFixed(2) };
  });
}
