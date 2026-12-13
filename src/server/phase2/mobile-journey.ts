import "server-only";

import { createHash } from "node:crypto";
import { effectiveSavingsAllocations, savingsGoalProgress, savingsProgressPercent, summarizeSavingsGoals, type SavingsGoal } from "@/domain/phase2/savings-goals";
import { savingsFundingDate } from "@/domain/phase2/savings-schedule";
import { projectForecastSavings } from "./forecast-savings";
import { addCalendarDays } from "./forecast-opportunities";
import type { readSavingsStatements } from "./bank-statements";

type Statement = Awaited<ReturnType<typeof readSavingsStatements>>[number];
type ReservedProject = { marginGoal?: string | null; cents: number };

export function projectMobileJourney(input: { goals: readonly SavingsGoal[]; month: string; today: string;
  free: number | null; partial: boolean; bankThrough: string | null; statements?: readonly Statement[];
  reservedProjects?: readonly ReservedProject[]; scenario?: { additional: number; priority?: string } }) {
  const { month, today } = input;
  const goals = input.goals.filter(row => !row.abandoned);
  const travel = goals.filter(row => row.project === "travel");
  const reservations = new Map<string, number>();
  for (const project of input.reservedProjects ?? []) if (project.marginGoal)
    reservations.set(project.marginGoal, (reservations.get(project.marginGoal) ?? 0) + project.cents);
  const planned = (goal: SavingsGoal) => {
    const reading = projectForecastSavings(goal, month);
    return reading.eligible ? reading.reserved + (reading.recurring?.toReserve ?? 0) + (reservations.get(goal.goalId) ?? 0) : 0;
  };
  const baseline = input.partial || input.free === null ? null : Math.max(0, input.free);
  const available = baseline === null ? null : Math.max(0, baseline - (input.scenario?.additional ?? 0));
  const single = (goal: SavingsGoal) => {
    const progress = savingsGoalProgress(goal);
    const reserved = planned(goal);
    const state = progress.complete ? "purchased" : progress.fundedComplete ? "funded" : reserved > 0 ? "reserved" : "remaining";
    const needed = progress.remaining === null ? null : Math.max(0, progress.remaining - reserved);
    const byMonth = Map.groupBy(effectiveSavingsAllocations(goal).filter(row => row.status === "planned" && !row.accounted && row.month > month), row => row.month);
    let combined = reserved;
    let coverageMonth: string | null = progress.remaining !== null && progress.remaining > 0 && reserved >= progress.remaining ? month : null;
    for (const [future, rows] of [...byMonth].sort(([a], [b]) => a.localeCompare(b))) {
      if (coverageMonth || progress.remaining === null || progress.remaining === 0) break;
      combined += rows.reduce((sum, row) => sum + row.cents, 0);
      if (combined >= progress.remaining) coverageMonth = future;
    }
    const art = goal.travelTopic === "flights" ? "flight" : goal.travelTopic === "bags" ? "bag" :
      /vêtement|habit|manteau|tenue/iu.test(goal.label) ? "clothes" : goal.project === "travel" ? "bag" : "couple";
    return { id: goal.goalId, label: goal.label, art, state, project: goal.project,
      targetRevision: progress.complete ? null : goal.revision,
      deadline: goal.deadline, purchaseDate: goal.plannedPurchaseDate ?? null, target: goal.targetCents, estimated: goal.budgetKind !== "exact",
      acquired: progress.funded, saved: progress.saved, purchased: progress.purchased, reserved, remaining: progress.remaining,
      percent: goal.targetCents ? savingsProgressPercent(Math.max(0, progress.funded), goal.targetCents) : null,
      needed, coverageMonth,
      finishedOn: progress.complete ? (goal.purchaseAmounts ?? []).map(row => row.date).filter(date => date <= today).sort().at(-1) ?? null : null };
  };
  const ordered = travel.filter(row => row.templateKey !== "travel-monthly-contribution").toSorted((a, b) =>
    Number(!!a.purchasedComplete) - Number(!!b.purchasedComplete) || Number(a.targetCents === null) - Number(b.targetCents === null) ||
    (savingsFundingDate(a) ?? "9999").localeCompare(savingsFundingDate(b) ?? "9999") || a.label.localeCompare(b.label, "fr"));
  const milestones = ordered.map(single);
  const projects = goals.filter(row => row.project === "other").map(single);
  const all = [...milestones, ...projects];
  const priority = all.find(row => row.id === input.scenario?.priority && row.needed != null && row.needed > 0) ?? null;
  const queue = priority ? [priority, ...all.filter(row => row.id !== priority.id)] : all;
  const funding = new Map<string, { conditional: number | null; afterScenario: number | null; scenarioLoss: number | null }>();
  let free = available, freeBefore = baseline;
  for (const project of queue) {
    const needed = project.state === "purchased" ? null : project.needed;
    const conditional = free === null || needed === null ? null : Math.min(free, needed);
    const conditionalBefore = freeBefore === null || needed === null ? null : Math.min(freeBefore, needed);
    funding.set(project.id, { conditional, afterScenario: conditional === null || needed === null ? null : needed - conditional,
      scenarioLoss: conditionalBefore === null || conditional === null ? null : conditionalBefore - conditional });
    if (priority && free !== null && conditional !== null) free -= conditional;
    if (priority && freeBefore !== null && conditionalBefore !== null) freeBefore -= conditionalBefore;
  }
  const withFunding = (row: typeof milestones[number]) => ({ ...row, ...funding.get(row.id)! });
  const cap = milestones.find(row => row.state !== "purchased" && row.state !== "funded" && row.remaining !== null)
    ?? milestones.find(row => row.state !== "purchased") ?? milestones[0] ?? null;
  const total = summarizeSavingsGoals(travel);
  const bank = (input.statements ?? []).filter(row => row.asOf <= today && row.startsOn <= row.asOf).map(row => {
    const start = addCalendarDays(row.asOf, -6);
    const weekNet = row.startsOn > start ? null : row.months.reduce((sum, item) => sum + [...(item.netByDate ?? [])]
      .filter(([date]) => date >= start && date <= row.asOf).reduce((amount, [, cents]) => amount + cents, 0), 0);
    return { key: createHash("sha256").update(row.accountId).digest("hex"), label: row.label, balance: row.balance,
      asOf: row.asOf, weekNet, namedTravel: /\bvoyage\b/iu.test(row.label) };
  });
  return { assignedSavings: travel.length ? total.saved : null,
    reserved: travel.length ? travel.reduce((sum, goal) => sum + planned(goal), 0) : null,
    remaining: travel.length && !total.unpriced ? total.remaining : null, hasUnpriced: total.unpriced > 0,
    unpriced: total.unpriced, cap: cap?.id ?? null, milestones: milestones.map(withFunding), projects: projects.map(withFunding),
    scenario: { mode: priority ? "priority" : "alternatives", priority: priority?.id ?? null,
      available, freeAfterProjects: priority ? free : null, additional: input.scenario?.additional ?? 0 },
    bankThrough: input.bankThrough, bank };
}
