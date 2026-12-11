"use server";

import { revalidatePath } from "next/cache";
import { getBootstrapSession } from "@/server/bootstrap/context";
import { saveMonthInputs } from "@/server/phase2/month-inputs";
import { allocationContext, savedAllocation } from "@/server/phase2/month-allocation-context";
import { objectiveSavingsReservations } from "@/server/phase2/month-inputs";
import { emptyActivityFacts, emptyActivityPlan, extraIncomeTotal, parseActivityPlan, parseConsumableReceipt, parseConsumableStock,
  plannedBudget, productCost, productReading, type InventoryKey } from "@/domain/phase2/month-activity-plan";
import { activityPlanCandidate, allocationBalance, allocationDecimal, allocationTargets, parseAllocationDraft } from "@/domain/phase2/month-allocation";
import { fillConsumableOrder } from "@/domain/phase2/consumable-tracking";
import { claimShoppingPurchase } from "@/domain/phase2/shopping-list";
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
    const recorded = (plan: typeof draft.activityPlan) => Object.entries(plan?.products ?? {})
      .filter(([, row]) => row?.receipts?.length).sort(([a], [b]) => a.localeCompare(b))
      .map(([key, row]) => [key, row!.receipts]);
    if (JSON.stringify(recorded(draft.activityPlan)) !== JSON.stringify(recorded(data.draft.activityPlan)))
      return { ok: false as const, message: "Utilise la fiche du consommable pour confirmer un achat." };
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

export async function recordConsumablePurchase(month: string, revision: string, key: InventoryKey, raw: unknown, stockPatch?: unknown) {
  try {
    const data = await allocationContext(await getBootstrapSession(), month, true);
    if (data.revision !== revision) return { ok: false as const, reload: true, message: "Cette page a changé. Recharge-la avant d’enregistrer." };
    const requested = parseConsumableReceipt(raw);
    const plan = data.draft.activityPlan ?? emptyActivityPlan();
    const stock = { ...data.stock, ...parseConsumableStock(stockPatch ?? {}) };
    const option = plan.products[key] ?? { state: "unknown" as const, custom: stock[key]?.custom };
    const product = productReading(key, { ...plan, products: { ...plan.products, [key]: option } });
    if (!product || !requested.date.startsWith(month + "-") || requested.date > data.today)
      return { ok: false as const, message: "Choisis une date passée ou aujourd’hui dans le mois de l’achat." };
    const existing = option.receipts?.find(row => row.id === requested.id);
    const allOther = Object.entries(plan.products).flatMap(([otherKey, row]) => (row?.receipts ?? [])
      .filter(receipt => otherKey !== key || receipt.id !== requested.id));
    if (allOther.some(row => row.id === requested.id) || existing?.link)
      return { ok: false as const, message: "Cet achat est déjà rattaché." };
    const activityFacts = data.facts.activityPlan ?? emptyActivityFacts();
    const ticket = requested.link && activityFacts.tickets?.find(ticket => ticket.id === requested.link);
    if (requested.link && (!ticket || ticket.date !== requested.date))
      return { ok: false as const, message: "Le ticket a changé. Sélectionne à nouveau l’achat importé." };
    if (ticket) {
      const item = requested.item && ticket.items.find(item => item.id === requested.item);
      const claimed = allOther.filter(row => row.link === ticket.id);
      if (requested.item && (!item || requested.total !== item.total || requested.quantity !== item.quantity
        || claimed.some(row => row.item === requested.item)) || claimed.reduce((sum, row) => sum + row.total, 0) + requested.total > ticket.total)
        return { ok: false as const, message: "Ce montant ou cette ligne est déjà utilisé, ou dépasse le total du ticket." };
    }
    if (existing && (!ticket || requested.quantity !== existing.quantity || requested.date !== existing.date))
      return { ok: false as const, message: "Le ticket doit correspondre à la date et à la quantité de l’achat enregistré." };
    const receipt = { ...requested, covered: 0, ...(ticket && { store: ticket.merchant.slice(0, 65) }) };
    const changed = fillConsumableOrder(option, receipt, productCost(key, plan, activityFacts).price);
    const next = parseActivityPlan({ ...plan, products: { ...plan.products, [key]: changed } });
    const currentEnvelope = data.draft.envelopes[product.post];
    const unlocked = { ...data.draft, envelopes: { ...data.draft.envelopes, [product.post]: { ...currentEnvelope, locked: false } } };
    const candidate = activityPlanCandidate(data.facts, unlocked, next).draft;
    if (currentEnvelope.locked) candidate.envelopes[product.post] = currentEnvelope;
    const stockUpdates = parseConsumableStock(stockPatch ?? {});
    const observed = stock[key] ?? { state: "unknown" as const, custom: option.custom };
    const before = data.stored.inputs.decision!;
    const confirmedOnMobile = existing ? undefined : claimShoppingPurchase(before.shoppingList, key, receipt.date, receipt.quantity);
    const nextStock = existing || confirmedOnMobile ? stockUpdates : { ...stockUpdates, [key]: { ...observed, checkedOn: receipt.date, state: "enough", pack: undefined,
      spares: Math.min(99, (observed.spares ?? 0) + Math.max(0, receipt.quantity - Number(!observed.openedOn && !observed.spares))) } };
    const allocation = savedAllocation(data.facts, { ...candidate, activityPlan: { ...next, extra: undefined } }, data.saved, data.today);
    const { end: _end, ...targets } = allocationTargets(data.facts, candidate);
    const previousTargets = allocationTargets(data.facts, data.draft);
    const decision = parseMonthDecisionSettings({ ...before, allocation, ...(confirmedOnMobile && { shoppingList: confirmedOnMobile }),
      consumableStock: { ...before.consumableStock, ...nextStock },
      categoryTargets: { ...before.categoryTargets, ...Object.fromEntries(Object.entries(targets).filter(([post, cents]) =>
        !data.owned.has(post) && cents !== previousTargets[post as keyof typeof targets])
        .map(([post, cents]) => [post, allocationDecimal(cents)])) },
    });
    const inputs = { ...data.stored.inputs, decision };
    await assertLegacyMonthInputsWrite(data.supabase, data.householdId, month, data.stored.inputs, inputs);
    await data.assertCurrent();
    await saveMonthInputs(data.supabase, data.householdId, month, data.userId, inputs, { updatedAt: data.stored.updatedAt });
    revalidatePath("/consommables");
    revalidatePath("/objectifs");
    revalidatePath("/mois-a-venir", "layout");
    return { ok: true as const, message: ticket ? "Achat rattaché au ticket." : "Achat enregistré." };
  } catch (error) {
    if (error instanceof TypeError && ["MONTH_INPUT_STALE", "PLANNED_EFFECTIVE_PLAN_STALE"].includes(error.message))
      return { ok: false as const, reload: true, message: "Le mois a changé. Recharge-le avant de valider." };
    return { ok: false as const, message: "Impossible d’enregistrer cet achat. Vérifie la date, la quantité et le montant." };
  }
}
