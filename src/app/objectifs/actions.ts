"use server";

import { revalidatePath } from "next/cache";
import { getBootstrapSession } from "@/server/bootstrap/context";
import { saveMonthInputs } from "@/server/phase2/month-inputs";
import { allocationContext, savedAllocation } from "@/server/phase2/month-allocation-context";
import { objectiveSavingsReservations } from "@/server/phase2/month-inputs";
import { emptyActivityFacts, emptyActivityPlan, extraIncomeTotal, parseConsumableStock, plannedBudget } from "@/domain/phase2/month-activity-plan";
import { allocationBalance, allocationDecimal, allocationTargets, parseAllocationDraft } from "@/domain/phase2/month-allocation";
import { parseMonthDecisionSettings } from "@/domain/phase2/month-decision-contract";
import { assertLegacyMonthInputsWrite } from "@/server/phase2/planner/cutover";
import { allocationMonthComparison } from "@/domain/phase2/month-allocation-insights";
import { nextForecastMonth } from "@/domain/phase2/forecast-trial";
import { forecastWindowMonths } from "@/app/mois-a-venir/month-entry";

export async function previewFollowingAllocation(month: string, basis: unknown) {
  if (!forecastWindowMonths.includes(month) || (basis !== "central" && basis !== "prudent")) return null;
  const next = nextForecastMonth(month);
  if (!forecastWindowMonths.includes(next)) return null;
  try {
    const { facts, draft, insights } = await allocationContext(await getBootstrapSession(), next);
    return allocationMonthComparison(facts, { ...draft, basis }, next, insights.cash.dated);
  } catch {
    return null;
  }
}

export async function applyMonthAllocation(month: string, revision: string, raw: unknown, simulationOnly = false, stockPatch?: unknown) {
  try {
    const data = await allocationContext(await getBootstrapSession(), month);
    if (revision !== data.revision) return { ok: false as const, reload: true, message: "Le budget du mois a changé. Recharge les données avant de valider." };
    const consumableStock = stockPatch === undefined ? undefined : parseConsumableStock({
      ...data.stored.inputs.decision?.consumableStock,
      ...Object.fromEntries(Object.entries(parseConsumableStock(stockPatch)).map(([key, row]) =>
        [key, { ...row, checkedOn: data.today }])),
    });
    const stockSettings = consumableStock === undefined ? {} : { consumableStock };
    if (raw === null && consumableStock) {
      const decision = parseMonthDecisionSettings({ ...data.stored.inputs.decision, ...stockSettings });
      await data.assertCurrent();
      const stored = await saveMonthInputs(data.supabase, data.householdId, month, data.userId, { ...data.stored.inputs, decision },
        { updatedAt: data.stored.updatedAt });
      return { ok: true as const, revision: data.revisionFor(stored.updatedAt), message: "Stock enregistré." };
    }
    const draft = parseAllocationDraft(raw);
    if (draft.projects.some(project => project.links.some(id => !data.facts.sources.some(source => source.id === id && source.kind === project.kind))))
      return { ok: false as const, message: "Une carte ou une réservation liée a changé. Vérifie les liens du projet." };
    const activityFacts = data.facts.activityPlan ?? emptyActivityFacts();
    const extra = draft.activityPlan?.extra;
    if (extra && (extraIncomeTotal(extra) > extra.resources
      || (extra.destinations.saving > 0 && !activityFacts.savings.some(goal => goal.id === extra.goalId))))
      return { ok: false as const, message: "Vérifie le montant et la cagnotte de la rentrée éventuelle." };
    const storedPlan = draft.activityPlan && { ...draft.activityPlan, extra: undefined };
    if (simulationOnly) {
      const { activityPlan: _before, ...initial } = parseAllocationDraft(data.draft);
      const { activityPlan: _after, ...proposed } = draft;
      if (JSON.stringify({ ...initial, activityPlan: { ...emptyActivityPlan(), ..._before, extra: undefined } })
        !== JSON.stringify({ ...proposed, activityPlan: storedPlan ?? emptyActivityPlan() }))
        return { ok: false as const, message: "La simulation se sauvegarde seule quand aucun autre réglage n’a changé." };
      const decision = parseMonthDecisionSettings({ ...data.stored.inputs.decision, conditionalIncome: extra ?? null });
      await data.assertCurrent();
      await saveMonthInputs(data.supabase, data.householdId, month, data.userId, { ...data.stored.inputs, decision },
        { updatedAt: data.stored.updatedAt });
      revalidatePath("/objectifs");
      revalidatePath("/consommables");
      return { ok: true as const, message: "Simulation enregistrée." };
    }
    if (plannedBudget(draft.activityPlan, activityFacts, draft.basis).unpriced.length)
      return { ok: false as const, message: "Complète les prix des activités et des réachats prévus." };
    for (const project of draft.projects) {
      if (!project.marginGoal) continue;
      const goal = activityFacts.savings.find(item => item.id === project.marginGoal);
      if (!goal || project.label !== goal.label || data.stored.inputs.declaredOutflows.some(row =>
        row.id === project.id && !objectiveSavingsReservations(data.saved).some(existing => existing.id === row.id)))
        return { ok: false as const, message: "La cagnotte a changé. Choisis de nouveau la destination." };
    }
    const balance = allocationBalance(data.facts, draft);
    if (balance.free === null || balance.free < 0 || balance.belowFloor.length || balance.badProjects.length)
      return { ok: false as const, message: "Ajuste les enveloppes pour couvrir les dépenses engagées et le minimum à garder." };
    const allocation = savedAllocation(data.facts, { ...draft, activityPlan: storedPlan }, data.saved, data.today);
    const { end, ...targets } = allocationTargets(data.facts, draft);
    const decision = parseMonthDecisionSettings({ ...data.stored.inputs.decision, ...stockSettings, allocation, conditionalIncome: extra ?? null,
      goal: allocationDecimal(end!), categoryTargets: { ...data.stored.inputs.decision!.categoryTargets,
        ...Object.fromEntries(Object.entries(targets).filter(([key]) => !data.owned.has(key))
          .map(([key, amount]) => [key, allocationDecimal(amount)])) } });
    const previousIds = new Set(objectiveSavingsReservations(data.saved).map(row => row.id));
    const inputs = { ...data.stored.inputs, decision,
      declaredOutflows: data.stored.inputs.declaredOutflows.filter(row => !previousIds.has(row.id)) };
    await assertLegacyMonthInputsWrite(data.supabase, data.householdId, month, data.stored.inputs, inputs);
    await data.assertCurrent();
    await saveMonthInputs(data.supabase, data.householdId, month, data.userId, inputs,
      { updatedAt: data.stored.updatedAt });
    revalidatePath("/objectifs");
    revalidatePath("/mois-a-venir", "layout");
    revalidatePath("/analyse-globale");
    revalidatePath("/cagnottes");
    revalidatePath("/consommables");
    return { ok: true as const, message: stockPatch !== undefined ? "Réachats appliqués au budget." : "Objectifs appliqués." };
  } catch (error) {
    if (error instanceof TypeError && ["MONTH_INPUT_STALE", "PLANNED_EFFECTIVE_PLAN_STALE", "PLAN_V3_ACTIVE_READ_ONLY"].includes(error.message))
      return { ok: false as const, reload: true, message: "Le mois a été modifié ailleurs. Recharge avant de valider." };
    return { ok: false as const, message: "Impossible de valider les objectifs. Vérifie le mois et les montants saisis." };
  }
}
