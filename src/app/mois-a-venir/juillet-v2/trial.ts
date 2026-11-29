"use server";

import { withProductAuthentication } from "@/app/product-query";
import { getBootstrapSession } from "@/server/bootstrap/context";
import { JULY_COMPOSER_MONTH, JULY_PILOT_DATE } from "@/domain/phase2/planner/realized-month-entry";
import { nextForecastMonth, type ForecastTrialResult } from "@/domain/phase2/forecast-trial";
import { readForecastMoves } from "@/server/phase2/forecast-move";
import { julyForecastCash } from "@/server/phase2/planner/july-budget";
import { readJulyPlanning } from "@/server/phase2/planner/read-july-planning";

export async function previewJulyMoves(raw: unknown): Promise<ForecastTrialResult> {
  const { context, session } = await withProductAuthentication(getBootstrapSession);
  if (!context.household) return { ok: false, message: "Le foyer n’est plus accessible." };
  try {
    const moves = readForecastMoves(raw, JULY_COMPOSER_MONTH, "2026-07-16");
    const { baseline, budget, pilot } = await readJulyPlanning(context, session.supabase, moves);
    return { ok: true, before: baseline.final.central, after: budget.final.central,
      cashBefore: julyForecastCash(baseline, pilot.cashAtCutoff), cashAfter: julyForecastCash(budget, pilot.cashAtCutoff),
      next: moves.some(move => move.date > "2026-07-31") ? {
        month: nextForecastMonth(JULY_COMPOSER_MONTH), moved: budget.movedToNext, before: null, after: null,
      } : null };
  } catch (error) {
    if (!(error instanceof TypeError)) throw error;
    return { ok: false, message: "Cette échéance ne peut plus être déplacée dans la simulation. Vérifie son montant et sa date." };
  }
}
