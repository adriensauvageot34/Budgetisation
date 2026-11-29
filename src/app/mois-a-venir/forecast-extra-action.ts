"use server";

import { forecastExtraAmount } from "@/domain/phase2/forecast-extra";
import { difference } from "@/server/phase2/forecast-budget-presentation";

export async function previewForecastExtra(margin: string | null, bankEnd: string | null, amount: string) {
  const cost = forecastExtraAmount(amount);
  return { margin: difference(margin, cost), bank: difference(bankEnd, cost) };
}
