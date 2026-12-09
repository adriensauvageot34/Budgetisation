"use server";

import type { MonthGoalReading } from "@/domain/phase2/month-goal-tracking";
import { goalReadingForTrial } from "@/server/phase2/month-goals";
import { forecastExtraAmount } from "@/domain/phase2/forecast-extra";

export async function previewGoalOuting(leisure: MonthGoalReading, end: MonthGoalReading, amount: string) {
  const cost = forecastExtraAmount(amount);
  if (cost === null) return null;
  try { return { leisure: goalReadingForTrial(leisure, cost), end: goalReadingForTrial(end, cost) }; }
  catch { return null; }
}
