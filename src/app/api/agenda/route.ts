import { NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { agendaActionSchema, agendaDefaults } from "@/domain/phase2/outing-agenda";
import { uuidSchema } from "@/domain/phase2/mobile-payment";
import { getBootstrapSession } from "@/server/bootstrap/context";
import { BootstrapAuthenticationRequiredError } from "@/server/bootstrap/errors";
import { AgendaError, agendaConnectionStore, connectToGoogleAgenda, disconnectGoogleAgenda, googleAgendaConfig } from "@/server/phase2/google-agenda";
import { allocationContext } from "@/server/phase2/month-allocation-context";
import { agendaCardView, runAgendaAction } from "@/server/phase2/outing-agenda-service";
import { requireExpense } from "@/server/phase2/planned-expenses";
import { mobileBudgetSummary } from "@/server/phase2/mobile-budget";

const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
async function agenda(request: Request, write: boolean) {
  try {
    const url = new URL(request.url);
    if (write && (request.headers.get("origin") !== url.origin || !request.headers.get("content-type")?.startsWith("application/json")))
      return json({ message: "Origine invalide." }, 403);
    const auth = await getBootstrapSession();
    const household = auth.context.household;
    if (!household) return json({ message: "Foyer introuvable." }, 403);
    const { user, supabase } = auth.session;
    const config = googleAgendaConfig();
    const store = agendaConnectionStore(supabase, user.id);
    let connection = config ? await store.read() : null;
    if (!write) {
      const cardId = url.searchParams.get("carte");
      if (cardId && !uuidSchema.safeParse(cardId).success) return json({ message: "Carte invalide." }, 422);
      const card = cardId ? agendaCardView(await requireExpense(supabase, household.householdId, cardId), household.timezone) : null;
      let note;
      if (connection && url.searchParams.get("calendriers") === "actualiser") {
        try {
          const calendars = await (await connectToGoogleAgenda(connection)).calendars();
          connection = { ...connection, calendars };
          await store.write(connection);
        } catch { note = "Impossible d’actualiser les calendriers pour le moment."; }
      }
      const today = new Intl.DateTimeFormat("sv-SE", { timeZone: household.timezone, day: "2-digit", month: "2-digit", year: "numeric" }).format(new Date());
      const data = card ? await allocationContext(auth, card.month, false, false, true).catch(() => null) : null;
      const pending = card ? [] : await supabase.from("phase2_planned_expenses").select("planned_expense_id,title")
        .eq("household_id", household.householdId).eq("context->agenda->>status", "pending").order("updated_at", { ascending: false }).limit(24)
        .then(result => (result.data ?? []).map(row => ({ id: row.planned_expense_id, title: row.title })));
      return json({ card, configured: !!config, connected: !!connection, note, today, timeZone: household.timezone,
        margin: data && card ? mobileBudgetSummary(data, card.month).margin : null, pending,
        preferences: connection?.preferences ?? agendaDefaults,
        calendars: connection?.calendars.map(({ key, label, writable, primary }) => ({ key, label, writable, primary })) ?? [] });
    }
    const text = await request.text();
    if (text.length > 10_000) return json({ message: "La demande est trop longue." }, 413);
    const parsed = agendaActionSchema.safeParse(JSON.parse(text));
    if (!parsed.success) return json({ message: "Vérifie la date, la durée et les calendriers sélectionnés." }, 422);
    const action = parsed.data;
    if (action.action === "preferences" || action.action === "disconnect") {
      if (!connection) throw new AgendaError("Connecte d’abord Google Agenda.", 409);
      if (action.action === "disconnect") await disconnectGoogleAgenda(store, connection);
      else {
        if (action.preferences.busy.some(key => !connection?.calendars.some(row => row.key === key)))
          throw new AgendaError("Un calendrier sélectionné n’est plus disponible.", 422);
        await store.write({ ...connection, preferences: action.preferences });
      }
      return json({ ok: true });
    }
    const result = await runAgendaAction({ client: supabase, household: household.householdId, user: user.id, zone: household.timezone,
      origin: config?.origin ?? url.origin, now: new Date().toISOString(), connection,
      provider: async () => {
        if (!connection) throw new AgendaError("Connecte d’abord Google Agenda.", 409);
        return connectToGoogleAgenda(connection);
      },
      month: async month => {
        const scope = (await allocationContext(auth, month, false, true, true)).cardScope;
        if (!scope) throw new AgendaError("Prévision indisponible pour ce mois.", 409);
        return scope;
      },
    }, action);
    if (["save", "cancel", "retry"].includes(action.action)) {
      revalidatePath("/mois-a-venir");
      revalidatePath("/mois-a-venir/composer/calendrier");
      revalidatePath("/objectifs");
    }
    return json(result);
  } catch (error) {
    if (error instanceof BootstrapAuthenticationRequiredError) return json({ message: "Connecte-toi à Budgetisation." }, 401);
    if (error instanceof AgendaError) return json({ message: error.message }, error.status);
    if (error instanceof SyntaxError || error instanceof RangeError) return json({ message: "Vérifie les dates et les horaires saisis." }, 422);
    if (error instanceof TypeError && /STALE|CLOSED|INVALID|NOT_FOUND|LINKED/u.test(error.message))
      return json({ message: "Carte modifiée, mois indisponible ou carte gérée par un autre module." }, 409);
    return json({ message: "Connexion Agenda momentanément indisponible." }, 503);
  }
}
export const GET = (request: Request) => agenda(request, false);
export const POST = (request: Request) => agenda(request, true);
