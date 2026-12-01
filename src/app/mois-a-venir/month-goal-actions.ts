"use server";

import { revalidatePath } from "next/cache";
import { getBootstrapSession } from "@/server/bootstrap/context";
import { parseMonthDecisionSettings, decisionAmount } from "@/domain/phase2/month-decision-contract";
import { isMonthGoalKey, type MonthGoalReading } from "@/domain/phase2/month-goal-tracking";
import { readMonthInputs, saveMonthInputs } from "@/server/phase2/month-inputs";
import { goalReading, goalReadingForTrial } from "@/server/phase2/month-goals";
import { planningDate } from "@/server/phase2/planning-date";
import { forecastExtraAmount } from "@/domain/phase2/forecast-extra";

const monthKey = /^\d{4}-(0[1-9]|1[0-2])$/u;
const parse = (amount: string) => decisionAmount(amount.trim().replace(",", "."));

export async function saveTrackedMonthGoal(month: string, key: string, amount: string | null) {
  if (!monthKey.test(month) || !isMonthGoalKey(key)) return { ok: false as const, message: "Objectif invalide." };
  const { context, session } = await getBootstrapSession();
  const household = context.household;
  const period = context.periods.find(item => item.month === month + "-01");
  if (!household || month < planningDate(household.timezone).slice(0, 7) || period?.isClosed)
    return { ok: false as const, message: "Ce mois est en lecture seule." };
  let value: string | null;
  try { value = amount === null ? null : parse(amount); }
  catch { return { ok: false as const, message: "Saisis un montant positif ou nul, avec deux décimales au maximum." }; }
  const { supabase } = session;
  try {
    // Targets are comparisons. They never alter Plan controls, assumptions, or reservations.
    const stored = await readMonthInputs(supabase, household.householdId, month);
    const settings = parseMonthDecisionSettings(stored.inputs.decision);
    const categoryTargets = { ...settings.categoryTargets };
    if (key !== "end") {
      if (value === null) delete categoryTargets[key];
      else categoryTargets[key] = value;
    }
    const decision = parseMonthDecisionSettings({ ...settings, categoryTargets, goal: key === "end" ? value : settings.goal });
    await saveMonthInputs(supabase, household.householdId, month, session.user.id, { ...stored.inputs, decision },
      { updatedAt: stored.updatedAt });
    revalidatePath("/mois-a-venir", "layout");
    revalidatePath("/cagnottes");
    revalidatePath("/analyse-globale");
    return { ok: true as const };
  } catch (error) {
    return { ok: false as const, message: error instanceof TypeError && error.message === "MONTH_INPUT_STALE"
      ? "Le mois a changé. Réessaie d’enregistrer ton objectif."
      : "Impossible d’enregistrer l’objectif pour le moment." };
  }
}

export async function tryTrackedMonthGoal(row: MonthGoalReading, amount: string) {
  try { return goalReading(row.key, parse(amount), row.projected, row); }
  catch { return null; }
}

export async function previewGoalOuting(leisure: MonthGoalReading, end: MonthGoalReading, amount: string) {
  const cost = forecastExtraAmount(amount);
  if (cost === null) return null;
  try { return { leisure: goalReadingForTrial(leisure, cost), end: goalReadingForTrial(end, cost) }; }
  catch { return null; }
}
