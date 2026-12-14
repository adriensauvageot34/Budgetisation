import "server-only";
import { randomUUID } from "node:crypto";
import { activityFloors } from "@/domain/phase2/month-activity-plan";
import { allocationBalance, allocationPosts, envelopeFloor, maximumAllocation, maximumProjects,
  type AllocationDraft } from "@/domain/phase2/month-allocation";
import { savingsGoalProgress, monthlyTravelSavings } from "@/domain/phase2/savings-goals";
import type { allocationContext } from "./month-allocation-context";

type Context = Awaited<ReturnType<typeof allocationContext>>;

export function mobileObjectives(data: Context) {
  const { facts, draft } = data;
  const floors = activityFloors(facts, draft.activityPlan, draft.basis);
  const limits = Object.fromEntries(allocationPosts.map(key => [key, {
    minimum: envelopeFloor(floors, key, draft.envelopes[key]),
    locked: draft.envelopes[key].locked || data.owned.has(key),
  }]));
  const funds = data.savingsGoals.flatMap(goal => {
    if (goal.abandoned || goal.purchasedComplete || goal.templateKey === monthlyTravelSavings.templateKey) return [];
    const project = draft.projects.find(row => row.marginGoal === goal.goalId);
    const progress = savingsGoalProgress(goal);
    return [{ id: goal.goalId, label: goal.label, kind: goal.project, date: goal.deadline ?? goal.plannedPurchaseDate,
      target: goal.targetCents, remaining: progress.remaining, unassigned: progress.unassigned,
      reserved: project?.cents ?? 0, locked: !!project?.locked || goal.label.length > 70 }];
  });
  const occasions = (data.cardScope?.expenses ?? []).flatMap(card =>
    card.context.socialOccasion === "BIRTHDAY" && !card.context.cancelledAt && !card.context.noExpense
      ? [{ label: card.title, date: card.plannedDate }] : []);
  return { limits, funds, occasions };
}

const valid = (amount: unknown): amount is number => typeof amount === "number" &&
  Number.isSafeInteger(amount) && amount >= 0 && amount <= maximumAllocation;
const record = (input: unknown): input is Record<string, unknown> =>
  !!input && typeof input === "object" && !Array.isArray(input);

export function prepareObjectives(data: Context, input: unknown) {
  if (!record(input) || !record(input.budgets) || !record(input.funds) ||
      !valid(input.minimum) || Object.keys(input.budgets).length !== allocationPosts.length)
    return { error: "Vérifie les montants du parcours." };
  const { limits, funds } = mobileObjectives(data);
  const draft: AllocationDraft = { ...data.draft, envelopes: { ...data.draft.envelopes },
    projects: [...data.draft.projects], minimum: input.minimum };
  for (const key of allocationPosts) {
    const cents = input.budgets[key], row = draft.envelopes[key];
    if (!valid(cents) || (limits[key].locked && cents !== row.cents))
      return { error: "Une enveloppe est verrouillée ou son montant est incorrect." };
    draft.envelopes[key] = { ...row, cents };
  }
  for (const [id, cents] of Object.entries(input.funds)) {
    const goal = funds.find(row => row.id === id);
    if (!goal || !valid(cents)) return { error: "Vérifie les cagnottes du mois." };
    if (cents === goal.reserved) continue;
    if (goal.locked || (goal.unassigned !== null && cents > goal.unassigned && cents > goal.reserved))
      return { error: "Cette réservation dépasse le montant disponible sur la cagnotte ou elle est verrouillée." };
    const previous = draft.projects.find(row => row.marginGoal === id);
    draft.projects = draft.projects.filter(row => row.marginGoal !== id);
    if (cents) draft.projects.push({ id: previous?.id ?? randomUUID(), kind: "savings", label: goal.label,
      locked: false, marginGoal: id, links: [], cents });
  }
  if (draft.projects.length > maximumProjects) return { error: "Le mois contient déjà trop de projets." };
  const balance = allocationBalance(data.facts, draft);
  const issue = balance.belowFloor.length ? "Relève les objectifs sous le minimum engagé."
    : balance.badProjects.length ? "Un projet ne couvre plus les dépenses engagées."
    : balance.free === null ? "Les ressources du mois restent à confirmer."
    : balance.free < 0 ? "Réduis les enveloppes ou les réservations pour tenir le minimum choisi." : null;
  return { draft, preview: { issue, after: balance.remainder, free: balance.free, belowFloor: balance.belowFloor } };
}
