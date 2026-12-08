import { createClient } from "@supabase/supabase-js";

export function createAnalyticsPublicationClient(env = process.env) {
  const url = env.SUPABASE_URL;
  const key = env.SUPABASE_SECRET_KEY ?? env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new TypeError("Server-only Supabase credentials required");
  const usesSecretApiKey = key.startsWith("sb_secret_");
  async function publicationFetch(input, init) {
    const request = new Request(input, init);
    const headers = new Headers(request.headers);
    // Supabase's sb_secret keys belong in apikey and are not JWTs.
    if (usesSecretApiKey) headers.delete("Authorization");
    const authenticatedRequest = new Request(request, { headers });
    const readOnly = request.method === "GET" || request.method === "HEAD";
    for (let attempt = 0; attempt < 4; attempt += 1) {
      try {
        const response = await fetch(authenticatedRequest.clone());
        if (response.ok || attempt === 3) return response;
        const body = await response.clone().text();
        const clockSkew = response.status === 401 && body.includes("JWT issued at future");
        const transientRead = readOnly && (response.status >= 500 || body.includes('"57014"'));
        if (!clockSkew && !transientRead) return response;
      } catch (error) {
        if (!readOnly || attempt === 3) throw error;
      }
      await new Promise(resolve => setTimeout(resolve, 1000 * (attempt + 1)));
    }
    throw new TypeError("SUPABASE_API_RETRY_EXHAUSTED");
  }
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: publicationFetch },
  });
}
