import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { defaultMonthInputs, monthInputsSchema, type MonthInputs } from "./month-scenario";
import { validateWalletMonth } from "@/domain/phase2/benefit-wallets";
import { savingsGoalRef } from "@/domain/phase2/savings-goals";
import { projectSavingsReservations, readSavingsMonthEntries, readSavingsMonthActivity, type ForecastSavingsPayment } from "./savings-goals";
import { allocationDecimal, type AllocationDraft } from "@/domain/phase2/month-allocation";

export type LinkedSavingsPurchases = Awaited<ReturnType<typeof readSavingsMonthActivity>>["linkedPurchases"];

export type StoredMonthInputs = Readonly<{ inputs: MonthInputs; updatedAt: string | null; updatedBy: string | null; linkedSavingsPurchases?: LinkedSavingsPurchases; savingsPayments?: readonly ForecastSavingsPayment[] }>;

export function objectiveSavingsReservations(draft: AllocationDraft | undefined) {
  return draft?.projects.flatMap(row => row.marginGoal && row.cents > 0 ? [{
    id: row.id, kind: "SAVINGS" as const, label: row.label, amount: allocationDecimal(row.cents), dueDate: null,
    adjustability: row.locked ? "PROTECTED" as const : "ADJUSTABLE" as const,
  }] : []) ?? [];
}

export async function readStoredMonthInputs(client: SupabaseClient, householdId: string, targetMonth: string): Promise<StoredMonthInputs> {
  const { data, error } = await client.from("phase2_month_inputs").select("payload,updated_at,updated_by")
    .eq("household_id", householdId).eq("target_month", `${targetMonth}-01`).maybeSingle();
  if (error) throw error;
  const inputs = monthInputsSchema.parse(data === null ? defaultMonthInputs() : data.payload);
  return { inputs, updatedAt: data?.updated_at ?? null, updatedBy: data?.updated_by ?? null };
}

export async function readMonthInputs(client: SupabaseClient, householdId: string, targetMonth: string, savingsTrace?: { through?: string }): Promise<StoredMonthInputs> {
  const [stored, savings] = await Promise.all([
    readStoredMonthInputs(client, householdId, targetMonth),
    targetMonth < "2026-08" ? { entries: [], linkedPurchases: undefined, savingsPayments: undefined }
      : savingsTrace ? readSavingsMonthActivity(client, householdId, targetMonth, savingsTrace.through)
      : readSavingsMonthEntries(client, householdId, targetMonth).then(entries => ({ entries, linkedPurchases: undefined, savingsPayments: undefined })),
  ]);
  const { inputs } = stored;
  return { ...stored, inputs: { ...inputs, declaredOutflows: [...inputs.declaredOutflows, ...projectSavingsReservations(savings.entries),
    ...objectiveSavingsReservations(inputs.decision?.allocation)] },
    linkedSavingsPurchases: savings.linkedPurchases, savingsPayments: savings.savingsPayments };
}

export async function saveMonthInputs(client: SupabaseClient, householdId: string, targetMonth: string,
  userId: string, inputs: MonthInputs, expected?: {updatedAt:string|null}): Promise<StoredMonthInputs> {
  const payload = monthInputsSchema.parse(inputs);
  validateWalletMonth(payload.benefitWallets!, targetMonth);
  if (payload.plannedEvents.length !== 0) throw new TypeError("LEGACY_PLANNED_EVENTS_CUTOVER_REQUIRED");
  const { plannedEvents: _legacyPlannedEvents, benefit: _legacyBenefit, ...settingsPayload } = payload;
  const projectedIds = new Set(objectiveSavingsReservations(settingsPayload.decision?.allocation).map(row => row.id));
  const updatedAt = new Date(Math.max(Date.now(),expected?.updatedAt ? Date.parse(expected.updatedAt)+1 : 0)).toISOString();
  const row={
    household_id: householdId, target_month: `${targetMonth}-01`, payload: {
      ...settingsPayload, declaredOutflows: settingsPayload.declaredOutflows.filter(item => !item.annualGoalRef?.startsWith(savingsGoalRef)
        && !projectedIds.has(item.id)),
    },
    updated_by: userId, updated_at: updatedAt,
  };
  if(expected){
    const query=expected.updatedAt===null ? client.from("phase2_month_inputs").insert(row)
      :client.from("phase2_month_inputs").update({payload:row.payload,updated_by:userId,updated_at:updatedAt})
        .eq("household_id",householdId).eq("target_month",`${targetMonth}-01`).eq("updated_at",expected.updatedAt);
    const {data,error}=await query.select("payload,updated_at,updated_by").maybeSingle();
    if(error?.code==="23505")throw new TypeError("MONTH_INPUT_STALE");
    if(error)throw error;
    if(!data)throw new TypeError("MONTH_INPUT_STALE");
    return {inputs:payload,updatedAt:data.updated_at,updatedBy:data.updated_by};
  }
  const { error } = await client.from("phase2_month_inputs").upsert(row, { onConflict: "household_id,target_month" });
  if (error) throw error;
  return { inputs: payload, updatedAt, updatedBy: userId };
}
