import { NextResponse } from "next/server";
import { applyMonthAllocation } from "@/app/objectifs/actions";
import { forecastWindowMonths } from "@/app/mois-a-venir/month-entry";
import { getBootstrapSession } from "@/server/bootstrap/context";
import { BootstrapAuthenticationRequiredError } from "@/server/bootstrap/errors";
import { allocationContext } from "@/server/phase2/month-allocation-context";
import { calculateMobileTrial, mobileBudgetSummary, parseMobileTrial } from "@/server/phase2/mobile-budget";
import { planningDate } from "@/server/phase2/planning-date";

const json = (body: unknown, status = 200) => NextResponse.json(body, {
  status, headers: { "Cache-Control": "private, no-store" },
});

async function budget(request: Request, simulate: boolean) {
  try {
    if (simulate && (request.headers.get("origin") !== new URL(request.url).origin
      || !request.headers.get("content-type")?.startsWith("application/json"))) return json({ message: "Origine invalide." }, 403);
    const auth = await getBootstrapSession();
    if (!auth.context.household) return json({ message: "Aucun foyer disponible pour ce compte." }, 403);
    const current = planningDate(auth.context.household.timezone).slice(0, 7);
    const month = new URL(request.url).searchParams.get("month") || current;
    if (!forecastWindowMonths.includes(month) || month < current) return json({ message: "Prévisions indisponibles pour ce mois." }, 404);
    const data = await allocationContext(auth, month);
    if (!simulate) return json(mobileBudgetSummary(data, month));
    const body = await request.text();
    if (body.length > 4096) return json({ message: "Simulation trop longue." }, 413);
    const raw = JSON.parse(body);
    const input = parseMobileTrial(raw);
    const { model, draftForSave, ...trial } = calculateMobileTrial(data, month, input);
    if (raw.save === true) {
      if (raw.revision !== model.revision) return json({ message: "Le mois a changé. Relance la simulation." }, 409);
      if (!draftForSave) return json({ message: "Aucun ajustement applicable. Vérifie la marge et les montants." }, 422);
      const saved = await applyMonthAllocation(month, model.revision, draftForSave);
      return json(saved, saved.ok ? 200 : saved.reload ? 409 : 422);
    }
    let following = null;
    if (input.next && model.nextMonth && !input.split && "amount" in trial && typeof trial.amount === "number") {
      const next = mobileBudgetSummary(await allocationContext(auth, model.nextMonth), model.nextMonth);
      following = { month: next.month, before: next.margin, after: next.margin === null ? null : next.margin - trial.bankCost, partial: next.partial };
    }
    return json({ ...trial, following, revision: model.revision });
  } catch (error) {
    if (error instanceof BootstrapAuthenticationRequiredError) return json({ message: "Connecte-toi au budget." }, 401);
    if (error instanceof SyntaxError || error instanceof TypeError && error.message.startsWith("MOBILE_TRIAL_"))
      return json({ message: "Vérifie le montant, la date et les choix de la simulation." }, 422);
    if (error instanceof TypeError && error.message === "ALLOCATION_MONTH_CLOSED")
      return json({ message: "Ce mois est clôturé." }, 404);
    return json({ message: "Le budget est momentanément indisponible." }, 503);
  }
}

export const GET = (request: Request) => budget(request, false);
export const POST = (request: Request) => budget(request, true);
