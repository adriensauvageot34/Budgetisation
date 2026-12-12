import "server-only";

import Big from "big.js";
import type { MonthForecastSnapshot } from "./month-forecast-snapshot";
import { DEFAULT_SAFETY_RESERVE, salarySources, type ForecastRange } from "./month-forecast";
import type { StatisticalComponent } from "./month-reference";
import type { PlannedExpenseScenarioEntry, PlannedBaselineKey } from "./planned-expenses";
import { plannedLineGross, costItemCashTreatment } from "@/domain/phase2/planned-money";
import { forecastRemainingMonth, type CostRange, type RemainingMonthPrediction } from "./remaining-month-forecast";
import { parseMonthDecisionSettings, assertMonthDecisionReferences, type MonthDecisionSettings } from "@/domain/phase2/month-decision-contract";
import { calibrateForecast } from "./forecast-memory";
import { reconcilePlannedObservations, reconcileFixedOccurrences, coherentPlannedObservation, economicObservations, type FixedOccurrence } from "./planned-observation-reconciliation";
import { matchesForecastCategory } from "./remaining-month-forecast";
import { makeAsOfContext } from "./forecast-opportunities";
import type { ForecastCashPath } from "@/domain/phase2/forecast-trial";
import { projectBankCashAsOf, resolveRealBankBalance, resolveIncomeOccurrences, type BankCashProjection } from "./bank-cash-projection";

import { parseSavingsMetadata, type DeclaredSavingsInput, type SavingsAllocation } from "@/domain/phase2/savings-allocations";
import { savingsGoalRef } from "@/domain/phase2/savings-goals";

import { parseMonthlyBenefitWallets, validateWalletMonth, benefitResourceKey, type MonthlyBenefitWalletInputs } from "@/domain/phase2/benefit-wallets";

import { projectMonthlyBenefitWallets, type BenefitWalletProjections } from "./benefit-wallet-funding";

export type MonthInputs = Readonly<{
  decision?: MonthDecisionSettings;
  safetyReserve: string;
  openingBalance: { amount: string; asOfDate: string } | null;
  benefit: { currentBalance: { amount: string; asOfDate: string } | null; expectedLoading: { amount: string; expectedDate: string | null } | null };
  benefitWallets?: MonthlyBenefitWalletInputs;
  plannedEvents: readonly { id: string; label: string; plannedCost: string; baselineDisplaced: string; parentEnvelope: string | null; plannedDate: string }[];
  confirmedObligations: readonly { componentKey: string; amount: string; dueDate: string }[];
  excludedFixedObligations: readonly string[];
  declinedConditionalObligations: readonly string[];
  declaredResources: Readonly<Partial<Record<"benefit:swile" | "benefit:edenred", string>>>;
  resourceOverrides: Readonly<Record<string, string>>;
  fixedAmountOverrides: Readonly<Record<string, { amount: string; dueDate: string | null; reason: "MONTH_EXCEPTION" }>>;
  declaredOutflows: readonly DeclaredSavingsInput[];
}>;
const record = (value: unknown): Record<string, unknown> => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new TypeError("MONTH_INPUT_OBJECT_INVALID");
  return value as Record<string, unknown>;
};
const parseMoney = (value: unknown): string => {
  if (typeof value !== "string" || !/^(?:0|[1-9]\d{0,8})(?:\.\d{1,2})?$/u.test(value)) throw new TypeError("MONTH_INPUT_MONEY_INVALID");
  return value;
};
const parseSignedMoney = (value: unknown): string => {
  if (typeof value !== "string" || !/^-?(?:0|[1-9]\d{0,8})(?:\.\d{1,2})?$/u.test(value)) throw new TypeError("MONTH_INPUT_BALANCE_INVALID");
  return value;
};
const parseDate = (value: unknown): string => {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/u.test(value)
    || Number.isNaN(Date.parse(`${value}T12:00:00Z`))) throw new TypeError("MONTH_INPUT_DATE_INVALID");
  return value;
};
const parseDated = (value: unknown, dateKey: "asOfDate" | "expectedDate", signed = false) => value === null ? null :
  { amount: signed ? parseSignedMoney(record(value).amount) : parseMoney(record(value).amount),
    [dateKey]: parseDate(record(value)[dateKey]) } as { amount: string; asOfDate: string } & { expectedDate: string };
const parseParent = (value: unknown): string | null => {
  if (value === null) return null;
  if (typeof value !== "string" || value.length === 0) throw new TypeError("MONTH_INPUT_EVENT_PARENT_INVALID");
  return value;
};
export const monthInputsSchema = { parse(value: unknown): MonthInputs {
  const input = record(value);
  const benefit = input.benefitWallets !== undefined || input.benefit === undefined ? { currentBalance: null, expectedLoading: null } : record(input.benefit);
  const legacyPlannedEvents = input.plannedEvents ?? [];
  if (!Array.isArray(legacyPlannedEvents) || legacyPlannedEvents.length > 30
    || !Array.isArray(input.confirmedObligations) || input.confirmedObligations.length > 10) throw new TypeError("MONTH_INPUT_LIST_INVALID");
  const parseKeys = (value: unknown): string[] => {
    if (value === undefined) return []; // Existing monthly JSON remains readable.
    if (!Array.isArray(value) || value.length > 50 || value.some((key) => typeof key !== "string" || !key.startsWith("obligation:"))
      || new Set(value).size !== value.length) throw new TypeError("MONTH_INPUT_DECISION_INVALID");
    return value as string[];
  };
  const parseAmounts = (value: unknown, allowed: (key: string) => boolean): Record<string, string> => {
    if (value === undefined) return {};
    const entries = Object.entries(record(value));
    if (entries.length > 30 || entries.some(([key]) => !allowed(key))) throw new TypeError("MONTH_INPUT_RESOURCE_KEY_INVALID");
    return Object.fromEntries(entries.map(([key, amount]) => [key, parseMoney(amount)]));
  };
  const fixedAmountOverrides = input.fixedAmountOverrides === undefined ? {} : Object.fromEntries(
    Object.entries(record(input.fixedAmountOverrides)).map(([key, raw]) => {
      if (!key.startsWith("obligation:")) throw new TypeError("MONTH_INPUT_FIXED_OVERRIDE_KEY_INVALID");
      const item = record(raw);
      if (item.reason !== "MONTH_EXCEPTION") throw new TypeError("MONTH_INPUT_FIXED_OVERRIDE_REASON_INVALID");
      return [key, { amount: parseMoney(item.amount), dueDate: item.dueDate === null ? null : parseDate(item.dueDate),
        reason: "MONTH_EXCEPTION" as const }];
    }));
  if (Object.keys(fixedAmountOverrides).length > 30) throw new TypeError("MONTH_INPUT_FIXED_OVERRIDE_LIMIT");
  const rawOutflows = input.declaredOutflows ?? [];
  if (!Array.isArray(rawOutflows) || rawOutflows.filter(item => {
    const ref = record(item).annualGoalRef;
    return typeof ref !== "string" || !ref.startsWith(savingsGoalRef);
  }).length > 20) throw new TypeError("MONTH_INPUT_DECLARED_OUTFLOWS_INVALID");
  const declaredResources = parseAmounts(input.declaredResources, key => key === "benefit:swile" || key === "benefit:edenred");
  const benefitWallets = parseMonthlyBenefitWallets(input.benefitWallets, {
    currentBalance: parseDated(benefit.currentBalance, "asOfDate"),
    expectedLoading: benefit.expectedLoading === null ? null : { amount: parseMoney(record(benefit.expectedLoading).amount),
      expectedDate: record(benefit.expectedLoading).expectedDate === null ? null : parseDate(record(benefit.expectedLoading).expectedDate) },
  }, declaredResources);
  for (const wallet of Object.values(benefitWallets)) {
    const key = benefitResourceKey(wallet.provider);
    if (wallet.expectedLoading) declaredResources[key] = wallet.expectedLoading.amount;
    else delete declaredResources[key];
  }
  const latestSwile = benefitWallets.SWILE.balanceObservations.at(-1);
  return {
    benefitWallets,
    decision: parseMonthDecisionSettings(input.decision),
    safetyReserve: parseMoney(input.safetyReserve), openingBalance: parseDated(input.openingBalance, "asOfDate", true),
    benefit: { currentBalance: latestSwile ? { amount: latestSwile.amount, asOfDate: latestSwile.asOfDate } : null,
      expectedLoading: benefitWallets.SWILE.expectedLoading },
    plannedEvents: legacyPlannedEvents.map((raw: unknown) => {
      const item = record(raw);
      if (typeof item.id !== "string" || !/^[0-9a-f-]{36}$/iu.test(item.id)
        || typeof item.label !== "string" || item.label.trim().length < 1 || item.label.length > 120) throw new TypeError("MONTH_INPUT_EVENT_INVALID");
      return { id: item.id, label: item.label.trim(), plannedCost: parseMoney(item.plannedCost),
        baselineDisplaced: parseMoney(item.baselineDisplaced),
        parentEnvelope: parseParent(item.parentEnvelope),
        plannedDate: parseDate(item.plannedDate) };
    }),
    confirmedObligations: input.confirmedObligations.map((raw: unknown) => {
      const item = record(raw);
      if (typeof item.componentKey !== "string" || !item.componentKey.startsWith("obligation:")) throw new TypeError("MONTH_INPUT_OBLIGATION_INVALID");
      return { componentKey: item.componentKey, amount: parseMoney(item.amount), dueDate: parseDate(item.dueDate) };
    }),
    excludedFixedObligations: parseKeys(input.excludedFixedObligations),
    declinedConditionalObligations: parseKeys(input.declinedConditionalObligations),
    declaredResources,
    resourceOverrides: parseAmounts(input.resourceOverrides, (key) => key.startsWith("income:")
      || key === "benefit:swile" || key === "benefit:edenred"),
    fixedAmountOverrides,
    declaredOutflows: rawOutflows.map((raw: unknown) => {
      const item = record(raw);
      if (typeof item.id !== "string" || !/^[0-9a-f-]{36}$/iu.test(item.id)
        || typeof item.label !== "string" || item.label.trim().length < 1 || item.label.length > 120
        || item.kind !== "SAVINGS") throw new TypeError("MONTH_INPUT_DECLARED_OUTFLOW_INVALID");
      return { id: item.id, label: item.label.trim(), amount: parseMoney(item.amount),
        dueDate: item.dueDate === null ? null : parseDate(item.dueDate), kind: "SAVINGS" as const, ...parseSavingsMetadata(item),
        ...(item.availableForLinkedPurchases === true ? { availableForLinkedPurchases: true as const } : {}) };
    }),
  };
}};
export const defaultMonthInputs = (): MonthInputs => ({
  decision: parseMonthDecisionSettings(undefined),
  safetyReserve: DEFAULT_SAFETY_RESERVE, openingBalance: null,
  benefit: { currentBalance: null, expectedLoading: null },
  plannedEvents: [], confirmedObligations: [], excludedFixedObligations: [], declinedConditionalObligations: [],
  declaredResources: {}, resourceOverrides: {}, fixedAmountOverrides: {}, declaredOutflows: [],
});

export type WhatIfPurchase = Readonly<{ amount: string; parentEnvelope: string | null; amountAlreadyCoveredByParentEnvelope: string }>;
export const REPLACEABLE_ENVELOPES = ["food", "health", "personal-care", "tobacco-vape", "work-coffee", "animal-care"] as const;
export const whatIfPurchaseSchema = { parse(value: WhatIfPurchase): WhatIfPurchase {
  if (value.parentEnvelope !== null && (!value.parentEnvelope || typeof value.parentEnvelope !== "string")) throw new TypeError("WHAT_IF_PARENT_INVALID");
  return { amount: parseMoney(value.amount), parentEnvelope: value.parentEnvelope,
    amountAlreadyCoveredByParentEnvelope: parseMoney(value.amountAlreadyCoveredByParentEnvelope) };
}};
const euros = (value: Big) => value.round(2).toFixed(2);
const subtract = (value: string | null, delta: Big): string | null => value === null ? null : euros(new Big(value).minus(delta));
const add = (value: string | null, delta: Big): string | null => value === null ? null : euros(new Big(value).plus(delta));

type PlanResource = Readonly<{ key: string; label: string; amount: string; sourceAmount: string | null;
  provenance: "SNAPSHOT" | "USER_DECLARED" | "MONTH_OVERRIDE"; pocket: "BANK_CASH" | "MEAL_BENEFIT" }>;
export type MonthResourceReference = Omit<PlanResource, "amount"> & { amount: string | null };
type PlanOutflow = Readonly<{ key: string; label: string; amount: string; group: string;
  state?: FixedOccurrence["state"]; observedAmount?: string | null;
  date: string | null; dateCertainty: "DECLARED" | "HISTORICAL_ESTIMATE" | "UNKNOWN";
  provenance: "SNAPSHOT" | "USER_DECLARED" | "MONTH_OVERRIDE"; kind: "FIXED" | "INSTALLMENT" }>;
export type MonthEconomicPlan = Readonly<{ resources: readonly PlanResource[]; salaryCash: string; mealBenefits: string;
  savingsPurchaseCoverage?: Readonly<Record<string, string>>;
  bankCash: BankCashProjection;
  datedCash?: ForecastCashPath;
  benefitWallets: BenefitWalletProjections;
  observationCandidates: Readonly<Record<string, readonly { kind: "OPERATION" | "PURCHASE_EVENT"; id: string; date: string; amount: string; label: string }[]>>;
  narrative: MonthNarrativeProjection;
  economicResources: string; certainOutflows: { items: readonly PlanOutflow[];
    groups: readonly { label: string; total: string; items: readonly PlanOutflow[] }[];
    total: string; excludedKeys: readonly string[] };
  savingsAllocations: { items: readonly SavingsAllocation[]; total: string; protectedTotal: string; adjustableTotal: string };
  afterCertainOutflows: string; afterSavingsAllocations: string; necessaryVariables: { items: readonly StatisticalComponent[]; total: ForecastRange };
  flexibleVariables: { items: readonly StatisticalComponent[]; total: ForecastRange };
  scenarios: { lowConsumption: string; central: string; highConsumption: string };
  plannedExpenses: { grossCost: string; plannedGross: string; declaredRealizedGross: string;
    netImpact: ForecastRange; absorbedByBaseline: ForecastRange };
  monthlyLayers: { afterCertainOutflows: string; afterSavingsAllocations: string; declaredRealized: string; stillPlanned: string;
    remainingDailyLife: string; projectedRemainder: string };
  plannedFunding: { bankAllocated: string; bankReserved: string; bankUsedDeclared: string; fundingToComplete: string;
    swile: { resource: string; reserved: string; usedDeclared: string; availableAfter: string | null; shortfall: string; fundingToComplete: string };
    edenred: { resource: string; reserved: string; usedDeclared: string; availableAfter: string | null; shortfall: string; fundingToComplete: string } };
  automaticEventProvision: "0.00"; declaredEventImpact: string }>;

export type MonthNarrativeProjection = Readonly<{ prediction: RemainingMonthPrediction | null;
  remainderAfterProjects: string; essentialCost: CostRange; optionalCost: CostRange;
  remainderAfterEssential: { lowConsumption: string; central: string; highConsumption: string };
  final: { lowConsumption: string; central: string; highConsumption: string }; coverage: "REMAINING_MONTH" | "PUBLISHED_REFERENCE_SHIM" }>;

const outflowGroup = (label: string): string => /Nexity|EDF|eau|loyer|veolia/iu.test(label) ? "Maison"
  : /SFR/iu.test(label) ? "Télécom" : /Pacifica/iu.test(label) ? "Assurances"
    : /Crédit Agricole/iu.test(label) ? "Banque" : "Abonnements";

function scheduledFixedOutflows(forecast: MonthForecastSnapshot, inputs: MonthInputs): PlanOutflow[] {
  const items: PlanOutflow[] = [];
  const month = forecast.meta.targetMonth;
  const lastDay = new Date(`${month}-01T12:00:00Z`);
  lastDay.setUTCMonth(lastDay.getUTCMonth() + 1, 0);
  for (const component of forecast.components) {
    if (component.nature !== "CONTRACTUAL_EXPECTED" || component.additiveGroup !== "obligations" || component.central === null
      || inputs.excludedFixedObligations.includes(component.key)) continue;
    const override = inputs.fixedAmountOverrides[component.key];
    if (override?.dueDate && !override.dueDate.startsWith(forecast.meta.targetMonth))
      throw new TypeError("FIXED_OVERRIDE_MONTH_INVALID");
    const estimated = forecast.referencePlan?.estimatedDays[component.key];
    const estimatedDate = estimated?.day ? `${month}-${String(Math.min(estimated.day, lastDay.getUTCDate())).padStart(2, "0")}` : null;
    items.push({ key: component.key, label: component.label, amount: override?.amount ?? component.central,
      group: outflowGroup(component.label), date: override?.dueDate ?? estimatedDate,
      dateCertainty: override?.dueDate ? "DECLARED" : estimatedDate ? "HISTORICAL_ESTIMATE" : "UNKNOWN",
      provenance: override ? "MONTH_OVERRIDE" : "SNAPSHOT", kind: "FIXED" });
  }
  for (const obligation of inputs.confirmedObligations) {
    const component = forecast.components.find((part) => part.key === obligation.componentKey);
    items.push({ key: obligation.componentKey, label: component?.label ?? "Échéance confirmée", amount: obligation.amount,
      group: "Permis", date: obligation.dueDate, dateCertainty: "DECLARED", provenance: "USER_DECLARED", kind: "INSTALLMENT" });
  }
  return items;
}

function validateFixedDecisions(forecast: MonthForecastSnapshot, inputs: MonthInputs) {
  for (const obligation of inputs.confirmedObligations) {
    const component = forecast.components.find(part => part.key === obligation.componentKey);
    if (!component || component.knowledgeState !== "CONDITIONAL_UNKNOWN"
      || !/Ornikar|Alma/iu.test(component.label) || !obligation.dueDate.startsWith(forecast.meta.targetMonth))
      throw new TypeError("CONFIRMED_OBLIGATION_TARGET_INVALID");
  }
  if (new Set(inputs.confirmedObligations.map(part => part.componentKey)).size !== inputs.confirmedObligations.length)
    throw new TypeError("CONFIRMED_OBLIGATION_DUPLICATE");
  for (const [key, override] of Object.entries(inputs.fixedAmountOverrides)) {
    if (!forecast.components.some(part => part.key === key && part.nature === "CONTRACTUAL_EXPECTED"
      && part.additiveGroup === "obligations" && part.central !== null)
      || (override.dueDate !== null && !override.dueDate.startsWith(forecast.meta.targetMonth)))
      throw new TypeError("FIXED_OVERRIDE_TARGET_INVALID");
  }
  return inputs.excludedFixedObligations.reduce((total, key) => {
    const component = forecast.components.find(part => part.key === key);
    if (!component) return total; // An obsolete monthly decision must not break a newer publication.
    if (component.nature !== "CONTRACTUAL_EXPECTED" || component.additiveGroup !== "obligations"
      || component.central === null || component.low !== component.central || component.high !== component.central)
      throw new TypeError("FIXED_EXCLUSION_TARGET_INVALID");
    return total.plus(component.central);
  }, new Big(0));
}

/** A pre-month calendar cannot match a debit from the target month. */
export function projectFixedForecastSchedule(forecast: MonthForecastSnapshot, inputs: MonthInputs, asOfDate: string): PlanOutflow[] {
  parseDate(asOfDate);
  if (asOfDate >= `${forecast.meta.targetMonth}-01`) throw new TypeError("FIXED_SCHEDULE_REQUIRES_FUTURE_MONTH");
  validateFixedDecisions(forecast, inputs);
  return fixedOutflowsWithObservations(forecast, inputs, asOfDate, []).items;
}

function fixedOutflowsWithObservations(forecast: MonthForecastSnapshot, inputs: MonthInputs, asOfDate: string,
  bank: Parameters<typeof reconcileFixedOccurrences>[1], bankSafeThrough: string | null = null) {
  const scheduled = scheduledFixedOutflows(forecast, inputs);
  const fixedOccurrences = reconcileFixedOccurrences(scheduled, bank, forecast.meta.targetMonth, asOfDate, bankSafeThrough);
  const items = scheduled.map((item, index) => {
    const occurrence = fixedOccurrences[index]!;
    return { ...item, amount: occurrence.amount, state: occurrence.state, observedAmount: occurrence.observedAmount };
  });
  return { items, fixedOccurrences };
}

/** Shared inputs for the monthly dashboard and the complete economic projection. */
function deriveMonthPlanningReference(forecast: MonthForecastSnapshot, inputs: MonthInputs, asOf: ReturnType<typeof makeAsOfContext>, asOfDate: string) {
  const resources: MonthResourceReference[] = salarySources.map(([source, label]) => {
    const key = "income:" + source;
    const component = forecast.income.components.find(part => part.key === key);
    const sourceAmount = (asOf.temporalMode === "FUTURE_MONTH" ? component?.mean ?? component?.central : component?.central) ?? null;
    const override = sourceAmount === null ? undefined : inputs.resourceOverrides[key];
    return { key, label, sourceAmount, amount: override ?? sourceAmount,
      provenance: override === undefined ? "SNAPSHOT" : "MONTH_OVERRIDE", pocket: "BANK_CASH" };
  });
  for (const [key, label] of [["benefit:swile", "Swile"], ["benefit:edenred", "Edenred"]] as const) {
    const sourceAmount = inputs.declaredResources[key] ?? null;
    const override = sourceAmount === null ? undefined : inputs.resourceOverrides[key];
    resources.push({ key, label, sourceAmount, amount: override ?? sourceAmount,
      provenance: override === undefined ? "USER_DECLARED" : "MONTH_OVERRIDE", pocket: "MEAL_BENEFIT" });
  }
  const evidence = forecast.predictionEvidence;
  const resourceRange = Object.fromEntries((["low", "central", "high"] as const).map(bound => {
    const amounts = resources.filter(row => row.pocket === "BANK_CASH" || row.amount !== null).map(row => {
      if (row.pocket === "MEAL_BENEFIT" || row.provenance === "MONTH_OVERRIDE" || bound === "central" || row.amount === null) return row.amount;
      const amount = forecast.income.components.find(part => part.key === row.key)?.[bound] ?? row.amount;
      return bound === "low" && new Big(amount).gt(row.amount) || bound === "high" && new Big(amount).lt(row.amount) ? row.amount : amount;
    });
    return [bound, amounts.some(value => value === null) ? null : euros(amounts.reduce((sum, value) => sum.plus(value!), new Big(0)))];
  })) as ForecastRange;
  const { items, fixedOccurrences } = fixedOutflowsWithObservations(forecast, inputs, asOfDate, evidence?.bankObservations ?? [],
    asOf.coverageBySource.BANK.coverageStatus === "FULL" ? asOf.coverageBySource.BANK.safeThrough : null);
  const certainOutflows = items.reduce((sum, item) => sum.plus(item.amount), new Big(0));
  const groups = [...new Set(items.map((item) => item.group))].map((label) => {
    const groupItems = items.filter((item) => item.group === label);
    return { label, total: euros(groupItems.reduce((sum, item) => sum.plus(item.amount), new Big(0))), items: groupItems };
  });
  return { resources, resourceRange, fixedOccurrences, certainOutflows: { items, groups, total: euros(certainOutflows), excludedKeys: inputs.excludedFixedObligations },
    balance: resolveRealBankBalance({ observation: inputs.openingBalance ?? evidence?.manualBankBalanceObservation ?? null, today: asOfDate,
      bank: evidence?.bankObservations ?? [], intervals: evidence?.bankCoverageIntervals }) };
}

function deriveEconomicPlan(forecast: MonthForecastSnapshot, inputs: MonthInputs,
  plannedExpenses: readonly PlannedExpenseScenarioEntry[], asOfDate: string,
  asOf: ReturnType<typeof makeAsOfContext>, planning: ReturnType<typeof deriveMonthPlanningReference>,
  reconciliation: ReturnType<typeof reconcilePlannedObservations>): MonthEconomicPlan | null {
  const reference = forecast.referencePlan;
  if (!reference) return null; // Older snapshots remain readable until their normal republication.
  if (reference.targetMonth !== forecast.meta.targetMonth)
    throw new TypeError("PLANNED_EXPENSE_BASELINE_MONTH_INVALID");
  const evidence = forecast.predictionEvidence;
  const activeExpenses = reconciliation.unmatchedExpenses;
  const resources = planning.resources.filter((row): row is PlanResource => row.amount !== null);
  if (planning.resources.some(row => row.pocket === "BANK_CASH" && row.amount === null)) return null;
  if (Object.keys(inputs.resourceOverrides).some(key => !resources.some(resource => resource.key === key)))
    throw new TypeError("RESOURCE_OVERRIDE_TARGET_INVALID");
  const salaryCash = resources.filter((item) => item.pocket === "BANK_CASH")
    .reduce((sum, item) => sum.plus(item.amount), new Big(0));
  const mealBenefits = resources.filter((item) => item.pocket === "MEAL_BENEFIT")
    .reduce((sum, item) => sum.plus(item.amount), new Big(0));
  const reservations = new Map<string, Big>();
  for (const item of inputs.declaredOutflows) {
    if (item.source === "ANNUAL_PLAN" && item.annualGoalRef && item.availableForLinkedPurchases)
      reservations.set(item.annualGoalRef, (reservations.get(item.annualGoalRef) ?? new Big(0)).plus(item.amount));
  }
  const linkedPurchaseAmounts = new Map<string, Big>();
  const savingsPurchaseCoverage: Record<string, string> = {};
  for (const card of activeExpenses) {
    const funding = card.context?.savingsFunding;
    if (!funding?.useReservation) continue;
    const ref = savingsGoalRef + funding.goalId;
    const cost = card.costItems.reduce((sum, item) => costItemCashTreatment(item) === "ECONOMIC_ONLY" ? sum
      : (item.fundingAllocations ?? [{ source: "BANK", amount: plannedLineGross(item) }])
        .reduce((n, part) => part.source === "BANK" ? n.plus(part.amount) : n, sum), new Big(0));
    const left = reservations.get(ref) ?? new Big(0);
    const covered = left.lt(cost) ? left : cost;
    savingsPurchaseCoverage[card.id] = euros(covered);
    reservations.set(ref, left.minus(covered));
    linkedPurchaseAmounts.set(ref, (linkedPurchaseAmounts.get(ref) ?? new Big(0)).plus(covered));
  }
  const savingsItems: SavingsAllocation[] = inputs.declaredOutflows.map(({ kind: _kind, availableForLinkedPurchases, ...item }) => {
    const metadata = parseSavingsMetadata(item);
    const linked = metadata.annualGoalRef && linkedPurchaseAmounts.get(metadata.annualGoalRef);
    if (!linked || linked.lte(0) || !availableForLinkedPurchases || metadata.source !== "ANNUAL_PLAN") return { ...item, ...metadata };
    const amount = new Big(item.amount);
    const covered = amount.lt(linked) ? amount : linked;
    linkedPurchaseAmounts.set(metadata.annualGoalRef!, linked.minus(covered));
    return { ...item, ...metadata, amount: euros(amount.minus(covered)) };
  });
  const savingsTotal = savingsItems.reduce((sum, item) => sum.plus(item.amount), new Big(0));
  const protectedTotal = savingsItems.filter(item => item.adjustability === "PROTECTED")
    .reduce((sum, item) => sum.plus(item.amount), new Big(0));
  const savingsAllocations = { items: savingsItems, total: euros(savingsTotal), protectedTotal: euros(protectedTotal),
    adjustableTotal: euros(savingsTotal.minus(protectedTotal)) };
  const baselines = new Map<PlannedBaselineKey, Big>();
  let extra = new Big(0);
  let plannedGross = new Big(0);
  let declaredRealizedGross = new Big(0);
  const funding = { BANK: new Big(0), SWILE: new Big(0), EDENRED: new Big(0) };
  const usedDeclared = { BANK: new Big(0), SWILE: new Big(0), EDENRED: new Big(0) };
  for (const expense of activeExpenses) {
    for (const item of expense.costItems) {
      const amount = new Big(plannedLineGross(item));
      if (item.baselineKey === null) extra = extra.plus(amount);
      else baselines.set(item.baselineKey, (baselines.get(item.baselineKey) ?? new Big(0)).plus(amount));
      if (expense.status === "PLANNED") plannedGross = plannedGross.plus(amount);
      else declaredRealizedGross = declaredRealizedGross.plus(amount);
      // Fuel usage is an economic estimate, not a payable line reserved against a funding source.
      if (costItemCashTreatment(item) !== "ECONOMIC_ONLY")
        for (const allocation of item.fundingAllocations ?? [{ source: "BANK" as const, amount: amount.toFixed(2) }]) {
          funding[allocation.source] = funding[allocation.source].plus(allocation.amount);
          if (expense.status === "DECLARED_REALIZED")
            usedDeclared[allocation.source] = usedDeclared[allocation.source].plus(allocation.amount);
        }
    }
  }
  const gross = plannedGross.plus(declaredRealizedGross);
  const baselinePart = (key: PlannedBaselineKey) => [...reference.necessary, ...reference.flexible]
    .find((part) => part.key === key);
  const plannedImpact = (scenario: "low" | "central" | "high") => {
    let impact = extra;
    for (const [key, amount] of baselines) {
      const available = baselinePart(key)?.[scenario];
      if (available === null || available === undefined) throw new TypeError(`PLANNED_EXPENSE_BASELINE_MISSING:${key}`);
      const excess = amount.minus(available);
      if (excess.gt(0)) impact = impact.plus(excess);
    }
    return impact;
  };
  const predictionBase = forecast.predictionEvidence ? forecastRemainingMonth(reference, forecast.predictionEvidence, asOfDate, plannedExpenses,
    inputs.decision?.assumptions, forecast.calibration ?? calibrateForecast(forecast.forecastMemory ?? [], forecast.predictionEvidence, asOfDate)) : null;
  const walletFunding = projectMonthlyBenefitWallets({ wallets: inputs.benefitWallets!, resourceOverrides: inputs.resourceOverrides,
    evidence: evidence?.benefitWalletEvidence, context: asOf, personNamesById: evidence?.personNamesById ?? {}, expenses: activeExpenses,
    observedEntries: evidence?.currentEconomicEntries,
    categories: [...(predictionBase?.essential ?? []), ...(predictionBase?.optional ?? [])] });
  const benefitWallets = walletFunding.wallets;
  const prediction = predictionBase ? { ...predictionBase,
    essential: walletFunding.categories.filter(category => predictionBase.essential.some(old => old.key === category.key)),
    optional: walletFunding.categories.filter(category => predictionBase.optional.some(old => old.key === category.key)) } : null;
  for (const key of baselines.keys()) if (baselinePart(key)?.central == null)
    throw new TypeError(`PLANNED_EXPENSE_BASELINE_MISSING:${key}`);
  // Differential compatibility shim for published snapshots without request-local
  // evidence (not a second UI engine). Production reads attach canonical evidence.
  const lowImpact = new Big(prediction?.joint.low.impact ?? prediction?.projectImpact.low ?? plannedImpact("low"));
  const centralImpact = new Big(prediction?.projectImpact.central ?? plannedImpact("central"));
  const highImpact = new Big(prediction?.joint.high.impact ?? prediction?.projectImpact.high ?? plannedImpact("high"));
  const economicResources = salaryCash.plus(mealBenefits);
  const fundingPocket = (provider: "SWILE" | "EDENRED", total: Big, used: Big) => {
    const resource = resources.find(part => part.key === benefitResourceKey(provider))?.amount ?? "0.00";
    const wallet = benefitWallets[provider];
    return { resource, reserved: euros(total.minus(used)), usedDeclared: euros(used), availableAfter: wallet.availableCapacity,
      shortfall: wallet.shortfall, fundingToComplete: wallet.fundingToComplete };
  };
  const swile = fundingPocket("SWILE", funding.SWILE, usedDeclared.SWILE);
  const edenred = fundingPocket("EDENRED", funding.EDENRED, usedDeclared.EDENRED);
  const afterCertain = economicResources.minus(planning.certainOutflows.total);
  const afterSavings = afterCertain.minus(savingsTotal);
  const necessary = prediction ? {low:prediction.joint.low.essential,central:prediction.essentialProvision.central,high:prediction.joint.high.essential} : reference.necessaryTotal;
  const flexible = prediction ? {low:prediction.joint.low.optional,central:prediction.optionalProvision.central,high:prediction.joint.high.optional} : reference.flexibleTotal;
  const lowConsumption = afterSavings.minus(necessary.low!).minus(flexible.low!).minus(lowImpact);
  const central = afterSavings.minus(necessary.central!).minus(flexible.central!).minus(centralImpact);
  const highConsumption = afterSavings.minus(necessary.high!).minus(flexible.high!).minus(highImpact);
  const final = { lowConsumption: euros(lowConsumption), central: euros(central), highConsumption: euros(highConsumption) };
  const essentialCost = prediction?.essentialRemaining ?? necessary as CostRange, optionalCost = prediction?.optionalRemaining ?? flexible as CostRange;
  const afterProjects = prediction ? afterSavings.minus(prediction.importedEssential).minus(prediction.importedOptional)
    .minus(gross).plus(prediction.fuelUsageIncluded ?? 0) : afterSavings.minus(centralImpact);
  const narrative: MonthNarrativeProjection = { prediction, remainderAfterProjects: euros(afterProjects), essentialCost, optionalCost,
    remainderAfterEssential: { lowConsumption: euros(afterProjects.minus(essentialCost.low)),
      central: euros(afterProjects.minus(essentialCost.central)), highConsumption: euros(afterProjects.minus(essentialCost.high)) },
    final, coverage: prediction ? "REMAINING_MONTH" : "PUBLISHED_REFERENCE_SHIM" };
  let datedCash: ForecastCashPath | undefined;
  const bankCash = projectBankCashAsOf({ context: asOf, savingsBudgetReservation: euros(savingsTotal),
    balance: planning.balance,
    income: resolveIncomeOccurrences(resources, evidence?.bankObservations ?? [], asOf), fixed: planning.fixedOccurrences,
    expenses: reconciliation.unmatchedExpenses, matchedExpenseIds: reconciliation.matches.map(m => m.plannedExpenseId),
    reconciliation: reconciliation.matches, observedPurchases: evidence?.currentEconomicEntries,
    essential: prediction?.essential ?? [], optional: prediction?.optional ?? [], forecastAvailable: prediction !== null }, path => { datedCash = path; });
  const observations = economicObservations(evidence?.currentEconomicEntries.filter(r => r.date <= asOfDate) ?? []);
  const observationCandidates = Object.fromEntries(plannedExpenses.map(expense => [expense.id, observations.filter(row => coherentPlannedObservation(expense, row, matchesForecastCategory, evidence?.personNamesById ?? {}))
    .map(row => ({ kind: row.purchaseEventId ? "PURCHASE_EVENT" as const : "OPERATION" as const, id: row.purchaseEventId ?? row.operationId,
      date: row.date, amount: row.amount, label: row.merchant ?? row.subcategory }))]));
  return { observationCandidates, bankCash, datedCash, benefitWallets, narrative, resources, savingsPurchaseCoverage,
    salaryCash: euros(salaryCash), mealBenefits: euros(mealBenefits), economicResources: euros(economicResources),
    certainOutflows: planning.certainOutflows,
    savingsAllocations, afterCertainOutflows: euros(afterCertain), afterSavingsAllocations: euros(afterSavings), necessaryVariables: { items: reference.necessary, total: necessary },
    flexibleVariables: { items: reference.flexible, total: flexible },
    scenarios: final,
    plannedExpenses: { grossCost: euros(gross), plannedGross: euros(plannedGross), declaredRealizedGross: euros(declaredRealizedGross),
      netImpact: { low: euros(lowImpact), central: euros(centralImpact), high: euros(highImpact) },
      absorbedByBaseline: Object.fromEntries((["low", "central", "high"] as const).map((key, index) => {
        const covered = gross.minus([lowImpact, centralImpact, highImpact][index]!);
        return [key, euros(covered.gt(gross) ? gross : covered.lt(0) ? new Big(0) : covered)];
      })) as CostRange },
    plannedFunding: { bankAllocated: euros(funding.BANK), bankReserved: euros(funding.BANK.minus(usedDeclared.BANK)),
      bankUsedDeclared: euros(usedDeclared.BANK),
      fundingToComplete: euros(new Big(swile.fundingToComplete).plus(edenred.fundingToComplete)), swile, edenred },
    monthlyLayers: { afterCertainOutflows: euros(afterCertain), afterSavingsAllocations: euros(afterSavings), declaredRealized: euros(declaredRealizedGross),
      stillPlanned: euros(plannedGross), remainingDailyLife: prediction ? euros(new Big(prediction.essentialRemaining.central).plus(prediction.optionalRemaining.central))
        : euros(new Big(necessary.central!).plus(flexible.central!).minus(gross.minus(centralImpact))), projectedRemainder: euros(central) },
    automaticEventProvision: "0.00", declaredEventImpact: euros(centralImpact) };
}

export function deriveMonthScenario(forecast: MonthForecastSnapshot, rawInputs: MonthInputs,
  rawPurchase: WhatIfPurchase | null, asOfDate: string,
  plannedExpenses: readonly PlannedExpenseScenarioEntry[] = []): Readonly<{
    targetMonth: string; publicationId: string; inputs: MonthInputs;
    whatIf: { amount: string; parentEnvelope: string | null; covered: string; additiveImpact: string } | null;
    userPlannedEventDelta: string | null; undeclaredEventDelta: null;
    fixedExpenseTotal: string | null; excludedFixedTotal: string;
    economicPlan: MonthEconomicPlan | null;
    spendingPrediction?: RemainingMonthPrediction | null;
    planningReference: Pick<ReturnType<typeof deriveMonthPlanningReference>, "resources" | "certainOutflows" | "balance"> & { resourceRange?: ForecastRange };
    observationMatches: Readonly<ReturnType<typeof reconcilePlannedObservations>["matches"]>;
    benefitWallets: BenefitWalletProjections;
    economicCost: ForecastRange; freeToSpend: ForecastRange; cashPrudent: ForecastRange;
    benefitPotential: string | null;
    availableNow: { status: "AVAILABLE"; value: string; asOfDate: string } | { status: "UNAVAILABLE"; value: null; reason: string };
  }> {
  const inputs = monthInputsSchema.parse(rawInputs);
  assertMonthDecisionReferences(inputs.decision!, [...(forecast.referencePlan?.necessary ?? []), ...(forecast.referencePlan?.flexible ?? [])]);
  if (inputs.plannedEvents.length !== 0) throw new TypeError("LEGACY_PLANNED_EVENTS_CUTOVER_REQUIRED");
  if (new Set(plannedExpenses.map((item) => item.id)).size !== plannedExpenses.length
    || plannedExpenses.some((item) => item.targetMonth !== forecast.meta.targetMonth
      || (item.status !== "PLANNED" && item.status !== "DECLARED_REALIZED")))
    throw new TypeError("PLANNED_EXPENSE_SCENARIO_INPUT_INVALID");
  validateWalletMonth(inputs.benefitWallets!, forecast.meta.targetMonth);
  parseDate(asOfDate);
  const purchase = rawPurchase === null ? null : whatIfPurchaseSchema.parse(rawPurchase);
  if (purchase?.parentEnvelope === null && purchase.amountAlreadyCoveredByParentEnvelope !== "0" && new Big(purchase.amountAlreadyCoveredByParentEnvelope).gt(0))
    throw new TypeError("WHAT_IF_COVERAGE_REQUIRES_PARENT");
  const parent = purchase?.parentEnvelope ? forecast.components.find((part) => part.key === purchase.parentEnvelope
    && REPLACEABLE_ENVELOPES.some((key) => key === part.key) && part.additiveGroup !== null && part.parentEnvelope === null) : null;
  if (purchase?.parentEnvelope && !parent)
    throw new TypeError("WHAT_IF_PARENT_ENVELOPE_UNKNOWN");
  if (purchase && new Big(purchase.amountAlreadyCoveredByParentEnvelope).gt(purchase.amount))
    throw new TypeError("WHAT_IF_COVERAGE_EXCEEDS_PURCHASE");
  if (purchase && parent && (parent.central === null || new Big(purchase.amountAlreadyCoveredByParentEnvelope).gt(parent.central)))
    throw new TypeError("WHAT_IF_COVERAGE_EXCEEDS_PARENT");
  const excludedFixedTotal = validateFixedDecisions(forecast, inputs);
  if (new Set(inputs.declaredOutflows.map((item) => item.id)).size !== inputs.declaredOutflows.length
    || inputs.declaredOutflows.some((item) => item.dueDate !== null && !item.dueDate.startsWith(forecast.meta.targetMonth)))
    throw new TypeError("DECLARED_OUTFLOW_MONTH_INVALID");
  if (Object.keys(inputs.resourceOverrides).some((key) => !forecast.income.components.some((part) => part.key === key)
    && key !== "benefit:swile" && key !== "benefit:edenred")) throw new TypeError("RESOURCE_OVERRIDE_TARGET_INVALID");
  if (inputs.declinedConditionalObligations.some((key) => inputs.confirmedObligations.some((part) => part.componentKey === key)))
    throw new TypeError("CONDITIONAL_DECISION_CONFLICT");
  for (const key of inputs.declinedConditionalObligations) {
    const component = forecast.components.find((part) => part.key === key);
    if (component && component.knowledgeState !== "CONDITIONAL_UNKNOWN") throw new TypeError("CONDITIONAL_DECISION_TARGET_INVALID");
  }
  const confirmedObligations = inputs.confirmedObligations.reduce((total, item) => total.plus(item.amount), new Big(0));
  const rawImpact = purchase ? new Big(purchase.amount).minus(purchase.amountAlreadyCoveredByParentEnvelope) : new Big(0);
  const additiveImpact = rawImpact.gt(0) ? rawImpact : new Big(0);
  const totalCostDelta = confirmedObligations.plus(additiveImpact).minus(excludedFixedTotal);
  // Legacy snapshots may include a policy buffer. Remove it on read. The legacy
  // safetyReserve input remains readable but goals never deduct a financial cost.
  const spendDelta = totalCostDelta.minus(forecast.reserve.amount);
  const economicCost: ForecastRange = {
    low: add(forecast.economicCost.low, totalCostDelta), central: add(forecast.economicCost.central, totalCostDelta),
    high: add(forecast.economicCost.high, totalCostDelta),
  };
  const freeToSpend: ForecastRange = {
    low: subtract(forecast.freeToSpend.low, spendDelta), central: subtract(forecast.freeToSpend.central, spendDelta),
    high: subtract(forecast.freeToSpend.high, spendDelta),
  };
  // Prudent cash ignores unconfirmed Benefit; fuel paid is already in the published cash view.
  const cashPrudent: ForecastRange = {
    low: forecast.income.low === null || forecast.cash.grossBeforeUnconfirmedFunding.high === null ? null
      : euros(new Big(forecast.income.low).minus(forecast.cash.grossBeforeUnconfirmedFunding.high).minus(totalCostDelta)),
    central: forecast.income.central === null || forecast.cash.grossBeforeUnconfirmedFunding.central === null ? null
      : euros(new Big(forecast.income.central).minus(forecast.cash.grossBeforeUnconfirmedFunding.central).minus(totalCostDelta)),
    high: forecast.income.high === null || forecast.cash.grossBeforeUnconfirmedFunding.low === null ? null
      : euros(new Big(forecast.income.high).minus(forecast.cash.grossBeforeUnconfirmedFunding.low).minus(totalCostDelta)),
  };
  const evidence = forecast.predictionEvidence;
  const asOf = makeAsOfContext(forecast.meta.targetMonth, asOfDate, evidence?.timezone, evidence?.coverageBySource);
  const planning = deriveMonthPlanningReference(forecast, inputs, asOf, asOfDate);
  const reconciliation = reconcilePlannedObservations(plannedExpenses, evidence?.currentEconomicEntries.filter(row => row.date <= asOfDate) ?? [],
    matchesForecastCategory, evidence?.personNamesById ?? {});
  const economicPlan = deriveEconomicPlan(forecast, inputs, plannedExpenses, asOfDate, asOf, planning, reconciliation);
  // Stock remains readable even while monthly economic resources are incomplete.
  const mealPrediction = !economicPlan && evidence && forecast.referencePlan
    ? forecastRemainingMonth(forecast.referencePlan, evidence, asOfDate, plannedExpenses, inputs.decision?.assumptions, forecast.calibration)
    : null;
  const benefitWallets = economicPlan?.benefitWallets ?? projectMonthlyBenefitWallets({
    wallets: inputs.benefitWallets!, resourceOverrides: inputs.resourceOverrides, evidence: evidence?.benefitWalletEvidence,
    context: makeAsOfContext(forecast.meta.targetMonth, asOfDate, evidence?.timezone),
    personNamesById: evidence?.personNamesById ?? {},
    observedEntries: evidence?.currentEconomicEntries,
    expenses: reconciliation.unmatchedExpenses, categories: [...(mealPrediction?.essential ?? []), ...(mealPrediction?.optional ?? [])],
  }).wallets;
  // Legacy DTO reuses the same resolved stock, never a balance plus a past credit.
  const benefitPotential = benefitWallets.SWILE.currentBalanceKnowledge.amount;
  const { balance, resources, certainOutflows } = planning;
  const availableNow = balance.status === "KNOWN" ? { status: "AVAILABLE" as const, value: balance.amount, asOfDate }
    : { status: "UNAVAILABLE" as const, value: null, reason: balance.reason };
  return {
    targetMonth: forecast.meta.targetMonth, publicationId: forecast.meta.sourcePublicationId, inputs,
    whatIf: purchase === null ? null : { amount: purchase.amount, parentEnvelope: purchase.parentEnvelope,
      covered: purchase.amountAlreadyCoveredByParentEnvelope, additiveImpact: euros(additiveImpact) },
    userPlannedEventDelta: null,
    undeclaredEventDelta: null, fixedExpenseTotal: forecast.obligations.central === null ? null
      : euros(new Big(forecast.obligations.central).minus(excludedFixedTotal)), excludedFixedTotal: euros(excludedFixedTotal),
    economicPlan, ...(mealPrediction ? { spendingPrediction: mealPrediction } : {}), benefitWallets,
    planningReference: { balance, resources, certainOutflows, resourceRange: planning.resourceRange },
    observationMatches: economicPlan?.narrative.prediction?.reconciliation ?? reconciliation.matches,
    economicCost, freeToSpend, cashPrudent, benefitPotential, availableNow,
  };
}

/** Draft simulation uses the exact saved-expense derivation, replacing an entity with the same ID. */
export function simulatePlannedExpenseScenario(forecast: MonthForecastSnapshot, inputs: MonthInputs,
  saved: readonly PlannedExpenseScenarioEntry[], draft: PlannedExpenseScenarioEntry, asOfDate: string): MonthScenario {
  const next = [...saved.filter((expense) => expense.id !== draft.id), draft];
  return deriveMonthScenario(forecast, inputs, null, asOfDate, next);
}

export type MonthScenario = ReturnType<typeof deriveMonthScenario>;
