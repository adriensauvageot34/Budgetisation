import "server-only";

import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { getSupabaseConfig } from "@/lib/supabase/config";

export async function updateSession(request: NextRequest) {
  let response = NextResponse.next({ request });
  const isApi = request.nextUrl.pathname.startsWith("/api/");
  // Public provider terms/privacy notice contains no household information.
  if (request.nextUrl.pathname === "/mentions-places") return response;

  // The Android shortcut loads these static assets without a browser session.
  if (request.nextUrl.pathname === "/consumables-mobile/courses.css"
    || request.nextUrl.pathname === "/consumables-mobile/courses.js") return response;

  // Local P16/P17 browser harness only. Production never bypasses authentication.
  if (process.env.NODE_ENV !== "production"
    && request.nextUrl.pathname === "/analyse-globale"
    && request.nextUrl.searchParams.has("fixture")) return response;

  // Les routes API lisent et renouvellent elles-mêmes leur session via le
  // client SSR. Elles doivent surtout rester propriétaires de leur réponse
  // d'erreur JSON, y compris quand la configuration locale est absente.
  if (isApi) return response;

  const { url, publishableKey } = getSupabaseConfig();

  const supabase = createServerClient(
    url,
    publishableKey,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) =>
            request.cookies.set(name, value),
          );
          response = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) =>
            response.cookies.set(name, value, options),
          );
        },
      },
    },
  );

  const { data } = await supabase.auth.getClaims();
  const authenticated = Boolean(data?.claims);
  const isLogin = request.nextUrl.pathname === "/connexion";

  if (!authenticated && !isLogin) {
    const url = request.nextUrl.clone();
    const returnDestination = `${request.nextUrl.pathname}${request.nextUrl.search}`;
    url.pathname = "/connexion";
    url.search = "";
    url.searchParams.set("retour", returnDestination);
    return NextResponse.redirect(url, { headers: response.headers });
  }

  if (authenticated && isLogin) {
    const url = request.nextUrl.clone();
    url.pathname = "/";
    url.search = "";
    return NextResponse.redirect(url, { headers: response.headers });
  }

  return response;
}
