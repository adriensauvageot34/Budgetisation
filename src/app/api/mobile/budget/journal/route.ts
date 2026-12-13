import { NextResponse } from "next/server";
import { getBootstrapSession } from "@/server/bootstrap/context";
import { BootstrapAuthenticationRequiredError } from "@/server/bootstrap/errors";

const json = (body: unknown, status = 200) => NextResponse.json(body, {
  status, headers: { "Cache-Control": "private, no-store" },
});

export async function POST(request: Request) {
  try {
    if (request.headers.get("origin") !== new URL(request.url).origin ||
        request.headers.get("content-type")?.split(";")[0].trim() !== "application/json")
      return json({ message: "Origine invalide." }, 403);
    const { context, session } = await getBootstrapSession();
    const household = context.household?.householdId;
    if (!household) return json({ message: "Aucun foyer disponible." }, 403);
    const scope = household + ":" + session.user.id;
    if (Number(request.headers.get("content-length")) > 196608)
      return json({ message: "Envoi trop long." }, 413);
    const raw = await request.text();
    if (raw.length > 196608) return json({ message: "Envoi trop long." }, 413);
    const input = JSON.parse(raw);
    if (!input || input.scope !== scope) return json({ message: "Vérifie le foyer." }, 403);
    if (!Number.isSafeInteger(input.cursor) || input.cursor < 0 ||
        !Array.isArray(input.events) || input.events.length > 32)
      return json({ message: "Lot invalide." }, 422);

    // One transaction validates every event, checks membership and reads the next page.
    const { data, error } = await session.supabase.rpc("sync_nao_journal_v1", {
      p_household_id: household, p_cursor: input.cursor, p_events: input.events,
    });
    if (error?.code === "42501") return json({ message: "Accès au carnet refusé." }, 403);
    if (error?.code === "22023") return json({ message: "Écriture du carnet invalide." }, 422);
    if (error || !data || !Array.isArray(data.events) || !Number.isSafeInteger(data.cursor))
      return json({ message: "Carnet indisponible." }, 503);
    return json({ scope, cursor: data.cursor, events: data.events, more: data.more === true });
  } catch (error) {
    if (error instanceof BootstrapAuthenticationRequiredError)
      return json({ message: "Reconnecte ton budget." }, 401);
    if (error instanceof SyntaxError) return json({ message: "Envoi illisible." }, 400);
    return json({ message: "Carnet indisponible." }, 503);
  }
}
