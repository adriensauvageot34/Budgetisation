import "server-only";
import Big from "big.js";
import { getBootstrapSession } from "@/server/bootstrap/context";
import { createCanonicalReadClient } from "@/server/canonical/client";
import { readForecastMemory } from "./forecast-memory";
import { readMonthPredictionEvidence } from "./month-prediction-evidence";
import { planningDate } from "./planning-date";
import { matchesForecastCategory } from "./remaining-month-forecast";
import { requiredForecastSources } from "./forecast-opportunities";
import { economicObservations } from "./planned-observation-reconciliation";

export async function readForecastReview(month: string) {
  const { context } = await getBootstrapSession();
  if (!context.household) return null;
  const { householdId, timezone } = context.household;
  const client = createCanonicalReadClient();
  const today = planningDate(timezone);
  const memory = await readForecastMemory(client, householdId, month);
  const baseline = memory.find(row => row.target_month.startsWith(month + "-") && row.as_of_date <= month + "-31"
    && row.computed_at.slice(0, 7) <= month);
  if (!baseline) return null;
  const evidence = await readMonthPredictionEvidence(client, householdId, month, true, { asOfDate: today, timezone });
  const observed = economicObservations(evidence.currentEconomicEntries.filter(row => row.date.startsWith(month + "-")));
  const rows = baseline.payload.categories.filter(category => category.key !== "manon-work-mobility"
    && /^-?\d+(?:\.\d+)?$/u.test(category.projected.central)
    && requiredForecastSources(category.key).every(source => evidence.completeMonthsBySource?.[source]?.includes(month)))
    .map(category => {
      const operations = observed.filter(row => matchesForecastCategory(category.key, row));
      const value = operations.reduce((sum, row) => sum.plus(row.amount), new Big(0));
      const largest = operations.toSorted((a, b) => Number(b.amount) - Number(a.amount))[0];
      return { key: category.key, label: category.label, planned: category.projected.central, actual: value.toFixed(2),
        gap: value.minus(category.projected.central).toFixed(2),
        largest: largest ? { label: largest.merchant || largest.subcategory, amount: largest.amount, date: largest.date } : null };
    }).toSorted((a, b) => Math.abs(Number(b.gap)) - Math.abs(Number(a.gap)));
  return { date: baseline.as_of_date, rows, partial: rows.length < baseline.payload.categories.length };
}
