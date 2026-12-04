import { getAuthenticatedBootstrapClient } from "@/server/bootstrap/auth";
import { BootstrapAuthenticationRequiredError } from "@/server/bootstrap/errors";
import { getCurrentHousehold } from "@/server/bootstrap/queries";
import { createCanonicalReadClient } from "@/server/canonical/client";
import { portraitHouseholdId, privateGuestPortraits } from "@/server/persona-portraits";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const portraitFiles = { adrien: "adrien.png", manon: "manon.png" } as const;
const privateHeaders = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ name: string }> },
) {
  const { name } = await params;
  const member = name === "adrien" || name === "manon" ? name : undefined;
  const guest = /^guest-([a-z]{2,35})$/u.exec(name)?.[1];
  if (!member && !guest) return new Response(null, { status: 404, headers: privateHeaders });

  try {
    const { supabase } = await getAuthenticatedBootstrapClient();
    const household = await getCurrentHousehold(supabase);
    if (household?.householdId !== portraitHouseholdId) return new Response(null, { status: 404, headers: privateHeaders });
    if (guest) {
      const image = privateGuestPortraits().get(guest);
      return image ? new Response(new Uint8Array(Buffer.from(image, "base64")), {
        headers: { ...privateHeaders, "Content-Type": "image/webp" },
      }) : new Response(null, { status: 404, headers: privateHeaders });
    }
    if (!member) return new Response(null, { status: 404, headers: privateHeaders });

    const { data, error } = await createCanonicalReadClient().storage
      .from("persona-portraits")
      .download(portraitFiles[member]);
    if (error || !data) return new Response(null, { status: 503, headers: privateHeaders });

    return new Response(data, {
      headers: { ...privateHeaders, "Content-Type": "image/png" },
    });
  } catch (error) {
    return new Response(null, {
      status: error instanceof BootstrapAuthenticationRequiredError ? 401 : 503,
      headers: privateHeaders,
    });
  }
}
