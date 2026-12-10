import { revalidatePath } from "next/cache";
import { parseMobileStockReport } from "@/domain/phase2/consumables-mobile";
import { authorizeMobileReport, recordMobileStock } from "@/server/phase2/consumables-mobile";

export const runtime = "nodejs";

const response = (message: string, status = 200) =>
  new Response(message, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });

export async function POST(request: Request) {
  const authorization = request.headers.get("authorization");
  if (!authorization) return response("Accès mobile requis.", 401);
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json")
    return response("Format de signalement invalide.", 415);
  let report;
  try {
    const body = await request.text();
    if (body.length > 200) return response("Signalement trop long.", 413);
    report = parseMobileStockReport(JSON.parse(body));
  } catch {
    return response("Format de signalement invalide.", 400);
  }
  if (!report) return response("Produit ou état invalide.", 400);
  try {
    const access = await authorizeMobileReport(authorization, report);
    if (!access) return response("Accès mobile refusé. Réimporte les raccourcis depuis Budgetisation.", 401);
    if (!await recordMobileStock(access, report)) return response("Le mois en cours est indisponible.", 409);
    revalidatePath("/consommables");
    return response("Stock enregistré.");
  } catch (error) {
    if (error instanceof TypeError && error.message === "MONTH_INPUT_STALE")
      return response("Le stock vient de changer. Réessaie.", 409);
    return response("Impossible d’enregistrer le stock. Réessaie.", 503);
  }
}
