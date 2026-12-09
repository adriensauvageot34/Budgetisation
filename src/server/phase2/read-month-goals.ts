import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getBootstrapSession } from "@/server/bootstrap/context";
import { createCanonicalReadClient } from "@/server/canonical/client";
import { cacheForServerRender } from "@/lib/server-render-cache";
import { parseMonthDecisionSettings, readCategoryTargets } from "@/domain/phase2/month-decision-contract";
import { monthGoalPosts } from "@/domain/phase2/month-goal-tracking";
import { readMonthPredictionEvidence } from "./month-prediction-evidence";
import { projectJulyGoalReadings, projectRealizedGoalPosts } from "./month-goals";
import { planningDate } from "./planning-date";
import { JULY_COMPOSER_MONTH } from "@/domain/phase2/planner/realized-month-entry";
import { readJulyPlanning } from "./planner/read-july-planning";
import { presentJulyBudgetJourney } from "./planner/july-budget";

export async function readMonthGoalSettings(client: SupabaseClient, householdId: string, month: string) {
  const { data, error } = await client.from("phase2_month_inputs").select("payload,updated_at")
    .eq("household_id", householdId).eq("target_month", month + "-01").maybeSingle();
  if (error) throw error;
  return { settings: parseMonthDecisionSettings(data?.payload?.decision), updatedAt: data?.updated_at ?? null };
}

export const readMonthGoalReview = cacheForServerRender(async (month: string) => {
  const { context, session } = await getBootstrapSession();
  const household = context.household;
  if (!household) return {};
  const period = context.periods.find(item => item.month === month + "-01");
  const today = planningDate(household.timezone);
  const partial = !period?.isClosed || period.financeStatus !== "complete";
  const referenceMonth = today.slice(0, 7);
  const client = createCanonicalReadClient();
  const options = { asOfDate: today, timezone: household.timezone };
  const readEvidence = (target: string) => readMonthPredictionEvidence(client, household.householdId, target, true, options).catch(() => undefined);
  const [{ settings }, evidence] = await Promise.all([
    readMonthGoalSettings(session.supabase, household.householdId, month),
    readEvidence(referenceMonth),
  ]);
  const observed = evidence && month >= evidence.history.startMonth && month <= evidence.history.endMonth
    ? evidence.history.economicEntries.filter(row => row.date.startsWith(month))
    : (month === referenceMonth ? evidence : await readEvidence(month))?.currentEconomicEntries;
  const closedMonths = context.periods.filter(item => item.isClosed && item.financeStatus === "complete"
    && item.month < referenceMonth + "-01").map(item => item.month.slice(0, 7)).sort();
  const report = projectRealizedGoalPosts(settings, observed ?? [], partial || !observed, null, true, evidence && {
    month,
    entries: evidence.history.economicEntries,
    closedMonths: closedMonths.filter(key => key >= evidence.history.startMonth && key <= evidence.history.endMonth),
    bankCompleteMonths: evidence.completeMonths ?? [],
  });
  if (month === JULY_COMPOSER_MONTH && settings.goal !== null && period?.financeStatus === "complete") {
    const data = await readJulyPlanning(context, session.supabase).catch(() => undefined);
    if (data) report.end = projectJulyGoalReadings(presentJulyBudgetJourney(data.budget), settings, true, false).end;
  }
  return report;
});

export const readClosingGoal = cacheForServerRender(async (month: string) => {
  const { context, session } = await getBootstrapSession();
  if (!context.household) return null;
  const { settings } = await readMonthGoalSettings(session.supabase, context.household.householdId, month);
  return settings.goal;
});

export async function readTrackedGoalHistory() {
  const { context, session } = await getBootstrapSession();
  if (!context.household) return { rows: [] };
  const today = planningDate(context.household.timezone);
  const currentMonth = today.slice(0, 7);
  const months = context.periods.filter(period => period.isClosed && period.financeStatus === "complete" && period.month < currentMonth + "-01")
    .map(period => period.month.slice(0, 7)).sort().slice(-6);
  if (!months.length) return { currentMonth, rows: [] };
  const { data, error } = await session.supabase.from("phase2_month_inputs").select("target_month,payload")
    .eq("household_id", context.household.householdId).in("target_month", months.map(month => month + "-01"));
  if (error) throw error;
  const targets = (data ?? []).flatMap(row => {
    const settings = parseMonthDecisionSettings(row.payload?.decision);
    return Object.keys(readCategoryTargets(settings)).some(key => Object.hasOwn(monthGoalPosts, key)) ? [{ month: row.target_month.slice(0, 7), settings }] : [];
  }).sort((a, b) => b.month.localeCompare(a.month));
  if (!targets.length) return { currentMonth, rows: [] };
  const evidence = await readMonthPredictionEvidence(createCanonicalReadClient(), context.household.householdId, currentMonth,
    true, { asOfDate: today, timezone: context.household.timezone });
  return { currentMonth, rows: targets.map(({ month, settings }) => ({ month,
    report: projectRealizedGoalPosts({ ...settings, goal: null }, evidence.history.economicEntries.filter(row => row.date.startsWith(month)), false),
  })) };
}
