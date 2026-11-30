"use server";

import { withProductAuthentication } from "@/app/product-query";
import { getAuthenticatedBootstrapClient } from "@/server/bootstrap/auth";
import { getCurrentHousehold } from "@/server/bootstrap/queries";
import { readPlannedExpenses } from "@/server/phase2/planned-expenses";
import { readSavingsGoal } from "@/server/phase2/savings-goals";
import { planningDate } from "@/server/phase2/planning-date";
import { previewForecastSavingsFunding } from "@/server/phase2/forecast-savings";
import { plannerDigest, plannerMonth, plannerUuid } from "@/domain/phase2/planner/json";

export async function previewSavingsForForecast(month: string, cardId: string, goalId: string) {
  const session = await withProductAuthentication(getAuthenticatedBootstrapClient);
  const household = await getCurrentHousehold(session.supabase);
  if (!household) return null;
  try {
    const target = plannerMonth(month);
    const now = planningDate(household.timezone);
    if (target < now.slice(0, 7)) return null;
    const id = plannerUuid(cardId);
    const [cards, goal] = await Promise.all([
      readPlannedExpenses(session.supabase, household.householdId, target),
      readSavingsGoal(session.supabase, household.householdId, plannerUuid(goalId)),
    ]);
    const card = cards.find(item => item.id === id && item.status === "PLANNED");
    if (!card || !goal || card.plannedDate && card.plannedDate < now || !card.costItems.length || card.context.project?.unpricedComponents?.length) return null;
    const result = previewForecastSavingsFunding(card, goal, target);
    return result ? { ...result, stamp: plannerDigest({ goalId: goal.goalId, revision: goal.revision,
      cardId: card.id, updatedAt: card.updatedAt, savings: result.fromSavings,
      reservation: result.fromReservation, extra: result.extra }) } : null;
  } catch (error) {
    if (error instanceof TypeError) return null;
    throw error;
  }
}
