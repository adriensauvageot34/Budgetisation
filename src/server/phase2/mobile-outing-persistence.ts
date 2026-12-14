import "server-only";
import { revalidatePath } from "next/cache";
import { plannedMutationIssue } from "@/domain/phase2/planned-mutations";
import type { PlannedExpenseDraft } from "@/domain/phase2/planned-contract";
import { createPlannedExpense, preparePlannedExpenseSimulation, updatePlannedExpense, type PlannedExpense } from "./planned-expenses";
import type { allocationContext } from "./month-allocation-context";

// Editing a caption must never flatten a route, an agenda link or a funded project.
export function mobileCardFields(card: PlannedExpense, people: readonly { personId: string; displayName: string }[]) {
  const c = card.context;
  if (card.status !== "PLANNED" || c.agenda || c.cancelledAt || c.mobilePayment || c.realityLink ||
    c.savingsFunding || c.project || c.route || c.workMealMode || c.noExpense) return undefined;
  const ids = c.participantPersonIds ?? [];
  const participants = ids.map(id => people.find(p => p.personId === id)?.displayName);
  const known = participants.every(name => name && people.filter(p => p.displayName === name).length === 1);
  return { title: card.title, place: c.sharedPlaceLink ? null : !c.place ? "" : c.place.kind === "TEXT" && !c.place.googlePlaceId ? c.place.label : null,
    participants: known && !c.participantRefs?.length && !c.travellingParticipantPersonIds?.length ? participants : null };
}

export async function editMobileCard(data: Awaited<ReturnType<typeof allocationContext>>, input: unknown,
  people: readonly { personId: string; displayName: string }[]) {
  if (!input || typeof input !== "object") return false;
  const raw = input as Record<string, unknown>, scope = data.cardScope;
  const card = scope?.expenses.find(row => row.id === raw.id);
  if (!scope || !card || card.updatedAt !== raw.version) return false;
  scope.assertIndependent(card.id);
  const current = mobileCardFields(card, people);
  if (!current || typeof raw.title !== "string" || !raw.title.trim() || raw.title.length > 120) return false;
  const context = { ...card.context };
  if (raw.place !== undefined && raw.place !== current.place) {
    if (current.place === null || typeof raw.place !== "string" || raw.place.length > 120 || context.sharedPlaceLink) return false;
    context.place = raw.place.trim() ? { kind: "TEXT", label: raw.place.trim() } : undefined;
  }
  if (raw.participants !== undefined) {
    if (!current.participants || !Array.isArray(raw.participants) || raw.participants.length > 20) return false;
    const ids: string[] = [];
    for (const name of raw.participants) {
      const match = people.filter(p => p.displayName === name);
      if (match.length !== 1 || ids.includes(match[0]!.personId)) return false;
      ids.push(match[0]!.personId);
    }
    context.participantPersonIds = ids.length ? ids : undefined;
  }
  const draft = { familyKey: card.familyKey, subtypeKey: card.subtypeKey, title: raw.title.trim(),
    plannedDate: card.plannedDate, costItems: card.costItems, context };
  await updatePlannedExpense(data.supabase, data.householdId, card.id, data.userId, draft, card.updatedAt, scope.assertCurrent);
  revalidatePath("/mois-a-venir");
  revalidatePath("/objectifs");
  return true;
}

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
