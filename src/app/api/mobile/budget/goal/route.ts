import { NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { plannerDigest, plannerUuid } from "@/domain/phase2/planner/json";
import { parseSavingsCents, savingsGoalProgress } from "@/domain/phase2/savings-goals";
import { getBootstrapSession } from "@/server/bootstrap/context";
import { BootstrapAuthenticationRequiredError } from "@/server/bootstrap/errors";
import { readSavingsGoal, updateSavingsGoal } from "@/server/phase2/savings-goals";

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
    if (!input || input.scope !== householdId + ":" + session.user.id ||
        !Number.isSafeInteger(input.revision) || !["preview", "confirm"].includes(input.action) ||
        !["estimate", "exact"].includes(input.kind) || typeof input.amount !== "string")
      return json({ message: "Vérifie le foyer et la saisie." }, 422);
    const id = plannerUuid(input.id);
    const target = parseSavingsCents(input.amount.trim());
    if (target === null) return json({ message: "Saisis un montant positif avec deux décimales au maximum." }, 422);
    const goal = await readSavingsGoal(session.supabase, householdId, id);
    if (!goal || goal.revision !== input.revision || goal.abandoned || goal.purchasedComplete ||
        goal.templateKey === "travel-monthly-contribution" || !["travel", "other"].includes(goal.project)) return changed();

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
    if (error instanceof TypeError && ["livret", "allocation"].includes(error.message))
      return json({ message: "Vérifie les montants déjà affectés à cette cagnotte." }, 422);
    if (error instanceof SyntaxError || error instanceof TypeError && error.message === "PLANNER_ID_INVALID")
      return json({ message: "Saisie invalide." }, 422);
    return json({ message: "La cagnotte est indisponible. Actualise avant de réessayer." }, 503);
  }
}
