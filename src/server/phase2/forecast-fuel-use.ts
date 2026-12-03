import "server-only";
import Big from "big.js";
import { isAssumedOnsiteWorkday } from "@/domain/phase2/workday-assumption";
import { referenceMobilityDays, referenceQuantile } from "./month-reference";
import type { CostRange, MonthPredictionEvidence } from "./remaining-month-forecast";

export type ForecastFuelUse = Readonly<{
  commute: CostRange | null;
  other: CostRange | null;
  sampleDays: number;
  observedDays: number;
  assumedDays: number;
}>;

/** Split a monthly allowance. Fill-ups and GPS usage are never added together. */
export function forecastFuelUse(evidence: MonthPredictionEvidence, days: readonly string[], asOf: string, budget: CostRange): ForecastFuelUse {
  const firstDay = days[0]!;
  const boundary = asOf < firstDay ? asOf.slice(0, 7) + "-01" : firstDay;
  const observed = referenceMobilityDays(evidence.currentMobilityLegs.filter(leg => days.includes(leg.date) && leg.date <= asOf));
  const historical = referenceMobilityDays(evidence.history.mobilityLegs.filter(leg => leg.date < boundary &&
    (evidence.history.closedMonths?.includes(leg.date.slice(0, 7)) ?? true)));
  const samples = [...historical, ...observed].map(day => day.commute);
  const observedDates = new Set(observed.map(day => day.date));
  const schedule = new Map(evidence.explicitWorkSchedule?.filter(entry => entry.person === "Manon")
    .map(entry => [entry.date, entry.onsite]));
  const assumedDays = days.filter(date => !observedDates.has(date) && (schedule.get(date) ?? isAssumedOnsiteWorkday(date))).length;
  const facts = { sampleDays: samples.length, observedDays: observed.length, assumedDays };
  if (!samples.length && assumedDays > 0) return { ...facts, commute: null, other: null };
  const realized = observed.reduce((sum, day) => sum.plus(day.commute), new Big(0));
  const commuteAt = (fraction: number) => realized.plus(assumedDays && samples.length
    ? new Big(referenceQuantile(samples, fraction)).times(assumedDays) : 0).toFixed(2);
  const commute = { low: commuteAt(.25), central: commuteAt(.5), high: commuteAt(.75) };
  const residual = (envelope: string, commuteCost: string) => {
    const value = new Big(envelope).minus(commuteCost);
    return value.gt(0) ? value.toFixed(2) : "0.00";
  };
  return { ...facts, commute, other: {
    low: residual(budget.low, commute.high),
    central: residual(budget.central, commute.central),
    high: residual(budget.high, commute.low),
  } };
}
