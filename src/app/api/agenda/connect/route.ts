import { NextResponse } from "next/server";
import { uuidSchema } from "@/domain/phase2/mobile-payment";
import { getBootstrapSession } from "@/server/bootstrap/context";
import { googleAgendaConfig, startGoogleConsent } from "@/server/phase2/google-agenda";
import { agendaHref } from "@/server/phase2/outing-agenda-service";

export async function GET(request: Request) {
  const url = new URL(request.url), config = googleAgendaConfig();
  const card = uuidSchema.safeParse(url.searchParams.get("carte"));
  const path = agendaHref(card.success ? card.data : undefined);
  if (!config || config.origin !== url.origin) return NextResponse.redirect(new URL(path, url));
  const auth = await getBootstrapSession().catch(() => null);
  if (!auth?.context.household) return NextResponse.redirect(new URL(`/connexion?retour=${encodeURIComponent("/api/agenda/connect" + url.search)}`, url));
  const pending = startGoogleConsent(auth.session.user.id, path);
  const response = NextResponse.redirect(pending.url);
  response.headers.set("Cache-Control", "no-store");
  response.cookies.set("budget_google_agenda", pending.cookie, { httpOnly: true, secure: url.protocol === "https:",
    sameSite: "lax", path: "/api/agenda/google-callback", maxAge: 600 });
  return response;
}
