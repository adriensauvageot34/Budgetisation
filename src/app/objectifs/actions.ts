"use server";

import { revalidatePath } from "next/cache";
import { getBootstrapSession } from "@/server/bootstrap/context";
import { saveMonthInputs } from "@/server/phase2/month-inputs";
import { allocationContext, savedAllocation } from "@/server/phase2/month-allocation-context";
import { allocationBalance, allocationDecimal, allocationTargets, parseAllocationDraft } from "@/domain/phase2/month-allocation";
import { parseMonthDecisionSettings } from "@/domain/phase2/month-decision-contract";

export async function applyMonthAllocation(month: string, revision: string, raw: unknown) {
  try {
    const draft = parseAllocationDraft(raw);
    const data = await allocationContext(await getBootstrapSession(), month);
    if (revision !== data.revision) return { ok: false as const, reload: true, message: "Le budget du mois a changé. Recharge les données avant de valider." };
    if (draft.projects.some(project => project.links.some(id => !data.facts.sources.some(source => source.id === id && source.kind === project.kind))))
      return { ok: false as const, message: "Une carte ou une réservation liée a changé. Vérifie les liens du projet." };
    const balance = allocationBalance(data.facts, draft);
    if (balance.free === null || balance.free < 0 || balance.belowFloor.length || balance.badProjects.length)
      return { ok: false as const, message: "Ajuste les enveloppes pour couvrir les dépenses engagées et le minimum à garder." };
    const allocation = savedAllocation(data.facts, draft, data.saved, data.today);
    const { end, ...targets } = allocationTargets(data.facts, draft);
    const decision = parseMonthDecisionSettings({ ...data.stored.inputs.decision, allocation,
      goal: allocationDecimal(end!), categoryTargets: { ...data.stored.inputs.decision!.categoryTargets,
        ...Object.fromEntries(Object.entries(targets).map(([key, amount]) => [key, allocationDecimal(amount)])) } });
    await data.assertCurrent();
    await saveMonthInputs(data.supabase, data.householdId, month, data.userId, { ...data.stored.inputs, decision },
      { updatedAt: data.stored.updatedAt });
    revalidatePath("/objectifs");
    revalidatePath("/mois-a-venir", "layout");
    revalidatePath("/analyse-globale");
    revalidatePath("/cagnottes");
    return { ok: true as const, message: "Objectifs appliqués." };
  } catch (error) {
    if (error instanceof TypeError && (error.message === "MONTH_INPUT_STALE" || error.message === "PLANNED_EFFECTIVE_PLAN_STALE"))
      return { ok: false as const, reload: true, message: "Le mois a été modifié ailleurs. Recharge avant de valider." };
    return { ok: false as const, message: "Impossible de valider les objectifs. Vérifie le mois et les montants saisis." };
  }
}
