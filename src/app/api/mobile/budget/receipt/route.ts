import { NextResponse } from "next/server";
import { getBootstrapSession } from "@/server/bootstrap/context";
import { BootstrapAuthenticationRequiredError } from "@/server/bootstrap/errors";
import { inspectMobileReceipt } from "@/server/phase2/mobile-receipt";

export const runtime = "nodejs";
export const maxDuration = 30;
const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });

export async function POST(request: Request) {
  try {
    if (request.headers.get("origin") !== new URL(request.url).origin || !request.headers.get("content-type")?.startsWith("application/json"))
      return json({ message: "Origine invalide." }, 403);
    const auth = await getBootstrapSession();
    if (!auth.context.household) return json({ message: "Aucun foyer disponible." }, 403);
    if (Number(request.headers.get("content-length")) > 152_050) return json({ message: "Le ticket est trop grand." }, 413);
    const body = await request.text();
    if (body.length > 152_050) return json({ message: "Le ticket est trop grand." }, 413);
    const { photo } = JSON.parse(body);
    if (typeof photo !== "string" || !/^[a-zA-Z0-9+/]+={0,2}$/u.test(photo)) return json({ message: "Photo invalide." }, 422);
    const reading = await inspectMobileReceipt(Buffer.from(photo, "base64"));
    return reading ? json(reading) : json({ message: "Lecture occupée. Tu peux saisir le montant." }, 503);
  } catch (error) {
    if (error instanceof BootstrapAuthenticationRequiredError) return json({ message: "Connecte-toi au budget." }, 401);
    return json({ message: "Lecture du ticket indisponible. Saisis le montant à confirmer." }, 422);
  }
}
