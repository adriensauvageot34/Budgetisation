import "server-only";
import { revalidatePath } from "next/cache";
import { plannedMutationIssue } from "@/domain/phase2/planned-mutations";
import type { PlannedExpenseDraft } from "@/domain/phase2/planned-contract";
import { createPlannedExpense, preparePlannedExpenseSimulation } from "./planned-expenses";
import type { allocationContext } from "./month-allocation-context";

export async function persistMobileOuting(data: Awaited<ReturnType<typeof allocationContext>>, month: string,
  id: string, draft: PlannedExpenseDraft) {
  try {
    const scope = data.cardScope;
    if (!scope) throw new TypeError("PLANNED_EFFECTIVE_PLAN_STALE");
    const prepared = await preparePlannedExpenseSimulation(data.supabase, data.householdId, scope.forecast, scope.inputs,
      scope.expenses.filter(row => row.id !== id), draft, scope.asOf, undefined, "WRITE", {
        id, actorId: data.userId, simulate: expenses => scope.evaluate(scope.inputs, expenses).scenario,
      });
    if (!prepared.scenario.economicPlan) throw new TypeError("PLANNED_EXPENSE_FORECAST_UNAVAILABLE");
    const expense = await createPlannedExpense(data.supabase, data.householdId, month, data.userId, prepared.draft, id, scope.assertCurrent, true);
    revalidatePath("/mois-a-venir");
    revalidatePath("/objectifs");
    return { ok: true as const, expense };
  } catch (error) {
    return { ok: false as const, issue: plannedMutationIssue(error) };
  }
}
