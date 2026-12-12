import { NextRequest, NextResponse } from "next/server";
import { getBootstrapSession } from "@/server/bootstrap/context";
import { finishGoogleConsent, googleAgendaConfig } from "@/server/phase2/google-agenda";

export async function GET(request: NextRequest) {
  const url = new URL(request.url), config = googleAgendaConfig();
  let destination = "/agenda?connexion=a-reprendre";
  if (config?.origin === url.origin) {
    const cookie = request.cookies.get("budget_google_agenda")?.value;
    const state = url.searchParams.get("state"), code = url.searchParams.get("code");
    try {
      const auth = await getBootstrapSession();
      if (cookie && state && code && auth.context.household) destination = await finishGoogleConsent(auth.session.supabase,
        auth.session.user.id, cookie, state, code);
    } catch { /* The browser can initiate a fresh consent. */ }
  }
  const response = NextResponse.redirect(new URL(destination, url));
  response.headers.set("Cache-Control", "no-store");
  response.cookies.set("budget_google_agenda", "", { path: "/api/agenda/google-callback", maxAge: 0 });
  return response;
}
