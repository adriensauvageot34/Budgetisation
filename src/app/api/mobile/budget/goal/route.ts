import { NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { plannerDigest, plannerUuid } from "@/domain/phase2/planner/json";
import { parseSavingsCents, savingsGoalProgress } from "@/domain/phase2/savings-goals";
import { getBootstrapSession } from "@/server/bootstrap/context";
import { BootstrapAuthenticationRequiredError } from "@/server/bootstrap/errors";
import { readSavingsGoal, updateSavingsGoal } from "@/server/phase2/savings-goals";
import { randomUUID } from "node:crypto";
import { parseLocalDate } from "@/core/time";
import { planningDate } from "@/server/phase2/planning-date";
import { forecastWindowMonths } from "@/app/mois-a-venir/month-entry";
import { changeSavingsSchedule, savingsScheduleDeltas, savingsDeadlineGap, type SavingsScheduleRequest } from "@/domain/phase2/savings-schedule";
import { readSavingsMargins } from "@/server/phase2/savings-margin";

const json = (body: unknown, status = 200) => NextResponse.json(body, {
  status, headers: { "Cache-Control": "private, no-store" },
});
const changed = () => json({ message: "La cagnotte a changé. Actualise le voyage avant de modifier le montant." }, 409);

export async function POST(request: Request) {
  try {
    if (request.headers.get("origin") !== new URL(request.url).origin ||
        request.headers.get("content-type")?.split(";")[0].trim() !== "application/json")
      return json({ message: "Origine invalide." }, 403);
    const { context, session } = await getBootstrapSession();
    const householdId = context.household?.householdId;
    if (!householdId) return json({ message: "Aucun foyer disponible." }, 403);
    const body = await request.text();
    if (body.length > 2048) return json({ message: "Demande trop longue." }, 413);
    const input = JSON.parse(body);
    if (input?.action === "create" && input.scope === householdId + ":" + session.user.id) {
      const id = plannerUuid(input.id);
      const project = input.project;
      const label = typeof input.label === "string" ? input.label.trim() : "";
      const target = typeof input.amount === "string" ? parseSavingsCents(input.amount) : null;
      const deadline = input.date ? parseLocalDate(String(input.date)) : null;
      if (!["birthday", "other"].includes(project) || !label || label.length > 70 || !target ||
          (project === "birthday" && !deadline) || (deadline && (deadline < planningDate(context.household!.timezone)
            || Number(deadline.slice(0, 4)) > 2099))) return json({ message: "Vérifie le nom, le montant et la date." }, 422);
      const { error } = await session.supabase.from("phase2_savings_goals").insert({
        goal_id: id, household_id: householdId, label, project, deadline, target_cents: target,
        season_year: project === "birthday" ? Number(deadline!.slice(0, 4)) : null,
        budget_kind: "estimate", priority: "normal", allocations: [],
      });
      if (error) {
        if (error.code !== "23505") throw error;
        const previous = await readSavingsGoal(session.supabase, householdId, id);
        if (!previous || previous.label !== label || previous.project !== project ||
            previous.deadline !== deadline || previous.targetCents !== target || previous.abandoned) return changed();
      }
      revalidatePath("/cagnottes");
      revalidatePath("/objectifs");
      return json({ saved: true, id });
    }
    if (!input || input.scope !== householdId + ":" + session.user.id ||
        !Number.isSafeInteger(input.revision) || !["preview", "confirm"].includes(input.action) ||
      !["estimate","exact","date","plan","move"].includes(input.kind))
      return json({ message: "Vérifie le foyer et la saisie." }, 422);
    const id = plannerUuid(input.id);
    const goal = await readSavingsGoal(session.supabase, householdId, id);
    if (!goal || goal.revision !== input.revision || goal.abandoned || goal.purchasedComplete ||
        goal.templateKey === "travel-monthly-contribution" || !["travel", "other"].includes(goal.project)) return changed();
    if (input.kind === "date" || input.kind === "plan" || input.kind === "move") {
      const today = planningDate(context.household!.timezone);
      let patch: Record<string, unknown>, preview: Record<string, unknown>;
      if (input.kind === "date") {
        let date: string;
        try { date = parseLocalDate(String(input.date)); }
        catch { return json({ message: "Vérifie la date choisie." }, 422); }
        if (date < today || (goal.deadline && date > goal.deadline))
          return json({ message: "Choisis une date entre aujourd’hui et l’échéance." }, 422);
        patch = { planned_purchase_date: date };
        preview = { date, gap: savingsDeadlineGap({ ...goal, plannedPurchaseDate: date }) };
      } else {
        const month = String(input.month);
        const open = forecastWindowMonths.filter(key => key >= today.slice(0,7));
        const amount = typeof input.amount === "string" ? parseSavingsCents(input.amount.trim()) : null;
        if (!open.includes(month) || (amount == null && (input.kind === "move" || !input.spread)))
          return json({ message: "Choisis un mois ouvert et un montant positif." }, 422);
        const common = { month, goalId: id, revision: goal.revision };
        const intent: SavingsScheduleRequest = input.kind === "move"
          ? { ...common, kind: "move", allocationId: plannerUuid(input.allocationId), cents: amount! }
          : { ...common, kind: "plan", mode: input.spread ? "spread" : "custom",
              deposits: input.spread ? [] : [{ month, cents: amount! }] };
        const change = changeSavingsSchedule(goal, intent, open, randomUUID);
        const deltas = savingsScheduleDeltas([change]);
        const margins = await readSavingsMargins(deltas.map(([m]) => m));
        const impact = deltas.map(([m, delta]) => {
          const margin = margins.find(item => item.month === m);
          return { month: m, delta, before: margin?.cents ?? null,
            after: margin?.cents == null ? null : margin.cents + delta, limits: margin?.limits ?? [] };
        });
        patch = { allocations: change.allocations };
        preview = { intent, impact, gap: savingsDeadlineGap({ ...goal, allocations: change.allocations }) };
      }
      const proof = plannerDigest({ id, revision: goal.revision, user: session.user.id, householdId, kind: input.kind, preview });
      if (input.action === "preview") return json({ ...preview, proof });
      if (proof !== input.proof) return changed();
      await updateSavingsGoal({ client: session.supabase, householdId }, id, goal.revision, patch);
      for (const path of ["/cagnottes","/mois-a-venir","/objectifs"]) revalidatePath(path);
      return json({ saved: true });
    }
    const target = typeof input.amount === "string" ? parseSavingsCents(input.amount.trim()) : null;
    if (target === null) return json({ message: "Saisis un montant positif avec deux décimales au maximum." }, 422);
    const progress = savingsGoalProgress({ ...goal, targetCents: target });
    const preview = { target, acquired: progress.funded, remaining: progress.remaining, planned: progress.planned };
    const proof = plannerDigest({ id, revision: goal.revision, user: session.user.id, householdId, kind: input.kind, preview });
    if (input.action === "preview") return json({ ...preview, proof });
    if (input.proof !== proof) return changed();

    await updateSavingsGoal({ client: session.supabase, householdId }, id, goal.revision,
      { target_cents: target, budget_kind: input.kind });
    revalidatePath("/cagnottes");
    revalidatePath("/mois-a-venir");
    revalidatePath("/objectifs");
    return json({ saved: true });
  } catch (error) {
    if (error instanceof BootstrapAuthenticationRequiredError) return json({ message: "Reconnecte ton budget." }, 401);
    if (error instanceof TypeError && error.message === "stale") return changed();
    if (error instanceof TypeError && ["month","amount","deadline"].includes(error.message))
      return json({ message: "Vérifie le montant non réparti et le mois choisi avant la date d’achat." }, 422);
    if (error instanceof TypeError && ["livret", "allocation"].includes(error.message))
      return json({ message: "Vérifie les montants déjà affectés à cette cagnotte." }, 422);
    if (error instanceof SyntaxError || error instanceof TypeError && error.message === "PLANNER_ID_INVALID")
      return json({ message: "Saisie invalide." }, 422);
    return json({ message: "La cagnotte est indisponible. Actualise avant de réessayer." }, 503);
  }
}
